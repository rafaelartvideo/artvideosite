"""Exercita o instalador unico em uma arvore falsa: publicacao completa, verificacao, falha e rollback."""
import time
import sys
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

import release
import release_signing as signing
import updater
from test_updater import UPDATE_ID, Api, make_key

HERE = Path(__file__).parent
OLD_AGENT = b'# versao anterior\n'
INCLUDE = '#include "musiconhold.d/uw-union.conf"'

SHIMS = {
    'asterisk': '#!/bin/sh\nexit 0\n',
    'systemd-run': '#!/bin/sh\nexit 0\n',
    'systemctl': '''#!/bin/sh
echo "$@" >> "$FAKE/systemctl.log"
case "$1" in
daemon-reload) [ -z "$FAIL_RELOAD" ] || exit 1 ;;
list-units) echo 'union-pbx-agent.service loaded active running agente' ;;
is-active) case "$*" in *observer*) exit 3 ;; *) exit 0 ;; esac ;;
esac
exit 0
''',
    # Ignora dono e grupo: a arvore de teste nao tem root nem o grupo asterisk.
    'install': '''#!/bin/bash
args=()
while [[ $# -gt 0 ]]; do
  case "$1" in -o|-g) shift 2 ;; *) args+=("$1"); shift ;; esac
done
exec /usr/bin/install "${args[@]}"
''',
}

# Verificador falso: registra as chamadas e simula um arquivo gerenciado em formato antigo (queues.test).
VERIFY = '''import os, shutil, sys
from pathlib import Path
fake = Path(os.environ['FAKE'])
arguments = sys.argv[1:]
with open(fake / 'verify.log', 'a') as log:
    log.write(' '.join(arguments) + '\\n')
managed = fake / 'etc/asterisk/queues.test'
pending = managed.exists() and managed.read_text() == 'antigo'
value = lambda flag: Path(arguments[arguments.index(flag) + 1])
if '--idle' in arguments:
    sys.exit(1 if os.environ.get('CALLS_ACTIVE') else 0)
if '--reload-migrated' in arguments:
    sys.exit(0)
installed = Path(arguments[1])
if os.environ.get('FAIL_AFTER_INSTALL') and Path(arguments[0]).parent == installed and (installed / 'release.json').exists():
    sys.exit(1)
if os.environ.get('BLOCKED'):
    print('BLOQUEIO: Migration required for managed file: queues.test')
    if '--plan' in arguments:
        value('--plan').write_text('0')
    sys.exit(1)
if '--plan' in arguments:
    value('--plan').write_text('1' if pending else '0')
if '--strict' in arguments and pending:
    sys.exit(1)
if '--migrate' in arguments and pending:
    folder = value('--migrate')
    copy = folder / 'files' / managed.relative_to(managed.anchor)
    copy.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(managed, copy)
    with open(folder / 'INSTALLED', 'a') as record:
        record.write('R\\t' + str(managed) + '\\n')
    (folder / 'MIGRATED').write_text('legacy\\n')
    managed.write_text('atual')
'''


