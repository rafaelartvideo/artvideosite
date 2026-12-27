#!/usr/bin/env python3
"""Install exact CDR endpoint truncation support only if retained Artvideo rows validate."""
import hashlib
import json
import csv
from collections import Counter
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import urllib.request

os.umask(0o077)
sys.dont_write_bytecode = True
ROOT=Path('/opt/union-pbx-agent')
COMMIT='0c09b02f236a454b2305a061b0728a266c7e86eb'
URL='https://raw.githubusercontent.com/rafaelartvideo/artvideosite/'+COMMIT+'/scripts/union-pbx-agent/'
FILES={'call_history.py':('ae67771d82ce82dc9e00055765503aad55a44c70','d7df0cb654970e99a793d0ebe1d1e8ebf830b708')}
ORG='00000000-0000-4000-8000-000000000001'
CDR=Path('/var/log/asterisk/cdr-custom/union-calls.csv')

OBSERVER='union-pbx-universal-observer.service'
def run(*args):
    return subprocess.check_output(args,text=True,stderr=subprocess.STDOUT,timeout=40)
def digest(raw):
    return hashlib.sha1(('blob %d\0'%len(raw)).encode()+raw).hexdigest()
def trusted(path):
    for item in (path,*path.parents):
        info=item.lstat()
        if stat.S_ISLNK(info.st_mode) or info.st_uid!=0 or info.st_mode&0o022:raise RuntimeError('Arquivo ou diretório não confiável: '+str(item))
    if not path.is_file():raise RuntimeError('Arquivo ausente: '+str(path))
def idle():
    output=run('asterisk','-rx','core show channels count')
    match=re.search(r'(\d+)\s+active channels',output)
    if not match or int(match[1])!=0:raise RuntimeError('Aguarde o encerramento de todas as chamadas.')
def services():
    output=run('systemctl','list-units','--type=service','--state=active','--no-legend','--plain','union-pbx-agent*',OBSERVER)
    active=[]
    for line in output.splitlines():
        if not line.strip():continue
        unit=line.split()[0]
        if unit==OBSERVER:continue
        if unit=='union-pbx-agent.service' or re.fullmatch(r'union-pbx-agent@[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.service',unit):active.append(unit)
        else:raise RuntimeError('Unidade inesperada: '+unit)
    if not active or OBSERVER not in output:raise RuntimeError('Agentes universais não confirmados.')
    return sorted(set(active))+[OBSERVER]
