#!/usr/bin/env python3
"""Configure one already provisioned queue's optional local reception.

Dry-run by default. Never modifies trunks, DID bindings or other queues.
Uses the agent's existing locked, rollback-aware queue provisioning path.
The licensed WAV archive is supplied locally, not committed to Git.
"""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import sys
import uuid
import wave
import zipfile

import agent


SOUNDS = Path('/var/lib/asterisk/sounds/union')


def samples(raw):
    if not 44 <= len(raw) <= 1000000:
        raise ValueError('Tamanho do WAV invalido.')
    with wave.open(io.BytesIO(raw), 'rb') as w:
        if (w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getcomptype()) != (1, 2, 8000, 'NONE'):
            raise ValueError('Use os WAV mono PCM16 de 8 kHz do pacote preparado.')
        count = w.getnframes()
        if not 0 < count <= 480000:
            raise ValueError('Duracao do WAV invalida.')
        data = w.readframes(count)
        if len(data) != count * 2:
            raise ValueError('WAV incompleto.')
        return data


def wav(data):
    out = io.BytesIO()
    with wave.open(out, 'wb') as w:
        w.setparams((1, 2, 8000, 0, 'NONE', 'not compressed'))
        w.writeframes(data)
    return out.getvalue()


def read_pack(path, voice):
    if voice not in ('feminino', 'masculino'):
        raise ValueError('Voz invalida.')
    with zipfile.ZipFile(path) as archive:
        def read(key):
            info = archive.getinfo('catalogo/' + key + '_' + voice + '.wav')
            if info.file_size > 1000000:
                raise ValueError('Arquivo do pacote muito grande.')
            return samples(archive.read(info))
        welcome = read('boas_vindas')
        wait = read('aguarde_atendimento')
        combined = welcome + b'\0\0' * 1600 + wait
        if len(combined) > 960000:
            raise ValueError('Recepcao excede 60 segundos.')
        return {'welcome': wav(combined), 'periodic': wav(wait),
                'timeout': wav(read('encerramento'))}


def secure_dir(path, group):
    if path.is_symlink():
        raise ValueError('Diretorio de audio inseguro.')
    if not path.exists():
        path.mkdir(mode=0o750)
        os.chown(path, 0, group)
    if not path.is_dir() or path.stat().st_mode & 0o022:
        raise ValueError('Diretorio de audio gravavel por terceiros.')


def store(org, data, group):
    digest = hashlib.sha256(data).hexdigest()
    key = uuid.uuid5(uuid.UUID(org), 'union-reception:' + digest).hex
    secure_dir(SOUNDS, group)
    parent = SOUNDS / uuid.UUID(org).hex
    secure_dir(parent, group)
    path = parent / (key + '-' + digest + '.wav')
    if path.is_symlink():
        raise ValueError('Destino de audio inseguro.')
    if path.exists():
        if not path.is_file() or path.stat().st_size != len(data) or path.read_bytes() != data:
            raise ValueError('Audio existente divergente.')
    else:
        agent.write_atomic(path, data, 0o640, group)
    return 'union/' + uuid.UUID(org).hex + '/' + path.stem


def read_config(path):
    if path.is_symlink():
        raise ValueError('Configuracao insegura.')
    if not path.exists():
        return None, {}
    if not path.is_file() or path.stat().st_uid != 0 or path.stat().st_mode & 0o022:
        raise ValueError('Configuracao insegura.')
    raw = path.read_bytes()
    document = json.loads(raw)
    if not isinstance(document, dict):
        raise ValueError('Configuracao de recepcao invalida.')
    return raw, document


def configure(args):
    org = str(uuid.UUID(json.loads(agent.AGENT_CONFIG.read_text())['organization_id']))
    queues = [q for q in agent.queue_states().values()
              if q.get('organization_id') == org and q.get('enabled')]
    if args.list:
        for q in sorted(queues, key=lambda row: row['test_extension']):
            print(q['test_extension'], q['name'])
        return
    matches = [q for q in queues if q['test_extension'] == args.queue]
    if len(matches) != 1:
        raise ValueError('Escolha uma fila ativa desta empresa com --list.')
    queue = matches[0]
    assets = {} if args.disable else read_pack(args.pack, args.voice)
    path = agent.CONFIG_DIR / 'queue-reception.json'
    old, document = read_config(path)
    print('Fila:', queue['test_extension'], queue['name'])
    print('Recepcao:', 'desativar' if args.disable else args.voice)
    if not args.disable:
        for name, data in assets.items():
            print(name, round(len(samples(data)) / 16000, 2), 's')
        print('Intervalo:', args.interval, 's')
    if not args.apply:
        print('PREVIEW: nenhuma configuracao foi alterada.')
        return
    if not hasattr(agent, 'queue_reception'):
        raise ValueError('Atualize o agente para a versao com recepcao opcional.')
    agent.assert_no_calls()
    group = agent.grp.getgrnam('asterisk').gr_gid
    if args.disable:
        document.pop(queue['id'], None)
    else:
        document[queue['id']] = {k: store(org, v, group) for k, v in assets.items()}
        document[queue['id']]['interval'] = args.interval
    # A failed queue apply restores the previous dialplan via the agent;
    # restore the reception preference as well so later reloads stay consistent.
    try:
        agent.write_atomic(path, agent.json_bytes(document), 0o600)
        agent.queue_reception(queue)
        agent.apply_queue_job(queue, org)
    except BaseException:
        if old is None:
            path.unlink(missing_ok=True)
        else:
            agent.write_atomic(path, old, 0o600)
        raise
    print('Recepcao aplicada. Teste discando', queue['test_extension'],
          'antes de alterar qualquer destino externo.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--profile', help='UUID do perfil; omitir para o perfil legado')
    parser.add_argument('--queue', type=int)
    parser.add_argument('--pack', type=Path)
    parser.add_argument('--voice', choices=['feminino', 'masculino'], default='feminino')
    parser.add_argument('--interval', type=int, default=30)
    parser.add_argument('--list', action='store_true')
    parser.add_argument('--disable', action='store_true')
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    if not args.list and (args.queue is None or not 850 <= args.queue <= 899 or
                          (not args.disable and args.pack is None) or not 15 <= args.interval <= 120):
        parser.error('Informe --queue, --pack (ou --disable) e intervalo de 15 a 120 segundos.')
    try:
        agent.require_root()
        if args.profile:
            agent.select_organization(args.profile)
        with agent.operation_lock():
            configure(args)
    except Exception as exc:
        print('Erro:', str(exc), file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
