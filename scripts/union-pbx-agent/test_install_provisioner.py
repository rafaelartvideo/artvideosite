"""Exercita o instalador unico em uma arvore falsa: publicacao completa, verificacao, falha e rollback."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

import release

HERE = Path(__file__).parent
OLD_AGENT = b'# versao anterior\n'
INCLUDE = '#include "musiconhold.d/uw-union.conf"'

SHIMS = {
    'asterisk': '#!/bin/sh\nexit 0\n',
    'systemd-run': '#!/bin/sh\nexit 0\n',
    'systemctl': '''#!/bin/sh
echo "$@" >> "$FAKE/systemctl.log"
case "$1" in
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

VERIFY = '''import os, sys
from pathlib import Path
fake = Path(os.environ['FAKE'])
if '--idle' in sys.argv:
    sys.exit(1 if os.environ.get('CALLS_ACTIVE') else 0)
installed = Path(sys.argv[2])
if os.environ.get('FAIL_AFTER_INSTALL') and Path(sys.argv[1]).parent == installed and (installed / 'release.json').exists():
    sys.exit(1)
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
        for name in (*release.MODULES, 'release.json', 'union-pbx-provisioner.service', 'union-pbx-agent@.service'):
            (self.stage / name).write_bytes((HERE / name).read_bytes().replace(b'\r\n', b'\n'))
        (self.stage / 'verify-agent-upgrade.py').write_text(VERIFY)
        source = (HERE / 'install-provisioner.sh').read_text().replace('\r\n', '\n')
        for prefix in ('/opt/', '/etc/', '/var/lib/', '/root/'):
            source = source.replace(prefix, str(self.fake) + prefix)
        source = source.replace('[[ $EUID -eq 0 ]]', 'true')
        (self.stage / 'install-provisioner.sh').write_text(source)
        for name, content in SHIMS.items():
            path = self.binary / name
            path.write_text(content)
            path.chmod(0o755)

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

    def test_failure_after_install_restores_the_previous_files(self):
        result = self.run_installer(FAIL_AFTER_INSTALL='1')
        self.assertNotEqual(result.returncode, 0)
        self.assert_untouched()
        self.assertRegex(self.log(), r'(?m)^start union-pbx-agent\.service')

    def test_active_calls_block_the_publication(self):
        result = self.run_installer(CALLS_ACTIVE='1')
        self.assertNotEqual(result.returncode, 0)
        self.assert_untouched()
        self.assertNotRegex(self.log(), r'(?m)^stop ')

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
