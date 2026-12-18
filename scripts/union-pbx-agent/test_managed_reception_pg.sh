#!/usr/bin/env bash
set -euo pipefail
[[ "${1:-}" == '--disposable-cluster' && -n "${PGPORT:-}" ]] || { echo 'Disposable PostgreSQL only' >&2; exit 2; }
root="$(cd -- "$(dirname -- "$0")/../.." && pwd)"
cd "$root"
bash scripts/union-pbx-agent/test_call_flows_pg.sh --disposable-cluster
psql -X -d postgres -v ON_ERROR_STOP=1 -f supabase/migrations-archive/20261203235409_pbx_managed_reception_native_ura.sql
PGOPTIONS="${PGOPTIONS:-} -c pbx.disposable=true" psql -X -d postgres -v ON_ERROR_STOP=1 -f scripts/union-pbx-agent/test_managed_reception_database.sql
psql -X -d postgres -v ON_ERROR_STOP=1 -f supabase/migrations-archive/20261204150527_pbx_periodic_announcement_sequence.sql
PGOPTIONS="${PGOPTIONS:-} -c pbx.disposable=true" psql -X -d postgres -v ON_ERROR_STOP=1 -f scripts/union-pbx-agent/test_periodic_reception_database.sql
psql -X -d postgres -v ON_ERROR_STOP=1 -f supabase/migrations-archive/20261204151100_pbx_queue_timeout_routing.sql
PGOPTIONS="${PGOPTIONS:-} -c pbx.disposable=true" psql -X -d postgres -v ON_ERROR_STOP=1 -f scripts/union-pbx-agent/test_queue_timeout_database.sql
