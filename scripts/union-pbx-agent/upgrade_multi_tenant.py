#!/usr/bin/env python3
"""Operator-run, fail-closed shared agent upgrade across all registered profiles.

The first supported configuration migration is an existing queue's parameters.
Changes to SIP, dialplans, queue identity or legacy queues require a dedicated
migration; never regenerate them silently. No signing keys or state are copied.
"""
import argparse
from contextlib import contextmanager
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

LIVE = Path('/opt/union-pbx-agent')
ROOT = Path('/etc/union-pbx-agent')
SCRIPT = Path(__file__).resolve()
LEGACY = 'legacy'
UNIT = 'union-pbx-agent.service'
QUEUE_PARAMS = {'timeout', 'timeoutpriority', 'retry', 'autofill', 'joinempty',
                'leavewhenempty', 'ringinuse', 'wrapuptime', 'autopause', 'musicclass'}
FILE_KEYS = ('MASTER_FILE', 'DIALPLAN_MANAGED', 'QUEUE_FILE', 'QUEUE_TEST_FILE')


def digest(data):
    return hashlib.sha256(data).hexdigest()


def regular(path):
    if path.is_symlink() or not path.is_file():
        raise RuntimeError('Arquivo ausente ou inseguro: '+str(path))
    return path.read_bytes()


def discover(root):
    profiles = []
    if (root/'agent.json').exists():
        regular(root/'agent.json')
        profiles.append(LEGACY)
    tenants = root/'tenants'
    if tenants.is_symlink():
        raise RuntimeError('Diretorio de perfis inseguro.')
    if tenants.exists():
        for directory in sorted(tenants.iterdir()):
            if not directory.is_dir() and not directory.is_symlink():
                continue
            if directory.is_symlink():
                raise RuntimeError('Perfil simbolico bloqueado.')
            config = directory/'agent.json'
            if not config.exists() and not config.is_symlink():
                continue
            if str(uuid.UUID(directory.name)) != directory.name:
                raise RuntimeError('Identidade de perfil invalida.')
            data = json.loads(regular(config))
            if data.get('organization_id') != directory.name:
                raise RuntimeError('Organizacao divergente no cadastro local.')
            profiles.append(directory.name)
    if not profiles:
        raise RuntimeError('Nenhum agente configurado.')
    return profiles


def unit(profile):
    return UNIT if profile == LEGACY else 'union-pbx-agent@'+profile+'.service'


def command(*args):
    return subprocess.check_output(args, text=True, timeout=120)


def running_units(profiles):
    active = command('systemctl','list-units','--type=service','--state=running',
                     '--no-legend','--plain','--full','--no-pager',
                     'union-pbx-agent*.service')
    known = {unit(p) for p in profiles}
    running = {line.split()[0] for line in active.splitlines() if line.strip()}
    if not running <= known:
        raise RuntimeError('Agente em execucao sem perfil conhecido.')
    for name in sorted(known):
        load = command('systemctl','show','--no-pager','-p','LoadState','--value',name).strip()
        if load != 'loaded':
            raise RuntimeError('Servico do perfil nao instalado: '+name)
    return sorted(running)


def sections(raw):
    result = {'': []}
    name = ''
    for line in raw.decode().splitlines():
        if line.startswith('[') and line.endswith(']'):
            name = line[1:-1]
            if name in result:
                raise RuntimeError('Secao duplicada.')
            result[name] = []
        else:
            result[name].append(line)
    return result


def unchanged_non_parameters(lines):
    return [line for line in lines if line.partition('=')[0].strip() not in QUEUE_PARAMS]


def queue_changes(old, new):
    before, after = sections(old), sections(new)
    if before.keys() != after.keys():
        raise RuntimeError('Mudanca de identidade de fila exige migracao especifica.')
    changed = []
    for name in before:
        if before[name] == after[name]:
            continue
        if (not re.fullmatch(r'uwq-[a-f0-9]{32}', name)
                or unchanged_non_parameters(before[name]) != unchanged_non_parameters(after[name])):
            raise RuntimeError('Mudanca estrutural da fila exige migracao especifica.')
        changed.append(name)
    return changed


def load_agent(directory):
    sys.path.insert(0, str(directory))
    import agent
    return agent


def select(a, profile):
    if profile != LEGACY:
        a.select_profile(profile)
    cfg = json.loads(regular(a.AGENT_CONFIG))
    a.validate_profile_config(cfg)
    if not cfg.get('agent_id') or not cfg.get('organization_id'):
        raise RuntimeError('Cadastro local incompleto.')


def rendered(a):
    queues, routes, _, _ = a.render_queue_configs()
    return dict(zip(FILE_KEYS, (a.render_master(), a.render_internal_routes()[0], queues, routes)))


def state_for(a, name):
    states = a.queue_states()
    match = [s for q,s in states.items() if a.queue_identity(q) == name]
    if len(match) != 1 or match[0].get('enabled') is not True:
        raise RuntimeError('Fila ativa nao localizada.')
    a.validate_queue_member_ownership(match[0], a.PROFILE_ID)
    return match[0]


