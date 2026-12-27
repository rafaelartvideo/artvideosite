#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
[[ "$(id -u)" == 0 && "$#" == 2 && "$1" =~ ^[a-f0-9]{40}$ ]] || { echo "Uso: root upgrade-queue-timeout.sh COMMIT PACOTE.zip"; exit 1; }
REF=$1
PACK=$2
ORG=00000000-0000-4000-8000-000000000001
DIR=/opt/union-pbx-agent
DEST=/etc/union-pbx-agent/tenants/$ORG/queue-timeout-supplement.zip
OLD=6db69a9cefc670ac1545bbae520e63a5a939cf0b
BASE=https://raw.githubusercontent.com/rafaelartvideo/artvideosite
EXPECTED=39004017c2a2d5c956a38f885bfe1a21f23e305f9fafb7aa3619ced403bbabdb
[[ -f "$PACK" && ! -L "$PACK" && "$(sha256sum "$PACK" | awk '{print $1}')" == "$EXPECTED" ]] || { echo "Pacote de voz invalido."; exit 1; }
[[ -d "$(dirname "$DEST")" && ! -L "$(dirname "$DEST")" && ! -L "$DEST" ]] || exit 1
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir "$TMP/stage" "$TMP/old" "$TMP/new"
cp -a "$DIR/"*.py "$TMP/stage/"
FILES=(standard_reception.py)
for file in "${FILES[@]}"; do
  curl -fsSL "$BASE/$OLD/scripts/union-pbx-agent/$file" -o "$TMP/old/$file"
  curl -fsSL "$BASE/$REF/scripts/union-pbx-agent/$file" -o "$TMP/new/$file"
  if cmp -s "$DIR/$file" "$TMP/new/$file"; then continue; fi
  diff -u "$TMP/old/$file" "$TMP/new/$file" > "$TMP/$file.patch" || [[ "$?" == 1 ]]
  patch --batch --forward --fuzz=0 -o "$TMP/stage/$file" "$DIR/$file" "$TMP/$file.patch"
done
for file in test_agent.py test_inbound_router.py test_standard_reception.py; do
  curl -fsSL "$BASE/$REF/scripts/union-pbx-agent/$file" -o "$TMP/stage/$file"
done
echo "=== TESTES ==="
(cd "$TMP/stage" && python3 -B -m unittest -v test_agent test_inbound_router test_standard_reception)
asterisk -rx "core show function QUEUE_MEMBER" | grep -qi 'ready'
idle() {
  asterisk -rx "core show channels count" | grep -Eq '^[[:space:]]*0 active channels' || {
    echo "Existem chamadas ativas. Operacao cancelada." >&2; return 1;
  }
}
idle
mapfile -t SERVICES < <(systemctl list-units --type=service --state=running --no-legend --plain --full 'union-pbx-agent*.service' | awk '{print $1}')
[[ "${#SERVICES[@]}" -eq 3 ]] || { echo "Numero de agentes mudou. Revisao necessaria."; exit 1; }
printf '%s\n' "${SERVICES[@]}" | grep -Fxq "union-pbx-agent@$ORG.service"
BACKUP="/root/pbx-queue-timeout-backup-$(date +%Y%m%d-%H%M%S)"
mkdir -m 700 "$BACKUP"
for file in "${FILES[@]}"; do cp -a "$DIR/$file" "$BACKUP/"; done
if [[ -e "$DEST" ]]; then cp -a "$DEST" "$BACKUP/"; fi
rollback() {
  local code=$?
  trap - ERR
  systemctl stop "${SERVICES[@]}" || true
  for file in "${FILES[@]}"; do cp -a "$BACKUP/$file" "$DIR/$file"; done
  if [[ -f "$BACKUP/$(basename "$DEST")" ]]; then cp -a "$BACKUP/$(basename "$DEST")" "$DEST"; else rm -f "$DEST"; fi
  systemctl start "${SERVICES[@]}" || true
  echo "Falha. Backup: $BACKUP" >&2
  exit "$code"
}
trap rollback ERR
systemctl stop "${SERVICES[@]}"
idle
for file in "${FILES[@]}"; do
  cmp -s "$DIR/$file" "$BACKUP/$file"
  install -o root -g root -m "$(stat -c %a "$BACKUP/$file")" "$TMP/stage/$file" "$DIR/$file"
done
install -o root -g root -m 600 "$PACK" "$DEST"
(cd "$DIR" && python3 -B - <<'PY'
import standard_reception as s
for voice in ('feminino','masculino'):
    data=s.queue_supplement(s.QUEUE_SUPPLEMENT_ORG,voice)
    assert data and set(data)=={'busy','periodic'}
    assert s.queue_timeout_asset(s.QUEUE_SUPPLEMENT_ORG,voice)
    print(voice, 'OK')
assert s.pack_ready()
PY
)
systemctl start "${SERVICES[@]}"
for unit in "${SERVICES[@]}"; do printf '%s: ' "$unit"; systemctl is-active "$unit"; done
trap - ERR
echo "=== BACKUP ==="
echo "$BACKUP"
echo "=== AUDIO DE TEMPO EXCEDIDO INSTALADO ==="
echo "Recepcao existente preservada. Aplique a configuracao da fila pelo provisionamento normal."
