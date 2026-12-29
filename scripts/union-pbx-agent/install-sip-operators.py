#!/usr/bin/env python3
"""SIP operators on the VPS: signaling guard, registration diagnostics and new-center preparation.

    python3 install-sip-operators.py --check             # read-only preflight and center status
    python3 install-sip-operators.py                     # install with automatic rollback
    python3 install-sip-operators.py --rollback <dir>    # restore a backup

Asterisk is never restarted or reloaded by this script. Only the agent, observer
and provisioner services stop, with no active channel, while three Python files are
replaced. Afterwards the provisioner prepares CRM-provisioned centers that only have
the basic setup, one at a time and only while no call is in progress.
"""
import hashlib
import importlib
import ipaddress
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import urllib.request

sys.dont_write_bytecode = True
ROOT = Path('/opt/union-pbx-agent')
URL = 'https://raw.githubusercontent.com/rafaelartvideo/artvideosite/main/scripts/union-pbx-agent/'
# name: (accepted installed blobs, new blob). Downloads are pinned by content.
FILES = {
    'universal_runtime_adapter.py': (('50c3cdf42869df3ef91da629c2ee65a1b207c278',
                                      '471a2381f9d4c92f88c54e67d3bac941c7f5a154'),
                                     'f4d79758e43e55eedade889c5c40368fdfd0a8a1'),
    'universal_telephony_runtime.py': (('de1d748dced26ba37e419823cd295f5f6b895bb2',
                                        '75ef49d6f8f1658cf94176c9787f6ff021838daf'),
                                       '45dc014958b33f0c9c79f079ec126bc05c9b2b1f'),
    'provisioner.py': (('ae2c0eec0622d673a2d9f346f237261aec96cca6', '4bf9f09d5f68d716fc0295baea6c7126614fff4a'),
                       '402444d26dce9256cf45527a1e6c1707615ba33c'),
}
OBSERVER = 'union-pbx-universal-observer.service'
PROVISIONER = 'union-pbx-provisioner.service'
PREFIX = 'pbx-sip-operators-backup-'
CONFIG = Path('/etc/union-pbx-agent')
STATE = Path('/var/lib/union-pbx-agent')
# Same permission the universal installer gave to the units that existed back then, now for every tenant unit.
DROPIN = Path('/etc/systemd/system/union-pbx-agent@.service.d/90-union-universal.conf')
DROPIN_TEXT = (b'[Unit]\nWants=union-pbx-universal-observer.service\nAfter=union-pbx-universal-observer.service\n'
               b'[Service]\nReadWritePaths=/etc/union-pbx-agent/universal /var/lib/union-pbx-agent/universal-engine\n')


def run(*args):
    return subprocess.check_output(args, text=True, stderr=subprocess.STDOUT, timeout=40)


def digest(raw):
    # Git blob identity of the LF form: a file copied from Windows is the same code.
    raw = raw.replace(b'\r\n', b'\n')
    return hashlib.sha1(('blob %d\0' % len(raw)).encode() + raw).hexdigest()