def verify(a, profile):
    if profile != LEGACY:
        a._verify_profile_runtime_locked()
    else:
        # Legacy/manual routes are not regenerated. Validate existing managed
        # queues without treating the platform profile as a tenant.
        for q, state in a.queue_states().items():
            a.validate_queue_member_ownership(state, state['organization_id'])
            a.verify_queue_members(state, a.asterisk('queue show '+a.queue_identity(q)))


def worker(directory, profile, action, payload):
    a = load_agent(directory)
    select(a, profile)
    if action == 'inspect':
        if payload.get('verify'):
            verify(a, profile)
        result = {}
        for key, expected in rendered(a).items():
            path = getattr(a,key)
            if path.is_symlink():
                raise RuntimeError('Arquivo simbolico: '+key)
            if not path.exists() and profile == LEGACY:
                result[key] = {'path':str(path),'actual':None,'expected':digest(expected)}
                continue
            actual = regular(path)
            item = {'path':str(path),'actual':digest(actual),'expected':digest(expected)}
            if key == 'QUEUE_FILE' and actual != expected:
                item['queues'] = queue_changes(actual,expected)
                if profile != LEGACY:
                    for name in item['queues']:
                        state_for(a,name)
            result[key] = item
        return result
    if action == 'verify':
        verify(a,profile)
        return {}
    if action == 'apply_queue':
        path = a.QUEUE_FILE
        if digest(regular(path)) != payload['actual']:
            raise RuntimeError('Arquivo mudou apos auditoria.')
        expected = rendered(a)['QUEUE_FILE']
        if digest(expected) != payload['expected']:
            raise RuntimeError('Estado local mudou apos auditoria.')
        names = queue_changes(regular(path),expected)
        if names != payload['queues'] or not names or profile == LEGACY:
            raise RuntimeError('Plano de fila divergente.')
        if not a.isolated_queue_mode():
            raise RuntimeError('Recarga isolada indisponivel.')
        a.ensure_queue_control_ready()
        jobs = [state_for(a,name) for name in names]
        a.assert_no_calls()
        fvx = a.asterisk('pjsip show registrations')
        stat = path.stat()
        a.write_atomic(path,expected,stat.st_mode&0o777,stat.st_gid)
        for name, job in zip(names,jobs):
            a.reload_queue_definitions([],changed_queue=job)
            a.verify_queue_members(job,a.asterisk('queue show '+name))
        a.assert_fvx(fvx)
        verify(a,profile)
        return {}
    if action == 'rollback_queue':
        a.assert_no_calls()
        for name in payload['queues']:
            job = state_for(a,name)
            a.reload_queue_definitions([],changed_queue=job)
            a.verify_queue_members(job,a.asterisk('queue show '+name))
        verify(a,profile)
        return {}
    raise RuntimeError('Acao desconhecida.')


def invoke(directory, profile, action, payload=None):
    proc = subprocess.run([sys.executable,'-B',str(SCRIPT),'--worker',str(directory),
                           profile,action,json.dumps(payload or {})],
                          text=True,capture_output=True,timeout=180)
    if proc.returncode:
        # Worker prints only controlled diagnostics; never dump generated files.
        raise RuntimeError(profile+' / '+action+': '+proc.stderr.strip()[:400])
    return json.loads(proc.stdout)


def build_plan(profiles, current, candidate):
    changes = {}
    for profile in profiles:
        old = invoke(current,profile,'inspect',{'verify':True})
        new = invoke(candidate,profile,'inspect')
        for key in FILE_KEYS:
            before, after = old[key], new[key]
            if before['path'] != after['path'] or before['actual'] != after['actual']:
                raise RuntimeError(profile+': arquivos mudaram durante a auditoria.')
            if before['actual'] is None:
                if before['expected'] != after['expected']:
                    raise RuntimeError(profile+': arquivo legado ausente com geracao alterada.')
                continue
            if before['actual'] != before['expected']:
                raise RuntimeError(profile+': divergencia previa em '+key+'.')
            if after['actual'] == after['expected']:
                continue
            if key != 'QUEUE_FILE' or profile == LEGACY or not after.get('queues'):
                raise RuntimeError(profile+': '+key+' exige migracao especifica.')
            changes[profile] = after
        print(profile+': '+('filas a atualizar: '+str(len(changes[profile]['queues']))
                            if profile in changes else 'sem divergencias'),flush=True)
    return changes


@contextmanager
def lock(a):
    for _ in range(30):
        cm = a.operation_lock()
        try:
            cm.__enter__()
            break
        except a.OperationLockBusy:
            time.sleep(1)
    else:
        raise RuntimeError('Bloqueio ocupado; nenhuma atualizacao iniciada.')
    try:
        yield
    finally:
        cm.__exit__(None,None,None)


def atomic_copy(a, source, target):
    data = regular(source)
    regular(target)
    stat = target.stat()
    a.write_atomic(target,data,stat.st_mode&0o777,stat.st_gid)


