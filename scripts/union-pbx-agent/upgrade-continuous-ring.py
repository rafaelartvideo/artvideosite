#!/usr/bin/env python3
"""Migrate only simultaneous unlimited ringing across the configured VPS profiles.
Run as root, with no active calls. No global Asterisk reload or SIP/URA changes.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
import uuid

LIVE=Path('/opt/union-pbx-agent')
ROOT=Path('/etc/union-pbx-agent')
OLD='cd0fc3270e25f952f86bfe95bbb20f0d15e515e9'
NEW='3112ef1a3781be8ab8f31e42c305804e042f2a17'
FROM=b'if state["strategy"]=="ringall" and state["max_wait_seconds"] else state["ring_seconds"]'
TO=b'if state["strategy"]=="ringall" else state["ring_seconds"]'


def blob(data):
    return hashlib.sha1(f'blob {len(data)}\0'.encode()+data).hexdigest()


def regular(path):
    if path.is_symlink() or not path.is_file():
        raise RuntimeError('Arquivo inseguro ou ausente: '+str(path))
    return path.read_bytes()


def profiles():
    result=[]
    if (ROOT/'agent.json').exists():
        regular(ROOT/'agent.json')
        result.append('legacy')
    tenants=ROOT/'tenants'
    if tenants.is_symlink():raise RuntimeError('Diretorio de perfis inseguro.')
    for cfg in sorted(tenants.glob('*/agent.json')):
        org=cfg.parent.name
        if cfg.parent.is_symlink() or str(uuid.UUID(org))!=org:
            raise RuntimeError('Perfil invalido.')
        if json.loads(regular(cfg)).get('organization_id')!=org:
            raise RuntimeError('Perfil de outra organizacao.')
        result.append(org)
    if not result:raise RuntimeError('Nenhum perfil configurado.')
    return result


def unit(profile):
    return 'union-pbx-agent.service' if profile=='legacy' else 'union-pbx-agent@'+profile+'.service'


def command(*args):
    return subprocess.check_output(args,text=True,timeout=90)


def running(profs):
    output=command('systemctl','list-units','--type=service','--state=running','--no-legend','--plain','--full','--no-pager','union-pbx-agent*.service')
    names=sorted(line.split()[0] for line in output.splitlines() if line.strip())
    if not names or not set(names)<={unit(p) for p in profs}:
        raise RuntimeError('Inventario de agentes divergente.')
    return names


def worker(profile,action,raw):
    sys.path.insert(0,str(LIVE))
    import agent as a
    if profile!='legacy':a.select_profile(profile)
    config=json.loads(regular(a.AGENT_CONFIG))
    a.validate_profile_config(config)
    if not config.get('organization_id'):raise RuntimeError('Organizacao ausente.')
    states=a.queue_states()
    changed=[q for q,s in states.items() if s['enabled'] and s['strategy']=='ringall' and s['max_wait_seconds']==0]
    if action=='plan':
        if profile!='legacy':a._verify_profile_runtime_locked()
        if not changed:return None
        a.ensure_queue_control_ready()
        if not a.isolated_queue_mode():raise RuntimeError('Recarga isolada indisponivel.')
        expected=a.render_queue_configs()[0]
        actual=regular(a.QUEUE_FILE)
        if actual!=expected:raise RuntimeError('Configuracao anterior divergente.')
        target=actual
        for q in changed:
            s=states[q]
            a.validate_queue_member_ownership(s,config['organization_id'])
            a.verify_queue_members(s,a.asterisk('queue show '+a.queue_identity(q)))
            prefix=f'[{a.queue_identity(q)}]\nstrategy=ringall\ntimeout='.encode()
            previous=prefix+str(s['ring_seconds']).encode()+b'\n'
            after=prefix+b'0\n'
            if target.count(previous)!=1:raise RuntimeError('Timeout anterior inesperado.')
            target=target.replace(previous,after,1)
        return {'path':str(a.QUEUE_FILE),'queues':changed,'old':blob(actual),'new':blob(target)}
    if action=='apply':
        target=a.render_queue_configs()[0]
        if str(a.QUEUE_FILE)!=raw['path'] or blob(regular(a.QUEUE_FILE))!=raw['old'] or blob(target)!=raw['new'] or changed!=raw['queues']:
            raise RuntimeError('Plano mudou.')
        a.assert_no_calls()
        a.ensure_queue_control_ready()
        stat=a.QUEUE_FILE.stat()
        a.write_atomic(a.QUEUE_FILE,target,stat.st_mode&0o777,stat.st_gid)
    if action in ('apply','rollback'):
        a.ensure_queue_control_ready()
        for q in raw['queues']:
            job=states[q]
            a.reload_queue_definitions([],changed_queue=job)
            a.verify_queue_members(job,a.asterisk('queue show '+a.queue_identity(q)))
    if profile!='legacy':a._verify_profile_runtime_locked()
    return None


def invoke(profile,action,payload=None):
    child=subprocess.run([sys.executable,'-B',str(Path(__file__).resolve()),'--worker',profile,action,json.dumps(payload)],capture_output=True,text=True,timeout=120)
    if child.returncode:raise RuntimeError(profile+' '+action+': '+child.stderr.strip()[:300])
    return json.loads(child.stdout)


def main():
    if len(sys.argv)>1 and sys.argv[1]=='--worker':
        try:print(json.dumps(worker(sys.argv[2],sys.argv[3],json.loads(sys.argv[4]))))
        except Exception as exc:
            print(type(exc).__name__+': '+str(exc),file=sys.stderr);return 1
        return 0
    if os.geteuid()!=0 or sys.argv[1:]!=['--apply']:
        raise RuntimeError('Execute como root com --apply em janela sem chamadas.')
    os.umask(0o077)
    sys.path.insert(0,str(LIVE))
    import agent as a
    from process_lock import exclusive
    with exclusive(a.OPERATION_LOCK.with_name('agent-upgrade.lock')):
        path=LIVE/'agent.py'
        original=regular(path)
        if blob(original)==NEW:
            with a.operation_lock():
                for p in profiles():invoke(p,'verify')
            print('Codigo ja instalado e perfis validados. Confirme os agentes ativos.')
            return 0
        if blob(original)!=OLD or original.count(FROM)!=1:raise RuntimeError('Versao local diferente. Nenhum arquivo alterado.')
        updated=original.replace(FROM,TO,1)
        if blob(updated)!=NEW:raise RuntimeError('Hash candidato divergente.')
        compile(updated,str(path),'exec')
        profs=profiles()
        services=running(profs)
        a.assert_no_calls()
        backup=Path(tempfile.mkdtemp(prefix='pbx-continuous-ring-',dir='/root'))
        print('Backup:',backup,flush=True)
        written=False
        attempted=[]
        plan={}
        stopped=False
        try:
            stopped=True
            command('systemctl','stop',*services)
            with a.operation_lock():
                a.assert_no_calls()
                if profiles()!=profs or regular(path)!=original:raise RuntimeError('Inventario mudou.')
                for p in profs:
                    item=invoke(p,'plan')
                    if item:plan[p]=item
                    print(p+': '+str(len(item['queues']) if item else 0)+' fila(s) a corrigir',flush=True)
                shutil.copy2(path,backup/'agent.py')
                for p,item in plan.items():shutil.copy2(Path(item['path']),backup/(p+'.conf'))
                (backup/'manifest.json').write_text(json.dumps(plan,indent=2))
                fvx=a.asterisk('pjsip show registrations')
                a.assert_no_calls()
                stat=path.stat()
                written=True
                a.write_atomic(path,updated,stat.st_mode&0o777,stat.st_gid)
                for p,item in plan.items():
                    attempted.append(p)
                    invoke(p,'apply',item)
                for p in profs:invoke(p,'verify')
                a.assert_fvx(fvx)
            command('systemctl','start',*services)
            for name in services:command('systemctl','is-active',name)
            print('=== TOQUE CONTINUO INSTALADO ===')
            return 0
        except BaseException:
            if written:
                command('systemctl','stop',*services)
                with a.operation_lock():
                    stat=path.stat()
                    a.write_atomic(path,regular(backup/'agent.py'),stat.st_mode&0o777,stat.st_gid)
                    for p in attempted:
                        target=Path(plan[p]['path']);stat=target.stat()
                        a.write_atomic(target,regular(backup/(p+'.conf')),stat.st_mode&0o777,stat.st_gid)
                    failures=[]
                    for p in reversed(attempted):
                        try:invoke(p,'rollback',plan[p])
                        except Exception:failures.append(p)
                    if failures:print('CRITICO: recarga de reversao pendente: '+','.join(failures),file=sys.stderr)
            if stopped:command('systemctl','start',*services)
            raise


if __name__=='__main__':
    try:sys.exit(main())
    except Exception as exc:
        print('FALHA:',exc,file=sys.stderr);sys.exit(1)
