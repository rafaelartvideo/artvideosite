"""Migracoes versionadas dos arquivos gerenciados do PABX.

Os agentes geram os arquivos do Asterisk a partir do estado local e so confiam neles quando sao identicos ao
que o codigo atual geraria. Um arquivo que nao foi regravado desde que o formato mudou passa a divergir.

Cada migracao abaixo sabe transformar o formato ATUAL no formato antigo que um gerador anterior escrevia. Um
arquivo divergente so e considerado migravel quando alguma combinacao dessas transformacoes, aplicada ao que o
codigo atual gera do mesmo estado, reproduz o arquivo do disco BYTE A BYTE. Entao regravar com o formato atual
nao perde nada que alguem tenha alterado a mao. Qualquer outra diferenca continua bloqueando a atualizacao.

Toda mudanca futura no formato gerado precisa registrar aqui a transformacao inversa (ha um teste que cobra).
"""
import difflib
import itertools
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess

NAMES = {'sip': 'pjsip', 'dialplan': 'ramais e rotas internas', 'queues': 'filas', 'queue-routes': 'discagem das filas'}
_SECRET = re.compile(r'(?im)^(\s*(?:password|secret|md5_cred|username|auth_pass|token|client_uri|server_uri|contact_user)\s*=>?\s*).*$')
_MARKER = ' same => n,Set(CDR(userfield)=uw:queue)\n'
DIFF_LINES = 160


class Migration:
    def __init__(self, identifier, since, effect, transform):
        self.id, self.since, self.effect, self.transform = identifier, since, effect, transform


# -- Transformacoes: formato atual -> formato antigo -----------------------------------------------------
def _queue_blocks(text, states, change):
    parts = re.split(r'(?m)^(?=\[uwq-)', text)
    for index, part in enumerate(parts):
        match = re.match(r'\[(uwq-[a-f0-9]{32})\]\n', part)
        if match and match[1] in states:
            parts[index] = change(part, states[match[1]])
    return ''.join(parts)


def _unlimited_ringing(text, states):
    def change(block, state):
        if state['strategy'] != 'ringall' or state['max_wait_seconds']:
            return block
        return block.replace('\ntimeout=0\n', '\ntimeout=' + str(state['ring_seconds']) + '\n', 1)
    return _queue_blocks(text, states, change)


def _random_announce(text, states):
    return re.sub(r'(?m)^(periodic-announce=.*\n)', r'\1random-periodic-announce=no\n', text)


def _paused_ringing(text, states):
    def change(block, state):
        return re.sub(r'(?m)^timeout=\d+\ntimeoutpriority=app\nretry=1\n',
                      'timeout=' + str(state['ring_seconds']) + '\nretry=5\n', block, count=1)
    return _queue_blocks(text, states, change)


def _without_queue_marker(text, states):
    return text.replace(_MARKER, '')


def _with_transfer_variable(text, states):
    parts = re.split(r'(?m)^(?=exten => )', text)
    for index, part in enumerate(parts):
        queue = re.search(r'Queue\(uwq-([a-f0-9]{32})', part)
        if not queue or ' same => n,Answer()\n' not in part or 'Set(UW_Q_' + queue[1] + '=1)' in part:
            continue
        first, _, rest = part.partition('\n')
        parts[index] = first + '\n same => n,Set(UW_Q_' + queue[1] + '=1)\n' + rest
    return ''.join(parts)


def _unlimited_wait_as_zero(text, states):
    for name, state in states.items():
        if not state['max_wait_seconds']:
            text = re.sub(r'(Queue\(' + name + r',r?,,,)\)', r'\g<1>0)', text)
    return text


def _answered_before_queue(text, states):
    return re.sub(r'(?m)^exten => (\d+),1,NoOp\(Aguardando atendimento\)\n same => n,Queue\((uwq-[a-f0-9]{32}),r,,,(\d*)\)\n',
                  r'exten => \1,1,Answer()\n same => n,Queue(\2,,,,\3)\n', text)


# A ordem da tupla e a ordem de aplicacao.
MIGRATIONS = {
    'queues': (
        Migration('toque-continuo-em-espera-sem-limite', '2026-12-04',
                  'em fila de toque simultaneo sem tempo maximo, o telefone toca sem interrupcao', _unlimited_ringing),
        Migration('opcao-de-aviso-aleatorio', '2026-12-04',
                  'retira uma opcao que ja era o padrao; nada muda na ligacao', _random_announce),
        Migration('toque-sem-pausa', '2026-12-03',
                  'a pausa de 5 segundos entre um toque e outro deixa de existir', _paused_ringing),
    ),
    'queue-routes': (
        Migration('fila-no-historico', '2026-12-04',
                  'o historico passa a registrar que a ligacao passou pela fila; o audio nao muda', _without_queue_marker),
        Migration('variavel-interna-sem-uso', '2026-12-04',
                  'retira uma variavel interna; nada muda na ligacao', _with_transfer_variable),
        Migration('espera-sem-limite-escrita-como-zero', '2026-12-04',
                  'muda apenas a forma de escrever a espera sem limite; nada muda na ligacao', _unlimited_wait_as_zero),
        Migration('quem-liga-ouve-chamando', '2026-11-27',
                  'quem liga passa a ouvir o toque de chamada ate alguem atender; antes a ligacao era atendida na hora '
                  'e tocava a musica de espera', _answered_before_queue),
    ),
}


