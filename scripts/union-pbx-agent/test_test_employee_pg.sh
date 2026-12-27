#!/usr/bin/env bash
set -euo pipefail
[[ "${1:-}" == '--disposable-cluster' && -n "${PGPORT:-}" ]] || { echo 'Disposable PostgreSQL only' >&2; exit 2; }
root="$(cd -- "$(dirname -- "$0")/../.." && pwd)"
cd "$root"
createdb test_employee_contract
trap 'dropdb test_employee_contract' EXIT
psql -X -d test_employee_contract -v ON_ERROR_STOP=1 -f scripts/union-pbx-agent/test_test_employee_fixture.sql
psql -X -d test_employee_contract -v ON_ERROR_STOP=1 -f docs/registrations/test-employee.candidate.sql
psql -X -d test_employee_contract -v ON_ERROR_STOP=1 -f supabase/migrations-archive/20261204125555_test_employee_allow_parent_organizations.sql
psql -X -d test_employee_contract -v ON_ERROR_STOP=1 -f scripts/union-pbx-agent/test_test_employee_database.sql
