#!/usr/bin/env python3
"""Pacote assinado (Ed25519) das versoes oficiais do PABX.

O mesmo modulo monta e assina na publicacao e verifica na VPS. A VPS so aceita pacote assinado por uma chave
publica que ELA ja tem em release-keys.json; o servidor que entrega o pacote nao e considerado confiavel.

  python3 release_signing.py build <saida> --sequence N --commit SHA --key chave.pem [--note TEXTO]...
"""
import argparse
import base64
import gzip
import hashlib
import io
import json
import re
import subprocess
import tarfile
import tempfile
import time
from pathlib import Path

import release

PRODUCT = 'union-pbx'
FORMAT = 1
# Alem dos modulos de release.json.
EXTRA_FILES = ('release.json', 'install-provisioner.sh', 'verify-agent-upgrade.py', 'union-pbx-provisioner.service',
               'union-pbx-agent@.service', 'union-pbx-updater.service', 'release-keys.json')
MAX_PACKAGE_BYTES = 4 * 1024 * 1024
MAX_MANIFEST_BYTES = 32 * 1024
SPKI_PREFIX = bytes.fromhex('302a300506032b6570032100')
_VERSION = re.compile(r'^\d{1,4}\.\d{1,4}\.\d{1,4}$')
_NAME = re.compile(r'^[A-Za-z0-9][A-Za-z0-9_@.-]{0,80}$')
_SHA = re.compile(r'^[a-f0-9]{64}$')


class ReleaseError(ValueError):
    pass


def version_key(value):
    if not isinstance(value, str) or not _VERSION.match(value):
        raise ReleaseError('Versao invalida.')
    return tuple(int(part) for part in value.split('.'))


def package_names(folder):
    return sorted(set(release.MODULES) | set(EXTRA_FILES))


def _content(path):
    return Path(path).read_bytes().replace(b'\r\n', b'\n')


def build_package(folder):
    """tar.gz deterministico (LF, sem datas nem donos): o mesmo codigo gera o mesmo pacote."""
    folder = Path(folder)
    buffer, files = io.BytesIO(), {}
    with gzip.GzipFile(filename='', mode='wb', fileobj=buffer, mtime=0) as compressed:
        with tarfile.open(mode='w', fileobj=compressed, format=tarfile.USTAR_FORMAT) as archive:
            for name in package_names(folder):
                content = _content(folder / name)
                files[name] = hashlib.sha256(content).hexdigest()
                member = tarfile.TarInfo(name)
                member.size, member.mode, member.mtime = len(content), 0o755, 0
                archive.addfile(member, io.BytesIO(content))
    return buffer.getvalue(), files


def build_manifest(package, files, *, version, sequence, commit, key_id, notes=(), min_version='2.0.0', created_at=None):
    version_key(version)
    version_key(min_version)
    if type(sequence) is not int or sequence < 1:
        raise ReleaseError('Sequencia invalida.')
    document = {'product': PRODUCT, 'format': FORMAT, 'version': version, 'sequence': sequence, 'commit': commit,
                'created_at': created_at or time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'key_id': key_id,
                'min_version': min_version, 'notes': [str(note)[:200] for note in notes][:20],
                'package': {'sha256': hashlib.sha256(package).hexdigest(), 'size': len(package)}, 'files': files}
    return json.dumps(document, sort_keys=True, separators=(',', ':'), ensure_ascii=True).encode()


def _openssl(arguments):
    return subprocess.run(['openssl', *arguments], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30, check=False)


def sign(manifest, private_key):
    with tempfile.TemporaryDirectory() as folder:
        source, target = Path(folder) / 'manifest', Path(folder) / 'signature'
        source.write_bytes(manifest)
        result = _openssl(['pkeyutl', '-sign', '-inkey', str(private_key), '-rawin', '-in', str(source), '-out', str(target)])
        if result.returncode != 0:
            raise ReleaseError('Nao foi possivel assinar a versao.')
        return base64.b64encode(target.read_bytes()).decode()


def load_keys(path):
    """{id: chave publica de 32 bytes} das chaves vigentes; revogadas ficam de fora."""
    document = json.loads(Path(path).read_text())
    revoked = set(document.get('revoked', []))
    keys = {}
    for item in document.get('keys', []):
        raw = base64.b64decode(item['public_key'], validate=True)
        if len(raw) == 32 and item['id'] not in revoked:
            keys[item['id']] = raw
    return keys


