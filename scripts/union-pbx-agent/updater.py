#!/usr/bin/env python3
"""Atualizador da VPS: executa o pedido de atualizacao (ou de reversao) feito no CRM.

Roda numa unit propria (union-pbx-updater), porque o instalador para e reinicia o provisionador. So aceita
duas operacoes, sem comando nem caminho vindos do CRM. A instalacao em si e o mesmo install-provisioner.sh
usado manualmente (backup, migracao, janela sem chamadas e rollback), tirado de um pacote assinado.
"""
import json
import os
import re
import shutil
import subprocess
import time
import urllib.parse
import urllib.request
from pathlib import Path

import release
import release_signing as signing

# O estado e os pacotes ficam fora do que os agentes por empresa conseguem gravar (ProtectSystem=strict):
# o que esta aqui e executado como root. Na caixa compartilhada ficam so o pedido e o andamento.
STATE = Path('/var/lib/union-pbx-updater')
INBOX = Path('/var/lib/union-pbx-agent/updates')
MAX_RUNS = 3
KEYS = Path('/etc/union-pbx-agent/release-keys.json')
TARGET = Path('/opt/union-pbx-agent')
BUSY_EXIT = 75
WAIT_SECONDS = 6 * 3600
MIN_FREE_BYTES = 500 * 1024 * 1024
ATTEMPTS = 20
ACTIONS = ('install', 'rollback')
_UUID = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')


class UpdateError(Exception):
    """Mensagem segura para o CRM."""


class Cancelled(Exception):
    pass


def read_json(path, default=None):
    try:
        return json.loads(Path(path).read_text())
    except (OSError, ValueError):
        return default


def write_json(path, value):
    path = Path(path)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    temporary = path.with_name('.' + path.name + '.tmp')
    temporary.write_text(json.dumps(value))
    os.chmod(temporary, 0o600)
    os.replace(temporary, path)


def _download(url, origin):
    parsed, base = urllib.parse.urlsplit(str(url)), urllib.parse.urlsplit(origin)
    if parsed.scheme != 'https' or parsed.netloc != base.netloc or parsed.username or parsed.password \
            or not parsed.path.startswith('/storage/v1/object/sign/pbx-releases/'):
        raise UpdateError('Endereco do pacote nao permitido.')

    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args, **kwargs):
            return None

    try:
        with urllib.request.build_opener(NoRedirect).open(url, timeout=60) as response:
            return response.read(signing.MAX_PACKAGE_BYTES + 1)
    except Exception:
        raise UpdateError('Falha no download do pacote.') from None


