"""Catalogo central de audios e previas automaticas no lado da VPS.

* Download somente quando necessario, para um cache compartilhado nomeado pelo SHA-256.
* Cada arquivo e conferido (SHA-256 e formato) antes de ser usado; gravacao sempre atomica.
* Os audios continuam sendo materializados no namespace de cada empresa pelo mecanismo existente.
* Musica de espera: uma secao por empresa em um unico arquivo incluido pelo musiconhold.conf.
* Previas: o proprio agente publica o que a telefonia realmente usa; nenhum script manual.
"""
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
import urllib.parse
import urllib.request
import uuid
import wave
import zipfile

import standard_reception as standard

CACHE = Path('/var/lib/union-pbx-agent/audio-cache')
CACHE_MAX_AGE_SECONDS = 30 * 24 * 3600
SOUNDS = Path('/var/lib/asterisk/sounds/union')
MOH_MAIN = Path('/etc/asterisk/musiconhold.conf')
MOH_DIR = Path('/etc/asterisk/musiconhold.d')
MOH_FILE = MOH_DIR / 'uw-union.conf'
MOH_INCLUDE = '#include "musiconhold.d/uw-union.conf"'
VOICES = ('feminino', 'masculino')
RECEPTION_ROLES = ('welcome', 'periodic', 'wait', 'timeout')
FLOW_ROLES = ('welcome', 'closed', 'holiday')
MAX_NOTICE_SECONDS = 60
MAX_MUSIC_SECONDS = 180
MAX_BYTES = 44 + MAX_MUSIC_SECONDS * 16000
SYNC_INTERVAL_SECONDS = 600
_SHA = re.compile(r'^[a-f0-9]{64}$')
_next_sync = 0.0


class CatalogError(ValueError):
    pass


def frames(raw, max_seconds=MAX_NOTICE_SECONDS):
    """PCM16 mono 8 kHz integro; devolve as amostras."""
    if not 46 <= len(raw) <= MAX_BYTES:
        raise CatalogError('Tamanho do audio do catalogo invalido.')
    try:
        with wave.open(io.BytesIO(raw), 'rb') as audio:
            count = audio.getnframes()
            if audio.getparams()[:3] != (1, 2, 8000) or audio.getcomptype() != 'NONE' or not 0 < count <= max_seconds * 8000:
                raise CatalogError('Formato ou duracao do audio do catalogo invalido.')
            data = audio.readframes(count)
    except (wave.Error, EOFError):
        raise CatalogError('Audio do catalogo corrompido.') from None
    if len(data) != count * 2:
        raise CatalogError('Audio do catalogo incompleto.')
    return data


def check_meta(meta):
    if not isinstance(meta, dict) or not isinstance(meta.get('sha256'), str) or not _SHA.match(meta['sha256']) \
            or type(meta.get('size_bytes')) is not int or not 46 <= meta['size_bytes'] <= MAX_BYTES:
        raise CatalogError('Metadados do audio do catalogo invalidos.')
    return meta


def _asset_url(url, meta, bridge_url):
    parsed, bridge = urllib.parse.urlsplit(str(url)), urllib.parse.urlsplit(bridge_url)
    if parsed.scheme != 'https' or parsed.netloc != bridge.netloc or parsed.username or parsed.password or parsed.fragment \
            or parsed.path != '/storage/v1/object/sign/pbx-audio-catalog/' + meta['sha256'] + '.wav':
        raise CatalogError('Endereco do audio do catalogo nao permitido.')
    return url


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def _download(url):
    opener = urllib.request.build_opener(_NoRedirect)
    try:
        with opener.open(url, timeout=30) as response:
            content = response.read(MAX_BYTES + 1)
    except Exception:
        raise CatalogError('Falha no download do audio do catalogo.') from None
    return content


def _matches(content, meta):
    return len(content) == meta['size_bytes'] and hashlib.sha256(content).hexdigest() == meta['sha256']


