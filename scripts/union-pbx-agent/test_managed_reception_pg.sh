#!/usr/bin/env bash
set -euo pipefail
[[ "${1:-}" == '--disposable-cluster' && -n "${PGPORT:-}" ]] || { echo 'Disposable PostgreSQL only' >&2; exit 2; }
root="$(cd -- "$(dirname -- "$0")/../.." && pwd)"
cd "$root"
bash scripts/union-pbx-agent/test_call_flows_pg.sh --disposable-cluster
psql -X -d postgres -v ON_ERROR_STOP=1 -f docs/pbx/managed-reception.candidate.sql
PGOPTIONS="${PGOPTIONS:-} -c pbx.disposable=true" psql -X -d postgres -v ON_ERROR_STOP=1 -f scripts/union-pbx-agent/test_managed_reception_database.sql
