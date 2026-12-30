#!/usr/bin/env bash
# Cluster descartável somente; nunca aponta para banco hospedado.
set -euo pipefail
[[ "${1:-}" == '--disposable-cluster' && -n "${PGPORT:-}" ]] || exit 2
root="$(cd -- "$(dirname -- "$0")/../.." && pwd)"
cd "$root"
psql -X -q -d postgres -v ON_ERROR_STOP=1 -f scripts/union-pbx-agent/test_audio_catalog_fixture.sql
psql -X -q -d postgres -v ON_ERROR_STOP=1 -f supabase/migrations/20261231210000_pbx_audio_catalog.sql
psql -X -q -d postgres -v ON_ERROR_STOP=1 -f scripts/union-pbx-agent/test_audio_catalog_database.sql
psql -X -q -d postgres -v ON_ERROR_STOP=1 -f supabase/migrations/20261231220000_pbx_own_audio_management.sql
psql -X -q -d postgres -v ON_ERROR_STOP=1 -f scripts/union-pbx-agent/test_own_audio_database.sql
psql -X -q -d postgres -v ON_ERROR_STOP=1 -f scripts/union-pbx-agent/test_recording_limits_fixture.sql
psql -X -q -d postgres -v ON_ERROR_STOP=1 -f supabase/migrations/20261231230000_pbx_recording_limits.sql
psql -X -q -d postgres -v ON_ERROR_STOP=1 -f scripts/union-pbx-agent/test_recording_limits_database.sql
psql -X -q -d postgres -v ON_ERROR_STOP=1 -f scripts/union-pbx-agent/test_signed_releases_fixture.sql
psql -X -q -d postgres -v ON_ERROR_STOP=1 -f supabase/migrations/20261231240000_pbx_signed_releases.sql
psql -X -q -d postgres -v ON_ERROR_STOP=1 -f scripts/union-pbx-agent/test_signed_releases_database.sql
psql -X -q -d postgres -v ON_ERROR_STOP=1 -f supabase/migrations/20261231250000_pbx_vps_storage_reserve.sql
psql -X -q -d postgres -v ON_ERROR_STOP=1 -f scripts/union-pbx-agent/test_vps_storage_database.sql
psql -X -q -d postgres -v ON_ERROR_STOP=1 -f scripts/union-pbx-agent/test_audio_defaults_fixture.sql
psql -X -q -d postgres -v ON_ERROR_STOP=1 -f supabase/migrations/20261231260000_pbx_audio_org_defaults.sql
psql -X -q -d postgres -v ON_ERROR_STOP=1 -f scripts/union-pbx-agent/test_audio_defaults_database.sql
echo 'catálogo de áudios, gravações e versões: banco ok'
