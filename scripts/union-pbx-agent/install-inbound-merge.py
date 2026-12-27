#!/usr/bin/env python3
"""Install opt-in SIP merge protection in observation mode; no Asterisk reload."""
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
COMMIT='bda7a83a3f0c57154922849df63bc56faf275c49'
URL='https://raw.githubusercontent.com/rafaelartvideo/artvideosite/'+COMMIT+'/scripts/union-pbx-agent/'
FILES={'universal_capacity.py':('aced8b88282c55291bb2dedc55b04792c2b92614','2efb976a58b8910ec19dd1cb50e647da94f519a7'), 'universal_capacity_agi.py':('88ca34d09c7864da479e2a367020117e19517766','c451b82ba707da5e9e63b55089fa31a71fe50b73')}
ORG='00000000-0000-4000-8000-000000000001'
PROVIDER='75f7b836-05ac-45ec-9aea-1adb2d7b9bd5'
MARKER=Path('/etc/union-pbx-agent/universal')/(ORG+'.inbound-merge')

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
    for command,needle in [('core show application PJSIPHangup','PJSIPHangup'),('core show function PJSIP_HEADER_PARAM','PJSIP_HEADER_PARAM'),('core show function CDR_PROP','CDR_PROP')]:
        output=run('asterisk','-rx',command)
        if needle not in output or 'not registered' in output.lower() or 'not found' in output.lower() or 'no such' in output.lower():raise RuntimeError('Recurso Asterisk ausente: '+needle)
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
    backup=Path(tempfile.mkdtemp(prefix='pbx-inbound-merge-backup-',dir='/root'))
    manifest=MARKER.with_suffix('.json');trusted(manifest)
    import json
    snap=json.loads(manifest.read_text())['snapshot']
    if snap['organization_id']!=ORG or not snap['document']['routing_enabled']:raise RuntimeError('Perfil Artvideo não confirmado.')
    d=snap['document'];active=[c for c in d['connections'] if c['enabled'] and c['inbound_enabled'] and c['provider_id']==PROVIDER]
    if len(active)!=2 or any(not c['outbound_enabled'] for c in active):raise RuntimeError('Contas SIP divergentes.')
    if MARKER.exists() or MARKER.is_symlink():raise RuntimeError('Proteção já configurada; não sobrescrever.')
    with agent.operation_lock():
        idle();units=services()
        if 'union-pbx-agent@'+ORG+'.service' not in units:raise RuntimeError('Agente Artvideo não confirmado.')
        for name,(raw,info) in before.items():
            trusted(ROOT/name)
            if (ROOT/name).read_bytes()!=raw:raise RuntimeError('Arquivo modificado durante a preparação.')
            shutil.copy2(ROOT/name,backup/name)
        touched=[];marker_written=False
        try:
            for unit in units:run('systemctl','stop',unit)
            idle()
            for name,raw in bundle.items():
                touched.append(name)
                atomic(ROOT/name,raw,before[name][1])
                if digest((ROOT/name).read_bytes())!=FILES[name][1]:raise RuntimeError('Gravação não confirmada.')
            # Compile from installed sources; do not mutate Asterisk or the ledger.
            run(sys.executable,'-B','-c',"import sys;sys.path.insert(0,'/opt/union-pbx-agent');from universal_capacity import Ledger;import universal_telephony_runtime,agent;import universal_capacity_agi as a;assert Ledger.supports_live_capacity and Ledger.supports_optional_inbound and callable(Ledger.reserve_inbound) and callable(a.inbound_fingerprint)")
            # No previous records are modified. Other organizations remain off.
            fd=os.open(MARKER,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o644)
            marker_written=True
            with os.fdopen(fd,'wb') as stream:
                os.fchmod(stream.fileno(),0o644)
                stream.write(('observe '+PROVIDER+'\n').encode())
                stream.flush();os.fsync(stream.fileno())
            print('Modo observação Artvideo ativo; nenhuma chamada será rejeitada.',flush=True)
            for unit in reversed(units):
                run('systemctl','start',unit)
                run('systemctl','is-active','--quiet',unit)
            run('systemctl','is-active','--quiet','asterisk')
        except BaseException:
            for unit in units:subprocess.run(['systemctl','stop',unit],check=False,timeout=40)
            for name in reversed(touched):atomic(ROOT/name,*before[name])
            if marker_written:MARKER.unlink(missing_ok=True)
            for unit in reversed(units):run('systemctl','start',unit)
            print('Atualização revertida. Backup: '+str(backup),flush=True)
            raise
    print('Backup: '+str(backup))
    print('Agentes ativos: OK')
    print('ASTERISK E ROTAS SIP PRESERVADOS')
    print('CREDENCIAIS E RESERVAS PRESERVADAS')
    print('===== PROTECAO SIP INSTALADA EM OBSERVACAO =====')
if __name__=='__main__':main()