def trusted(path):
    for item in (path, *path.parents):
        info = item.lstat()
        if stat.S_ISLNK(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o022:
            raise RuntimeError('Arquivo ou diretório não confiável: ' + str(item))
    if not path.is_file():
        raise RuntimeError('Arquivo ausente: ' + str(path))


def idle():
    match = re.search(r'(\d+)\s+active channels', run('asterisk', '-rx', 'core show channels count'))
    if not match or int(match[1]) != 0:
        raise RuntimeError('Aguarde o encerramento de todas as chamadas.')


def services():
    output = run('systemctl', 'list-units', '--type=service', '--state=active', '--no-legend', '--plain',
                 'union-pbx-agent*', OBSERVER)
    active = []
    for line in output.splitlines():
        if not line.strip():
            continue
        unit = line.split()[0]
        if unit == OBSERVER:
            continue
        if unit == 'union-pbx-agent.service' or re.fullmatch(
                r'union-pbx-agent@[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.service', unit):
            active.append(unit)
        else:
            raise RuntimeError('Unidade inesperada: ' + unit)
    if not active or OBSERVER not in output:
        raise RuntimeError('Agentes universais não confirmados.')
    return sorted(set(active)) + [OBSERVER]


def dropin_state():
    for folder in (CONFIG / 'universal', STATE / 'universal-engine'):
        if not folder.is_dir():
            raise RuntimeError('Telefonia universal não instalada nesta VPS: ' + str(folder))
    if not DROPIN.exists() and not DROPIN.is_symlink():
        return False
    trusted(DROPIN)
    if DROPIN.read_bytes() != DROPIN_TEXT:
        raise RuntimeError('Permissão das unidades diferente da esperada: ' + str(DROPIN))
    return True


def centers():
    """Which tenant centers still lack call modes or universal telephony. Identifiers only."""
    for config in sorted((CONFIG / 'tenants').glob('*/agent.json')):
        state = STATE / 'tenants' / config.parent.name
        missing = [label for name, label in (('call-modes.json', 'modos de chamada'),
                                             ('universal-telephony.json', 'telefonia universal'))
                   if not (state / name).exists()]
        print('Central %s: %s' % (config.parent.name[:8], 'falta ' + ' e '.join(missing) if missing else 'preparada'))


def atomic(path, raw, info):
    fd, tmp = tempfile.mkstemp(prefix='.guard-update-', dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(raw)
            stream.flush()
            os.fchown(stream.fileno(), info.st_uid, info.st_gid)
            os.fchmod(stream.fileno(), stat.S_IMODE(info.st_mode))
            os.fsync(stream.fileno())
        os.replace(tmp, path)
        fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def installed():
    before = {}
    for name, (accepted, new) in FILES.items():
        path = ROOT / name
        trusted(path)
        raw = path.read_bytes()
        found = digest(raw)
        print('Instalado %s: %s' % (name, found))
        if found != new and found not in accepted:
            raise RuntimeError('Versão instalada diferente da esperada: ' + name)
        before[name] = (raw, path.stat())
    return before


def download():
    bundle = {}
    for name, (_, new) in FILES.items():
        with urllib.request.urlopen(URL + name, timeout=30) as response:
            raw = response.read(2_000_000)
        if digest(raw) != new:
            raise RuntimeError('Integridade inválida: ' + name)
        compile(raw, name, 'exec')
        bundle[name] = raw
    return bundle


def native_report(bundle):
    """Says whether shared signaling would be accepted. Changes nothing."""
    with tempfile.TemporaryDirectory(prefix='pbx-guard-check-') as folder:
        for name, raw in bundle.items():
            (Path(folder) / name).write_bytes(raw)
        sys.path[:0] = [folder, str(ROOT)]
        import agent
        adapter = importlib.import_module('universal_runtime_adapter')
        api = agent.runtime_api()
        rules = adapter.identify_networks(api)
        anonymous = re.search(r'(?im)^\s*Endpoint:\s+anonymous(?:[@/\s]|$)',
                              adapter.cli(api, 'pjsip show endpoints'))
        shared = []
        for path in api.SIP_DIR.glob('uw-universal-*.conf'):
            trusted(path)
            shared += [ipaddress.ip_network(value, strict=False)
                       for value in re.findall(r'(?m)^permit=([^;\s]+)', path.read_text())]
        reasons = []
        if rules is None:
            reasons.append('as regras por IP do Asterisk não puderam ser comprovadas')
        elif any(a.version == b.version and a.overlaps(b) for a in rules for b in shared):
            reasons.append('existe regra por IP (identify) sobre um endereço de sinalização em uso')
        if anonymous:
            reasons.append('existe um endpoint anonymous')
        print('Regras identify: ' + ('não comprovadas' if rules is None else str(len(rules))))
        print('Compartilhamento de sinalização: ' +
              ('BLOQUEADO: ' + '; '.join(reasons) if reasons else 'sem impedimento nativo'))


def swap(contents, before):
    """Replaces the files with every service stopped; restores `before` on any failure."""
    import agent
    with agent.operation_lock():
        idle()
        for name, (raw, _) in before.items():
            trusted(ROOT / name)
            if (ROOT / name).read_bytes() != raw:
                raise RuntimeError('Arquivo modificado durante a preparação.')
        had_dropin = dropin_state()
        # The provisioner restarts stopped agents, so it stops first and starts last.
        provisioning = subprocess.run(['systemctl', 'is-active', '--quiet', PROVISIONER],
                                      check=False, timeout=40).returncode == 0
        units, touched = [], []
        try:
            if provisioning:
                run('systemctl', 'stop', PROVISIONER)
            units = services()
            for unit in units:
                run('systemctl', 'stop', unit)
            idle()
            for name, raw in contents.items():
                touched.append(name)
                atomic(ROOT / name, raw, before[name][1])
                if (ROOT / name).read_bytes() != raw:
                    raise RuntimeError('Gravação não confirmada.')
            if not had_dropin:
                DROPIN.parent.mkdir(mode=0o755, exist_ok=True)
                os.chmod(DROPIN.parent, 0o755)
                DROPIN.write_bytes(DROPIN_TEXT)
                os.chmod(DROPIN, 0o644)
                run('systemctl', 'daemon-reload')
            run(sys.executable, '-B', '-c',
                "import sys;sys.path.insert(0,'/opt/union-pbx-agent');"
                "import universal_runtime_adapter,universal_telephony_runtime,provisioner,agent")
            for unit in reversed(units):
                run('systemctl', 'start', unit)
                run('systemctl', 'is-active', '--quiet', unit)
            if provisioning:
                run('systemctl', 'start', PROVISIONER)
                run('systemctl', 'is-active', '--quiet', PROVISIONER)
            run('systemctl', 'is-active', '--quiet', 'asterisk')
        except BaseException:
            for unit in units:
                subprocess.run(['systemctl', 'stop', unit], check=False, timeout=40)
            for name in reversed(touched):
                atomic(ROOT / name, *before[name])
            if not had_dropin and DROPIN.exists():
                DROPIN.unlink()
                run('systemctl', 'daemon-reload')
            for unit in reversed(units):
                run('systemctl', 'start', unit)
            if provisioning:
                run('systemctl', 'start', PROVISIONER)
            print('Alteração revertida automaticamente.', flush=True)
            raise


def rollback(backup):
    backup = Path(backup).resolve()
    if backup.parent != Path('/root') or not backup.name.startswith(PREFIX):
        raise RuntimeError('Informe um backup criado por este instalador em /root.')
    contents, before = {}, {}
    for name, (accepted, new) in FILES.items():
        trusted(backup / name)
        contents[name] = (backup / name).read_bytes()
        if digest(contents[name]) != new and digest(contents[name]) not in accepted:
            raise RuntimeError('Backup inválido: ' + name)
        trusted(ROOT / name)
        raw = (ROOT / name).read_bytes()
        if digest(raw) not in (new, digest(contents[name])):
            raise RuntimeError('Outra atualização foi instalada depois: ' + name)
        before[name] = (raw, (ROOT / name).stat())
    sys.path.insert(0, str(ROOT))
    swap(contents, before)
    # The unit permission stays: a center prepared meanwhile still needs it, and it only covers
    # the two universal folders that the other centers already write.
    print('===== VERSÃO ANTERIOR RESTAURADA =====')


def main(arguments):
    os.umask(0o077)
    if os.geteuid() != 0:
        raise RuntimeError('Execute como root.')
    run('systemctl', 'is-active', '--quiet', 'asterisk')
    if len(arguments) == 2 and arguments[0] == '--rollback':
        return rollback(arguments[1])
    if arguments not in ([], ['--check']):
        raise RuntimeError('Uso: install-sip-operators.py [--check | --rollback <diretorio>]')
    before = installed()
    bundle = download()
    print('Código idêntico ao GitHub: OK', flush=True)
    native_report(bundle)
    print('Permissão das unidades: ' + ('presente' if dropin_state() else 'será criada'))
    centers()
    if arguments == ['--check']:
        print('===== SOMENTE VERIFICAÇÃO: NADA FOI ALTERADO =====')
        return
    # native_report imported the new modules from a temporary folder.
    for name in list(sys.modules):
        if name in ('agent', 'provisioner') or name.startswith('universal_'):
            del sys.modules[name]
    sys.path.insert(0, str(ROOT))
    idle()
    backup = Path(tempfile.mkdtemp(prefix=PREFIX, dir='/root'))
    for name in FILES:
        shutil.copy2(ROOT / name, backup / name)
    print('Backup: ' + str(backup), flush=True)
    swap(bundle, before)
    print('ASTERISK, ROTAS SIP E CREDENCIAIS PRESERVADOS')
    print('Para voltar: python3 install-sip-operators.py --rollback ' + str(backup))
    print('As centrais pendentes são preparadas sozinhas, sem chamada em andamento. Confira com --check.')
    print('===== OPERADORAS SIP INSTALADAS =====')


if __name__ == '__main__':
    main(sys.argv[1:])
