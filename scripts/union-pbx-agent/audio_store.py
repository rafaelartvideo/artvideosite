"""Uma copia fisica por SHA-256 dos audios instalados, e limpeza do que ninguem mais usa.

Os caminhos por empresa continuam os mesmos (o dialplan nao muda): arquivos identicos passam a ser links
de um unico conteudo em `.store`. Toda escrita de audio do PABX e atomica (arquivo novo e rename), entao
um link nunca e alterado no lugar.

Um arquivo so e removido depois de ficar 30 dias seguidos sem aparecer em nenhuma configuracao, estado ou
backup. Se alguma dessas fontes nao puder ser lida, nada e removido.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat
import time

SOUNDS = Path('/var/lib/asterisk/sounds/union')
STORE = '.store'
STATE = Path('/var/lib/union-pbx-agent/audio-unused.json')
# Onde um audio instalado pode estar citado: configuracoes do Asterisk, estado e backups do PABX.
REFERENCE_ROOTS = ('/etc/asterisk', '/var/lib/union-pbx-agent', '/root/union-provisioner-install-*')
UNUSED_GRACE_SECONDS = 30 * 24 * 3600
MAX_REFERENCE_BYTES = 8 * 1024 * 1024
_TENANT = re.compile(r'^[a-f0-9]{32}$')


class UnreadableReference(ValueError):
    """Uma fonte de referencias nao pode ser lida: nada e removido."""


def _digest(path):
    value = hashlib.sha256()
    with open(path, 'rb') as stream:
        for block in iter(lambda: stream.read(65536), b''):
            value.update(block)
    return value.hexdigest()


def tenant_files(root):
    """Arquivos .wav das pastas de empresa; links simbolicos sao ignorados."""
    root = Path(root)
    for folder in sorted(root.iterdir()):
        if not _TENANT.match(folder.name) or folder.is_symlink() or not folder.is_dir():
            continue
        for base, _, names in os.walk(folder):
            for name in sorted(names):
                path = Path(base) / name
                if name.endswith('.wav') and not name.startswith('.') and stat.S_ISREG(os.lstat(path).st_mode):
                    yield path


def dedupe(root=SOUNDS):
    """Liga arquivos identicos ao mesmo conteudo. Devolve o consumo logico e o fisico."""
    root = Path(root)
    store = root / STORE
    if not store.exists():
        store.mkdir(mode=0o750)
        if hasattr(os, 'chown'):
            os.chown(store, -1, os.stat(root).st_gid)
    if store.is_symlink():
        raise ValueError('Repositorio de audio inseguro.')
    for path in tenant_files(root):
        info = os.lstat(path)
        digest = _digest(path)
        target = store / (digest + '.wav')
        if not target.exists():
            os.link(path, target)
            continue
        other = os.lstat(target)
        if (other.st_dev, other.st_ino) == (info.st_dev, info.st_ino):
            continue
        # Dono e permissao pertencem ao conteudo compartilhado: so liga quando sao identicos.
        if not stat.S_ISREG(other.st_mode) or (other.st_uid, other.st_gid, other.st_mode) != (info.st_uid, info.st_gid, info.st_mode) \
                or _digest(target) != digest:
            continue
        temporary = path.with_name('.dedupe-' + secrets.token_hex(8))
        os.link(target, temporary)
        try:
            if os.lstat(path).st_ino == info.st_ino:  # nao sobrescreve o que mudou nesse intervalo
                os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)
    return usage(root)


def usage(root=SOUNDS):
    logical, physical = 0, {}
    for path in tenant_files(root):
        info = os.lstat(path)
        logical += info.st_size
        physical[(info.st_dev, info.st_ino)] = info.st_size
    return {'logical_bytes': logical, 'physical_bytes': sum(physical.values()),
            'saved_bytes': logical - sum(physical.values()), 'files': len(physical)}


def referenced(keys, roots=REFERENCE_ROOTS, ignore=()):
    """Quais das chaves aparecem em alguma fonte. Um arquivo por vez: o provisionador tem pouca memoria."""
    pending, found, read, ignored = set(keys), set(), 0, {Path(item) for item in ignore}

    def failed(error):
        raise UnreadableReference(str(error.filename))

    for pattern in roots:
        base = Path(pattern)
        folders = [base] if '*' not in pattern else list(base.parent.glob(base.name))
        for folder in folders:
            if not folder.exists():
                continue
            for current, _, names in os.walk(folder, onerror=failed):
                for name in names:
                    path = Path(current) / name
                    if path in ignored or name.endswith(('.wav', '.zip', '.gz', '.pem')):
                        continue
                    try:
                        info = os.lstat(path)
                        if not stat.S_ISREG(info.st_mode):
                            continue
                        if info.st_size > MAX_REFERENCE_BYTES:
                            raise UnreadableReference(str(path))
                        content = path.read_bytes()
                    except OSError:
                        raise UnreadableReference(str(path)) from None
                    read += 1
                    matched = {key for key in pending if key in content}
                    found |= matched
                    pending -= matched
    if not read:
        raise UnreadableReference('sem referencias')
    return found


def _keys(path):
    """Como o arquivo aparece nas referencias: o nome sem extensao, ou a pasta da musica de espera."""
    return [path.parent.name.encode()] if path.parent.name.startswith('moh-') else [path.stem.encode()]


def clean(root=SOUNDS, roots=REFERENCE_ROOTS, state=STATE, now=None):
    """Remove o que ficou sem referencia durante todo o prazo. Devolve quantos arquivos sairam."""
    root, state, now = Path(root), Path(state), now or time.time()
    candidates = list(tenant_files(root))
    used = referenced({key for path in candidates for key in _keys(path)}, roots, ignore=(state,))
    try:
        seen = json.loads(state.read_text())
        seen = seen if isinstance(seen, dict) else {}
    except (OSError, ValueError):
        seen = {}
    pending, removed = {}, 0
    for path in candidates:
        if any(key in used for key in _keys(path)):
            continue
        name = path.relative_to(root).as_posix()
        since = seen.get(name) if type(seen.get(name)) in (int, float) else now
        if now - since >= UNUSED_GRACE_SECONDS:
            path.unlink()
            removed += 1
        else:
            pending[name] = since
    store = root / STORE
    if store.is_dir() and not store.is_symlink():
        for path in store.glob('*.wav'):
            if os.lstat(path).st_nlink == 1:  # nenhuma empresa aponta mais para este conteudo
                path.unlink()
    state.write_text(json.dumps(pending))
    return removed