def fetch(agent, meta, max_seconds=MAX_NOTICE_SECONDS, downloader=None):
    """Bytes verificados do audio; usa o cache e so baixa o que falta ou esta corrompido."""
    check_meta(meta)
    CACHE.mkdir(mode=0o700, parents=True, exist_ok=True)
    if CACHE.is_symlink():
        raise CatalogError('Cache de audios inseguro.')
    path = CACHE / (meta['sha256'] + '.wav')
    if path.is_file() and not path.is_symlink():
        content = path.read_bytes()
        if _matches(content, meta):
            os.utime(path)
            frames(content, max_seconds)
            return content
    content = (downloader or _download)(_asset_url(meta.get('url'), meta, agent.URL))
    if not _matches(content, meta):
        raise CatalogError('Audio do catalogo divergente do publicado.')
    frames(content, max_seconds)
    agent.write_atomic(path, content, 0o600)
    prune_cache()
    return content


def prune_cache(now=None):
    """Remove so copias de download antigas; os audios instalados em uso nunca sao tocados."""
    limit = (now or time.time()) - CACHE_MAX_AGE_SECONDS
    for path in CACHE.glob('*.wav'):
        try:
            if path.is_file() and not path.is_symlink() and path.stat().st_mtime < limit:
                path.unlink()
        except OSError:
            pass


def overrides(agent, audio, roles):
    """{funcao: amostras PCM} das funcoes escolhidas no catalogo."""
    if audio is None:
        return {}
    if not isinstance(audio, dict) or set(audio) - set(RECEPTION_ROLES + FLOW_ROLES + ('music',)):
        raise CatalogError('Selecao de audios invalida.')
    return {role: frames(fetch(agent, audio[role])) for role in roles if role in audio}


# -- Musica de espera ------------------------------------------------------------------------------------
def music_file(agent):
    return agent.STATE_DIR / 'queue-music.json'


def music_classes(agent):
    """{fila: classe de musica}. Sem arquivo, a configuracao gerada continua identica a anterior."""
    path = music_file(agent)
    if not path.exists():
        return {}
    if path.is_symlink() or not path.is_file():
        raise CatalogError('Estado local de musica inseguro.')
    document = json.loads(path.read_text())
    if not isinstance(document, dict) or any(not re.fullmatch(r'uwmoh-[a-f0-9]{32}-[a-f0-9]{16}', str(value)) for value in document.values()):
        raise CatalogError('Estado local de musica invalido.')
    return document


def music_available():
    try:
        return MOH_FILE.is_file() and not MOH_FILE.is_symlink() and os.access(MOH_DIR, os.W_OK) \
            and MOH_INCLUDE in MOH_MAIN.read_text().splitlines()
    except OSError:
        return False


def _moh_section(org, classes):
    hex_ = uuid.UUID(org).hex
    lines = ['; begin ' + org + '\n']
    for name in sorted(set(classes)):
        directory = SOUNDS / hex_ / ('moh-' + name.rsplit('-', 1)[1])
        lines.extend(['[' + name + ']\n', 'mode=files\n', 'directory=' + directory.as_posix() + '\n'])
    lines.append('; end ' + org + '\n')
    return ''.join(lines)


def _replace_section(content, org, section):
    pattern = re.compile(r'; begin ' + re.escape(org) + r'\n.*?; end ' + re.escape(org) + r'\n', re.S)
    content = pattern.sub('', content)
    if content and not content.endswith('\n'):
        content += '\n'
    return content + section


def install_music(agent, org, queue_id, content, group):
    """Aplica ou remove a musica de uma fila. Devolve uma funcao que desfaz a alteracao.

    Exige que nao haja chamadas (o chamador ja garante) antes do `moh reload`."""
    previous = music_classes(agent)
    document = dict(previous)
    if content is None:
        document.pop(queue_id, None)
    else:
        if not music_available():
            raise CatalogError('Musica de espera do catalogo exige a atualizacao da VPS.')
        frames(content, MAX_MUSIC_SECONDS)
        short = hashlib.sha256(content).hexdigest()[:16]
        parent = SOUNDS / uuid.UUID(org).hex
        for folder in (parent, parent / ('moh-' + short)):
            if folder.is_symlink():
                raise CatalogError('Diretorio de audio inseguro.')
            if not folder.exists():
                folder.mkdir(mode=0o750)
                os.chown(folder, 0, group)
        target = parent / ('moh-' + short) / 'musica.wav'
        if not target.exists() or target.read_bytes() != content:
            agent.write_atomic(target, content, 0o640, group)
        document[queue_id] = 'uwmoh-' + uuid.UUID(org).hex + '-' + short
    if document == previous:
        return lambda: None
    before = MOH_FILE.read_bytes() if MOH_FILE.exists() else b''

    def write(state, raw_conf):
        agent.write_atomic(music_file(agent), agent.json_bytes(state), 0o600)
        agent.write_atomic(MOH_FILE, raw_conf, 0o640, group)
        agent.asterisk('moh reload')

    def undo():
        write(previous, before)

    try:
        write(document, _replace_section(before.decode(), org, _moh_section(org, document.values())).encode())
        if content is not None and document[queue_id] not in agent.asterisk('moh show classes'):
            raise CatalogError('O Asterisk nao carregou a musica de espera.')
    except BaseException:
        undo()
        raise
    return undo


