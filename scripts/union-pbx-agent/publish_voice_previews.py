#!/usr/bin/env python3
"""One-time, idempotent provisioning of the two fixed voice previews.
Uses the existing platform agent key; does not change its sequence, service,
dialplan, SIP registration or queue settings. No credential leaves the VPS.
"""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile

PACK_SHA='c814e54de4278ec57acbf3565aeea8a6bb08aa6bf65e2cd8984a9adfab86b6ed'
SAMPLES={
 'feminino':(82416,'d644e6de03c4896373702404c01ca2523afbb38ada27f12d4330626082a5668f'),
 'masculino':(86596,'1f7bcf9ba175c5c6b9bf69e46790218f6395fef12696f5bf5f93bfccfb1efbc6')
}

def read_samples(pack):
    if pack.stat().st_size>5000000 or hashlib.sha256(pack.read_bytes()).hexdigest()!=PACK_SHA:
        raise ValueError('Pacote original divergente.')
    result={}
    with zipfile.ZipFile(pack) as archive:
        for voice,(size,digest) in SAMPLES.items():
            info=archive.getinfo('catalogo/boas_vindas_'+voice+'.wav')
            if info.file_size!=size:raise ValueError('Tamanho divergente: '+voice)
            raw=archive.read(info)
            if hashlib.sha256(raw).hexdigest()!=digest:raise ValueError('SHA divergente: '+voice)
            result[voice]=raw
    return result

def publish(pack):
    sys.path.insert(0,'/opt/union-pbx-agent')
    import agent
    agent.require_root()
    config=json.loads(agent.AGENT_CONFIG.read_text())
    agent.validate_profile_config(config)
    parsed=urllib.parse.urlsplit(config['url'])
    if parsed.scheme!='https' or parsed.path!='/functions/v1/union-pbx-agent' or parsed.query or parsed.fragment or parsed.username or parsed.password:
        raise ValueError('Endereco da ponte inesperado.')
    endpoint=urllib.parse.urlunsplit((parsed.scheme,parsed.netloc,'/functions/v1/union-pbx-voice-bootstrap','',''))
    for voice,raw in read_samples(pack).items():
        timestamp=str(int(time.time()*1000))
        message='\n'.join(('union-pbx-voice-bootstrap-v1',config['agent_id'],timestamp,voice,SAMPLES[voice][1])).encode()
        with tempfile.NamedTemporaryFile() as source:
            source.write(message);source.flush()
            signature=base64.b64encode(subprocess.check_output(['openssl','pkeyutl','-sign','-inkey',str(agent.PRIVATE_KEY),'-rawin','-in',source.name])).decode()
        request=urllib.request.Request(endpoint,data=raw,method='POST',headers={
            'Content-Type':'audio/wav','Content-Length':str(len(raw)),
            'X-Pbx-Agent':config['agent_id'],'X-Pbx-Time':timestamp,'X-Pbx-Voice':voice,'X-Pbx-Signature':signature})
        with urllib.request.urlopen(request,timeout=30) as response:
            if json.load(response).get('ok') is not True:raise ValueError('Publicacao nao confirmada.')
        print('Previa '+voice+': publicada',flush=True)

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--pack',type=Path,default=Path('/root/Union_World_URA_preparada.zip'))
    args=parser.parse_args()
    try:publish(args.pack)
    except urllib.error.HTTPError as exc:
        print('Publicacao HTTP '+str(exc.code)+': '+exc.read(512).decode(errors='replace'),file=sys.stderr);sys.exit(1)
    except Exception as exc:print('Erro: '+str(exc),file=sys.stderr);sys.exit(1)