# -- Reconhecimento --------------------------------------------------------------------------------------
def _decorations(agent):
    """Funcoes que o codigo atual aplica sobre a discagem das filas (modos de chamada e gravacao)."""
    modes, recording = agent.call_mode_support(), agent.recording_support()
    api = agent.runtime_api()
    steps = []
    if modes is not None:
        steps.append(('modos de chamada', lambda raw: modes.decorate(api, raw)))
    if recording is not None:
        steps.append(('gravacao', lambda raw: recording.decorate(api, raw, 'internal')))
    for size in range(len(steps), -1, -1):
        for chosen in itertools.combinations(steps, size):
            def apply(raw, chosen=chosen):
                for _, step in chosen:
                    raw = step(raw)
                return raw
            yield [name for name, step in steps if (name, step) not in chosen], apply


def _base_routes(agent):
    saved = agent.call_mode_support, agent.recording_support
    agent.call_mode_support = agent.recording_support = lambda: None
    try:
        return agent.render_queue_configs()[1]
    finally:
        agent.call_mode_support, agent.recording_support = saved


def find_migration(agent, kind, disk, expected):
    """(migracoes, decoracoes ausentes no arquivo antigo) que explicam `disk`, ou None."""
    if kind not in MIGRATIONS:
        return None
    states = {agent.queue_identity(identity): state for identity, state in agent.queue_states().items() if state['enabled']}
    if kind == 'queues':
        source, variants = expected.decode(), [([], lambda raw: raw)]
    else:
        source, variants = _base_routes(agent).decode(), _decorations(agent)
    registered = MIGRATIONS[kind]
    candidates = []
    for size in range(len(registered) + 1):
        for chosen in itertools.combinations(registered, size):
            text, used = source, []
            for migration in chosen:
                changed = migration.transform(text, states)
                if changed != text:
                    text, used = changed, used + [migration]
            if len(used) == size:
                candidates.append((text, used))
    for missing, decorate in variants:
        for text, used in candidates:
            if (used or missing) and decorate(text.encode()) == disk:
                return used, missing
    return None


def sanitized_diff(path, disk, expected):
    clean = lambda raw: _SECRET.sub(r'\1***', raw.decode('utf-8', 'replace')).splitlines()
    lines = list(difflib.unified_diff(clean(disk), clean(expected), path.name + ' (instalado)',
                                      path.name + ' (versao nova)', lineterm='', n=2))
    if not lines:
        return ['(a diferenca esta apenas em finais de linha ou em valores ocultados)']
    if len(lines) > DIFF_LINES:
        lines = lines[:DIFF_LINES] + ['... (%d linhas omitidas)' % (len(lines) - DIFF_LINES)]
    return lines


def describe(error):
    """Mensagens dos proprios modulos sao fixas em portugues; erros do sistema informam apenas o tipo."""
    name = type(error).__name__
    if isinstance(error, (OSError, subprocess.SubprocessError, json.JSONDecodeError, KeyError, TypeError, AttributeError)):
        return name
    return name + ': ' + _SECRET.sub(r'\1***', str(error).split('\n')[0])[:200]


def _queue_sections(raw):
    return {part.split(']', 1)[0][1:]: part for part in re.split(r'(?m)^(?=\[uwq-)', raw.decode()) if part.startswith('[uwq-')}


def _changed_queues(agent, disk, expected):
    before, after = _queue_sections(disk), _queue_sections(expected)
    states = {agent.queue_identity(identity): state for identity, state in agent.queue_states().items()}
    return [states[name] for name in sorted(after) if before.get(name, '').strip() != after[name].strip() and name in states]


def managed_files(agent):
    queues, routes, _, _ = agent.render_queue_configs()
    internal, _ = agent.render_internal_routes()
    return (('sip', agent.MASTER_FILE, agent.render_master()), ('dialplan', agent.DIALPLAN_MANAGED, internal),
            ('queues', agent.QUEUE_FILE, queues), ('queue-routes', agent.QUEUE_TEST_FILE, routes))


