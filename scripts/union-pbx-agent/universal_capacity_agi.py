#!/usr/bin/python3
"""Fail-closed admission on authenticated Asterisk channels; no cloud calls."""
import json
import hashlib
import ipaddress
import os
from pathlib import Path
import re
import secrets
import stat
import sys
import time
from recording_agi import Agi,read_environment
from universal_capacity import Ledger,CapacityError
from universal_telephony import names,context,uuid,validate_document,fvx_legacy_registration

CONFIG_ROOT=Path('/etc/union-pbx-agent/universal')
LEDGER=Path('/var/lib/union-pbx-agent/universal-engine/capacity.sqlite')
class AdmissionError(ValueError):pass
def fail():raise AdmissionError('admission_unavailable')
def trusted_ledger():
    # Calls may use the provisioned shared DB, never create one or follow links.
    if any(path.is_symlink() for path in (LEDGER,*LEDGER.parents)):fail()
    try:
        if os.name=='posix':
            fd=os.open(LEDGER,os.O_RDWR|os.O_NOFOLLOW|os.O_CLOEXEC|os.O_NONBLOCK)
            try:
                info=os.fstat(fd)
                if not stat.S_ISREG(info.st_mode) or info.st_uid!=0 or stat.S_IMODE(info.st_mode) not in (0o600,0o660):fail()
            finally:os.close(fd)
        elif not LEDGER.is_file():fail()
    except (OSError,ValueError):fail()
    return True

def trusted_manifest(org,*,new_call=True):
    uuid(org);path=CONFIG_ROOT/(org+'.json')
    if any(p.is_symlink() for p in (path,*path.parents)):fail()
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC)
    with os.fdopen(fd,'rb') as stream:
        info=os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid!=0 or info.st_mode&0o027 or info.st_size>2000000:fail()
        value=json.loads(stream.read(2000001))
    snap=value['snapshot']
    if snap['organization_id']!=org or 'credentials' in snap:fail()
    validate_document(snap['document'],org)
    now=time.time()
    if new_call and (not value.get('ready') or not value.get('legacy_coverage') or not snap['document']['routing_enabled'] or not now<value['lease_until']<=now+100):fail()
    return value

def pools_for(d,cid,trunk=None,group=None):
    c=next(c for c in d['connections'] if c['id']==cid)
    scopes={'organization':None,'provider':c['provider_id'],'contract':c['contract_id'],'connection':cid,'trunk':trunk,'group':group}
    trunks={t['id'] for t in d['trunks'] if cid in t['connection_ids']} if trunk is None else {trunk}
    return tuple(p['id'] for p in d['capacity_pools'] if p['scope'] in scopes and (p['scope']=='organization' or p['scope']=='trunk' and p['scope_id'] in trunks or p['scope_id']==scopes[p['scope']]))

def choose(value,endpoint,number):
    snap=value['snapshot'];d=snap['document']
    ext=next((e for e in snap['extensions'] if e['enabled'] and e['endpoint_name']==endpoint and e['external_mode'] in ('both','make_only')),None)
    if ext is None or not isinstance(number,str) or re.fullmatch(r'[1-9][0-9]{2,14}',number) is None:fail()
    candidates=[]
    for route in sorted(d['outbound_routes'],key=lambda r:(r['priority'],r['id'])):
        if not route['enabled']:continue
        if route['destination_pattern']=='br_national':
            from outbound_router import NUMBER_PATTERN
            if re.fullmatch(NUMBER_PATTERN,number) is None:continue
        elif not number.startswith(route['prefix']):continue
        g=next(g for g in d['groups'] if g['id']==route['group_id'])
        if not g['enabled'] or ext['id'] not in g['extension_ids']:continue
        for m in sorted(g['members'],key=lambda m:(m['priority'],m['connection_id'])):
            c=next(c for c in d['connections'] if c['id']==m['connection_id'])
            t=next(t for t in d['trunks'] if t['id']==m['trunk_id'])
            if route['caller_id'] is not None and not any(did['enabled'] and did['connection_id']==c['id'] and did['number']==route['caller_id'] for did in d['dids']):continue
            if route['max_cost'] is not None:
                provider=next(p for p in d['providers'] if p['id']==c['provider_id'])
                rates=[rate for rate in provider['options'].get('destination_rates',[]) if number.startswith(rate['prefix'].lstrip('+'))]
                if not rates or max(rates,key=lambda rate:len(rate['prefix'].lstrip('+')))['cost']>route['max_cost']:continue
            if c['enabled'] and c['outbound_enabled'] and t['enabled']:
                candidates.append((c,m,g,route))
        if candidates:return candidates
    fail()

