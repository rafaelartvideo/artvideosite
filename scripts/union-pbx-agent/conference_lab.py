#!/usr/bin/env python3
"""Root-only, internal ConfBridge pilot. No SIP credentials, public routes or
production call redirects. This is NOT a browser-facing conference service."""
import argparse
from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import re
import secrets
import stat
import subprocess
import sys
import uuid

import agent
import universal_observer as observer

MAX_MEMBERS=4
ROOM_RE=re.compile(r'uwc-[a-f0-9]{28}')
ENDPOINT_RE=re.compile(r'uw-[a-f0-9]{32}')
CHANNEL_RE=re.compile(r'PJSIP/(uw-[a-f0-9]{32})-[a-f0-9A-F]{8,16}')
NUMBER_RE=re.compile(r'[1-9][0-9]{2,3}')


class ConferenceError(ValueError):
    pass


def fail(message):
    raise ConferenceError(message)


def identity(value):
    try:
        if not isinstance(value,str) or str(uuid.UUID(value))!=value:raise ValueError()
    except (ValueError,AttributeError):fail('Identidade de empresa invalida.')
    return value


def room_id(value):
    if not isinstance(value,str) or not ROOM_RE.fullmatch(value):
        fail('Identidade da sala invalida.')
    return value


def number(value):
    if not isinstance(value,str) or not NUMBER_RE.fullmatch(value) or 850<=int(value)<=900:
        fail('Selecione um ramal interno gerenciado.')
    return value


def trusted_json(path):
    try:
        fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC|os.O_NONBLOCK)
        with os.fdopen(fd,'rb') as f:
            st=os.fstat(f.fileno())
            if not stat.S_ISREG(st.st_mode) or st.st_uid!=0 or stat.S_IMODE(st.st_mode)!=0o600 or st.st_size>65536:
                fail('Arquivo local sem protecao obrigatoria.')
            return json.loads(f.read(65537))
    except (OSError,ValueError):fail('Estado local indisponivel ou invalido.')


def catalog(org,rows):
    """Accept only owned, enabled, exact managed PJSIP endpoints."""
    identity(org)
    result={};endpoints=set()
    for row in rows:
        if not isinstance(row,dict) or row.get('organization_id')!=org:
            fail('Ramal de outra empresa.')
        if row.get('enabled') is not True:continue
        n=row.get('number');e=row.get('endpoint')
        if type(n) is not int or not isinstance(e,str) or not ENDPOINT_RE.fullmatch(e):
            fail('Estado de ramal invalido.')
        key=number(str(n))
        if key in result or e in endpoints:fail('Ramal ou endpoint duplicado.')
        result[key]=e;endpoints.add(e)
    return result


def local_catalog(org):
    rows=[]
    for path in (agent.STATE_DIR/'extensions').glob('*.json'):
        row=trusted_json(path)
        if not isinstance(row,dict) or identity(row.get('id'))!=path.stem:
            fail('Identidade local de ramal divergente.')
        rows.append(row)
    return catalog(org,rows)


def plan_invites(numbers,owned,attempted,room):
    room_id(room)
    if not isinstance(numbers,list) or not numbers or len(numbers)>MAX_MEMBERS:
        fail('Quantidade de ramais invalida.')
    if len(set(numbers))!=len(numbers) or len(attempted)+len(numbers)>MAX_MEMBERS:
        fail('Limite de participantes ou ramal repetido.')
    commands=[]
    for n in numbers:
        number(n)
        endpoint=owned.get(n)
        if not endpoint or not ENDPOINT_RE.fullmatch(endpoint) or n in attempted or endpoint in attempted.values():
            fail('Ramal nao provisionado, repetido ou de outra empresa.')
        # No external patterns, Local channels, trunk dialing or caller input in the room.
        commands.append((n,endpoint,'channel originate PJSIP/'+endpoint+' application ConfBridge '+room))
    return commands


def parse_members(raw,room,attempted):
    """Fail closed on an unfamiliar response or a participant outside the pilot."""
    room_id(room)
    lines=[line.strip() for line in observer.cli_response(raw).splitlines() if line.strip()]
    if lines==["No conference bridge named '"+room+"' found!"]:return {}
    if len(lines)<2 or not lines[0].startswith('Channel ') or 'User Profile' not in lines[0] or 'Bridge Profile' not in lines[0] or not re.fullmatch(r'[=\s]+',lines[1]):
        fail('Lista de participantes nao confirmada.')
    reverse={v:k for k,v in attempted.items()};result={}
    for row in lines[2:]:
        parts=row.split()
        match=CHANNEL_RE.fullmatch(parts[0]) if parts else None
        if not match or match.group(1) not in reverse:fail('Participante inesperado; operacao bloqueada.')
        n=reverse[match.group(1)]
        if n in result:fail('Mais de um canal para o mesmo ramal.')
        flags=parts[1] if len(parts)>1 and re.fullmatch(r'[AMWEmw]+',parts[1]) else ''
        result[n]={'channel':parts[0],'muted':'m' in flags,'waiting':'w' in flags}
    return result


