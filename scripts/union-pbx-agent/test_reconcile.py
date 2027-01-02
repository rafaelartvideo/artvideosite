"""Reconciliacao periodica: so formato conhecido e corrigido; o resto e preservado e informado."""
from contextlib import contextmanager
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import uuid

import reconcile

ORG = '00000000-0000-4000-8000-0000000000a1'


class FakeAgent:
    class Busy(Exception):
        pass

    class OperationLockBusy(Exception):
        pass

    def __init__(self, calls=False):
        self.calls, self.locked = calls, 0

    @contextmanager
    def operation_lock(self):
        self.locked += 1
        yield

    def assert_no_calls(self):
        if self.calls:
            raise self.Busy('chamadas')


class FakeManaged:
    def __init__(self, files, problems=(), pending=()):
        self.report = {'files': files, 'problems': list(problems), 'pending': list(pending), 'diffs': [['x', ['segredo']]]}
        self.applied = []

    def inspect(self, agent, profile):
        return self.report

    def apply(self, agent, profile, backup):
        self.applied.append((profile, backup))
        return self.report

    def describe(self, error):
        return type(error).__name__


KNOWN = {'name': 'q.conf', 'migrations': [['toque-sem-pausa', '2026-12-03', 'efeito']]}


class ReconcileTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.backup = self.root / 'backups' / 'reconcile-1700000000'

    def run_profile(self, managed, agent=None):
        return reconcile.reconcile_profile(agent or FakeAgent(), managed, ORG, self.backup)

    def test_known_format_is_repaired_with_backup(self):
        managed = FakeManaged([['q.conf', 'sera migrado'], ['p.conf', 'ok']], pending=[KNOWN])
        result = self.run_profile(managed)
        self.assertEqual((result['status'], result['repaired']), ('repaired', ['toque-sem-pausa']))
        self.assertEqual(result['items'], [{'file': 'q.conf', 'class': 'known_format'}])
        self.assertEqual(managed.applied, [(ORG, self.backup)])

    def test_unknown_change_and_missing_file_are_preserved(self):
        managed = FakeManaged([['q.conf', 'sera migrado'], ['d.conf', 'DIFERENCA DESCONHECIDA'], ['s.conf', 'AUSENTE']],
                              problems=['Migration required for managed file: d.conf', 'Troncos SIP - RuntimeError'],
                              pending=[KNOWN])
        result = self.run_profile(managed)
        self.assertEqual(result['status'], 'attention')
        self.assertEqual([item['class'] for item in result['items']],
                         ['known_format', 'unknown_change', 'missing', 'runtime'])
        self.assertEqual(managed.applied, [], 'nenhum arquivo da central e regravado quando ha algo desconhecido')
        self.assertNotIn('segredo', json.dumps(result))

    def test_active_calls_postpone_and_healthy_profile_is_untouched(self):
        managed = FakeManaged([['q.conf', 'sera migrado']], pending=[KNOWN])
        self.assertEqual(self.run_profile(managed, FakeAgent(calls=True))['status'], 'waiting')
        self.assertEqual(managed.applied, [])
        healthy = self.run_profile(FakeManaged([['q.conf', 'ok']]))
        self.assertEqual(healthy, {'profile': ORG, 'status': 'ok', 'items': [], 'repaired': []})
        self.assertFalse(self.backup.exists())

    def test_every_installed_profile_is_checked_and_repairs_are_recorded(self):
        config, state = self.root / 'etc', self.root / 'state'
        for folder in (config / 'tenants' / ORG, config / 'tenants' / 'invalido', state):
            folder.mkdir(parents=True)
        for path in (config / 'agent.json', config / 'tenants' / ORG / 'agent.json', config / 'tenants' / 'invalido' / 'agent.json'):
            path.write_text('{}')
        self.assertEqual(reconcile.profiles(config), ['legacy', ORG])

        def child(profile, *extra):
            if profile == 'legacy':
                raise RuntimeError('falhou')
            return {'profile': profile, 'status': 'repaired', 'items': [], 'repaired': ['r']}

        report = reconcile.run_all(state, config, child, now=1700000000)
        self.assertEqual([item['status'] for item in report['profiles']], ['attention', 'repaired'])
        history = json.loads((state / 'reconcile-history.json').read_text())
        self.assertEqual(history, [{'at': 1700000000, 'profile': ORG, 'rules': ['r'], 'backup': 'reconcile-1700000000'}])

    def test_a_repair_can_be_undone(self):
        target = self.root / 'live.conf'
        target.write_text('novo')
        copy = self.backup / 'files' / target.relative_to(target.anchor)
        copy.parent.mkdir(parents=True)
        copy.write_text('original')
        (self.backup / 'INSTALLED').write_text('R\t' + str(target) + '\n')
        (self.backup / 'MIGRATED').write_text(ORG + '\n')
        reloaded = []
        with patch.object(reconcile.os, 'chown', create=True):
            self.assertEqual(reconcile.restore(self.backup.name, self.root, reloaded.append), 1)
        self.assertEqual((target.read_text(), reloaded), ('original', [ORG]))
        for invalid in ('../x', 'reconcile-1', 'reconcile-1700000001'):
            with self.assertRaises(ValueError):
                reconcile.restore(invalid, self.root, reloaded.append)


if __name__ == '__main__':
    unittest.main()