def setvar(agi,name,value):
    if not re.fullmatch(r'[A-Za-z0-9_.:+@/-]*',str(value)):fail()
    agi.request('SET VARIABLE '+name+' "'+str(value)+'"')

MAX_OUTBOUND_ATTEMPTS=4

def getvar(agi,expression):
    result,value=agi.request('GET FULL VARIABLE "${'+expression+'}"')
    return value if result==1 and isinstance(value,str) else ''

def retryable_provider_failure(agi,expected_endpoint):
    """Only explicit pre-progress provider rejection; never retry busy/no answer."""
    if getvar(agi,'DIALSTATUS') not in ('CONGESTION','CHANUNAVAIL'):return None
    if any(getvar(agi,key) for key in ('RINGTIME_MS','PROGRESSTIME_MS','ANSWEREDTIME_MS','DIALEDTIME_MS')):return None
    channel=getvar(agi,'HANGUPCAUSE_KEYS()')
    if not re.fullmatch(r'PJSIP/'+re.escape(expected_endpoint)+r'-[0-9a-fA-F]{8,32}',channel):return None
    cause=getvar(agi,'HANGUPCAUSE('+channel+',tech)')
    match=re.fullmatch(r'SIP (502|503)(?: [ -~]{1,120})?',cause)
    return int(match[1]) if match else None

def report_provider_failure(org,cid,code):
    # Never log the called number, channel name, credentials or SIP reason text.
    try:
        import syslog
        syslog.syslog(syslog.LOG_WARNING,'union-pbx possible_capacity_or_provider_failure org='+org+' connection='+cid+' sip='+str(code))
    except (ImportError,OSError):pass

def resolve_inbound(value,connection,request_uri,to_header):
    """One explicit SIP URI, exact owned DID and trusted configured URI domain.

    Additional local/public URI hosts may only come from root's own engine
    bindings in inbound_uri_hosts[connection UUID], never a SIP header itself.
    """
    snap=value['snapshot'];d=snap['document'];cid=connection['id']
    dids=[did for did in d['dids'] if did['enabled'] and did['connection_id']==cid]
    provider=next(p for p in d['providers'] if p['id']==connection['provider_id'])
    source=provider['options'].get('did_source','request_uri')
    if source=='request_uri':number=request_uri
    else:
        contacts={names(snap['organization_id'],cid)['endpoint']}
        if source=='registered_account' and fvx_legacy_registration(snap['organization_id'],connection):contacts.add('s')
        if source=='registered_account' and (connection['auth_mode']!='registration' or request_uri not in contacts or len(dids)!=1):fail()
        if request_uri not in contacts.union(did['number'] for did in dids):fail()
        if not isinstance(to_header,str) or not 1<=len(to_header)<=512 or any(ord(c)<32 or ord(c)>126 for c in to_header):fail()
        # No escaped users, URI headers, comma lists, password/userinfo tricks or
        # URI interpolation. A single optional display-name and tag are allowed.
        match=re.fullmatch(r'(?:(?:"[A-Za-z0-9 ._+-]{0,80}"|[A-Za-z0-9 ._+-]{1,80})\s*)?<(?P<uri>sips?:[^<>]+)>(?:;tag=[A-Za-z0-9_.!~*+\-]{1,128})?',to_header)
        uri=match['uri'] if match else to_header
        user_pattern=r'[A-Za-z0-9_.+-]{1,128}' if source=='registered_account' else r'\+?[0-9]{3,15}'
        parsed=re.fullmatch(r'sips?:('+user_pattern+r')@([A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?)(?::([0-9]{1,5}))?(?:;user=phone)?',uri)
        if parsed is None or parsed[3] is not None and not 1<=int(parsed[3])<=65535:fail()
        hosts={connection['host'].lower(),*(str(host).lower() for host in value.get('inbound_uri_hosts',{}).get(cid,[]))}
        if parsed[2].lower() not in hosts:fail()
        if source=='registered_account':
            if parsed[1]!=connection['username']:fail()
            return dids[0]
        number=parsed[1]
    did=next((did for did in dids if did['number']==number),None)
    if did is None:fail()
    return did

