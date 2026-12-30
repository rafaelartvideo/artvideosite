"""Migracoes dos arquivos gerenciados.

Os textos "antigos" abaixo sao a saida dos geradores daquelas datas (git), nao uma reconstrucao.
"""
from contextlib import ExitStack, nullcontext
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import uuid

import managed_migrations as managed
from test_agent_profiles import fresh_agent

ORG = '00000000-0000-4000-8000-000000000001'
QUEUE_ID = str(uuid.UUID(int=1))
NAME = 'uwq-00000000000000000000000000000001'
QUEUE_HEAD = '; Filas internas gerenciadas pela Union. Nao modificar manualmente.\n\n[' + NAME + ']\nstrategy=ringall\n'
QUEUE_TAIL = ('autofill=yes\njoinempty=yes\nleavewhenempty=no\nringinuse=no\nwrapuptime=5\nautopause=no\n'
              'musicclass=default\n')
MEMBER = 'member => PJSIP/union-301,0,Ramal 301\n'
ROUTES_HEAD = '; Testes internos das filas; a linha FVX nao e encaminhada aqui.\n[union-pbx-queue-tests]\n'
ANNOUNCE = 'periodic-announce=union/x/p\nperiodic-announce-frequency=30\n'


def queues(timeout, extra=''):
    return (QUEUE_HEAD + 'timeout=' + str(timeout) + '\ntimeoutpriority=app\nretry=1\n' + QUEUE_TAIL + extra + MEMBER).encode()


PAUSED_QUEUES = (QUEUE_HEAD + 'timeout=20\nretry=5\n' + QUEUE_TAIL + MEMBER).encode()

# Instalacao principal, gerada em 04/11: atende na hora e usa o formato de toque com pausa.
ORIGINAL_ROUTES = (ROUTES_HEAD + 'exten => 850,1,Answer()\n same => n,Queue(' + NAME + ',,,,120)\n same => n,Hangup()\n').encode()
ORIGINAL_UNLIMITED = ORIGINAL_ROUTES.replace(b',,,,120)', b',,,,0)')
RINGING_ROUTES = (ROUTES_HEAD + 'exten => 850,1,NoOp(Aguardando atendimento)\n same => n,Queue(' + NAME
                  + ',r,,,120)\n same => n,Hangup()\n').encode()

# Fila com recepcao gerada em 04/12, antes da marca de historico (o caso do erro 403).
RECEPTION = {'interval': 30, 'periodic_sequence': ['union/x/p'], 'timeout': 'union/x/t', 'timeout_action': 'hangup'}
RECEPTION_OLD_ROUTES = (ROUTES_HEAD + 'exten => 850,1,NoOp(Aguardando atendimento)\n same => n,Answer()\n same => n,Queue('
                        + NAME + ',,,,)\n same => n,GotoIf($["${QUEUESTATUS}"="TIMEOUT"]?queue_timeout)\n same => n,Hangup()\n'
                        ' same => n(queue_timeout),Playback(union/x/t)\n same => n,Hangup()\n').encode()


