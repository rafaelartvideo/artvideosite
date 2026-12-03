"""Fixed Union voice resources; no tenant upload or catalog administration.
The root operator installs the supplied archive once. No licensed WAVs are
published in Git. The archive identity is pinned and all playback files are
materialized into the existing tenant-specific sound namespace.
"""
import hashlib
import io
import os
from pathlib import Path
import zipfile

from configure_queue_reception import samples,wav,store

PACK=Path('/etc/union-pbx-agent/standard-voice-pack.zip')
PACK_SHA256='c814e54de4278ec57acbf3565aeea8a6bb08aa6bf65e2cd8984a9adfab86b6ed'

def verified_pack():
    if PACK.is_symlink() or not PACK.is_file():
        raise ValueError('Pacote de voz padrao nao instalado.')
    stat=PACK.stat()
    if stat.st_uid!=0 or stat.st_mode&0o022 or not 0<stat.st_size<=5000000:
        raise ValueError('Pacote de voz padrao inseguro.')
    data=PACK.read_bytes()
    if hashlib.sha256(data).hexdigest()!=PACK_SHA256:
        raise ValueError('Pacote de voz padrao divergente.')
    return data

def pack_ready():
    try:verified_pack();return True
    except (OSError,ValueError):return False

def standard_assets(org,voice,group,include_welcome=True):
    if voice not in ('feminino','masculino'):
        raise ValueError('Voz invalida.')
    with zipfile.ZipFile(io.BytesIO(verified_pack())) as z:
        def read(key):
            info=z.getinfo('catalogo/'+key+'_'+voice+'.wav')
            if info.file_size>1000000:raise ValueError('Aviso padrao excede o limite.')
            return wav(samples(z.read(info)))
        wait=store(org,read('aguarde_atendimento'),group)
        result={'wait':wait,'periodic':wait,'timeout':store(org,read('encerramento'),group)}
        if include_welcome:result['welcome']=store(org,read('boas_vindas'),group)
        return result