def atomic(path,raw,info):
    fd,tmp=tempfile.mkstemp(prefix='.capacity-update-',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as stream:
            stream.write(raw);stream.flush()
            os.fchown(stream.fileno(),info.st_uid,info.st_gid)
            os.fchmod(stream.fileno(),stat.S_IMODE(info.st_mode))
            os.fsync(stream.fileno())
        os.replace(tmp,path)
        fd=os.open(path.parent,os.O_RDONLY|os.O_DIRECTORY)
        try:os.fsync(fd)
        finally:os.close(fd)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def main():
    if os.geteuid()!=0:raise RuntimeError('Execute como root.')
    run('systemctl','is-active','--quiet','asterisk')
    idle()
    before={};bundle={}
    for name,(old,new) in FILES.items():
        path=ROOT/name;trusted(path);raw=path.read_bytes()
        if digest(raw) not in (old,new):raise RuntimeError('Versão instalada diferente da esperada: '+name)
        before[name]=(raw,path.stat())
        with urllib.request.urlopen(URL+name,timeout=30) as response:updated=response.read(2000000)
        if digest(updated)!=new:raise RuntimeError('Integridade inválida: '+name)
        compile(updated,name,'exec')
        bundle[name]=updated
    print('Código idêntico ao GitHub: OK',flush=True)
    sys.path.insert(0,str(ROOT))
    import agent
    backup=Path(tempfile.mkdtemp(prefix='pbx-cdr-channel-backup-',dir='/root'))
    from tenant_profile import profile_paths
    profile=profile_paths(ORG)
    cursor=profile.state_dir/'call-history-cursor.json'
    # Test actual retained data before making changes. Only exact local identities.
    from call_history import parse_record
    from types import ModuleType
    candidate=ModuleType('history_candidate')
    exec(compile(bundle['call_history.py'],'call_history.py','exec'),candidate.__dict__)
    allowed=set()
    for file in (profile.state_dir/'extensions').glob('*.json'):
        trusted(file)
        item=json.loads(file.read_text())
        if item.get('organization_id')!=ORG:raise RuntimeError('Ramal de outra empresa.')
        allowed.add(item['endpoint'])
    local=profile.state_dir/'universal-telephony.json';trusted(local)
    state=json.loads(local.read_text())
    if state.get('organization_id')!=ORG:raise RuntimeError('Perfil divergente.')
    for account in state['snapshot']['document']['connections']:
        allowed.add('uwu-'+ORG.replace('-','')+'-'+account['id'].replace('-','')+'-ep')
    if not CDR.is_file() or CDR.is_symlink() or CDR.stat().st_size>16*1024*1024:raise RuntimeError('CDR indisponível.')
    rows=CDR.read_bytes().splitlines(keepends=True)
    old_count=sum(parse_record(row,allowed) is not None for row in rows)
    new_count=sum(candidate.parse_record(row,allowed) is not None for row in rows)
    print('Antes:',old_count,'Após correção:',new_count,flush=True)
    if new_count<=old_count and digest(before['call_history.py'][0])!=FILES['call_history.py'][1]:
        # Do not expose phone numbers, foreign endpoint names, or raw CDR lines.
        counts=Counter()
        for raw in rows:
            try:
                row=next(csv.reader([raw.decode()]))
                if len(row)!=13:continue
                chans=row[8:10]
                if not any(ch.startswith('PJSIP/'+ep+'-') for ch in chans for ep in allowed):continue
                for ch in chans:
                    if ch and not any(ch.startswith('PJSIP/'+ep+'-') for ep in allowed):
                        kind='PJSIP' if ch.startswith('PJSIP/') else 'Local' if ch.startswith('Local/') else 'outro'
                        counts[(kind,len(ch))]+=1
                    elif ch and not candidate.CHANNEL.fullmatch(ch):
                        counts[('proprio truncado',len(ch))]+=1
            except Exception:continue
        print('Tipos/comprimentos de canais:',dict(counts))
        raise RuntimeError('Hipótese não confirmada; nenhum arquivo ou cursor alterado.')
    with agent.operation_lock():
        idle();units=services()
        if 'union-pbx-agent@'+ORG+'.service' not in units:raise RuntimeError('Agente Artvideo não confirmado.')
        for name,(raw,info) in before.items():
            trusted(ROOT/name)
            if (ROOT/name).read_bytes()!=raw:raise RuntimeError('Arquivo modificado durante a preparação.')
            shutil.copy2(ROOT/name,backup/name)
        touched=[];cursor_reset=False;cursor_backup=None
        try:
            for unit in units:run('systemctl','stop',unit)
            idle()
            for name,raw in bundle.items():
                touched.append(name)
                atomic(ROOT/name,raw,before[name][1])
                if digest((ROOT/name).read_bytes())!=FILES[name][1]:raise RuntimeError('Gravação não confirmada.')
            # Compile from installed sources; do not mutate Asterisk or the ledger.
            run(sys.executable,'-B','-c',"import sys;sys.path.insert(0,'/opt/union-pbx-agent');from universal_capacity import Ledger;import universal_telephony_runtime,agent;import call_history;assert call_history.parse_record")
            # Replay only the Artvideo cursor, with a private copy of retained CDRs.
            # Normal signed import still enforces exact endpoint ownership and
            # deduplicates by (agent,event_id). Other tenants are untouched.
            if CDR.is_file() and not CDR.is_symlink() and CDR.stat().st_size<=16*1024*1024:
                if any(p.is_symlink() for p in (CDR,*CDR.parents)):raise RuntimeError('Caminho CDR não confiável.')
                shutil.copyfile(CDR,backup/'union-calls.csv')
                os.chmod(backup/'union-calls.csv',0o600)
                if cursor.exists() or cursor.is_symlink():
                    trusted(cursor)
                    cursor_backup=(cursor.read_bytes(),cursor.stat())
                    shutil.copy2(cursor,backup/'call-history-cursor.json')
                    cursor.unlink()
                    cursor_reset=True
                print('CDR preservado; reimportação Artvideo preparada.',flush=True)
            else:print('CDR ausente ou fora do limite; cursor preservado.',flush=True)
            for unit in reversed(units):
                run('systemctl','start',unit)
                run('systemctl','is-active','--quiet',unit)
            run('systemctl','is-active','--quiet','asterisk')
        except BaseException:
            for unit in units:subprocess.run(['systemctl','stop',unit],check=False,timeout=40)
            for name in reversed(touched):atomic(ROOT/name,*before[name])
            if cursor_reset and cursor_backup is not None:atomic(cursor,*cursor_backup)
            for unit in reversed(units):run('systemctl','start',unit)
            print('Atualização revertida. Backup: '+str(backup),flush=True)
            raise
    print('Backup: '+str(backup))
    print('Agentes ativos: OK')
    print('ASTERISK E ROTAS SIP PRESERVADOS')
    print('CREDENCIAIS E RESERVAS PRESERVADAS')
    print('===== IMPORTADOR CDR ATUALIZADO =====')
if __name__=='__main__':main()
