#!/usr/bin/env bash
# Upgrade shared history parser and all existing flow dialplans on this VPS.
set -Eeuo pipefail
umask 077
[[ "$(id -u)" == 0 ]] || { echo "Execute como root."; exit 1; }
[[ "$#" == 1 && "$1" =~ ^[a-f0-9]{40}$ ]] || { echo "Informe o commit revisado."; exit 1; }
DIR=/opt/union-pbx-agent
BASE="https://raw.githubusercontent.com/rafaelartvideo/artvideosite/$1/scripts/union-pbx-agent"
CDR=/etc/asterisk/cdr_custom.conf
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
for FILE in call_flows.py call_history.py cdr_custom.conf test_call_flows.py test_call_history.py; do
  curl -fsSL "$BASE/$FILE" -o "$TMP/$FILE"
done
echo "=== TESTES ==="
(cd "$TMP" && python3 -B -m unittest -v test_call_flows test_call_history)
idle() {
  asterisk -rx "core show channels count" | grep -Eq '^[[:space:]]*0 active channels' || {
    echo "Existem chamadas ativas. Operacao cancelada." >&2; return 1;
  }
}
idle
mapfile -t SERVICES < <(systemctl list-units --type=service --state=running --no-legend --plain --full 'union-pbx-agent*.service' | awk '{print $1}')
[[ "${#SERVICES[@]}" -gt 0 ]] || { echo "Nenhum agente ativo."; exit 1; }
PROFILES=()
for unit in "${SERVICES[@]}"; do
  if [[ "$unit" == union-pbx-agent.service ]]; then
    PROFILES+=(legacy)
  elif [[ "$unit" =~ ^union-pbx-agent@([a-f0-9-]{36})\.service$ ]]; then
    PROFILES+=("${BASH_REMATCH[1]}")
  else
    echo "Servico inesperado: $unit"; exit 1
  fi
done
echo "=== AGENTES ==="
printf '%s\n' "${SERVICES[@]}"
# Verify the shared CDR schema without touching the history or cursor.
python3 - "$CDR" "$TMP/cdr_custom.conf" <<'PY'
import sys
from pathlib import Path
old,new=[Path(p).read_text() for p in sys.argv[1:]]
a=[l for l in old.splitlines() if '=>' in l]
b=[l for l in new.splitlines() if '=>' in l]
suffix=',${CSV_QUOTE(${CDR(userfield)})},${CSV_QUOTE(${CDR(lastapp)})}'
if len(a)!=1 or len(b)!=1 or not (a[0]+suffix==b[0] or a==b):
    raise SystemExit('Mapeamento CDR diferente: revise antes de instalar.')
PY
cat > "$TMP/flow_step.py" <<'PY'
import sys
from pathlib import Path
sys.path.insert(0, '/opt/union-pbx-agent')
import agent,flow_runtime
profile,action,backup=sys.argv[1:]
if profile!='legacy':agent.select_profile(profile)
api=agent.runtime_api()
path,_=flow_runtime.paths(api)
states=flow_runtime.states(api)
active=[s for s in states.values() if s['flow']['enabled']]
if not path.exists():
    if active:raise RuntimeError('Fluxo ativo sem arquivo local.')
    print(profile+': sem arquivo de URA')
    sys.exit(0)
if path.is_symlink() or not path.is_file():raise RuntimeError('Arquivo inseguro.')
org=agent.PROFILE_ID
if org is None:
    ids={s['flow']['organization_id'] for s in active}
    if len(ids)>1:raise RuntimeError('URA legada com multiplas empresas; revisar.')
    org=next(iter(ids),None)
if action=='backup':
    import shutil
    flow_runtime.verify(api,org)
    shutil.copy2(path,Path(backup)/path.name)
    # Preserve exact metadata via cp -a in the caller's backup directory.
    (Path(backup)/(profile+'.path')).write_text(str(path))
elif action=='render':
    agent.assert_no_calls()
    stat=path.stat()
    agent.write_atomic(path,flow_runtime.render(api,org)[0],stat.st_mode&0o777,stat.st_gid)
elif action=='verify':
    flow_runtime.verify(api,org)
print(profile+': '+action+' OK')
PY
BACKUP="/root/pbx-history-backup-$(date +%Y%m%d-%H%M%S)"
mkdir -m 700 "$BACKUP"
cp -a "$DIR/call_flows.py" "$DIR/call_history.py" "$CDR" "$BACKUP/"
# Stop provisioning processes, not Asterisk or SIP trunks.
CHANGED=0
RELOAD_ATTEMPTED=0
rollback(){
  local code=$?
  trap - ERR
  echo "Falha. Backup: $BACKUP" >&2
  if [[ "$CHANGED" == 1 ]]; then
    cp -a "$BACKUP/call_flows.py" "$DIR/"
    cp -a "$BACKUP/call_history.py" "$DIR/"
    cp -a "$BACKUP/cdr_custom.conf" "$CDR"
    for profile in "${PROFILES[@]}"; do
      if [[ -f "$BACKUP/$profile.path" ]]; then
        flow=$(cat "$BACKUP/$profile.path")
        cp -a "$BACKUP/$(basename "$flow")" "$flow"
      fi
    done
    if [[ "$RELOAD_ATTEMPTED" == 1 ]]; then
      asterisk -rx "dialplan reload" || true
      asterisk -rx "module reload cdr_custom.so" || true
    fi
  fi
  systemctl start "${SERVICES[@]}" || true
  exit "$code"
}
trap rollback ERR
idle
systemctl stop "${SERVICES[@]}"
idle
for profile in "${PROFILES[@]}"; do
  python3 -B "$TMP/flow_step.py" "$profile" backup "$BACKUP"
  if [[ -f "$BACKUP/$profile.path" ]]; then
    flow=$(cat "$BACKUP/$profile.path")
    cp -a "$flow" "$BACKUP/"
  fi
done
idle
CHANGED=1
install -m 755 "$TMP/call_flows.py" "$DIR/"
install -m 644 "$TMP/call_history.py" "$DIR/"
install -o root -g asterisk -m 640 "$TMP/cdr_custom.conf" "$CDR"
for profile in "${PROFILES[@]}"; do
  python3 -B "$TMP/flow_step.py" "$profile" render "$BACKUP"
done
idle
RELOAD_ATTEMPTED=1
asterisk -rx "dialplan reload"
for profile in "${PROFILES[@]}"; do
  python3 -B "$TMP/flow_step.py" "$profile" verify "$BACKUP"
done
idle
asterisk -rx "module reload cdr_custom.so"
asterisk -rx "cdr show status" | tee "$TMP/cdr-status"
grep -qi 'custom' "$TMP/cdr-status"
systemctl start "${SERVICES[@]}"
for unit in "${SERVICES[@]}"; do
  printf '%s: ' "$unit"
  systemctl is-active "$unit"
done
trap - ERR
echo "=== REGISTROS SIP ==="
asterisk -rx "pjsip show registrations"
echo "=== BACKUP ==="
echo "$BACKUP"
echo "=== ATUALIZACAO CONCLUIDA ==="