class Updater:
    def __init__(self, api, *, state=STATE, keys=KEYS, target=TARGET, origin=None, download=None, installer=None,
                 idle=None, sleep=time.sleep, monotonic=time.monotonic, inbox=None):
        self.api, self.state, self.keys, self.target = api, Path(state), Path(keys), Path(target)
        self.inbox = Path(inbox or state)
        self.origin = origin or getattr(api, 'url', '')
        self.download = download or _download
        self.installer, self.idle = installer or self._run_installer, idle or self._idle
        self.sleep, self.monotonic = sleep, monotonic
        # Ambiente fixo do instalador: nada herdado nem vindo do CRM.
        self.environment = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C.UTF-8', 'UNION_SCOPED_ROLLBACK': '1'}

    # -- estado -------------------------------------------------------------
    def installed(self):
        return read_json(self.state / 'installed.json', {}) or {}

    def report(self, request, state, detail=None):
        """Grava e avisa o CRM. True = cancelar; None = o CRM nao respondeu (o provisionador reenvia o final)."""
        status = {'id': request['id'], 'action': request['action'], 'state': state, 'detail': detail,
                  'at': int(time.time()), 'unsent': True}
        write_json(self.inbox / 'status.json', status)
        version = release.installed_report(self.target)
        for attempt in range(3):
            try:
                reply = self.api.call({'action': 'update_report', 'update_id': request['id'], 'state': state,
                                       'detail': detail, 'release': version})
                write_json(self.inbox / 'status.json', {**status, 'unsent': False})
                return reply.get('cancel') is True
            except Exception:
                self.sleep(2 + attempt * 3)
        return None

    def confirm_start(self, request, state):
        """Antes de alterar a VPS: exige resposta do CRM, para nao instalar o que foi cancelado ou retirado."""
        cancel = self.report(request, state)
        if cancel is None:
            raise UpdateError('Sem comunicacao com o CRM; nada foi alterado.')
        if cancel:
            raise Cancelled()

    # -- verificacoes --------------------------------------------------------
    def current_version(self):
        return release.installed_report(self.target)['version']

    def check_order(self, document):
        """Anti-reaplicacao e anti-retrocesso."""
        installed = self.installed()
        if document['sequence'] < int(installed.get('highest') or 0) or document['sequence'] == int(installed.get('sequence') or 0):
            raise UpdateError('Versao antiga ou ja instalada foi recusada.')
        current = self.current_version()
        if signing.version_key(document['version']) < signing.version_key(current):
            raise UpdateError('Retrocesso de versao recusado.')
        if current != '0.0.0' and signing.version_key(current) < signing.version_key(document['min_version']):
            raise UpdateError('Esta VPS precisa antes da versao ' + document['min_version'] + '.')

    def _idle(self):
        result = subprocess.run(['asterisk', '-rx', 'core show channels count'], stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT, timeout=15, check=False)
        found = re.search(r'(?m)^\s*(\d+)\s+active channels', result.stdout.decode(errors='replace'))
        return bool(found) and int(found.group(1)) == 0

    def wait_window(self, request):
        deadline, last = self.monotonic() + WAIT_SECONDS, None
        while not self.idle():
            if self.monotonic() >= deadline:
                raise UpdateError('Nao houve janela sem chamadas no prazo; nada foi alterado.')
            if last is None or self.monotonic() - last >= 60:
                last = self.monotonic()
                if self.report(request, 'waiting_window', 'Aguardando o fim das chamadas.'):
                    raise Cancelled()
            self.sleep(10)

    def _run_installer(self, stage, mode, on_state):
        """Executa o instalador do pacote; devolve (codigo, ultimas linhas)."""
        command = ['bash', str(Path(stage) / 'install-provisioner.sh'), str(stage)] + ([mode] if mode else [])
        lines = []
        process = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                   env=self.environment)
        for raw in process.stdout:
            line = raw.decode(errors='replace').rstrip()
            print(line, flush=True)
            if line.startswith('UNION-STATE:'):
                on_state(line.split(':', 1)[1])
            else:
                lines = (lines + [line])[-12:]
        return process.wait(), lines

    # -- operacoes -----------------------------------------------------------
    def install(self, request):
        document = signing.verify(str(request.get('manifest', '')).encode(), request.get('signature', ''),
                                  signing.load_keys(self.keys))
        # Retomada depois de um reinicio entre a instalacao e o ultimo aviso.
        if request.get('runs', 1) > 1 and self.installed().get('sequence') == document['sequence'] \
                and self.current_version() == document['version']:
            self.report(request, 'validating', 'Instalada a versao ' + document['version'] + '; conferindo os servicos.')
            return True
        self.check_order(document)
        stage = self.state / ('stage-' + str(document['sequence']))
        if shutil.disk_usage(str(self.state)).free < MIN_FREE_BYTES:
            raise UpdateError('Espaco em disco insuficiente na VPS.')
        self.report(request, 'downloading')
        package = self.download(request.get('url'), self.origin)
        self.report(request, 'verifying')
        shutil.rmtree(stage, ignore_errors=True)
        signing.extract(package, document, stage)
        for attempt in range(ATTEMPTS):
            self.wait_window(request)
            self.confirm_start(request, 'checking')
            write_json(self.state / 'in-progress.json', {'request': request, 'stage': str(stage)})
            # "validating" so depois que o instalador terminar: e o estado que o CRM pode confirmar como concluido.
            code, lines = self.installer(stage, '', lambda state: state == 'validating' or self.report(request, state))
            (self.state / 'in-progress.json').unlink(missing_ok=True)
            if code != BUSY_EXIT:
                break
            self.sleep(30)
        if code != 0:
            undone = any('desfazendo' in line for line in lines)
            detail = next((line for line in reversed(lines) if 'ERRO' in line or 'BLOQUEIO' in line), 'A instalacao falhou.')
            self.report(request, 'rolled_back' if undone else 'failed', detail[-200:])
            return False
        previous = self.installed()
        write_json(self.state / 'installed.json', {
            'sequence': document['sequence'], 'version': document['version'], 'stage': str(stage),
            'highest': max(int(previous.get('highest') or 0), document['sequence']),
            'previous': {key: previous.get(key) for key in ('sequence', 'version', 'stage')}})
        self.prune(keep={str(stage), str(previous.get('stage'))})
        self.report(request, 'validating', 'Instalada a versao ' + document['version'] + '; conferindo os servicos.')
        return True

    def rollback(self, request):
        installed = self.installed()
        stage = installed.get('stage')
        if not stage or Path(stage).parent != self.state or not Path(stage).is_dir():
            raise UpdateError('Nao ha versao instalada pelo CRM para reverter nesta VPS.')
        self.wait_window(request)
        self.confirm_start(request, 'rolling_back')
        code, lines = self.installer(Path(stage), '--rollback', lambda state: None)
        if code != 0:
            self.report(request, 'failed', (lines[-1] if lines else 'A reversao falhou.')[-200:])
            return False
        previous = installed.get('previous') or {}
        write_json(self.state / 'installed.json', {**previous, 'highest': installed.get('highest') or 0})
        self.report(request, 'rolled_back', 'Versao anterior restaurada.')
        return True

    def recover(self):
        """Instalacao interrompida (queda de energia, reinicio): volta ao backup antes de qualquer outra coisa."""
        marker = read_json(self.state / 'in-progress.json')
        if not marker:
            return False
        request, stage = marker.get('request') or {}, Path(str(marker.get('stage', '')))
        if stage.parent == self.state and stage.is_dir() and _UUID.match(str(request.get('id'))):
            self.report(request, 'rolling_back', 'Instalacao interrompida; restaurando.')
            # No boot o Asterisk pode ainda nao responder, ou haver chamada: insiste antes de desistir.
            for attempt in range(ATTEMPTS):
                code, _ = self.installer(stage, '--rollback', lambda state: None)
                if code == 0:
                    break
                self.sleep(30)
            self.report(request, 'rolled_back' if code == 0 else 'failed',
                        'Instalacao interrompida foi desfeita.' if code == 0 else 'Confira a VPS: a reversao falhou.')
        (self.state / 'in-progress.json').unlink(missing_ok=True)
        self.finish(request)
        return True

    def finish(self, request):
        """O pedido so sai da caixa quando termina; um reinicio no meio o retoma."""
        current = read_json(self.inbox / 'request.json')
        if isinstance(current, dict) and current.get('id') == request.get('id'):
            (self.inbox / 'request.json').unlink(missing_ok=True)

    def prune(self, keep):
        for folder in self.state.glob('stage-*'):
            if str(folder) not in keep:
                shutil.rmtree(folder, ignore_errors=True)

    def run(self):
        if self.recover():
            return 0
        request = read_json(self.inbox / 'request.json')
        if not isinstance(request, dict) or request.get('action') not in ACTIONS or not _UUID.match(str(request.get('id'))):
            return 0
        request['runs'] = int(request.get('runs') or 0) + 1
        write_json(self.inbox / 'request.json', request)
        try:
            if request['runs'] > MAX_RUNS:
                raise UpdateError('O atualizador foi interrompido varias vezes; confira a VPS.')
            ok = self.install(request) if request['action'] == 'install' else self.rollback(request)
            return 0 if ok else 1
        except Cancelled:
            self.report(request, 'cancelled', 'Cancelada antes de instalar.')
            return 0
        except (UpdateError, signing.ReleaseError) as error:
            self.report(request, 'failed', str(error)[:200])
        except Exception as error:
            self.report(request, 'failed', 'Falha inesperada na VPS (' + type(error).__name__ + ').')
        finally:
            self.finish(request)
        return 1


def main():
    from process_lock import exclusive
    import provisioner
    for folder in (STATE, INBOX):
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    with exclusive(STATE / 'updater.lock'):
        return Updater(provisioner.Api(provisioner.Runner()), inbox=INBOX).run()


if __name__ == '__main__':
    raise SystemExit(main())
