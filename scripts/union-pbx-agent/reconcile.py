#!/usr/bin/env python3
"""Reconciliacao periodica dos arquivos gerenciados de cada central.

Classifica cada divergencia e corrige sozinha apenas o que e comprovadamente um formato antigo do proprio
gerador (managed_migrations: a transformacao reproduz o arquivo do disco byte a byte). Alteracao desconhecida,
arquivo ausente ou problema de execucao sao preservados e informados. Nada e regravado com chamadas ativas.

  reconcile.py --report <arquivo>   confere todas as centrais e corrige o que for seguro
  reconcile.py --restore <pasta>    desfaz uma correcao (nome da pasta reconcile-* em backups)
"""
import argparse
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

CONFIG = Path('/etc/union-pbx-agent')
STATE = Path('/var/lib/union-pbx-agent')
MAX_ITEMS = 12
MAX_HISTORY = 50
_BACKUP = re.compile(r'^reconcile-\d{10}$')
_FILE_PROBLEM = 'Migration required for managed file: '
_CLASSES = {'sera migrado': 'known_format', 'AUSENTE': 'missing', 'DIFERENCA DESCONHECIDA': 'unknown_change'}


def profiles(config=CONFIG):
    """Centrais instaladas: a principal (legacy) e uma por empresa."""
    result = []
    legacy = config / 'agent.json'
    if legacy.is_file() and not legacy.is_symlink():
        result.append('legacy')
    for path in sorted((config / 'tenants').glob('*/agent.json')):
        name = path.parent.name
        try:
            valid = str(uuid.UUID(name)) == name and not path.is_symlink() and not path.parent.is_symlink()
        except ValueError:
            valid = False
        if valid:
            result.append(name)
    return result


def classify(report):
    """Resumo publico de um relatorio de inspecao: sem conteudo de arquivo nem segredo."""
    items = [{'file': name, 'class': _CLASSES[status]} for name, status in report['files'] if status in _CLASSES]
    items += [{'file': None, 'class': 'runtime', 'detail': problem[:160]}
              for problem in report['problems'] if not problem.startswith(_FILE_PROBLEM)]
    return items[:MAX_ITEMS]


def locked(agent, action):
    for _ in range(20):
        try:
            with agent.operation_lock():
                return action()
        except agent.OperationLockBusy:
            time.sleep(0.5)
    raise RuntimeError('Outra operacao PABX esta em andamento.')


def reconcile_profile(agent, managed, profile, backup):
    """Uma central: inspeciona e, se so houver formatos conhecidos, regrava com copia de seguranca."""
    def action():
        report = managed.inspect(agent, profile)
        items = classify(report)
        if report['problems']:
            return {'profile': profile, 'status': 'attention', 'items': items, 'repaired': []}
        if not report['pending']:
            return {'profile': profile, 'status': 'ok', 'items': [], 'repaired': []}
        try:
            agent.assert_no_calls()
        except agent.Busy:
            return {'profile': profile, 'status': 'waiting', 'items': items, 'repaired': []}
        backup.mkdir(mode=0o700, parents=True, exist_ok=True)
        applied = managed.apply(agent, profile, backup)
        return {'profile': profile, 'status': 'repaired', 'items': items,
                'repaired': sorted({rule[0] for item in applied['pending'] for rule in item['migrations']})[:MAX_ITEMS]}
    try:
        return locked(agent, action)
    except Exception as error:
        return {'profile': profile, 'status': 'attention', 'repaired': [],
                'items': [{'file': None, 'class': 'runtime', 'detail': managed.describe(error)[:160]}]}


def _load(profile):
    sys.path.insert(0, str(Path(__file__).parent))
    import agent
    import managed_migrations
    return agent, managed_migrations


def _child(profile, *extra):
    with tempfile.TemporaryDirectory() as folder:
        target = Path(folder) / 'result.json'
        subprocess.run([sys.executable, '-B', str(Path(__file__)), '--profile', profile, '--report', str(target), *extra],
                       check=True, timeout=240)
        return json.loads(target.read_text())


def run_all(state=STATE, config=CONFIG, child=_child, now=None):
    """Um processo por central (o agente nao troca de perfil no mesmo processo)."""
    stamp = int(now or time.time())
    backup = state / 'backups' / ('reconcile-' + str(stamp))
    results = []
    for profile in profiles(config):
        try:
            results.append(child(profile, '--backup', str(backup)))
        except Exception as error:
            results.append({'profile': profile, 'status': 'attention', 'repaired': [],
                            'items': [{'file': None, 'class': 'runtime', 'detail': type(error).__name__}]})
    repaired = [{'at': stamp, 'profile': item['profile'], 'rules': item['repaired'], 'backup': backup.name}
                for item in results if item['status'] == 'repaired']
    if repaired:
        history = state / 'reconcile-history.json'
        try:
            entries = json.loads(history.read_text())
        except (OSError, ValueError):
            entries = []
        history.write_text(json.dumps((entries + repaired)[-MAX_HISTORY:]))
        os.chmod(history, 0o600)
    return {'checked_at': stamp, 'profiles': results}


def restore(name, state=STATE, reload=None):
    """Devolve os arquivos originais de uma correcao e faz o Asterisk relelos."""
    if not _BACKUP.match(name):
        raise ValueError('Informe o nome de uma pasta reconcile-* de backups.')
    folder = state / 'backups' / name
    record = folder / 'INSTALLED'
    if not record.is_file() or folder.is_symlink():
        raise ValueError('Copia de seguranca inexistente.')
    paths = [Path(line.split('\t', 1)[1]) for line in record.read_text().splitlines() if line.startswith('R\t')]
    for path in paths:
        source = folder / 'files' / path.relative_to(path.anchor)
        info = source.stat()
        shutil.copy2(source, path)
        if hasattr(os, 'chown'):
            os.chown(path, info.st_uid, info.st_gid)
    marker = folder / 'MIGRATED'
    for profile in (marker.read_text().split() if marker.is_file() else []):
        (reload or (lambda item: _child(item, '--reload')))(profile)
    return len(paths)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--report', type=Path)
    parser.add_argument('--profile')
    parser.add_argument('--backup', type=Path)
    parser.add_argument('--reload', action='store_true')
    parser.add_argument('--restore')
    args = parser.parse_args(argv)
    if args.restore:
        print('Arquivos restaurados: ' + str(restore(args.restore)))
        return
    if not args.report:
        parser.error('informe --report ou --restore')
    if args.profile:
        agent, managed = _load(args.profile)
        if args.reload:
            locked(agent, lambda: managed.reload_restored(agent, args.profile))
            result = {'profile': args.profile}
        else:
            result = reconcile_profile(agent, managed, args.profile, args.backup)
    else:
        result = run_all()
    args.report.write_text(json.dumps(result))
    os.chmod(args.report, 0o600)


if __name__ == '__main__':
    main()
