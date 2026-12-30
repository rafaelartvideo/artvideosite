#!/usr/bin/env python3
"""Versao oficial unica do codigo do PABX na VPS.

`release.json` lista TODOS os modulos instalados em /opt/union-pbx-agent com o SHA-256 de cada um
(finais de linha LF). O instalador publica o conjunto inteiro, o provisionador informa o que esta de
fato instalado e o CRM compara com este manifesto. O codigo e compartilhado por todas as empresas:
nao existe atualizacao por empresa.

  python3 release.py write              regrava release.json (obrigatorio ao alterar um modulo)
  python3 release.py check [diretorio]  mostra divergencias em relacao ao release.json do diretorio
"""
import hashlib
import json
from pathlib import Path
import sys

VERSION = '2.2.0'
MODULES = (
    'agent.py', 'audio_catalog.py', 'audio_store.py', 'call_flows.py', 'call_history.py', 'call_mode_runtime.py', 'call_modes.py',
    'configure_queue_reception.py', 'extension_presence.py', 'flow_runtime.py', 'inbound_router.py', 'isolation_audit.py',
    'legacy_trunks.py', 'local_queue_reload.py', 'managed_migrations.py', 'manager_bootstrap.py', 'outbound_capacity.py', 'outbound_router.py',
    'process_lock.py', 'provisioner.py', 'publish_queue_periodic_previews.py', 'queue_availability.py', 'reconcile.py',
    'recording_agi.py', 'recording_runtime.py', 'recording_upload.py', 'recordings.py', 'release.py', 'release_signing.py', 'sip_accounts_v2.py',
    'sip_trunk_runtime.py', 'sip_trunks.py', 'standard_reception.py', 'tenant_profile.py', 'universal_capacity.py',
    'universal_capacity_agi.py', 'universal_observer.py', 'universal_observer_service.py', 'universal_runtime_adapter.py',
    'universal_telephony.py', 'universal_telephony_runtime.py', 'updater.py',
)


def file_digest(path):
    return hashlib.sha256(Path(path).read_bytes().replace(b'\r\n', b'\n')).hexdigest()


def files(folder):
    folder = Path(folder)
    return {name: file_digest(folder / name) for name in MODULES if (folder / name).is_file()}


def combined(entries):
    return hashlib.sha256(''.join(name + ' ' + entries[name] + '\n' for name in sorted(entries)).encode()).hexdigest()


def manifest(folder):
    entries = files(folder)
    return {'version': VERSION, 'digest': combined(entries), 'files': entries}


def installed_report(folder):
    """{version, digest, drift}: digest do que esta no disco; drift = arquivos fora do manifesto instalado."""
    folder = Path(folder)
    actual = files(folder)
    try:
        declared = json.loads((folder / 'release.json').read_text())
        expected = declared['files']
        version = str(declared['version'])
    except (OSError, ValueError, KeyError, TypeError):
        # Instalacao anterior ao manifesto: sem versao declarada.
        return {'version': '0.0.0', 'digest': combined(actual), 'drift': []}
    drift = sorted(name for name in set(expected) | set(actual) if expected.get(name) != actual.get(name))
    return {'version': version, 'digest': combined(actual), 'drift': drift}


def main(argv):
    here = Path(__file__).resolve().parent
    if argv[:1] == ['write']:
        content = json.dumps(manifest(here), indent=2, sort_keys=True) + '\n'
        (here / 'release.json').write_text(content, newline='\n')
        print('release.json atualizado')
        return 0
    if argv[:1] == ['check']:
        report = installed_report(argv[1] if len(argv) > 1 else here)
        print(json.dumps(report))
        return 1 if report['drift'] or report['version'] == '0.0.0' else 0
    print(__doc__)
    return 2


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
