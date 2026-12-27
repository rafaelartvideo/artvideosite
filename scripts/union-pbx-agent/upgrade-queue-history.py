#!/usr/bin/env python3
"""Add only queue CDR metadata to all installed managed profiles; no queue or SIP reload."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import uuid

LIVE=Path('/opt/union-pbx-agent')
ROOT=Path('/etc/union-pbx-agent')
REF='46d013677bb462c7ffbd689413098534b32814a9'
OLD='3112ef1a3781be8ab8f31e42c305804e042f2a17'
NEW='5b6e9a2fdb895c05953daaaff3fd8782e7621a5e'
MARKER=b' same => n,Set(CDR(userfield)=uw:queue)\n'
OBSERVER='union-pbx-universal-observer.service'

def blob(raw):
    return hashlib.sha1(f'blob {len(raw)}\0'.encode()+raw).hexdigest()

def run(*args):
    return subprocess.check_output(args,text=True,stderr=subprocess.STDOUT,timeout=120)

def profiles():
    result=[]
    if (ROOT/'agent.json').is_file():result.append('legacy')
    tenants=ROOT/'tenants'
    if tenants.is_symlink():raise RuntimeError('Diretorio de perfis inseguro.')
    for cfg in sorted(tenants.glob('*/agent.json')):
        org=cfg.parent.name
        if cfg.is_symlink() or cfg.parent.is_symlink() or str(uuid.UUID(org))!=org or json.loads(cfg.read_text()).get('organization_id')!=org:
            raise RuntimeError('Perfil invalido.')
        result.append(org)
    if not result:raise RuntimeError('Nenhum perfil instalado.')
    return result

def unit(profile):
    return 'union-pbx-agent.service' if profile=='legacy' else 'union-pbx-agent@'+profile+'.service'

def worker(profile):
    sys.path.insert(0,str(LIVE))
    import agent as a
    import recording_runtime as rr
    if profile!='legacy':a.select_profile(profile)
    config=json.loads(a.AGENT_CONFIG.read_text())
    a.validate_profile_config(config)
    if profile!='legacy':a._verify_profile_runtime_locked()
    queues,routes,_,numbers=a.render_queue_configs()
    if not a.QUEUE_TEST_FILE.exists() and not numbers and profile=='legacy':
        return None
    rr.trusted(a.QUEUE_TEST_FILE)
    if a.QUEUE_TEST_FILE.read_bytes()!=routes:
        raise RuntimeError('Rotas existentes divergentes.')
    a._verify_loaded_context(a.QUEUE_TEST_CONTEXT,routes,sorted(numbers),[])
    if a.QUEUE_FILE.exists() and a.QUEUE_FILE.read_bytes()!=queues:
        raise RuntimeError('Configuracao de filas divergente.')
    return {'path':str(a.QUEUE_TEST_FILE),'hash':blob(routes),'markers':routes.count(MARKER)}

def inspect(profile):
    return json.loads(run(sys.executable,'-B',str(Path(__file__).resolve()),'--worker',profile))

def download(name):
    url='https://raw.githubusercontent.com/rafaelartvideo/artvideosite/'+REF+'/scripts/union-pbx-agent/'+name
    with urllib.request.urlopen(url,timeout=30) as response:
        raw=response.read(2_000_001)
    if len(raw)>2_000_000:raise RuntimeError('Arquivo muito grande.')
    return raw

def main():
    if os.geteuid()!=0:raise RuntimeError('Execute como root.')
    if len(sys.argv)==3 and sys.argv[1]=='--worker':
        print(json.dumps(worker(sys.argv[2])));return
    if sys.argv[1:]!=['--apply']:raise RuntimeError('Use --apply em janela sem chamadas.')
    sys.path.insert(0,str(LIVE))
    import agent as a
    import recording_runtime as rr
    from process_lock import exclusive
    a.assert_no_calls()
    with exclusive(a.OPERATION_LOCK.with_name('agent-upgrade.lock')):
        path=LIVE/'agent.py';rr.trusted(path)
        original=path.read_bytes()
        updated=download('agent.py')
        if blob(updated)!=NEW or blob(original) not in (OLD,NEW):
            raise RuntimeError('Versao divergente; nenhum arquivo alterado.')
        compile(updated,str(path),'exec')
        with tempfile.TemporaryDirectory(prefix='queue-history-') as tmp:
            stage=Path(tmp)
            for p in LIVE.glob('*.py'):shutil.copy2(p,stage/p.name)
            (stage/'agent.py').write_bytes(updated)
            for name in ('test_agent.py','test_call_history.py','cdr_custom.conf'):
                (stage/name).write_bytes(download(name))
            subprocess.run([sys.executable,'-B','-m','unittest','-v','test_agent','test_call_history'],cwd=stage,check=True,timeout=120)
        profs=profiles()
        lines=run('systemctl','list-units','--type=service','--state=running','--no-legend','--plain','--full','union-pbx-agent*.service',OBSERVER)
        names=sorted(line.split()[0] for line in lines.splitlines() if line.strip())
        if OBSERVER not in names or not set(names)<={unit(p) for p in profs}|{OBSERVER} or not all(unit(p) in names for p in profs):
            raise RuntimeError('Inventario de servicos divergente.')
        a.assert_no_calls()
        try:
            run('systemctl','stop',*names)
            with a.operation_lock():
                a.assert_no_calls()
                if profiles()!=profs or path.read_bytes()!=original:raise RuntimeError('Inventario mudou.')
                before={p:inspect(p) for p in profs}
                if original==updated:
                    print('Codigo e perfis ja verificados.')
                else:
                    proposed={path:rr.spec(a,updated,path)}
                    expected={}
                    for p,item in before.items():
                        if item is None:continue
                        target=Path(item['path']);rr.trusted(target)
                        old=target.read_bytes()
                        if blob(old)!=item['hash'] or MARKER in old:raise RuntimeError('Rota anterior divergente.')
                        new=old.replace(b' same => n,Answer()\n',MARKER+b' same => n,Answer()\n')
                        if new.replace(MARKER,b'')!=old:raise RuntimeError('Alteracao nao restrita a metadados.')
                        expected[p]=blob(new)
                        if new!=old:proposed[target]=rr.spec(a,new,target)
                        print(p+': '+str(new.count(MARKER))+' fila(s) com marcador',flush=True)
                    def verify():
                        for p in profs:
                            item=inspect(p)
                            if p in expected and (not item or item['hash']!=expected[p]):raise RuntimeError('Rota final divergente.')
                            if p not in expected and item is not None:raise RuntimeError('Perfil inesperado.')
                    backup=Path(tempfile.mkdtemp(prefix='pbx-queue-history-',dir='/root'))
                    for i,target in enumerate(proposed):shutil.copy2(target,backup/str(i))
                    (backup/'manifest.json').write_text(json.dumps({str(i):str(target) for i,target in enumerate(proposed)},indent=2))
                    print('Backup:',backup,flush=True)
                    rr.transaction(a,proposed,verify)
        finally:
            run('systemctl','start',*names)
        for name in names:print(name+': '+run('systemctl','is-active',name).strip())
        print('=== HISTORICO DA FILA ATUALIZADO ===')
if __name__=='__main__':
    try:main()
    except Exception as exc:
        print('FALHA:',type(exc).__name__,str(exc)[:300],file=sys.stderr);sys.exit(1)
