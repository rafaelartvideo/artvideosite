#!/usr/bin/env python3
"""Opt-in CRM queue offer deferral; only the selected isolated profile gets a SIP marker."""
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
REF='382791ab000bd567f91e8e31ee963b7168bd691a'
BASE='https://raw.githubusercontent.com/rafaelartvideo/artvideosite/'+REF+'/scripts/union-pbx-agent/'
PINS={
 'call_modes.py':('36cea4d0d5fbc070039e6e1a0ee3c15ce294cbd8','173c3469b57581091ccf4743b47c8c59267e3148'),
 'call_mode_runtime.py':('37d0c318a36c79e6448623ab9baa542c643ce875','ca65f012508ca814a2593d03650ef898a8883230'),
 'universal_runtime_adapter.py':('50c3cdf42869df3ef91da629c2ee65a1b207c278','471a2381f9d4c92f88c54e67d3bac941c7f5a154'),
}
OBSERVER='union-pbx-universal-observer.service'
def run(*args):
    return subprocess.check_output(args,text=True,stderr=subprocess.STDOUT,timeout=90)
def blob(raw):
    return hashlib.sha1(('blob '+str(len(raw))+'\0').encode()+raw).hexdigest()
def read(path):
    if path.is_symlink() or not path.is_file() or path.stat().st_uid!=0 or path.stat().st_mode&0o022:
        raise RuntimeError('Arquivo local invalido: '+path.name)
    return path.read_bytes()
def download(name):
    with urllib.request.urlopen(BASE+name,timeout=25) as response:
        raw=response.read(2_000_001)
    if len(raw)>2_000_000:raise RuntimeError('Arquivo muito grande.')
    return raw
def idle():
    if not re.search(r'(?m)^\s*0 active channels\b',run('asterisk','-rx','core show channels count')):
        raise RuntimeError('Existem chamadas ativas; nenhuma recarga permitida.')
def profiles():
    root=Path("/etc/union-pbx-agent/tenants")
    if root.is_symlink():raise RuntimeError("Diretorio de perfis inseguro.")
    result=[]
    for cfg in sorted(root.glob("*/agent.json")):
        org=cfg.parent.name
        if cfg.parent.is_symlink() or str(uuid.UUID(org))!=org or json.loads(read(cfg)).get("organization_id")!=org:
            raise RuntimeError("Perfil invalido: "+org)
        result.append(org)
    if not result:raise RuntimeError("Nenhum perfil isolado instalado.")
    return result

def services(orgs):
    lines=run('systemctl','list-units','--type=service','--state=running','--no-legend','--plain','--full','union-pbx-agent*.service',OBSERVER)
    names=[line.split()[0] for line in lines.splitlines() if line.strip()]
    if OBSERVER not in names or not all('union-pbx-agent@'+org+'.service' in names for org in orgs):
        raise RuntimeError('Observador ou agente selecionado nao esta ativo.')
    if any(name not in (OBSERVER,'union-pbx-agent.service') and not re.fullmatch(r'union-pbx-agent@[a-f0-9-]{36}\.service',name) for name in names):
        raise RuntimeError('Servico inesperado.')
    return names
