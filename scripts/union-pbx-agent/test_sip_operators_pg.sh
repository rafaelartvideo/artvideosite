#!/usr/bin/env bash
# Cluster descartável somente; nunca aponta para banco hospedado.
set -euo pipefail
[[ "${1:-}" == '--disposable-cluster' && -n "${PGPORT:-}" ]] || exit 2
root="$(cd -- "$(dirname -- "$0")/../.." && pwd)"
cd "$root"
bash scripts/union-pbx-agent/test_universal_telephony_pg.sh --disposable-cluster
# Traz o encadeamento arquivado ao formato atual de produção antes da migration nova.
for name in \
  20261127152805_pbx_accept_short_provider_sip_passwords \
  20261127153549_pbx_allow_carrier_password_symbols \
  20261127160034_pbx_allow_shared_registered_contract_ingress \
  20261127161317_pbx_registered_account_inbound \
  20261127163718_pbx_operational_outbound_groups \
  20261127163817_pbx_deferred_new_extension_groups \
  20261127164212_pbx_preserve_applied_group_dialer_access \
  20261127180123_pbx_keep_external_dialer_during_transient_agent_poll \
  20261128140734_pbx_live_capacity_limits \
  20261128143355_pbx_optional_inbound_limit \
  20261204131339_pbx_hot_inbound_destination; do
  psql -X -q -d postgres -v ON_ERROR_STOP=1 -f "supabase/migrations-archive/$name.sql"
done
psql -X -d postgres -v ON_ERROR_STOP=1 -f scripts/union-pbx-agent/test_sip_operators_fixture.sql
psql -X -d postgres -v ON_ERROR_STOP=1 -f supabase/migrations/20261231120000_pbx_sip_operator_catalog.sql
psql -X -d postgres -v ON_ERROR_STOP=1 -f scripts/union-pbx-agent/test_sip_operators_database.sql