def check_peer(connection,agi):
    remote=agi.request('GET FULL VARIABLE "${CHANNEL(pjsip,remote_addr)}"')[1]
    if not isinstance(remote,str):fail()
    if remote.startswith('['):
        match=re.fullmatch(r'\[([0-9A-Fa-f:]+)\](?::[0-9]{1,5})?',remote)
        if not match:fail()
        host=match[1]
    else:
        match=re.fullmatch(r'([0-9.]+)(?::[0-9]{1,5})?',remote)
        if not match:fail()
        host=match[1]
    try:
        peer=ipaddress.ip_address(host)
        if not any(peer in ipaddress.ip_network(cidr,strict=True) for cidr in connection['inbound_cidrs']):fail()
    except (ValueError,TypeError):fail()

def inbound_merge_mode(org,provider_id):
    """Root-managed opt-in per tenant/provider; absent or invalid means off."""
    path=CONFIG_ROOT/(org+'.inbound-merge')
    try:
        if any(p.is_symlink() for p in (path,*path.parents)):return None
        fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC|os.O_NONBLOCK)
        with os.fdopen(fd,'rb') as stream:
            info=os.fstat(stream.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_uid!=0 or info.st_mode&0o022 or info.st_size>128:return None
            raw=stream.read(129).decode('ascii').strip().split()
        return raw[0] if len(raw)==2 and raw[0] in ('observe','enforce','fvx-observe','fvx-enforce') and raw[1]==provider_id else None
    except (OSError,UnicodeError,ValueError):return None

def inbound_identity_field(agi,expression):
    try:return getvar(agi,expression).strip()
    except Exception:return ''

def inbound_fingerprint(agi,provider_id,did,*,fvx=False):
    """Use native dialog remote tag (the caller's From tag on an inbound leg).
    The original header is a fallback, not an assumption about caller number.
    Only complete, valid identifiers can suppress a request."""
    call_id=inbound_identity_field(agi,'CHANNEL(pjsip,call-id)')
    tag=inbound_identity_field(agi,'CHANNEL(pjsip,remote_tag)')
    if not tag:
        raw=inbound_identity_field(agi,'PJSIP_HEADER(read,From)')
        # Asterisk prints the original parsed SIP header; accept one final
        # external tag only, never a URI parameter or quoted display-name tag.
        matches=re.findall(r'(?:^|;)\s*tag=([A-Za-z0-9.!%*_+~\x60\x27\-]{1,128})(?=\s*(?:;|$))',raw.rsplit('>',1)[-1])
        if len(matches)==1 and '>' in raw:tag=matches[0]
    cseq=inbound_identity_field(agi,'PJSIP_HEADER(read,CSeq)')
    missing=[]
    if not re.fullmatch(r'[!-~]{1,255}',call_id):missing.append('call_id')
    if not re.fullmatch(r"[A-Za-z0-9.!%*_+~\x60\x27\-]{1,128}",tag):missing.append('from_tag')
    match=re.fullmatch(r'([0-9]{1,10})[ \t]+INVITE',cseq)
    if not match or int(match[1])>=2**31:missing.append('cseq')
    if missing:
        try:
            import syslog
            syslog.syslog(syslog.LOG_INFO,'union-pbx inbound_merge_identity missing='+','.join(missing))
        except (ImportError,OSError):pass
        return None
    # FVX forks via separate dialogs with rewritten From tags and CSeq.
    # This opt-in correlation is NOT RFC 3261 merged-request detection.
    # Keep requiring valid initial INVITE metadata, and scope the key to
    # the configured provider, DID and identical queue destination.
    fields=['fvx-call-id',provider_id,did,call_id] if fvx else [provider_id,did,call_id,tag,int(match[1])]
    return hashlib.sha256(json.dumps(fields,separators=(',',':')).encode()).hexdigest()

def report_inbound_merge(org,mode,result):
    try:
        import syslog
        syslog.syslog(syslog.LOG_INFO,'union-pbx inbound_merge org='+org+' mode='+mode+' result='+result)
    except (ImportError,OSError):pass

def reject_merged_request(agi,*,fvx=False):
    # This channel never enters a queue and is not a separate customer call.
    # Retain a sanitized audit event in syslog, rather than a missed-call CDR.
    try:agi.request('SET VARIABLE CDR_PROP(disable) 1')
    except Exception:pass
    # A separate FVX dialog is not a protocol-level merged request. Use a
    # branch-local 486, never a global 6xx response or a false 482.
    try:agi.request('EXEC PJSIPHangup '+('486' if fvx else '482'))
    except Exception:pass

def run(arguments,env,agi):
    if len(arguments)<2:fail()
    mode,org=arguments[:2];uuid(org)
    value=trusted_manifest(org,new_call=mode in ('inbound','outbound','retry'))
    snap=value['snapshot'];d=snap['document'];boot=value['boot'];trusted_ledger();ledger=Ledger(LEDGER)
    unique=env.get('agi_uniqueid','')
    if not re.fullmatch(r'[A-Za-z0-9_.:-]{1,128}',unique):fail()
    endpoint=agi.request('GET FULL VARIABLE "${CHANNEL(endpoint)}"')[1]
    channel=env.get('agi_channel','')
    if not channel.startswith('PJSIP/'+endpoint+'-') or not re.fullmatch(r'[A-Za-z0-9_-]{1,100}',endpoint):fail()
    if mode in ('bind','end'):
        if len(arguments)!=3:fail()
        leg=next((leg for leg in ledger.legs(org) if leg['token']==arguments[2]),None)
        if leg is None or names(org,leg['connection'])['endpoint']!=endpoint or leg['boot']!=boot:fail()
        if mode=='bind':
            ledger.bind(org,leg['token'],boot,unique)
            agi.request('SET VARIABLE CHANNEL(hangup_handler_push) '+context(org)+'-end,s,1')
        else:ledger.finish(org,leg['token'],boot,unique)
        return
    setvar(agi,'UWUT_ALLOWED','0')
    token=secrets.token_hex(24)
    if mode in ('outbound','retry') and len(arguments)==3:
        candidates=choose(value,endpoint,arguments[2]);eligible=[]
        group=candidates[0][2];route=candidates[0][3]
        tried=[]
        if mode=='retry':
            raw=getvar(agi,'UWUT_TRIED')
            tried=raw.split(':')
            if not raw or len(tried)>MAX_OUTBOUND_ATTEMPTS or len(set(tried))!=len(tried):fail()
            for cid in tried:uuid(cid)
            if getvar(agi,'UWUT_ROUTE')!=route['id'] or getvar(agi,'UWUT_REVISION')!=str(snap['revision']):return
            code=retryable_provider_failure(agi,names(org,tried[-1])['endpoint'])
            if code is None:return
            report_provider_failure(org,tried[-1],code)
            if len(tried)>=MAX_OUTBOUND_ATTEMPTS:return
        for c,m,g,route in candidates:
            if c['id'] in tried:continue
            observation=value.get('connections',{}).get(c['id'],{})
            if observation.get('state') not in ('registered','available') or not 0<=time.time()-observation.get('checked_at',0)<=30:continue
            eligible.append((c['id'],pools_for(d,c['id'],m['trunk_id'],g['id'])))
        if not eligible:
            if mode=='retry':return
            fail()
        route=candidates[0][3]
        try:
            leg=ledger.reserve_route(org,snap['revision'],boot,token,eligible,time.time(),group_id=group['id'],strategy=group['strategy'],origin_uniqueid=unique)
        except CapacityError as error:
            if mode=='retry' and str(error)=='capacity_exhausted':return
            raise
        setvar(agi,'UWUT_TRIED',':'.join(tried+[leg['connection']]))
        setvar(agi,'UWUT_ROUTE',route['id'])
        setvar(agi,'UWUT_REVISION',snap['revision'])
        setvar(agi,'UWUT_ENDPOINT',names(org,leg['connection'])['endpoint'])
        if route['caller_id'] is not None:agi.request('SET VARIABLE CALLERID(num) '+route['caller_id'])
        ledger.mark_dial_started(org,token)
    elif mode=='inbound' and len(arguments)==4:
        cid,number=arguments[2:];c=next((c for c in d['connections'] if c['id']==cid),None)
        if c is None or not c['enabled'] or not c['inbound_enabled'] or endpoint!=names(org,cid)['endpoint']:fail()
        check_peer(c,agi)
        provider=next(p for p in d['providers'] if p['id']==c['provider_id'])
        header=''
        if provider['options'].get('did_source','request_uri') in ('to_header','registered_account'):
            if agi.request('GET FULL VARIABLE "${PJSIP_HEADER(read,To,2)}"')[1]:fail()
            header=agi.request('GET FULL VARIABLE "${PJSIP_HEADER(read,To)}"')[1]
        did=resolve_inbound(value,c,number,header)
        binding=value.get('destinations',{}).get(did['id'])
        if not isinstance(binding,dict) or set(binding)!={'context','extension'}:fail()
        merge_mode=inbound_merge_mode(org,c['provider_id'])
        fvx=merge_mode in ('fvx-observe','fvx-enforce')
        if fvx:
            # Only the observed FVX registration topology: two enabled
            # accounts for the same DID, both pointing to the same queue.
            peers=[x for x in d['connections'] if x['provider_id']==c['provider_id'] and x['enabled'] and x['inbound_enabled']]
            peer_dids=[x for x in d['dids'] if x['enabled'] and x['number']==did['number'] and x['connection_id'] in {p['id'] for p in peers}]
            if (len(peers)!=2 or any(p['host'].lower()!='sip2.fvx.com.br' or p['auth_mode']!='registration' for p in peers)
                or len(peer_dids)!=2 or len({x['connection_id'] for x in peer_dids})!=2
                or any(x['destination_kind']!='queue' or x['destination_id']!=did['destination_id'] for x in peer_dids)):
                merge_mode=None
                fvx=False
        fingerprint=inbound_fingerprint(agi,c['provider_id'],did['number'],fvx=fvx) if merge_mode else None
        enforce=merge_mode in ('enforce','fvx-enforce')
        duplicate=ledger.reserve_inbound(org,snap['revision'],boot,token,cid,pools_for(d,cid),time.time(),origin_uniqueid=unique,fingerprint=fingerprint,enforce=enforce)
        if merge_mode:
            report_inbound_merge(org,merge_mode,'duplicate' if duplicate else 'unique' if fingerprint else 'missing_identity')
        if duplicate and enforce:
            reject_merged_request(agi,fvx=fvx)
            return
        setvar(agi,'UWUT_DEST_CONTEXT',binding['context']);setvar(agi,'UWUT_DEST_EXTEN',binding['extension'])
        setvar(agi,'__UWCM_EXTERNAL','1')
        agi.request('SET VARIABLE CHANNEL(hangup_handler_push) '+context(org)+'-end,s,1')
    else:fail()
    setvar(agi,'__UWUT_TOKEN',token)
    setvar(agi,'UWUT_ALLOWED','1')

def main():
    agi=Agi()
    try:run(sys.argv[1:],read_environment(sys.stdin),agi)
    except Exception:
        try:
            setvar(agi,'UWUT_ALLOWED','0')
            if len(sys.argv)<2 or sys.argv[1]!='retry':agi.request('EXEC Hangup 21')
        except Exception:pass
    return 0

if __name__=='__main__':raise SystemExit(main())