def replace(path,raw):
    stat=path.stat()
    fd,name=tempfile.mkstemp(prefix='.queue-reoffer-',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as stream:
            stream.write(raw);stream.flush();os.fsync(stream.fileno())
        os.chown(name,stat.st_uid,stat.st_gid);os.chmod(name,stat.st_mode&0o777)
        os.replace(name,path)
    finally:
        if os.path.exists(name):os.unlink(name)
def activate(org):
    sys.path.insert(0,str(LIVE))
    import agent as a
    import call_mode_runtime as modes
    import recording_runtime as rr
    import universal_runtime_adapter as adapter
    import universal_telephony_runtime as runtime
    a.select_profile(org);api=a.runtime_api()
    with a.operation_lock():
        a.assert_no_calls()
        current=modes.verify(api,org)
        if not a.QUEUE_TEST_FILE.is_file():raise RuntimeError('Rotas da fila nao preparadas.')
        def verify():
            modes.verify(api,org)
            if runtime.paths(api).exists():
                snapshot=runtime.load(api).get('snapshot')
                if snapshot and snapshot['document']['routing_enabled']:
                    adapter.verify_bundle(api,None,snapshot)
        verify()
        if modes.queue_offer_enabled(api):
            print(org+': ja ativado.',flush=True);return
        if 'PJSIP_HEADER' not in a.asterisk('core show function PJSIP_HEADER'):
            raise RuntimeError('PJSIP_HEADER indisponivel.')
        key=str(api.STATE_DIR);modes._QUEUE_OFFER_PREVIEW.add(key)
        try:
            marker=modes.queue_offer_path(api);context=modes.context_file(api,org)
            routes=a.render_queue_configs()[1]
            if any(state['enabled'] for state in a.queue_states().values()) and b'^queue^1)' not in routes:
                raise RuntimeError('Fila ativa sem oferta marcada.')
            proposed={
                marker:rr.spec(api,b'1\n',marker,True),
                context:rr.spec(api,modes.render_context(api,current['snapshot'],org),context),
                a.QUEUE_TEST_FILE:rr.spec(api,routes,a.QUEUE_TEST_FILE),
            }
            rr.transaction(api,proposed,verify)
        finally:modes._QUEUE_OFFER_PREVIEW.discard(key)
        print(org+': ativado.',flush=True)
def main():
    if os.geteuid()!=0 or len(sys.argv)!=3 or sys.argv[1] not in ('--apply','--worker'):
        raise RuntimeError('Use --apply --all ou --apply UUID-da-organizacao como root.')
    org=sys.argv[2]
    if org!='--all' and str(uuid.UUID(org))!=org:raise RuntimeError('Organizacao invalida.')
    if sys.argv[1]=='--worker':activate(org);return
    orgs=profiles() if org=='--all' else [org]
    idle()
    original={name:read(LIVE/name) for name in PINS}
    candidate={}
    with tempfile.TemporaryDirectory(prefix='queue-reoffer-') as td:
        stage=Path(td)
        for name,(old,new) in PINS.items():
            raw=download(name)
            if blob(raw)!=new or blob(original[name]) not in (old,new):
                raise RuntimeError('Versao divergente: '+name+'. Nenhuma alteracao instalada.')
            compile(raw,name,'exec');candidate[name]=raw
        for path in LIVE.glob('*.py'):shutil.copy2(path,stage/path.name)
        for name,raw in candidate.items():(stage/name).write_bytes(raw)
        for name in ('test_call_modes.py','test_call_mode_runtime.py','test_universal_runtime_adapter.py','test_universal_telephony.py'):
            (stage/name).write_bytes(download(name))
        print('=== TESTES ===',flush=True)
        subprocess.run([sys.executable,'-B','-m','unittest','-v','test_call_modes','test_call_mode_runtime','test_universal_runtime_adapter'],cwd=stage,check=True,timeout=90)
        names=services(orgs);idle()
        backup=Path(tempfile.mkdtemp(prefix='pbx-queue-reoffer-',dir='/root'))
        for name in PINS:shutil.copy2(LIVE/name,backup/name)
        print('Backup:',backup,flush=True)
        activated=[]
        failures=[]
        try:
            run('systemctl','stop',*names);idle()
            for name,raw in candidate.items():
                if read(LIVE/name)!=original[name]:raise RuntimeError('Codigo mudou durante instalacao.')
                replace(LIVE/name,raw)
            for profile in orgs:
                try:
                    idle()
                    subprocess.run([sys.executable,'-B',str(Path(__file__).resolve()),'--worker',profile],check=True,timeout=120)
                    activated.append(profile)
                except Exception as exc:
                    failures.append(profile)
                    print(profile+': nao confirmado ('+type(exc).__name__+')',file=sys.stderr,flush=True)
        except BaseException:
            # The worker transaction restores its own dialplan and marker on failure.
            marker_present=any((Path('/var/lib/union-pbx-agent/tenants')/p/'queue-offer-v1').exists() for p in orgs)
            if not activated and not marker_present:
                for name,raw in original.items():replace(LIVE/name,raw)
            elif not activated:
                print('Marcador presente; preservando codigo compativel. Verifique a transacao e o backup.',file=sys.stderr)
            raise
        finally:
            run('systemctl','start',*names)
        for name in names:print(name+': '+run('systemctl','is-active',name).strip())
        print('Perfis confirmados: '+str(len(activated))+'/'+str(len(orgs)))
        if failures:raise RuntimeError('Perfis pendentes: '+', '.join(failures))
        print('=== OFERTA DA FILA ATIVADA ===')
if __name__=='__main__':
    try:main()
    except Exception as exc:
        print('FALHA:',type(exc).__name__,str(exc)[:300],file=sys.stderr);sys.exit(1)
