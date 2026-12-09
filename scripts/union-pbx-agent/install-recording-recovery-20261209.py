#!/usr/bin/env python3
"""Install the inbound recording fix without restarting Asterisk or replaying CDRs."""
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
COMMIT='88e29e4d1d7b62d120b28e4cd29bc2f0ef6ac056'
URL='https://raw.githubusercontent.com/rafaelartvideo/artvideosite/'+COMMIT+'/scripts/union-pbx-agent/'
FILES={
    'recordings.py':('d3c807a94aeebd4f038249e847ffc186fe77e018','efa26cdcddabee31405f76e8ab57a34ee12074bf'),
    'recording_agi.py':('c650cc4ebc41bd7b633b3bdc4cc19cd3abb4f6a2','33fca2c361dce2cfe6b257629e2458e30ea1617b'),
    'recording_runtime.py':('bb3fce126115aa390cb78d84e3951191ceb73304','2b6728b4bec67cfd8884f78b69d01db0fbfd4d7c'),
    'recording_upload.py':('680cebccd12628a55144750f552c161f5f09f344','7ddd1a69d0d7373da5b67faa732dc71f049590ac'),
}
OBSERVED_OLD_SHA256={
    'recordings.py':'185627cfa7eac2fd64cbda6efa87557227020212815f7d5eee8a8d5f53948e1f',
    'recording_runtime.py':'db34625006356a40045b1a92e74329e9bcb70ffec86f4459100895ffff1e76e3',
    'recording_agi.py':'7b46af693068215da981a56072dfed8f27d49854f6a8d78bb9a35046cfea3732',
    'recording_upload.py':'460aafd8ae3fce71d8fbb6f2f5eaa7592fa4a2779f908d1adb369623dd60fa3b',
}
TESTS={
    'test_recordings.py':'89f1e5c96b26c54956c8f0ffd28fa92e089773e6',
    'test_recording_agi.py':'df07efe892def028bc4eb9737d8bbb22b67af782',
    'test_recording_runtime.py':'3bbd817e75f1cded45be53a74a368543fcea3ce2',
    'test_recording_upload.py':'e4af5d3b16f5b879a9336d6dbd78d12d21721b38',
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
    fd,tmp=tempfile.mkstemp(prefix='.recording-update-',dir=path.parent)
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
        if digest(raw) not in (old,new) and hashlib.sha256(raw).hexdigest()!=OBSERVED_OLD_SHA256[name]:raise RuntimeError('Versão instalada diferente da esperada: '+name)
        before[name]=(raw,path.stat())
        with urllib.request.urlopen(URL+name,timeout=30) as response:updated=response.read(2000000)
        if digest(updated)!=new:raise RuntimeError('Integridade inválida: '+name)
        compile(updated,name,'exec')
        bundle[name]=updated
    # Test the pinned new modules in an isolated staging directory before
    # stopping any service. Unchanged dependencies come from the trusted install.
    with tempfile.TemporaryDirectory(prefix='pbx-recording-tests-',dir='/root') as stage:
        for name,raw in bundle.items():
            (Path(stage)/name).write_bytes(raw)
        for name,pin in TESTS.items():
            with urllib.request.urlopen(URL+name,timeout=30) as response:raw=response.read(2000000)
            if digest(raw)!=pin:raise RuntimeError('Integridade do teste inválida: '+name)
            (Path(stage)/name).write_bytes(raw)
        env={**os.environ,'PYTHONPATH':stage+os.pathsep+str(ROOT),'PYTHONDONTWRITEBYTECODE':'1'}
        subprocess.run([sys.executable,'-B','-m','unittest','discover','-s',stage,'-p','test_record*.py'],cwd=stage,env=env,check=True,timeout=90)
        # Read the actual applied tenant snapshot with the staged implementation.
        # No live policy or routing is edited in this preflight.
        probe = """import sys
sys.path[:0]=[sys.argv[1],sys.argv[2]]
import agent,recording_runtime
from universal_telephony import names
org='00000000-0000-4000-8000-000000000001'
agent.select_profile(org)
allowed=set(recording_runtime.catalog(agent.runtime_api(),org))
expected={names(org,cid)['endpoint'] for cid in ('c67fbb17-ffeb-4fd8-99cc-84330cbac089','e23d6d91-1480-432f-9e71-7b08700b9cf9')}
if not expected.issubset(allowed):raise SystemExit('Catalogo aplicado ainda nao reconhece os dois troncos; nenhuma alteracao instalada.')
print('Catalogo real: dois troncos Artvideo reconhecidos; total:',len(allowed))
"""
        print(run(sys.executable,'-B','-c',probe,stage,str(ROOT)).strip(),flush=True)
    print('Código idêntico ao GitHub e testes de gravação: OK',flush=True)
    sys.path.insert(0,str(ROOT))
    import agent
    backup=Path(tempfile.mkdtemp(prefix='pbx-inbound-recording-backup-',dir='/root'))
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
            # Verify the installed modules without touching dialplan or SIP.
            run(sys.executable,'-B','-c',"import sys;sys.path.insert(0,'/opt/union-pbx-agent');import recordings,recording_agi,recording_runtime,recording_upload;assert callable(recordings.scope_enabled) and callable(recording_agi.effective_scope) and callable(recording_upload.exact_event)")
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
    print('===== CORRECAO DE CAPTURA E ENVIO INSTALADA =====')
    print('A próxima consulta assinada renova a política e o catálogo de canais.')
if __name__=='__main__':main()