def _runtime_checks(agent, profile, pending, problems):
    """Confere cada parte separadamente, para uma falha nao esconder as outras."""
    def attempt(label, check):
        try:
            check()
        except Exception as error:
            problems.append(label + ' - ' + describe(error))

    if profile != 'legacy' and hasattr(agent, 'ensure_queue_control_ready'):
        attempt('Controle local de filas', agent.ensure_queue_control_ready)

        def includes():
            for path, include in ((agent.PJSIP_FILE, agent.INCLUDE), (agent.DIALPLAN_MAIN, agent.DIALPLAN_FILE_INCLUDE),
                                  (agent.QUEUE_MAIN, agent.QUEUE_MAIN_INCLUDE)):
                if path.is_symlink() or not path.is_file() or path.read_text().splitlines().count(include) != 1:
                    raise RuntimeError('Inclusao ausente ou repetida em ' + path.name)
        attempt('Inclusoes do perfil', includes)

        def flows():
            module = agent.flow_support()
            if module is not None:
                path = module.attachment(agent.runtime_api())[0]
                if path.is_file():
                    module.verify(agent.runtime_api(), agent.PROFILE_ID)
        attempt('Fluxos de chamada', flows)

        def trunks():
            module = agent.trunk_support()
            if module is not None and any(path.exists() or path.is_symlink() for path in module.paths(agent.runtime_api())[:3]):
                module.verify(agent.runtime_api(), agent.PROFILE_ID)
        attempt('Troncos SIP', trunks)

    changed = [item for item in pending if item['kind'] == 'queues']
    if changed:
        def reload_ready():
            agent.ensure_queue_control_ready()
            for state in _changed_queues(agent, changed[0]['disk'], changed[0]['expected']):
                agent.validate_queue_member_ownership(state, state['organization_id'])
        attempt('Recarga da fila depois da migracao', reload_ready)

    if profile == 'legacy':
        # A recarga apos migrar confere todas as filas; o que ja estiver divergente aparece antes.
        if changed:
            for identity, state in agent.queue_states().items():
                attempt('Fila carregada no Asterisk', lambda state=state, identity=identity: agent.verify_queue_members(
                    state, agent.asterisk('queue show ' + agent.queue_identity(identity))))
        return

    # Verificacao completa do agente sobre o que esta no disco hoje; diferencas de arquivo ja foram relatadas.
    current = {kind: path.read_bytes() for kind, path in (
        ('sip', agent.MASTER_FILE), ('dialplan', agent.DIALPLAN_MANAGED), ('queues', agent.QUEUE_FILE),
        ('queue-routes', agent.QUEUE_TEST_FILE)) if path.is_file() and not path.is_symlink()}
    saved = agent.render_master, agent.render_internal_routes, agent.render_queue_configs

    def installed_queues(*args, **kwargs):
        queues, routes, names, numbers = saved[2]()
        return current.get('queues', queues), current.get('queue-routes', routes), names, numbers
    if 'sip' in current:
        agent.render_master = lambda *args, **kwargs: current['sip']
    if 'dialplan' in current:
        agent.render_internal_routes = lambda *args, **kwargs: (current['dialplan'], saved[1]()[1])
    agent.render_queue_configs = installed_queues
    try:
        attempt('Verificacao completa do perfil', agent._verify_profile_runtime_locked)
    finally:
        agent.render_master, agent.render_internal_routes, agent.render_queue_configs = saved


def inspect(agent, profile):
    """Relatorio completo de um perfil, sem alterar nada."""
    if profile != 'legacy':
        agent.select_profile(profile)
    agent.validate_profile_config(json.loads(agent.AGENT_CONFIG.read_text()))
    report = {'profile': profile, 'files': [], 'pending': [], 'problems': [], 'diffs': []}
    for kind, path, expected in managed_files(agent):
        if path.is_symlink():
            report['problems'].append('Unsafe managed file: ' + path.name)
            continue
        # Instalacao principal: recursos opcionais, ativados a mao.
        if profile == 'legacy' and not path.exists():
            report['files'].append([path.name, 'nao instalado (opcional)'])
            continue
        if not path.is_file():
            report['problems'].append('Migration required for managed file: ' + path.name)
            report['files'].append([path.name, 'AUSENTE'])
            continue
        disk = path.read_bytes()
        if disk == expected:
            report['files'].append([path.name, 'ok'])
            continue
        try:
            found = find_migration(agent, kind, disk, expected)
        except Exception as error:
            found = None
            report['problems'].append('Analise de ' + path.name + ' - ' + describe(error))
        report['diffs'].append([path.name, sanitized_diff(path, disk, expected)])
        if found is None:
            report['problems'].append('Migration required for managed file: ' + path.name)
            report['files'].append([path.name, 'DIFERENCA DESCONHECIDA'])
            continue
        migrations, missing = found
        report['files'].append([path.name, 'sera migrado'])
        report['pending'].append({
            'kind': kind, 'path': str(path), 'name': path.name, 'disk': disk, 'expected': expected,
            'migrations': [[item.id, item.since, item.effect] for item in migrations],
            'added': missing,
        })
    _runtime_checks(agent, profile, report['pending'], report['problems'])
    return report


