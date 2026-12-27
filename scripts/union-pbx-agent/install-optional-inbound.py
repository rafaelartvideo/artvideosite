#!/usr/bin/env python3
"""Install only the capacity-policy agent code. Active SIP routes stay configured."""
import hashlib
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import urllib.request

os.umask(0o077)
sys.dont_write_bytecode = True
ROOT=Path('/opt/union-pbx-agent')
COMMIT='3cab1e8a176475b29cfad2a06e0bba735bf1562b'
URL='https://raw.githubusercontent.com/rafaelartvideo/artvideosite/'+COMMIT+'/scripts/union-pbx-agent/'
FILES={
    'universal_capacity.py':('a3585be4df6dd3b5d573c44d12ec86e988d220b7','aced8b88282c55291bb2dedc55b04792c2b92614'),
    'universal_telephony.py':('21d6f6c4065f693156d475d6ee869354faacb415','5467afdb773555c3e34e723f69225f04529ec3af'),
    'universal_telephony_runtime.py':('ff1166f5f517122e1e53fabe6ecbfe05a6988973','e18077d2854d5042e25e574981a44cf1cb2013b3'),
    'universal_runtime_adapter.py':('eeb4810a4d0f3aa9189a8ac0b6e63267afda6126','e8f0dacc0237b2aa3c93968be475c699898c20f5'),
}
OBSERVER='union-pbx-universal-observer.service'
def run(*args):
    return subprocess.check_output(args,text=True,stderr=subprocess.STDOUT,timeout=40)
def digest(raw):
    return hashlib.sha1(('blob %d\0'%len(raw)).encode()+raw).hexdigest()
def trusted(path):
    for item in (path,*path.parents):
        info=item.lstat()
        if stat.S_ISLNK(info.st_mode) or info.st_uid!=0 or info.st_mode&0o022:raise RuntimeError('Arquivo ou diretório não confiável: '+str(item))
    if not path.is_file():raise RuntimeError('Arquivo ausente: '+str(path))
def idle():
    output=run('asterisk','-rx','core show channels count')
    match=re.search(r'(\d+)\s+active channels',output)
    if not match or int(match[1])!=0:raise RuntimeError('Aguarde o encerramento de todas as chamadas.')
def services():
    output=run('systemctl','list-units','--type=service','--state=active','--no-legend','--plain','union-pbx-agent*',OBSERVER)
    active=[]
    for line in output.splitlines():
        if not line.strip():continue
        unit=line.split()[0]
        if unit==OBSERVER:continue
        if unit=='union-pbx-agent.service' or re.fullmatch(r'union-pbx-agent@[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.service',unit):active.append(unit)
        else:raise RuntimeError('Unidade inesperada: '+unit)
    if not active or OBSERVER not in output:raise RuntimeError('Agentes universais não confirmados.')
    return sorted(set(active))+[OBSERVER]
def atomic(path,raw,info):
    fd,tmp=tempfile.mkstemp(prefix='.capacity-update-',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as stream:
            stream.write(raw);stream.flush()
            os.fchown(stream.fileno(),info.st_uid,info.st_gid)
            os.fchmod(stream.fileno(),stat.S_IMODE(info.st_mode))
            os.fsync(stream.fileno())
        os.replace(tmp,path)
        fd=os.open(path.parent,os.O_RDONLY|os.O_DIRECTORY)
        try:os.fsync(fd)
        finally:os.close(fd)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def main():
    if os.geteuid()!=0:raise RuntimeError('Execute como root.')
    run('systemctl','is-active','--quiet','asterisk')
    idle()
    before={};bundle={}
    for name,(old,new) in FILES.items():
        path=ROOT/name;trusted(path);raw=path.read_bytes()
        if digest(raw) not in (old,new):raise RuntimeError('Versão instalada diferente da esperada: '+name)
        before[name]=(raw,path.stat())
        with urllib.request.urlopen(URL+name,timeout=30) as response:updated=response.read(2000000)
        if digest(updated)!=new:raise RuntimeError('Integridade inválida: '+name)
        compile(updated,name,'exec')
        bundle[name]=updated
    print('Código idêntico ao GitHub: OK',flush=True)
    sys.path.insert(0,str(ROOT))
    import agent
    backup=Path(tempfile.mkdtemp(prefix='pbx-optional-inbound-backup-',dir='/root'))
    with agent.operation_lock():
        idle();units=services()
        for name,(raw,info) in before.items():
            trusted(ROOT/name)
            if (ROOT/name).read_bytes()!=raw:raise RuntimeError('Arquivo modificado durante a preparação.')
            shutil.copy2(ROOT/name,backup/name)
        touched=[]
        try:
            for unit in units:run('systemctl','stop',unit)
            idle()
            for name,raw in bundle.items():
                touched.append(name)
                atomic(ROOT/name,raw,before[name][1])
                if digest((ROOT/name).read_bytes())!=FILES[name][1]:raise RuntimeError('Gravação não confirmada.')
            # Compile from installed sources; do not mutate Asterisk or the ledger.
            run(sys.executable,'-B','-c',"import sys;sys.path.insert(0,'/opt/union-pbx-agent');from universal_capacity import Ledger;import universal_telephony_runtime,agent;assert Ledger.supports_live_capacity and Ledger.supports_optional_inbound and callable(agent.universal_observe_capacity)")
            for unit in reversed(units):
                run('systemctl','start',unit)
                run('systemctl','is-active','--quiet',unit)
            run('systemctl','is-active','--quiet','asterisk')
        except BaseException:
            for unit in units:subprocess.run(['systemctl','stop',unit],check=False,timeout=40)
            for name in reversed(touched):atomic(ROOT/name,*before[name])
            for unit in reversed(units):run('systemctl','start',unit)
            print('Atualização revertida. Backup: '+str(backup),flush=True)
            raise
    print('Backup: '+str(backup))
    print('Agentes ativos: OK')
    print('ASTERISK E ROTAS SIP PRESERVADOS')
    print('CREDENCIAIS E RESERVAS PRESERVADAS')
    print('===== ENTRADA OPCIONAL INSTALADA =====')
if __name__=='__main__':main()