# -- Previas ----------------------------------------------------------------------------------------------
def preview_assets(org):
    """{chave: (origem, bytes)} exatamente como a telefonia desta empresa usa os avisos padrao."""
    result = {}
    with zipfile.ZipFile(io.BytesIO(standard.verified_pack())) as pack:
        for voice in VOICES:
            wait = standard.wav(standard.samples(pack.read('catalogo/aguarde_atendimento_' + voice + '.wav')))
            supplement = standard.queue_supplement(org, voice)
            periodic = supplement['periodic'] if supplement is not None else wait
            result['periodic_' + voice] = ('custom' if supplement is not None else 'standard', periodic)
            if wait != periodic:
                result['wait_' + voice] = ('custom', wait)
            result['standard_' + voice] = ('custom', wait)
    return result


def sync_request(org, force=False):
    """Manifesto das previas a cada 10 minutos (e na partida); None fora da janela."""
    global _next_sync
    if not force and time.monotonic() < _next_sync:
        return None
    manifest = {key: {'source': source, 'sha': hashlib.sha256(raw).hexdigest()}
                for key, (source, raw) in preview_assets(org).items()}
    _next_sync = time.monotonic() + SYNC_INTERVAL_SECONDS
    return manifest


def publish_preview(agent, config, key, raw):
    """Envia uma previa assinada com a chave deste perfil."""
    match = re.fullmatch(r'(periodic|wait|standard)_(feminino|masculino)', key)
    if not match:
        raise CatalogError('Previa desconhecida.')
    notice, voice = match.groups()
    parsed = urllib.parse.urlsplit(config['url'])
    if parsed.scheme != 'https' or parsed.path != '/functions/v1/union-pbx-agent' or parsed.query or parsed.fragment or parsed.username or parsed.password:
        raise CatalogError('Endereco da ponte inesperado.')
    endpoint = urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, '/functions/v1/union-pbx-queue-preview', '', ''))
    digest = hashlib.sha256(raw).hexdigest()
    timestamp = str(int(time.time() * 1000))
    message = '\n'.join(('union-pbx-queue-preview-v1', config['agent_id'], timestamp, voice, notice, digest, str(len(raw)))).encode()
    with tempfile.NamedTemporaryFile() as source:
        source.write(message)
        source.flush()
        signature = base64.b64encode(subprocess.check_output(
            ['openssl', 'pkeyutl', '-sign', '-inkey', str(agent.PRIVATE_KEY), '-rawin', '-in', source.name])).decode()
    request = urllib.request.Request(endpoint, data=raw, method='POST', headers={
        'Content-Type': 'audio/wav', 'Content-Length': str(len(raw)), 'X-Pbx-Agent': config['agent_id'],
        'X-Pbx-Time': timestamp, 'X-Pbx-Voice': voice, 'X-Pbx-Notice': notice, 'X-Pbx-SHA256': digest, 'X-Pbx-Signature': signature})
    with urllib.request.urlopen(request, timeout=30) as response:
        if json.load(response).get('ok') is not True:
            raise CatalogError('Publicacao nao confirmada.')


def publish_requested(agent, config, keys):
    """Publica o que a ponte pediu; falha isolada e tentada de novo no proximo ciclo de sincronizacao."""
    if not isinstance(keys, list) or not keys:
        return 0
    assets = preview_assets(config['organization_id'])
    published = 0
    for key in keys[:8]:
        if key in assets:
            publish_preview(agent, config, key, assets[key][1])
            published += 1
    return published


def capability():
    """So anuncia o catalogo quando ha onde gravar audios e o pacote de voz padrao esta integro."""
    return SOUNDS.is_dir() and not SOUNDS.is_symlink() and os.access(SOUNDS, os.W_OK) and standard.pack_ready()