# -- Aplicacao -------------------------------------------------------------------------------------------
def _save(folder, path):
    """Copia original e registra no mesmo formato que o instalador usa para restaurar."""
    target = Path(folder) / 'files' / path.relative_to(path.anchor)
    target.parent.mkdir(parents=True, exist_ok=True)
    info = path.stat()
    shutil.copy2(path, target)
    if hasattr(os, 'chown'):
        os.chown(target, info.st_uid, info.st_gid)
    with open(Path(folder) / 'INSTALLED', 'a', encoding='utf-8') as record:
        record.write('R\t' + str(path) + '\n')
    return info


def apply(agent, profile, backup):
    """Regrava os arquivos migraveis e confirma no Asterisk. O chamador ja segura a trava e parou os agentes."""
    report = inspect(agent, profile)
    if report['problems']:
        raise RuntimeError(report['problems'][0])
    pending = report['pending']
    if not pending:
        return report
    agent.assert_no_calls()
    old_fvx = agent.asterisk('pjsip show registrations')
    queues = [item for item in pending if item['kind'] == 'queues']
    changed = _changed_queues(agent, queues[0]['disk'], queues[0]['expected']) if queues else []
    saved = []
    with open(Path(backup) / 'MIGRATED', 'a', encoding='utf-8') as record:
        record.write(profile + '\n')
    try:
        for item in pending:
            path = Path(item['path'])
            info = _save(backup, path)
            saved.append((path, item['disk'], info))
            agent.write_atomic(path, item['expected'], stat.S_IMODE(info.st_mode), info.st_gid)
        _, _, names, numbers = agent.render_queue_configs()
        if changed:
            for state in changed:
                agent._check_queue_reload(names, numbers, old_fvx, changed_queue=state)
        else:
            if 'reloaded' not in agent.guarded_reload('dialplan reload').lower():
                raise RuntimeError('A recarga do dialplan nao foi confirmada.')
            agent.assert_fvx(old_fvx)
    except BaseException:
        for path, content, info in saved:
            agent.write_atomic(path, content, stat.S_IMODE(info.st_mode), info.st_gid)
        _reload_loaded(agent)
        raise
    return report


def _reload_loaded(agent):
    """Faz o Asterisk reler o que esta no disco; melhor esforco, usado apos restaurar."""
    try:
        agent.guarded_reload('dialplan reload')
        for state in agent.queue_states().values():
            if state['enabled']:
                agent.reload_queue_definitions([agent.queue_identity(state['id'])], changed_queue=state)
    except Exception as error:
        print('AVISO: recarga apos restaurar nao confirmada (' + type(error).__name__ + ')', flush=True)


def reload_restored(agent, profile):
    if profile != 'legacy':
        agent.select_profile(profile)
    _reload_loaded(agent)


def public(report):
    """Parte do relatorio que pode ser gravada em disco e exibida (sem conteudo bruto)."""
    return {**report, 'pending': [{key: item[key] for key in ('name', 'migrations', 'added')} for item in report['pending']]}


def render(reports):
    lines = []
    for report in reports:
        title = 'principal (legacy)' if report['profile'] == 'legacy' else report['profile']
        lines.append('== Perfil ' + title)
        for name, status in report['files']:
            lines.append('   ' + name + ': ' + status)
        for item in report['pending']:
            for identifier, since, effect in item['migrations']:
                lines.append('   MIGRACAO %s [formato de %s] em %s: %s' % (identifier, since, item['name'], effect))
            for added in item['added']:
                lines.append('   MIGRACAO em %s: passa a aplicar %s ja configurado(a) no perfil' % (item['name'], added))
        for name, diff in report['diffs']:
            lines.append('   Diferenca em ' + name + ':')
            lines.extend('     | ' + line for line in diff)
        for problem in report['problems']:
            lines.append('   BLOQUEIO: ' + problem)
        if not report['pending'] and not report['problems']:
            lines.append('   compativel, nada a migrar')
    blocked = sum(1 for report in reports if report['problems'])
    migrating = sum(1 for report in reports if report['pending'] and not report['problems'])
    lines.append('== Resumo: %d perfis conferidos, %d com migracao automatica, %d bloqueados' % (len(reports), migrating, blocked))
    return '\n'.join(lines)
