#!/usr/bin/env python3
"""Publish the exact repeated WAV for the selected local profile; read-only for Asterisk."""
import argparse,base64,hashlib,io,json,subprocess,tempfile,time,urllib.parse,urllib.request,zipfile,sys
sys.path.insert(0,'/opt/union-pbx-agent')
import agent
import standard_reception as s

def publish(profile,standard=False):
    agent.require_root()
    if profile:agent.select_profile(profile)
    config=json.loads(agent.AGENT_CONFIG.read_text())
    agent.validate_profile_config(config)
    org=config['organization_id']
    parsed=urllib.parse.urlsplit(config['url'])
    if parsed.scheme!='https' or parsed.path!='/functions/v1/union-pbx-agent' or parsed.query or parsed.fragment or parsed.username or parsed.password:raise ValueError('Endereco da ponte inesperado.')
    endpoint=urllib.parse.urlunsplit((parsed.scheme,parsed.netloc,'/functions/v1/union-pbx-queue-preview','',''))
    with zipfile.ZipFile(io.BytesIO(s.verified_pack())) as pack:
        for voice in ('feminino','masculino'):
            supplement=s.queue_supplement(org,voice)
            wait=s.wav(s.samples(pack.read('catalogo/aguarde_atendimento_'+voice+'.wav')))
            periodic=supplement['periodic'] if supplement is not None else wait
            for notice,raw in ([('standard',wait)] if standard else [('periodic',periodic)]+([('wait',wait)] if wait!=periodic else [])):
                digest=hashlib.sha256(raw).hexdigest()
                timestamp=str(int(time.time()*1000))
                message='\n'.join(('union-pbx-queue-preview-v1',config['agent_id'],timestamp,voice,notice,digest,str(len(raw)))).encode()
                with tempfile.NamedTemporaryFile() as source:
                    source.write(message);source.flush()
                    signature=base64.b64encode(subprocess.check_output(['openssl','pkeyutl','-sign','-inkey',str(agent.PRIVATE_KEY),'-rawin','-in',source.name])).decode()
                request=urllib.request.Request(endpoint,data=raw,method='POST',headers={'Content-Type':'audio/wav','Content-Length':str(len(raw)),'X-Pbx-Agent':config['agent_id'],'X-Pbx-Time':timestamp,'X-Pbx-Voice':voice,'X-Pbx-Notice':notice,'X-Pbx-SHA256':digest,'X-Pbx-Signature':signature})
                with urllib.request.urlopen(request,timeout=30) as response:
                    if json.load(response).get('ok') is not True:raise ValueError('Publicacao nao confirmada.')
                print('Previa '+notice+' '+voice+': publicada',flush=True)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--profile');p.add_argument('--standard',action='store_true');args=p.parse_args();publish(args.profile,args.standard)
