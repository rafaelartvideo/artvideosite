#!/usr/bin/env python3
"""Install only the pinned FVX correlation AGI and switch Artvideo to observation."""
import hashlib
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile
import urllib.request

ROOT=Path('/opt/union-pbx-agent')
FILE=ROOT/'universal_capacity_agi.py'
ORG='00000000-0000-4000-8000-000000000001'
PROVIDER='75f7b836-05ac-45ec-9aea-1adb2d7b9bd5'
MARKER=Path('/etc/union-pbx-agent/universal')/(ORG+'.inbound-merge')
OLD='9ed9ad2bcf2e1972c6b28e4117bc90ac26107ad8'
NEW='48a758b072713755806b965bd25f6df922ee2b25'
URL='https://raw.githubusercontent.com/rafaelartvideo/artvideosite/1a1d7bc2521f461c318d7940266609e2e461ec4c/scripts/union-pbx-agent/universal_capacity_agi.py'

def digest(raw):return hashlib.sha1(('blob %d\0'%len(raw)).encode()+raw).hexdigest()
def trusted(path):
    for p in (path,*path.parents):
        st=p.lstat()
        if p.is_symlink() or st.st_uid!=0 or st.st_mode&0o022:raise RuntimeError('Caminho não confiável: '+str(p))
    if not path.is_file():raise RuntimeError('Arquivo não confirmado.')
def atomic(path,data,info):
    fd,tmp=tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as f:
            f.write(data);f.flush();os.fchown(f.fileno(),info.st_uid,info.st_gid)
            os.fchmod(f.fileno(),stat.S_IMODE(info.st_mode));os.fsync(f.fileno())
        os.replace(tmp,path)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def idle():
    output=subprocess.check_output(['asterisk','-rx','core show channels count'],text=True,timeout=15)
    if not re.search(r'(?m)^\s*0 active channels',output):raise RuntimeError('Há chamadas em andamento.')
def main():
    if os.geteuid()!=0:raise RuntimeError('Execute como root.')
    trusted(FILE);trusted(MARKER)
    before=FILE.read_bytes();marker=MARKER.read_bytes()
    if digest(before) not in (OLD,NEW):raise RuntimeError('Versão divergente.')
    if marker.decode().strip() not in ('observe '+PROVIDER,'fvx-observe '+PROVIDER):raise RuntimeError('Modo inesperado; não sobrescrever.')
    with urllib.request.urlopen(URL,timeout=30) as r:updated=r.read(2000000)
    if digest(updated)!=NEW:raise RuntimeError('Integridade inválida.')
    compile(updated,FILE.name,'exec')
    idle()
    backup=Path(tempfile.mkdtemp(prefix='pbx-fvx-correlation-',dir='/root'))
    info=FILE.stat();mi=MARKER.stat()
    shutil.copy2(FILE,backup/FILE.name);shutil.copy2(MARKER,backup/MARKER.name)
    try:
        atomic(FILE,updated,info)
        atomic(MARKER,('fvx-observe '+PROVIDER+'\n').encode(),mi)
    except BaseException:
        atomic(MARKER,marker,mi);atomic(FILE,before,info);raise
    print('Código idêntico ao GitHub: OK')
    print('Backup:',backup)
    print('Modo FVX-OBSERVE ativo; nenhuma chamada rejeitada.')
    print('ASTERISK, CONTAS SIP E ROTAS PRESERVADOS')
if __name__=='__main__':main()