def key_id_of(private_key, keys):
    """Identificador, na lista publica, da chave privada em uso."""
    with tempfile.TemporaryDirectory() as folder:
        public = Path(folder) / 'public.der'
        if _openssl(['pkey', '-in', str(private_key), '-pubout', '-outform', 'DER', '-out', str(public)]).returncode != 0:
            raise ReleaseError('Chave privada invalida.')
        raw = public.read_bytes()[len(SPKI_PREFIX):]
    for key_id, known in keys.items():
        if known == raw:
            return key_id
    raise ReleaseError('A chave de publicacao nao esta em release-keys.json.')


def verify(manifest, signature, keys):
    """Devolve o manifesto ja conferido. Nada do conteudo e usado antes da assinatura valer."""
    if not isinstance(manifest, bytes) or not 0 < len(manifest) <= MAX_MANIFEST_BYTES:
        raise ReleaseError('Manifesto invalido.')
    try:
        raw_signature = base64.b64decode(signature, validate=True)
    except (ValueError, TypeError):
        raise ReleaseError('Assinatura invalida.') from None
    valid = None
    with tempfile.TemporaryDirectory() as folder:
        source, proof = Path(folder) / 'manifest', Path(folder) / 'signature'
        source.write_bytes(manifest)
        proof.write_bytes(raw_signature)
        for key_id, raw in keys.items():
            public = Path(folder) / 'public.der'
            public.write_bytes(SPKI_PREFIX + raw)
            result = _openssl(['pkeyutl', '-verify', '-pubin', '-keyform', 'DER', '-inkey', str(public), '-rawin',
                               '-in', str(source), '-sigfile', str(proof)])
            if result.returncode == 0:
                valid = key_id
                break
    if valid is None:
        raise ReleaseError('Assinatura nao reconhecida por nenhuma chave confiavel.')
    document = json.loads(manifest)
    package, files = document.get('package'), document.get('files')
    if (document.get('product') != PRODUCT or document.get('format') != FORMAT or document.get('key_id') != valid
            or type(document.get('sequence')) is not int or document['sequence'] < 1
            or not isinstance(package, dict) or not _SHA.match(str(package.get('sha256')))
            or type(package.get('size')) is not int or not 0 < package['size'] <= MAX_PACKAGE_BYTES
            or not isinstance(files, dict) or not files
            or any(not _NAME.match(name) or not _SHA.match(str(digest)) for name, digest in files.items())):
        raise ReleaseError('Manifesto assinado fora do formato.')
    version_key(document.get('version'))
    version_key(document.get('min_version'))
    return document


def extract(package, document, target):
    """Extrai somente os arquivos declarados no manifesto, conferindo cada um. Sem caminhos nem links."""
    if len(package) != document['package']['size'] or hashlib.sha256(package).hexdigest() != document['package']['sha256']:
        raise ReleaseError('Pacote adulterado ou incompleto.')
    target = Path(target)
    target.mkdir(mode=0o700, parents=True, exist_ok=False)
    seen = set()
    with tarfile.open(fileobj=io.BytesIO(package), mode='r:gz') as archive:
        for member in archive:
            name = member.name
            if not member.isfile() or not _NAME.match(name) or name not in document['files'] or name in seen \
                    or member.size > MAX_PACKAGE_BYTES:
                raise ReleaseError('Conteudo inesperado no pacote.')
            content = archive.extractfile(member).read()
            if hashlib.sha256(content).hexdigest() != document['files'][name]:
                raise ReleaseError('Arquivo diferente do assinado.')
            (target / name).write_bytes(content)
            seen.add(name)
    if seen != set(document['files']):
        raise ReleaseError('Pacote sem todos os arquivos assinados.')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest='action', required=True)
    build = actions.add_parser('build')
    build.add_argument('output')
    build.add_argument('--sequence', type=int, required=True)
    build.add_argument('--commit', required=True)
    build.add_argument('--key', required=True)
    build.add_argument('--note', action='append', default=[])
    args = parser.parse_args(argv)
    folder = Path(__file__).resolve().parent
    if release.installed_report(folder)['drift']:
        raise ReleaseError('release.json desatualizado; rode release.py write.')
    keys = load_keys(folder / 'release-keys.json')
    package, files = build_package(folder)
    manifest = build_manifest(package, files, version=release.VERSION, sequence=args.sequence, commit=args.commit,
                              key_id=key_id_of(args.key, keys), notes=args.note)
    signature = sign(manifest, args.key)
    # Confere com a chave publica versionada: chave errada falha aqui, antes de publicar.
    verify(manifest, signature, keys)
    output = Path(args.output)
    output.mkdir(parents=True, exist_ok=True)
    (output / 'package.tar.gz').write_bytes(package)
    (output / 'manifest.json').write_bytes(manifest)
    (output / 'manifest.sig').write_text(signature)
    print('Versao ' + release.VERSION + ' (sequencia ' + str(args.sequence) + ') assinada.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
