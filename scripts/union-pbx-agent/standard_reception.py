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

# Tenant-scoped supplement: the original standard voice pack is unchanged.
QUEUE_SUPPLEMENT_SHA256='8ef729142c7a22edb819970eacec13d5eb324af62607701abe9f4b69962f2ab6'
QUEUE_SUPPLEMENT_ORG='00000000-0000-4000-8000-000000000001'
def queue_supplement(org,voice):
    if org!=QUEUE_SUPPLEMENT_ORG:return None
    path=Path('/etc/union-pbx-agent/tenants')/org/'queue-voice-supplement.zip'
    if path.is_symlink():raise ValueError('Pacote de espera inseguro.')
    if not path.exists():return None
    stat=path.stat()
    if not path.is_file() or stat.st_uid!=0 or stat.st_mode&0o022 or not 0<stat.st_size<=1000000:
        raise ValueError('Pacote de espera inseguro.')
    raw=path.read_bytes()
    if hashlib.sha256(raw).hexdigest()!=QUEUE_SUPPLEMENT_SHA256:
        raise ValueError('Pacote de espera divergente.')
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        return {role:wav(samples(archive.read('catalogo/'+key+'_'+voice+'.wav')))
                for role,key in (('busy','atendentes_ocupados'),('periodic','aguarde_atendimento'))}

# Separate timeout pack so the installed busy and periodic audio is preserved.
QUEUE_TIMEOUT_SHA256='39004017c2a2d5c956a38f885bfe1a21f23e305f9fafb7aa3619ced403bbabdb'
QUEUE_TIMEOUT_PACK=Path('/etc/union-pbx-agent/tenants')/QUEUE_SUPPLEMENT_ORG/'queue-timeout-supplement.zip'

def queue_timeout_asset(org,voice):
    if org!=QUEUE_SUPPLEMENT_ORG:return None
    if voice not in ('feminino','masculino'):raise ValueError('Voz invalida.')
    path=QUEUE_TIMEOUT_PACK
    if path.is_symlink():raise ValueError('Pacote de encerramento inseguro.')
    if not path.exists():return None
    stat=path.stat()
    if not path.is_file() or stat.st_uid!=0 or stat.st_mode&0o022 or not 0<stat.st_size<=1000000:
        raise ValueError('Pacote de encerramento inseguro.')
    raw=path.read_bytes()
    if hashlib.sha256(raw).hexdigest()!=QUEUE_TIMEOUT_SHA256:
        raise ValueError('Pacote de encerramento divergente.')
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        return wav(samples(archive.read('catalogo/tempo_espera_excedido_'+voice+'.wav')))

def standard_assets(org,voice,group,include_welcome=True,overrides=None):
    """overrides: {funcao: amostras PCM} escolhidas no catalogo da Union para esta fila."""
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
        supplement=queue_supplement(org,voice)
        if supplement is not None:
            result['busy']=store(org,supplement['busy'],group)
            result['periodic']=store(org,supplement['periodic'],group)
        timeout=queue_timeout_asset(org,voice)
        if timeout is not None:result['timeout']=store(org,timeout,group)
        for role,data in (overrides or {}).items():
            if role in ('welcome','wait','periodic','timeout','busy'):result[role]=store(org,wav(data),group)
        return result

def transfer_asset(org,voice,group):
    if voice not in ('feminino','masculino'):raise ValueError('Voz invalida.')
    with zipfile.ZipFile(io.BytesIO(verified_pack())) as z:
        info=z.getinfo('catalogo/transferencia_'+voice+'.wav')
        if not 0<info.file_size<=1000000:raise ValueError('Aviso de transferencia invalido.')
        return store(org,wav(samples(z.read(info))),group)

# Fixed phrases; never interpolate tenant-provided paths or freeform text.
MENU_PHRASES=frozenset(["menu_assistencia","menu_atendente","menu_comercial","menu_financeiro","menu_garantia","menu_orcamento","menu_ordem_servico","menu_recepcao","menu_suporte","menu_vendas"])
def native_flow_assets(org,config,group,overrides=None):
    """Materialize fixed audio and return compiler metadata, never signed URLs."""
    import uuid
    voice=config.get('voice')
    if voice not in ('feminino','masculino'):raise ValueError('Voz nativa invalida.')
    options=config.get('options')
    choices=config.get('phrases')
    if not isinstance(options,list) or len(options)>10 or not isinstance(choices,dict):
        raise ValueError('Menu nativo invalido.')
    digits=[option.get('digit') for option in options if isinstance(option,dict)]
    if len(digits)!=len(options) or any(not isinstance(d,str) or d not in '0123456789' or len(d)!=1 for d in digits) or len(set(digits))!=len(digits) or set(choices)!=set(digits) or any(not isinstance(x,str) or x not in MENU_PHRASES for x in choices.values()):
        raise ValueError('Frases ou teclas invalidas.')
    roles={};metadata={}
    with zipfile.ZipFile(io.BytesIO(verified_pack())) as z:
        def read(key):
            info=z.getinfo('catalogo/'+key+'_'+voice+'.wav')
            if info.file_size>1000000:raise ValueError('Aviso padrao excede o limite.')
            return samples(z.read(info))
        chosen=overrides or {}
        def add(role,data):
            raw=wav(data);stem=store(org,raw,group)
            basename=stem.rsplit('/',1)[-1]
            pid=str(uuid.UUID(basename.split('-',1)[0]))
            digest=hashlib.sha256(raw).hexdigest()
            roles[role]=pid
            metadata[pid]={'id':pid,'organization_id':org,'sha256':digest,
                           'duration_seconds':len(data)/16000,'size_bytes':len(raw)}
        if config.get('schedule_enabled') is True:
            add('closed',chosen.get('closed') or read('fora_horario'));add('holiday',chosen.get('holiday') or read('feriado'))
        if config.get('mode')=='menu':
            if not digits:raise ValueError('Menu sem opcoes.')
            if 'welcome' in chosen:add('welcome',chosen['welcome'])
            elif config.get('welcome_id') is None:add('welcome',read('boas_vindas'))
            else:roles['welcome']=config['welcome_id']
            fragments=[read('menu_inicio')]
            for digit in sorted(digits):fragments.extend([read(choices[digit]),read('digite_'+digit)])
            combined=b''.join(fragment+(b'\0\0'*(1600 if i%2==0 else 400) if i<len(fragments)-1 else b'') for i,fragment in enumerate(fragments))
            if len(combined)>960000:raise ValueError('Menu ultrapassa 60 segundos.')
            add('menu',combined);add('invalid',read('opcao_invalida'));add('no_input',read('sem_opcao'));add('transfer',read('transferencia'))
        elif config.get('mode')!='direct' or digits or config.get('welcome_id') is not None:
            raise ValueError('Modo direto invalido.')
    return roles,list(metadata.values())