class Fixture(unittest.TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        self.root = Path(self.stack.enter_context(tempfile.TemporaryDirectory()))
        self.agent = fresh_agent()
        for name, value in (('CONFIG_DIR', self.root / 'etc'), ('AGENT_CONFIG', self.root / 'etc' / 'agent.json'),
                            ('STATE_DIR', self.root / 'state'), ('QUEUE_STATE_DIR', self.root / 'state' / 'queues'),
                            ('MASTER_FILE', self.root / 'union-managed.conf'),
                            ('DIALPLAN_MANAGED', self.root / 'union-internal-managed.conf'),
                            ('QUEUE_FILE', self.root / 'union-managed-queues.conf'),
                            ('QUEUE_TEST_FILE', self.root / 'union-queue-tests.conf'),
                            ('LOCAL_MANAGER_CONFIG', self.root / 'absent.json'),
                            ('TENANT_CONFIG_ROOT', self.root / 'tenants')):
            self.patch(name, value)
        self.patch('operation_lock', lambda: nullcontext())
        self.patch('assert_no_calls', lambda: None)
        self.patch('asterisk', lambda command: 'Dialplan reloaded.')
        self.patch('guarded_reload', lambda command: 'Dialplan reloaded.')
        self.patch('verify_queue_members', lambda job, output: None)
        (self.root / 'etc').mkdir()
        self.agent.AGENT_CONFIG.write_text(json.dumps({'organization_id': ORG}))
        (self.root / 'state' / 'queues').mkdir(parents=True)
        (self.root / 'state' / 'extensions').mkdir()
        self.reloads = []
        self.patch('_check_queue_reload', lambda names, numbers, fvx, changed_queue=None: self.reloads.append(changed_queue['id']))
        self.backup = self.root / 'backup'
        self.backup.mkdir()

    def patch(self, name, value):
        self.stack.enter_context(patch.object(self.agent, name, value))

    def queue(self, wait=120, reception=None):
        (self.root / 'state' / 'queues' / (QUEUE_ID + '.json')).write_text(json.dumps({
            'id': QUEUE_ID, 'organization_id': ORG, 'name': 'Atendimento', 'test_extension': 850, 'strategy': 'ringall',
            'ring_seconds': 20, 'max_wait_seconds': wait, 'enabled': True, 'updated_at': '2026-11-04T13:00:00Z',
            'members': [{'organization_id': ORG, 'number': 301, 'endpoint_name': 'union-301', 'position': 1,
                         'desired_enabled': True, 'provisioning_status': 'manual'}]}))
        self.patch('queue_reception', lambda state: reception)

    def install(self, queue_bytes, route_bytes):
        self.agent.MASTER_FILE.write_bytes(self.agent.render_master())
        self.agent.QUEUE_FILE.write_bytes(queue_bytes)
        self.agent.QUEUE_TEST_FILE.write_bytes(route_bytes)
        # A discagem interna so inclui as filas quando o arquivo delas ja existe.
        self.agent.DIALPLAN_MANAGED.write_bytes(self.agent.render_internal_routes()[0])

    def current(self):
        rendered = self.agent.render_queue_configs()
        return rendered[0], rendered[1]

    def disk(self):
        return self.agent.QUEUE_FILE.read_bytes(), self.agent.QUEUE_TEST_FILE.read_bytes()

    def identifiers(self, report):
        return {item['name']: [entry[0] for entry in item['migrations']] for item in report['pending']}


class CurrentFormatTests(Fixture):
    def test_formato_atual_esta_congelado(self):
        """Falhou aqui? O gerador mudou: registre a transformacao inversa em managed_migrations.py antes."""
        self.queue(120)
        self.assertEqual(self.current(), (queues(120), RINGING_ROUTES))
        self.queue(0, RECEPTION)
        self.assertEqual(self.current(), (
            queues(0, ANNOUNCE),
            RECEPTION_OLD_ROUTES.replace(b' same => n,Answer()\n', b' same => n,Set(CDR(userfield)=uw:queue)\n same => n,Answer()\n')))


class HistoricalFormatTests(Fixture):
    def check(self, wait, reception, old, expected):
        self.queue(wait, reception)
        self.install(*old)
        current = self.current()
        report = managed.inspect(self.agent, 'legacy')
        self.assertEqual(report['problems'], [])
        self.assertEqual(self.identifiers(report), expected)
        self.assertEqual(self.disk(), old, 'a verificacao nao pode alterar arquivos')
        managed.apply(self.agent, 'legacy', self.backup)
        self.assertEqual(self.disk(), current)
        again = managed.inspect(self.agent, 'legacy')
        self.assertEqual((again['pending'], again['problems']), ([], []))

    def test_instalacao_principal_de_04_11(self):
        self.check(120, None, (PAUSED_QUEUES, ORIGINAL_ROUTES), {
            'union-managed-queues.conf': ['toque-sem-pausa'],
            'union-queue-tests.conf': ['quem-liga-ouve-chamando']})
        self.assertEqual(self.reloads, [QUEUE_ID])

    def test_instalacao_de_04_11_sem_limite_de_espera(self):
        self.check(0, None, (PAUSED_QUEUES, ORIGINAL_UNLIMITED), {
            'union-managed-queues.conf': ['toque-sem-pausa'],
            'union-queue-tests.conf': ['espera-sem-limite-escrita-como-zero', 'quem-liga-ouve-chamando']})

    def test_fila_de_27_11_muda_somente_o_arquivo_de_filas(self):
        self.check(120, None, (PAUSED_QUEUES, RINGING_ROUTES), {'union-managed-queues.conf': ['toque-sem-pausa']})

    def test_recepcao_sem_marca_de_historico(self):
        self.check(0, RECEPTION, (queues(20, ANNOUNCE), RECEPTION_OLD_ROUTES), {
            'union-managed-queues.conf': ['toque-continuo-em-espera-sem-limite'],
            'union-queue-tests.conf': ['fila-no-historico']})

    def test_somente_a_marca_nao_recarrega_fila(self):
        commands = []
        self.patch('guarded_reload', lambda command: commands.append(command) or 'Dialplan reloaded.')
        self.check(0, RECEPTION, (queues(0, ANNOUNCE), RECEPTION_OLD_ROUTES), {'union-queue-tests.conf': ['fila-no-historico']})
        self.assertEqual((commands, self.reloads), (['dialplan reload'], []))

    def test_decoracao_configurada_e_ainda_nao_aplicada(self):
        class Recording:
            def decorate(self, api, raw, *args):
                return raw + b'; gravacao\n' if b'[union-pbx-queue-tests]' in raw else raw
        self.queue(120)
        self.install(queues(120), RINGING_ROUTES)
        self.patch('recording_support', lambda: Recording())
        report = managed.inspect(self.agent, 'legacy')
        self.assertEqual(report['problems'], [])
        self.assertEqual(report['pending'][0]['added'], ['gravacao'])


class SafetyTests(Fixture):
    def test_edicao_manual_bloqueia_mostra_diferenca_e_nada_muda(self):
        self.queue(120)
        edited = (PAUSED_QUEUES.replace(b'wrapuptime=5', b'wrapuptime=15'), ORIGINAL_ROUTES)
        self.install(*edited)
        report = managed.inspect(self.agent, 'legacy')
        self.assertIn('Migration required for managed file: union-managed-queues.conf', report['problems'])
        self.assertIn('wrapuptime=15', '\n'.join(report['diffs'][0][1]))
        with self.assertRaisesRegex(RuntimeError, 'union-managed-queues'):
            managed.apply(self.agent, 'legacy', self.backup)
        self.assertEqual(self.disk(), edited)
        self.assertFalse((self.backup / 'INSTALLED').exists())

    def test_todos_os_arquivos_sao_conferidos_de_uma_vez(self):
        self.queue(120)
        self.install(b'; outro\n', b'; outro\n')
        self.agent.MASTER_FILE.write_bytes(b'password=segredo-do-ramal\n')
        report = managed.inspect(self.agent, 'legacy')
        self.assertEqual(len([item for item in report['problems'] if item.startswith('Migration required')]), 3)
        self.assertNotIn('segredo-do-ramal', managed.render([managed.public(report)]))

    def test_fila_divergente_no_asterisk_aparece_na_verificacao(self):
        self.queue(120)
        self.install(PAUSED_QUEUES, ORIGINAL_ROUTES)

        def divergent(job, output):
            raise self.agent.AgentError('Fila ou estrategia nao confirmada no Asterisk.')
        self.patch('verify_queue_members', divergent)
        report = managed.inspect(self.agent, 'legacy')
        self.assertIn('Fila carregada no Asterisk - AgentError: Fila ou estrategia nao confirmada no Asterisk.', report['problems'])
        self.assertEqual(self.disk(), (PAUSED_QUEUES, ORIGINAL_ROUTES))

    def test_falha_na_recarga_restaura_os_dois_arquivos(self):
        self.queue(120)
        self.install(PAUSED_QUEUES, ORIGINAL_ROUTES)

        def fail(*args, **kwargs):
            raise self.agent.AgentError('fila nao confirmada')
        self.patch('_check_queue_reload', fail)
        self.patch('reload_queue_definitions', lambda *args, **kwargs: None)
        with self.assertRaises(self.agent.AgentError):
            managed.apply(self.agent, 'legacy', self.backup)
        self.assertEqual(self.disk(), (PAUSED_QUEUES, ORIGINAL_ROUTES))

    def test_backup_usa_o_formato_de_restauracao_do_instalador(self):
        self.queue(120)
        self.install(PAUSED_QUEUES, ORIGINAL_ROUTES)
        managed.apply(self.agent, 'legacy', self.backup)
        records = (self.backup / 'INSTALLED').read_text().splitlines()
        self.assertEqual(records, ['R\t' + str(self.agent.QUEUE_FILE), 'R\t' + str(self.agent.QUEUE_TEST_FILE)])
        for path, original in ((self.agent.QUEUE_FILE, PAUSED_QUEUES), (self.agent.QUEUE_TEST_FILE, ORIGINAL_ROUTES)):
            self.assertEqual((self.backup / 'files' / path.relative_to(path.anchor)).read_bytes(), original)
        self.assertEqual((self.backup / 'MIGRATED').read_text(), 'legacy\n')

    def test_compativel_nao_grava_nem_cria_backup(self):
        self.queue(120)
        self.install(queues(120), RINGING_ROUTES)
        managed.apply(self.agent, 'legacy', self.backup)
        self.assertEqual(list(self.backup.iterdir()), [])
        self.assertEqual(self.reloads, [])


# Agente real, com os caminhos do Asterisk numa arvore temporaria e um Asterisk de mentira.
CANDIDATE = """
from pathlib import Path
exec(compile(Path({real!r}).read_text(encoding='utf-8'), {real!r}, 'exec'))
_root = Path({root!r})
CONFIG_DIR, AGENT_CONFIG, STATE_DIR = _root / 'etc', _root / 'etc' / 'agent.json', _root / 'state'
QUEUE_STATE_DIR, OPERATION_LOCK = STATE_DIR / 'queues', _root / 'lock'
MASTER_FILE, DIALPLAN_MANAGED = _root / 'union-managed.conf', _root / 'union-internal-managed.conf'
QUEUE_FILE, QUEUE_TEST_FILE = _root / 'union-managed-queues.conf', _root / 'union-queue-tests.conf'
LOCAL_MANAGER_CONFIG, TENANT_CONFIG_ROOT = _root / 'absent.json', _root / 'etc' / 'tenants'


def asterisk(command):
    with open(_root / 'asterisk.log', 'a') as log:
        log.write(command + '\\n')
    if command == 'core show channels count':
        return '0 active channels'
    if command == 'module reload app_queue.so':
        return 'Module reloaded successfully'
    if command == 'dialplan reload':
        return 'Dialplan reloaded.'
    if command.startswith('dialplan show '):
        return "  '850' => 1. NoOp() [pbx_config]"
    if command.startswith('queue show '):
        return command.split()[-1] + " has 0 calls (max unlimited) in 'ringall' strategy\\n   Members: \\n" \
            "      Ramal 301 (PJSIP/union-301) (Not in use)\\n   No Callers\\n"
    return ''
"""


@unittest.skipUnless(os.name == 'posix', 'Verificador do Linux')
class GateProcessTests(Fixture):
    """O programa que o instalador executa, com um subprocesso por perfil."""

    def setUp(self):
        super().setUp()
        here = Path(__file__).parent
        self.stage, self.target = self.root / 'stage', self.root / 'installed'
        self.stage.mkdir()
        self.target.mkdir()
        source = (here / 'verify-agent-upgrade.py').read_text(encoding='utf-8')
        source = source.replace('ROOT = Path("/etc/union-pbx-agent")', 'ROOT = Path(%r)' % str(self.root / 'etc'))
        (self.stage / 'verify-agent-upgrade.py').write_text(source, encoding='utf-8')
        for path in here.glob('*.py'):
            if path.name not in ('agent.py', 'verify-agent-upgrade.py') and not path.name.startswith('test_'):
                (self.stage / path.name).write_bytes(path.read_bytes())
        (self.stage / 'agent.py').write_text(CANDIDATE.format(real=str(here / 'agent.py'), root=str(self.root)))
        self.queue(120)
        self.install(PAUSED_QUEUES, ORIGINAL_ROUTES)

    def gate(self, *arguments):
        return subprocess.run([sys.executable, '-B', str(self.stage / 'verify-agent-upgrade.py'), str(self.stage / 'agent.py'),
                               str(self.target), *arguments], capture_output=True, text=True, timeout=120)

    def test_verificacao_planeja_migracao_instalacao_aplica_e_segunda_passagem_nao_muda(self):
        plan = self.root / 'plan'
        checked = self.gate('--plan', str(plan))
        self.assertEqual(checked.returncode, 0, checked.stdout + checked.stderr)
        self.assertEqual(plan.read_text(), '2')
        self.assertIn('MIGRACAO quem-liga-ouve-chamando', checked.stdout)
        self.assertEqual(self.disk(), (PAUSED_QUEUES, ORIGINAL_ROUTES))
        self.assertNotIn('reload', (self.root / 'asterisk.log').read_text())
        self.assertNotEqual(self.gate('--strict').returncode, 0)

        migrated = self.gate('--migrate', str(self.backup))
        self.assertEqual(migrated.returncode, 0, migrated.stdout + migrated.stderr)
        self.assertEqual(self.disk(), (queues(120), RINGING_ROUTES))
        strict = self.gate('--strict', '--plan', str(plan))
        self.assertEqual(strict.returncode, 0, strict.stdout + strict.stderr)
        self.assertEqual(plan.read_text(), '0')

    def test_arquivo_editado_bloqueia_o_programa_sem_alterar(self):
        self.agent.QUEUE_FILE.write_bytes(b'; editado\n')
        result = self.gate()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('BLOQUEIO: Migration required for managed file: union-managed-queues.conf', result.stdout)
        self.assertIn('union-queue-tests.conf: sera migrado', result.stdout)
        self.assertEqual(self.disk(), (b'; editado\n', ORIGINAL_ROUTES))


if __name__ == '__main__':
    unittest.main()
