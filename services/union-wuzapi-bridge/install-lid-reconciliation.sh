#!/usr/bin/env bash
# Install the optional local LID reconciliation capability. No WuzAPI/DB restart.
set -Eeuo pipefail
umask 077
[[ "$(id -u)" == 0 ]] || { echo "Execute como root"; exit 1; }
COMMIT="${1:-}"
[[ "$COMMIT" =~ ^[a-f0-9]{40}$ ]] || { echo "Informe o commit revisado completo"; exit 1; }
BASE=/opt/union-wuzapi-bridge
NODE="$BASE/runtime/node-v24.22.0/bin/node"
SERVICE=union-wuzapi-bridge.service
DROP=/etc/systemd/system/$SERVICE.d/40-lid-cache.conf
URL="https://raw.githubusercontent.com/rafaelartvideo/artvideosite/$COMMIT/services/union-wuzapi-bridge"
[[ -x "$NODE" && -f "$BASE/server.mjs" ]] || { echo "Bridge original não encontrado"; exit 1; }
systemctl is-active --quiet "$SERVICE"
docker inspect --format '{{.State.Running}}' union-wuzapi-db-1 | grep -qx true
id unionbridge >/dev/null
if id -nG unionbridge | tr ' ' '\n' | grep -qx docker; then echo "Bridge possui acesso ao Docker; revise antes de continuar"; exit 1; fi
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
for file in server.mjs lid-store.mjs refresh-lid-cache.sh; do
  curl --fail --location --silent --show-error --retry 2 "$URL/$file" -o "$TMP/$file"
done
"$NODE" --check "$TMP/server.mjs"
"$NODE" --check "$TMP/lid-store.mjs"
bash -n "$TMP/refresh-lid-cache.sh"
old="$(sha256sum "$BASE/server.mjs" | cut -d' ' -f1)"
new="$(sha256sum "$TMP/server.mjs" | cut -d' ' -f1)"
# Never overwrite a customized/outdated bridge without first comparing it.
case "$old" in
  a800057740769e5a5971db252ffc25da677afda8dbcc369af44c92052611f18f|dd78025a98b751b3a32a3ab7d53e11455a844ffb8c7514df8022699b5776557c|"$new") ;;
  *) echo "Bridge instalado diverge da base revisada: $old. Nenhuma alteração aplicada."; exit 2 ;;
esac
# Create only a restricted role; no login/password or public database port.
docker exec -i union-wuzapi-db-1 sh -c 'exec psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "${POSTGRES_DB:-$POSTGRES_USER}"' <<'SQL'
BEGIN;
DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='union_bridge_lid_reader') THEN
    CREATE ROLE union_bridge_lid_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='union_bridge_lid_reader'
      AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR rolinherit))
     OR EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE r.rolname='union_bridge_lid_reader') THEN
    RAISE EXCEPTION 'Existing LID role is not restricted';
  END IF;
END $role$;
GRANT USAGE ON SCHEMA public TO union_bridge_lid_reader;
GRANT SELECT (lid,pn) ON public.whatsmeow_lid_map TO union_bridge_lid_reader;
COMMIT;
SQL
install -d -o root -g unionbridge -m 0750 "$BASE/lid-cache"
install -o root -g root -m 0700 "$TMP/refresh-lid-cache.sh" "$BASE/refresh-lid-cache.sh"
"$BASE/refresh-lid-cache.sh"
runuser -u unionbridge -- test -r "$BASE/lid-cache/map.json"
# No mapping contents in stdout.
BACKUP="$(mktemp -d "$BASE/.lid-backup.XXXXXXXX")"
cp -a "$BASE/server.mjs" "$BACKUP/server.mjs"
[[ ! -f "$BASE/lid-store.mjs" ]] || cp -a "$BASE/lid-store.mjs" "$BACKUP/lid-store.mjs"
[[ ! -f "$DROP" ]] || cp -a "$DROP" "$BACKUP/drop.conf"
rollback() {
  echo "Falha de saúde; restaurando apenas o bridge."
  cp -a "$BACKUP/server.mjs" "$BASE/server.mjs"
  if [[ -f "$BACKUP/lid-store.mjs" ]]; then cp -a "$BACKUP/lid-store.mjs" "$BASE/lid-store.mjs"; else rm -f "$BASE/lid-store.mjs"; fi
  if [[ -f "$BACKUP/drop.conf" ]]; then cp -a "$BACKUP/drop.conf" "$DROP"; else rm -f "$DROP"; fi
  systemctl daemon-reload
  systemctl restart "$SERVICE"
}
install -o root -g root -m 0644 "$TMP/lid-store.mjs" "$BASE/lid-store.mjs"
install -o root -g root -m 0644 "$TMP/server.mjs" "$BASE/server.mjs"
install -d -m 0755 "$(dirname "$DROP")"
printf '[Service]\nEnvironment=UNION_WUZAPI_LID_SNAPSHOT=%s/lid-cache/map.json\n' "$BASE" > "$DROP"
chmod 0644 "$DROP"
cat >/etc/systemd/system/union-wuzapi-lid-cache.service <<'UNIT'
[Unit]
Description=Refresh private Whatsmeow LID read-only cache
After=docker.service
[Service]
Type=oneshot
User=root
UMask=0077
ExecStart=/opt/union-wuzapi-bridge/refresh-lid-cache.sh
TimeoutStartSec=30
NoNewPrivileges=yes
ProtectHome=yes
ProtectSystem=strict
ReadWritePaths=/opt/union-wuzapi-bridge/lid-cache
PrivateTmp=yes
UNIT
cat >/etc/systemd/system/union-wuzapi-lid-cache.timer <<'UNIT'
[Unit]
Description=Refresh Whatsmeow LID cache every minute
[Timer]
OnBootSec=1min
OnUnitActiveSec=1min
AccuracySec=5s
[Install]
WantedBy=timers.target
UNIT
chmod 0644 /etc/systemd/system/union-wuzapi-lid-cache.{service,timer}
systemctl daemon-reload
if ! systemctl restart "$SERVICE"; then rollback; exit 1; fi
sleep 2
http="$(curl --connect-timeout 3 --max-time 5 -s -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1:19080/v1/channel-control || true)"
if ! systemctl is-active --quiet "$SERVICE" || [[ "$http" != 401 ]]; then rollback; exit 1; fi
systemctl enable --now union-wuzapi-lid-cache.timer
echo "Bridge ativo; endpoint sem assinatura HTTP $http; timer instalado."
echo "Backup: $BACKUP"
echo "WuzAPI e PostgreSQL não foram reiniciados."