def participant_command(action,room,n,members):
    room_id(room);number(n)
    if action not in ('mute','unmute','kick'):fail('Acao de participante invalida.')
    member=members.get(n)
    channel=member.get('channel') if isinstance(member,dict) else None
    if not isinstance(channel,str) or not CHANNEL_RE.fullmatch(channel):
        fail('Participante nao confirmado nesta sala.')
    return 'confbridge '+action+' '+room+' '+channel


def check_idle_endpoints(invites,snapshot):
    if not isinstance(snapshot,dict) or snapshot.get('complete') is not True or not isinstance(snapshot.get('channels'),dict):
        fail('Estado dos canais indisponivel.')
    for _,endpoint,_ in invites:
        prefix='PJSIP/'+endpoint+'-'
        if any(str(row.get('channel','')).startswith(prefix) for row in snapshot['channels'].values()):
            fail('Um ramal selecionado esta em outra chamada.')


def cli(command,timeout=40):
    try:
        result=subprocess.run(['/usr/sbin/asterisk','-rx',command],capture_output=True,text=True,timeout=timeout,check=True)
    except (OSError,subprocess.SubprocessError):fail('Comando local sem confirmacao. Nao repetir automaticamente.')
    output=observer.cli_response(agent.strip_ansi(result.stdout))
    documentation=command in ('core show application ConfBridge','core show help channel originate')
    failure=r'(?im)^\s*(?:no such command|unable to connect|your application\(s\) is \(are\) not registered)'
    if not documentation:
        failure+=r'|^\s*(?:usage(?:\d+)?:|unable to\b|failed\b|error\b|\*\*\* No data provided|No participant(?:s| named)\b|No channel named\b)'
        if not command.startswith('confbridge list'):
            failure+=r'|^\s*No conference bridge named\b'
    if re.search(failure,output):
        fail('Asterisk nao confirmou '+command.split(' ')[0]+' '+command.split(' ')[1]+'.')
    return output


def room_directory():
    root=agent.STATE_DIR/'conference-lab'
    if root.is_symlink():fail('Diretorio da sala inseguro.')
    root.mkdir(mode=0o700,exist_ok=True)
    st=root.stat()
    if st.st_uid!=0 or stat.S_IMODE(st.st_mode)!=0o700:
        fail('Diretorio da sala sem protecao.')
    return root


def room_path(room):
    return room_directory()/(room_id(room)+'.json')


@contextmanager
def mutation_lock():
    fd=os.open(room_directory()/'control.lock',os.O_RDWR|os.O_CREAT|os.O_NOFOLLOW|os.O_CLOEXEC,0o600)
    try:
        st=os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_uid!=0 or stat.S_IMODE(st.st_mode)!=0o600:
            fail('Bloqueio de conferencia inseguro.')
        try:fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:fail('Outra operacao de conferencia em andamento.')
        yield
    finally:os.close(fd)


def read_room(org,room):
    data=trusted_json(room_path(room))
    if not isinstance(data,dict) or set(data)!={'organization_id','room','attempted','boot'} or data['organization_id']!=org or data['room']!=room:
        fail('Sala de outra empresa ou estado invalido.')
    if data['boot']!=observer.boot_epoch():fail('Sala pertence a outra execucao do Asterisk.')
    attempted=data['attempted']
    if not isinstance(attempted,dict) or not 2<=len(attempted)<=MAX_MEMBERS or len(set(attempted.values()))!=len(attempted):
        fail('Estado da sala invalido.')
    for n,e in attempted.items():
        number(n)
        if not isinstance(e,str) or not ENDPOINT_RE.fullmatch(e):fail('Endpoint de sala invalido.')
    return data


def read_members(data):
    return parse_members(cli('confbridge list '+data['room'],timeout=8),data['room'],data['attempted'])


def ensure_native():
    if not re.search(r"(?m)^\s*-= Info about Application 'ConfBridge' =-\s*$",cli('core show application ConfBridge',timeout=8)):
        fail('Aplicacao ConfBridge indisponivel.')
    if not re.search(r'(?m)^\s*Usage1: channel originate <tech/data> application <appname>',cli('core show help channel originate',timeout=8)):
        fail('Originate local indisponivel.')
    if not re.search(r'(?m)^Conference Bridge Name\s+Users\s+Marked\s+Locked\s+Muted\s*$',cli('confbridge list',timeout=8)):
        fail('Lista de conferencias indisponivel.')


