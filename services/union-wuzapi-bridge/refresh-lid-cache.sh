#!/usr/bin/env bash
# Only root's constrained timer uses Docker. The bridge never receives Docker access.
set -Eeuo pipefail
umask 077
BASE=/opt/union-wuzapi-bridge
DIR="$BASE/lid-cache"
install -d -o root -g unionbridge -m 0750 "$DIR"
tmp="$(mktemp "$DIR/.lid-map.XXXXXXXX")"
trap 'rm -f "$tmp"' EXIT
# Fixed query, no request parameters, read-only transaction with a dedicated NOLOGIN role.
timeout 20 docker exec -i union-wuzapi-db-1 sh -c 'exec psql -X -qAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "${POSTGRES_DB:-$POSTGRES_USER}"' >"$tmp" <<'SQL'
BEGIN READ ONLY;
SET LOCAL ROLE union_bridge_lid_reader;
SET LOCAL statement_timeout='5s';
SELECT coalesce(json_agg(json_build_object('lid',lid,'pn',pn)), '[]'::json)
FROM (SELECT lid,pn FROM public.whatsmeow_lid_map
      WHERE lid ~ '^[0-9]{5,20}$' AND pn ~ '^[0-9]{10,15}$'
      LIMIT 100001) rows;
COMMIT;
SQL
python3 - "$tmp" <<'PY'
import json, os, re, sys
path=sys.argv[1]
if os.stat(path).st_size > 8*1024*1024: raise SystemExit("LID snapshot too large")
with open(path) as f: rows=json.load(f)
if not isinstance(rows,list) or len(rows)>100000: raise SystemExit("Invalid LID snapshot")
lids=set(); phones=set()
for row in rows:
    lid=row.get("lid",""); pn=row.get("pn","")
    if not re.fullmatch(r"[0-9]{5,20}",lid) or not re.fullmatch(r"[0-9]{10,15}",pn) or lid in lids or pn in phones:
        raise SystemExit("Invalid or ambiguous LID snapshot")
    lids.add(lid); phones.add(pn)
print("LID snapshot refreshed:",len(rows))
PY
chown root:unionbridge "$tmp"
chmod 0640 "$tmp"
mv -f "$tmp" "$DIR/map.json"