def run(args):
    if os.geteuid()!=0:
        raise RuntimeError('Execute como root.')
    os.umask(0o077)
    a = load_agent(LIVE)
    profiles = discover(ROOT)
    running = running_units(profiles)
    original = regular(LIVE/'agent.py')
    if args.candidate:
        if not args.current_sha256 or not args.candidate_sha256:
            raise RuntimeError('Informe os SHA256 revisados da versao atual e da candidata.')
        if digest(original)!=args.current_sha256 or digest(regular(args.candidate))!=args.candidate_sha256:
            raise RuntimeError('Versao local ou candidata nao corresponde ao SHA256 revisado.')
    elif args.apply:
        raise RuntimeError('Aplicacao exige uma versao candidata revisada.')
    with tempfile.TemporaryDirectory(prefix='union-pbx-upgrade-') as tmp:
        current, candidate = Path(tmp)/'old', Path(tmp)/'new'
        current.mkdir();candidate.mkdir()
        for source in LIVE.glob('*.py'):
            raw = regular(source)
            (current/source.name).write_bytes(raw)
            (candidate/source.name).write_bytes(raw)
        if args.candidate:
            (candidate/'agent.py').write_bytes(regular(args.candidate))
        for source in candidate.glob('*.py'):
            compile(source.read_bytes(),str(source),'exec')
        with lock(a):
            print('=== AUDITORIA MULTIEMPRESA ===',flush=True)
            plan = build_plan(profiles,current,candidate)
        if not args.apply:
            print('AUDITORIA OK. Nenhum arquivo ou servico alterado.')
            return
        if not plan and digest(original)==digest(regular(candidate/'agent.py')):
            print('Todas as organizacoes ja estao na versao candidata.')
            return
        if not running:
            raise RuntimeError('Nenhum agente em execucao; atualizacao bloqueada.')
        a.assert_no_calls()
        backup = Path(tempfile.mkdtemp(prefix='pbx-multiempresa-',dir='/root'))
        print('Backup:',backup,flush=True)
        stopped = False
        written = False
        attempted = []
        try:
            stopped = True
            command('systemctl','stop',*running)
            with lock(a):
                a.assert_no_calls()
                if discover(ROOT)!=profiles or regular(LIVE/'agent.py')!=original:
                    raise RuntimeError('Perfis ou codigo mudaram apos a auditoria.')
                if build_plan(profiles,current,candidate)!=plan:
                    raise RuntimeError('Plano mudou apos a auditoria.')
                shutil.copy2(LIVE/'agent.py',backup/'agent.py')
                for profile, item in plan.items():
                    path = Path(item['path'])
                    shutil.copy2(path,backup/(profile+'.queue.conf'))
                (backup/'manifest.json').write_text(json.dumps({'profiles':profiles,'services':running,
                      'old_sha256':digest(original),'new_sha256':digest(regular(candidate/'agent.py')),
                      'plan':plan},indent=2))
                written = True
                a.assert_no_calls()
                atomic_copy(a,candidate/'agent.py',LIVE/'agent.py')
                for profile,item in plan.items():
                    attempted.append(profile)
                    invoke(candidate,profile,'apply_queue',item)
                for profile in profiles:
                    invoke(candidate,profile,'verify')
                (backup/'validated').write_text('OK\n')
            command('systemctl','start',*running)
            for name in running:
                command('systemctl','is-active',name)
            print('ATUALIZACAO MULTIEMPRESA CONCLUIDA. Backup:',backup)
        except BaseException:
            if written:
                command('systemctl','stop',*running)
                with lock(a):
                    atomic_copy(a,backup/'agent.py',LIVE/'agent.py')
                    for profile in attempted:
                        atomic_copy(a,backup/(profile+'.queue.conf'),Path(plan[profile]['path']))
                    errors = []
                    for profile in reversed(attempted):
                        try:
                            invoke(current,profile,'rollback_queue',plan[profile])
                        except Exception:
                            errors.append(profile)
                    if errors:
                        print('CRITICO: recarga de reversao pendente:',', '.join(errors),file=sys.stderr)
                    (backup/'rollback').write_text('PENDENTE\n' if errors else 'OK\n')
            if stopped:
                command('systemctl','start',*running)
            raise


def main():
    if len(sys.argv)>1 and sys.argv[1]=='--worker':
        try:
            _,_,directory,profile,action,raw = sys.argv
            print(json.dumps(worker(Path(directory),profile,action,json.loads(raw))))
        except Exception as exc:
            print(type(exc).__name__+': '+str(exc),file=sys.stderr)
            return 1
        return 0
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--candidate',type=Path)
    parser.add_argument('--current-sha256')
    parser.add_argument('--candidate-sha256')
    parser.add_argument('--apply',action='store_true')
    args = parser.parse_args()
    try:
        run(args)
    except Exception as exc:
        print('FALHA:',exc,file=sys.stderr)
        return 1
    return 0


if __name__=='__main__':
    sys.exit(main())
