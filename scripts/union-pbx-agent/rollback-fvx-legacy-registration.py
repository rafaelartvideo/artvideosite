#!/usr/bin/env python3
"""Restore pre-experiment Artvideo SIP registration. No credentials in output."""
import hashlib,importlib.util,json,os,re,shutil,stat,subprocess,sys,tempfile,time,urllib.request
from pathlib import Path
os.umask(0o077)
sys.dont_write_bytecode=True
ROOT=Path('/opt/union-pbx-agent')
ORG='00000000-0000-4000-8000-000000000001'
IDS=('e23d6d91-1480-432f-9e71-7b08700b9cf9','c67fbb17-ffeb-4fd8-99cc-84330cbac089')
PROVIDER='75f7b836-05ac-45ec-9aea-1adb2d7b9bd5'
COMMIT='2e8e08f9733514b0ca6f4a9b5410a904cca493e3'
FILES={'universal_telephony.py':('5467afdb773555c3e34e723f69225f04529ec3af','44daba1d04c4b71f94bc44d6bc7554efcc605250'),'universal_capacity_agi.py':('48a758b072713755806b965bd25f6df922ee2b25','f1a1875cdd7df7756877c3a7bf7d70b2c100a5a8')}
STEM='uw-universal-'+ORG.replace('-','')+'.conf'
SIP=Path('/etc/asterisk/pjsip.d')/STEM
DIAL=Path('/etc/asterisk/extensions.d')/STEM
MARKER=Path('/etc/union-pbx-agent/universal')/(ORG+'.inbound-merge')
def run(*args):
    return subprocess.check_output(args,text=True,stderr=subprocess.STDOUT,timeout=45)
def cli(command):return run('asterisk','-rx',command)
def digest(raw):return hashlib.sha1(('blob %d\0'%len(raw)).encode()+raw).hexdigest()
def trusted(p):
    import pwd
    for item in (p,*p.parents):
        st=item.lstat();owners={0}
        if item==Path('/etc/asterisk'):owners.add(pwd.getpwnam('asterisk').pw_uid)
        if item.is_symlink() or st.st_uid not in owners or st.st_mode&0o022:raise RuntimeError('Caminho não confiável: '+str(p))
    if not p.is_file():raise RuntimeError('Arquivo ausente: '+str(p))
def idle():
    if not re.search(r'(?m)^\s*0 active channels',cli('core show channels count')):raise RuntimeError('Há chamadas em andamento.')
def atomic(p,raw,info):
    fd,tmp=tempfile.mkstemp(dir=p.parent)
    try:
        with os.fdopen(fd,'wb') as f:
            f.write(raw);f.flush();os.fchown(f.fileno(),info.st_uid,info.st_gid)
            os.fchmod(f.fileno(),stat.S_IMODE(info.st_mode));os.fsync(f.fileno())
        os.replace(tmp,p)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def section(raw,name):
    pattern=rb'(?ms)^\['+re.escape(name.encode())+rb'\]\n.*?(?=^\[|\Z)'
    matches=list(re.finditer(pattern,raw))
    if len(matches)!=1:raise RuntimeError('Contexto não confirmado.')
    return matches[0].group()
def reload():
    # CLI exit 0 alone does not confirm that Asterisk recognized a command.
    for command in ('dialplan reload','module reload res_pjsip.so','module reload res_pjsip_outbound_registration.so'):
        output=cli(command)
        if re.search(r'(?i)no such|not found|unable|failed|cannot|error',output) or 'reload' not in output.lower():
            raise RuntimeError('Asterisk não confirmou: '+command)
        print('Reload confirmado:',command,flush=True)
def field(detail,key):
    match=re.search(r'(?m)^[ \t]*'+re.escape(key)+r'[ \t]*:[ \t]*(.*)$',detail)
    return match[1].strip() if match else None