@unittest.skipUnless(os.name == 'posix', 'Instalador do Linux')
class InstallerTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.fake = Path(directory.name)
        self.stage, self.binary = self.fake / 'stage', self.fake / 'bin'
        self.target = self.fake / 'opt/union-pbx-agent'
        for folder in (self.stage, self.binary, self.target, self.fake / 'root', self.fake / 'var/lib/union-pbx-agent',
                       self.fake / 'var/lib/asterisk/sounds', self.fake / 'etc/asterisk', self.fake / 'etc/systemd/system',
                       self.fake / 'etc/union-pbx-agent/provisioner'):
            folder.mkdir(parents=True, exist_ok=True)
        (self.target / 'agent.py').write_bytes(OLD_AGENT)
        (self.fake / 'etc/asterisk/musiconhold.conf').write_text('[default]\nmode=files\n')
        (self.fake / 'etc/union-pbx-agent/provisioner/vps.json').write_text('{}')
        for name in (*release.MODULES, 'release.json', 'union-pbx-provisioner.service', 'union-pbx-agent@.service',
                     'union-pbx-updater.service', 'release-keys.json'):
            (self.stage / name).write_bytes((HERE / name).read_bytes().replace(b'\r\n', b'\n'))
        (self.stage / 'verify-agent-upgrade.py').write_text(VERIFY)
        self.redirect(self.stage, (HERE / 'install-provisioner.sh').read_text())
        for name, content in SHIMS.items():
            path = self.binary / name
            path.write_text(content)
            path.chmod(0o755)

    def redirect(self, stage, source):
        """Aponta o instalador para a arvore falsa."""
        source = source.replace('\r\n', '\n')
        for prefix in ('/opt/', '/etc/', '/var/lib/', '/root/'):
            source = source.replace(prefix, str(self.fake) + prefix)
        (stage / 'install-provisioner.sh').write_text(source.replace('[[ $EUID -eq 0 ]]', 'true'))

    def run_installer(self, *arguments, **env):
        environment = {**os.environ, 'PATH': str(self.binary) + os.pathsep + os.environ['PATH'], 'FAKE': str(self.fake),
                       'PYTHONDONTWRITEBYTECODE': '1', **env}
        return subprocess.run(['bash', str(self.stage / 'install-provisioner.sh'), str(self.stage), *arguments],
                              env=environment, capture_output=True, text=True, timeout=120)

    def assert_untouched(self):
        self.assertEqual((self.target / 'agent.py').read_bytes(), OLD_AGENT)
        self.assertEqual(sorted(path.name for path in self.target.iterdir()), ['agent.py'])
        self.assertNotIn(INCLUDE, (self.fake / 'etc/asterisk/musiconhold.conf').read_text())
        self.assertFalse((self.fake / 'etc/systemd/system/union-pbx-agent@.service.d/91-union-audio.conf').exists())

    def log(self):
        path = self.fake / 'systemctl.log'
        return path.read_text() if path.exists() else ''

    def test_check_lists_changes_and_alters_nothing(self):
        result = self.run_installer('--check')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn('agent.py', result.stdout)
        self.assertNotRegex(self.log(), r'(?m)^(stop|start|restart|enable) ')
        self.assert_untouched()

    def test_publishes_every_module_and_can_be_rolled_back(self):
        result = self.run_installer()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(release.installed_report(self.target)['drift'], [])
        self.assertEqual(release.installed_report(self.target)['version'],
                         json.loads((HERE / 'release.json').read_text())['version'])
        self.assertTrue((self.fake / 'etc/systemd/system/union-pbx-updater.service').is_file())
        self.assertTrue((self.fake / 'etc/union-pbx-agent/release-keys.json').is_file())
        for state in ('backing_up', 'installing', 'validating'):
            self.assertIn('UNION-STATE:' + state, result.stdout)
        for folder in ('union-pbx-agent.service.d', 'union-pbx-agent@.service.d'):
            self.assertIn('ReadWritePaths', (self.fake / 'etc/systemd/system' / folder / '91-union-audio.conf').read_text())
        self.assertEqual((self.fake / 'etc/asterisk/musiconhold.conf').read_text().splitlines().count(INCLUDE), 1)
        self.assertRegex(self.log(), r'(?m)^stop union-pbx-agent\.service')
        self.assertRegex(self.log(), r'(?m)^start union-pbx-agent\.service')

        again = self.run_installer()
        self.assertEqual(again.returncode, 0, again.stdout + again.stderr)
        self.assertNotIn('instalado: ', again.stdout)

        # Publicacoes no mesmo segundo compartilham a pasta de backup; o registro cobre as duas.
        undone = self.run_installer('--rollback')
        self.assertEqual(undone.returncode, 0, undone.stdout + undone.stderr)
        self.assert_untouched()

    def managed(self):
        path = self.fake / 'etc/asterisk/queues.test'
        if not path.exists():
            path.write_text('antigo')
        return path

    def verify_log(self):
        return (self.fake / 'verify.log').read_text()

    def test_check_reports_pending_migration_without_applying_it(self):
        managed = self.managed()
        result = self.run_installer('--check')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(managed.read_text(), 'antigo')
        self.assertNotIn('--migrate', self.verify_log())
        self.assertIn('reiniciados juntos', result.stdout)
        self.assert_untouched()

    def test_blocked_profile_still_reports_everything_and_alters_nothing(self):
        result = self.run_installer('--check', BLOCKED='1')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('BLOQUEIO', result.stdout)
        self.assertIn('agent.py', result.stdout)
        self.assert_untouched()
        refused = self.run_installer(BLOCKED='1')
        self.assertNotEqual(refused.returncode, 0)
        self.assert_untouched()
        self.assertNotRegex(self.log(), r'(?m)^(stop|start) ')

    def test_migration_runs_with_agents_stopped_and_rollback_restores_the_old_file(self):
        managed = self.managed()
        result = self.run_installer()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(managed.read_text(), 'atual')
        self.assertIn('Migrando arquivos', result.stdout)
        undone = self.run_installer('--rollback')
        self.assertEqual(undone.returncode, 0, undone.stdout + undone.stderr)
        self.assertEqual(managed.read_text(), 'antigo')
        self.assertIn('--reload-migrated', self.verify_log())
        self.assert_untouched()

    def test_migration_alone_opens_the_coordinated_window(self):
        self.assertEqual(self.run_installer().returncode, 0)
        managed = self.managed()
        (self.fake / 'systemctl.log').unlink()
        result = self.run_installer()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(managed.read_text(), 'atual')
        self.assertRegex(self.log(), r'(?m)^stop union-pbx-agent\.service')

    def test_failure_after_migration_restores_and_reloads(self):
        managed = self.managed()
        result = self.run_installer(FAIL_AFTER_INSTALL='1')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(managed.read_text(), 'antigo')
        self.assertIn('--reload-migrated', self.verify_log())
        self.assert_untouched()

    def test_failure_after_install_restores_the_previous_files(self):
        result = self.run_installer(FAIL_AFTER_INSTALL='1')
        self.assertNotEqual(result.returncode, 0)
        self.assert_untouched()
        self.assertRegex(self.log(), r'(?m)^start union-pbx-agent\.service')

    def test_active_calls_block_the_publication(self):
        result = self.run_installer(CALLS_ACTIVE='1')
        # Codigo proprio: o atualizador sabe que deve tentar de novo, e nao que a versao falhou.
        self.assertEqual(result.returncode, 75)
        self.assert_untouched()
        self.assertNotRegex(self.log(), r'(?m)^stop ')

    def test_updater_rollback_only_undoes_what_that_package_wrote(self):
        self.assertEqual(self.run_installer().returncode, 0)
        previous = release.installed_report(self.target)
        # Pacote cuja instalacao foi interrompida antes de gravar arquivos: nada e desfeito.
        interrupted = self.fake / 'root/union-provisioner-install-99999999-999999'
        interrupted.mkdir()
        (interrupted / 'STAGE').write_text(str(self.stage) + '\n')
        (interrupted / 'ACTIVE').write_text('union-pbx-agent.service\n')
        for folder in (self.fake / 'root').glob('union-provisioner-install-*'):
            if folder != interrupted:
                (folder / 'STAGE').write_text('/outro/pacote\n')
        (self.fake / 'systemctl.log').unlink()
        result = self.run_installer('--rollback', UNION_SCOPED_ROLLBACK='1')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn('Nada para restaurar', result.stdout)
        self.assertEqual(release.installed_report(self.target), previous)
        self.assertRegex(self.log(), r'(?m)^start union-pbx-agent\.service')
        self.assertNotRegex(self.log(), r'(?m)^stop ')

    def test_updater_rollback_restores_its_own_publication(self):
        self.assertEqual(self.run_installer().returncode, 0)
        result = self.run_installer('--rollback', UNION_SCOPED_ROLLBACK='1')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assert_untouched()

    def test_failed_rollback_restarts_what_it_stopped(self):
        self.assertEqual(self.run_installer().returncode, 0)
        (self.fake / 'systemctl.log').unlink()
        result = self.run_installer('--rollback', FAIL_RELOAD='1')
        self.assertNotEqual(result.returncode, 0)
        self.assertRegex(self.log(), r'(?ms)^stop union-pbx-agent\.service.*^start union-pbx-agent\.service')

    def test_rollback_keeps_the_current_key_list(self):
        keys = self.fake / 'etc/union-pbx-agent/release-keys.json'
        keys.write_text('{"keys":[],"revoked":["antiga"]}\n')
        self.assertEqual(self.run_installer().returncode, 0)
        published = keys.read_bytes()
        self.assertEqual(self.run_installer('--rollback').returncode, 0)
        self.assertEqual(keys.read_bytes(), published)

    def test_updater_unit_can_write_backups_and_recovers_when_killed(self):
        unit = (HERE / 'union-pbx-updater.service').read_text()
        self.assertNotRegex(unit, r'(?m)^Protect(Home|System)=')
        self.assertRegex(unit, r'(?m)^Restart=on-failure')

    @unittest.skipUnless(shutil.which('openssl'), 'openssl indisponivel')
    def test_next_signed_release_updates_and_reverts_through_the_updater(self):
        # Instalacao manual da versao atual, como a ultima que a VPS recebe pelo PowerShell.
        self.assertEqual(self.run_installer().returncode, 0)
        current = release.installed_report(self.target)['version']

        # A proxima versao: o mesmo codigo do repositorio com o numero seguinte, assinado por uma chave de teste.
        following = '.'.join(current.split('.')[:2] + [str(int(current.split('.')[2]) + 1)])
        source = self.fake / 'proxima'
        source.mkdir()
        for name in signing.package_names(HERE):
            (source / name).write_bytes((HERE / name).read_bytes().replace(b'\r\n', b'\n'))
        module = source / 'release.py'
        module.write_text(module.read_text().replace("VERSION = '" + current + "'", "VERSION = '" + following + "'"))
        subprocess.run([sys.executable, '-B', str(module), 'write'], check=True, capture_output=True)
        key, public = make_key(self.fake, 'teste')
        keys = self.fake / 'chaves.json'
        keys.write_text(json.dumps({'keys': [{'id': 'k1', 'public_key': public}], 'revoked': []}))
        package, files = signing.build_package(source)
        manifest = signing.build_manifest(package, files, version=following, sequence=7, commit='abc', key_id='k1')

        api = Api()
        worker = updater.Updater(api, state=self.fake / 'var/lib/union-pbx-updater', inbox=self.fake / 'inbox', keys=keys,
                                 target=self.target, origin=Api.url, download=lambda url, origin: package,
                                 idle=lambda: True, sleep=lambda seconds: None)
        worker.state.mkdir(parents=True, exist_ok=True)
        worker.environment.update({'PATH': str(self.binary) + os.pathsep + os.environ['PATH'], 'FAKE': str(self.fake),
                                   'PYTHONDONTWRITEBYTECODE': '1'})

        def installer(stage, mode, on_state):
            self.redirect(Path(stage), (source / 'install-provisioner.sh').read_text())
            (Path(stage) / 'verify-agent-upgrade.py').write_text(VERIFY)
            return worker._run_installer(stage, mode, on_state)

        worker.installer = installer
        time.sleep(1.1)  # cada publicacao tem a sua pasta de backup (nome por segundo)
        request = {'id': UPDATE_ID, 'action': 'install', 'manifest': manifest.decode(), 'signature': signing.sign(manifest, key),
                   'url': 'x'}
        updater.write_json(worker.inbox / 'request.json', request)
        self.assertEqual(worker.run(), 0, updater.read_json(worker.inbox / 'status.json'))
        self.assertEqual(release.installed_report(self.target), {**release.installed_report(source), 'drift': []})
        self.assertEqual(release.installed_report(self.target)['version'], following)
        self.assertEqual(api.states, ['downloading', 'verifying', 'checking', 'backing_up', 'installing', 'validating'])

        updater.write_json(worker.inbox / 'request.json', {'id': UPDATE_ID, 'action': 'rollback'})
        self.assertEqual(worker.run(), 0, updater.read_json(worker.inbox / 'status.json'))
        self.assertEqual(release.installed_report(self.target)['version'], current)
        self.assertEqual(release.installed_report(self.target)['drift'], [])
        self.assertEqual(api.states[-1], 'rolled_back')

    def test_package_that_diverges_from_the_manifest_is_refused(self):
        (self.stage / 'call_flows.py').write_text('# adulterado\n')
        result = self.run_installer()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('release.json', result.stderr)
        self.assert_untouched()

    def test_rollback_is_refused_while_catalog_music_is_in_use(self):
        self.assertEqual(self.run_installer().returncode, 0)
        (self.fake / 'var/lib/union-pbx-agent/queue-music.json').write_text('{"q":"uwmoh-x"}')
        result = self.run_installer('--rollback')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(release.installed_report(self.target)['drift'], [])


if __name__ == '__main__':
    unittest.main()