def provisioned_invites(org,numbers,attempted,room):
    owned=local_catalog(org)
    invites=plan_invites(numbers,owned,attempted,room)
    for _,endpoint,_ in invites:
        detail=cli('pjsip show endpoint '+endpoint,timeout=8)
        if not re.search(r'(?m)^\s*Endpoint:\s+'+re.escape(endpoint)+r'\b',detail) or not agent.endpoint_matches_profile(detail):
            fail('Ramal nao confirmado no perfil isolado.')
    check_idle_endpoints(invites,observer.stable_snapshot())
    return invites


def submit_invite(data,invites,*,command=cli,write=agent.write_atomic):
    # Reserve the attempted leg before originating. An uncertain result must
    # never cause an automatic retry or a duplicate SIP call.
    for n,endpoint,cmd in invites:
        data['attempted'][n]=endpoint
        write(room_path(data['room']),agent.json_bytes(data))
        command(cmd)
        print('Convite solicitado: ramal '+n+'; entrada ainda precisa ser confirmada.')


def run(args):
    agent.require_root()
    org=identity(args.profile)
    agent.select_profile(org)
    ensure_native()
    if args.action=='preview':
        print(json.dumps({'empresa':org,'ramais':list(local_catalog(org)), 'limite':MAX_MEMBERS,
                          'modo':'somente teste interno; nenhuma chamada iniciada'},ensure_ascii=False))
        return
    if args.action!='status' and not args.apply:
        fail('Operacao bloqueada: informe --apply apenas com os participantes preparados.')
    if args.action=='status':
        data=read_room(org,args.room)
        members=read_members(data)
        print(json.dumps({'sala':data['room'],'participantes':[{'ramal':n,'silenciado':m['muted'],'aguardando':m['waiting']} for n,m in members.items()],
                          'convites_sem_entrada_confirmada':sorted(set(data['attempted'])-set(members))},ensure_ascii=False))
        return
    with mutation_lock():
        mutate(args,org)


def mutate(args,org):
    # Recheck current runtime before allowing any new invitation.
    agent.verify_profile_runtime()
    if args.action=='start':
        if args.room or len(args.ramal)!=2:fail('Inicie com exatamente dois ramais.')
        agent.assert_no_calls()
        room='uwc-'+secrets.token_hex(14)
        if room_path(room).exists() or room in cli('confbridge list',timeout=8):
            fail('Colisao inesperada de sala.')
        data={'organization_id':org,'room':room,'attempted':{},'boot':observer.boot_epoch()}
        invites=provisioned_invites(org,args.ramal,{},room)
        # Persist both reservations before dialing so a partial failure remains
        # inspectable. A submitted request is never reported as an answered call.
        data['attempted']={n:e for n,e,_ in invites}
        agent.write_atomic(room_path(room),agent.json_bytes(data))
        print('Sala: '+room,flush=True)
        for n,_,cmd in invites:
            cli(cmd)
            print('Convite solicitado: ramal '+n+'; confirme a entrada com status.')
    elif args.action=='invite':
        if len(args.ramal)!=1:fail('Adicione um ramal por vez.')
        data=read_room(org,args.room)
        if len(read_members(data))<2:fail('Confirme dois participantes antes de adicionar outro.')
        invites=provisioned_invites(org,args.ramal,data['attempted'],data['room'])
        submit_invite(data,invites)
    elif args.action in ('mute','unmute','kick'):
        if len(args.ramal)!=1:fail('Escolha exatamente um participante.')
        data=read_room(org,args.room)
        cli(participant_command(args.action,data['room'],args.ramal[0],read_members(data)),timeout=8)
        print('Solicitacao enviada; confirme o resultado com status.')
    else:fail('Acao invalida.')


def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--profile',required=True,help='UUID de uma empresa isolada')
    parser.add_argument('action',choices=['preview','start','status','invite','mute','unmute','kick'])
    parser.add_argument('--room')
    parser.add_argument('--ramal',action='append',default=[])
    parser.add_argument('--apply',action='store_true')
    args=parser.parse_args(argv)
    if args.action not in ('preview','start') and not args.room:parser.error('Informe --room.')
    try:run(args)
    except (ConferenceError,agent.AgentError,observer.ObserverError) as exc:
        print('Conferencia: '+str(exc),file=sys.stderr);return 1
    except Exception as exc:
        print('Conferencia nao confirmada: '+type(exc).__name__,file=sys.stderr);return 1
    return 0


if __name__=='__main__':raise SystemExit(main())