def confirm(compiler,legacy=True):
    previous=None
    deadline=time.monotonic()+65
    while time.monotonic()<deadline:
        results=[]
        for cid in IDS:
            n=compiler.names(ORG,cid)
            detail=cli('pjsip show registration '+n['registration'])
            registered=bool(re.search(r'\bRegistered\b',detail))
            client=field(detail,'client_uri')
            contact=field(detail,'contact_user')
            client_ok=bool(client and re.fullmatch(r'sip:[^@\s]+@sip2\.fvx\.com\.br'+('' if legacy else ':5060'),client))
            contact_ok=contact in ('','s') if legacy else contact==n['endpoint']
            context=cli('dialplan show s@'+n['inbound'])
            route_ok=(bool(re.search(r'\bAGI\s*\(',context)) if legacy else bool(re.search(r'\bHangup\s*\(\s*21\s*\)',context)))
            results.append((registered,client_ok,contact_ok,route_ok))
        if results!=previous:
            for account,checks in zip(('201','202'),results):
                print('Conta '+account+': '+', '.join(k+'='+('OK' if v else 'PENDENTE') for k,v in zip(('registro','client_uri','contact_user','contexto_s'),checks)),flush=True)
            previous=results
        if all(all(r) for r in results):return
        time.sleep(2)
    raise RuntimeError('Registro ou contexto não confirmado; veja os indicadores acima.')
def main():
    if os.geteuid()!=0:raise RuntimeError('Execute como root.')
    idle();sys.path.insert(0,str(ROOT))
    import agent,universal_telephony as experimental
    from tenant_profile import profile_paths
    statepath=profile_paths(ORG).state_dir/'universal-telephony.json'
    backup=Path('/root/pbx-fvx-legacy-registration-pljainrj')
    paths=[ROOT/'universal_telephony.py',ROOT/'universal_capacity_agi.py',SIP,DIAL,statepath]
    originals={}
    for i,p in enumerate(paths):
        source=backup/(str(i)+'-'+p.name)
        trusted(source);trusted(p)
        originals[p]=source.read_bytes()
    trusted(MARKER)
    if MARKER.read_text().strip()!='fvx-enforce '+PROVIDER:raise RuntimeError('Bloqueio FVX não confirmado.')
    for name,(original,installed) in FILES.items():
        p=ROOT/name
        if digest(originals[p])!=original or digest(p.read_bytes())!=installed:raise RuntimeError('Versão divergente: '+name)
        compile(originals[p],name,'exec')
    old=json.loads(originals[statepath])
    current=json.loads(statepath.read_bytes())
    def compare(a,b):
        return (a['organization_id']==b['organization_id']==ORG and
                a['status']==b['status']=='applied' and
                a['revision']==b['revision'] and
                all(a['snapshot'][k]==b['snapshot'][k] for k in ('document','extensions','credentials')))
    if not compare(old,current):raise RuntimeError('Configuração mudou desde o teste; nada alterado.')
    with tempfile.TemporaryDirectory(dir='/root') as tmp:
        p=Path(tmp)/'compiler.py';p.write_bytes(originals[ROOT/'universal_telephony.py'])
        spec=importlib.util.spec_from_file_location('fvx_original_compiler',p)
        compiler=importlib.util.module_from_spec(spec);sys.modules[spec.name]=compiler;spec.loader.exec_module(compiler)
    snap=current['snapshot'];doc=snap['document']
    if not doc['routing_enabled'] or {c['id'] for c in doc['connections'] if c['enabled']}!=set(IDS):raise RuntimeError('Contas divergentes.')
    transports={}
    for line in cli('pjsip show transports').splitlines():
        m=re.match(r'^\s*Transport:\s+([A-Za-z0-9_-]+)\s+(udp|tcp|tls)\s',line,re.I)
        if m:transports[m[1]]=m[2].lower()
    def bundle(c):return c.compile_document(doc,ORG,snap['extensions'],snap['credentials'],transports,legacy_coverage=True)
    before=bundle(experimental);after=bundle(compiler)
    def hash_bundle(b):return hashlib.sha256(b.pjsip+b'\0'+b.routes).hexdigest()
    if current['compiled_hash']!=hash_bundle(before) or old['compiled_hash']!=hash_bundle(after) or SIP.read_bytes()!=before.pjsip or originals[SIP]!=after.pjsip:raise RuntimeError('Configuração ou hash divergente.')
    # Reverse only the test's exact inbound extensions; retain other decoration.
    dial=DIAL.read_bytes()
    expected=originals[DIAL]
    for cid in IDS:
        ctx=compiler.names(ORG,cid)['inbound']
        target=section(before.routes,ctx)
        new_s=target[target.index(b'exten => s,1,AGI('):].rstrip(b'\n')+b'\n'
        existing=section(expected,ctx)
        old_s=b'exten => s,1,Hangup(21)\n'
        if existing.count(old_s)!=1:raise RuntimeError('Rota original divergente.')
        expected=expected.replace(existing,existing.replace(old_s,new_s),1)
    if dial!=expected:raise RuntimeError('Dialplan mudou desde o teste; nada alterado.')
    print('Backup original e configuração experimental conferidos.',flush=True)
    safety=Path(tempfile.mkdtemp(prefix='pbx-before-fvx-rollback-',dir='/root'))
    with agent.operation_lock():
        idle()
        output=run('systemctl','list-units','--type=service','--state=active','--no-legend','--plain','union-pbx-agent*','union-pbx-universal-observer.service')
        units=[line.split()[0] for line in output.splitlines() if line.strip()]
        observer='union-pbx-universal-observer.service'
        if observer not in units or 'union-pbx-agent@'+ORG+'.service' not in units:raise RuntimeError('Agentes não confirmados.')
        if any(u not in ('union-pbx-agent.service',observer) and not re.fullmatch(r'union-pbx-agent@[a-f0-9-]{36}\.service',u) for u in units):raise RuntimeError('Unidade inesperada.')
        units=[u for u in units if u!=observer]+[observer]
        stopped=[];saved={};changed=[]
        try:
            for unit in units:
                run('systemctl','stop',unit);stopped.append(unit)
            idle()
            fresh=json.loads(statepath.read_bytes())
            if not compare(old,fresh) or fresh['compiled_hash']!=hash_bundle(before) or SIP.read_bytes()!=before.pjsip or DIAL.read_bytes()!=expected:raise RuntimeError('Configuração mudou durante a preparação.')
            fresh['compiled_hash']=hash_bundle(after)
            changes=dict(originals)
            # Preserve current lease, observations and snapshot timestamps.
            changes[statepath]=json.dumps(fresh,separators=(',',':')).encode()
            for i,p in enumerate(paths):
                trusted(p);saved[p]=(p.read_bytes(),p.stat())
                shutil.copy2(p,safety/(str(i)+'-'+p.name))
            for p,raw in changes.items():
                changed.append(p);atomic(p,raw,saved[p][1])
            idle();reload();confirm(compiler,legacy=False)
            for unit in reversed(stopped):run('systemctl','start',unit)
            for unit in stopped:run('systemctl','is-active','--quiet',unit)
        except BaseException:
            for unit in stopped:subprocess.run(['systemctl','stop',unit],check=False,timeout=45,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            for p in reversed(changed):atomic(p,*saved[p])
            try:
                if changed:reload();confirm(experimental,legacy=True)
            finally:
                for unit in reversed(stopped):run('systemctl','start',unit)
            print('Teste anterior restaurado. Backup:',safety,flush=True)
            raise
    print('Backup de segurança:',safety)
    print('Contas 201 e 202 registradas no formato universal.')
    print('Bloqueio FVX preservado; Asterisk não reiniciado.')
    print('===== REVERSÃO CONCLUÍDA =====')
if __name__=='__main__':main()
