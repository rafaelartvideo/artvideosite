#!/usr/bin/env bash
# Regras de banco da validação do WhatsApp do cliente, num PostgreSQL descartável (pg_virtualenv no CI).
set -euo pipefail
[[ "${1:-}" == '--disposable-cluster' && -n "${PGPORT:-}" ]] || { echo 'Disposable PostgreSQL only' >&2; exit 2; }
root="$(cd -- "$(dirname -- "$0")/../.." && pwd)"
cd "$root"
run() { psql -X -q -d postgres -v ON_ERROR_STOP=1 "$@" >/dev/null; }

run -f scripts/customers/whatsapp_validation_stub.sql
run -f supabase/migrations/20261222150000_queue_whatsapp_notifications.sql
run -f supabase/migrations/20261224150000_customer_whatsapp_validation.sql
run -f supabase/migrations/20261226120000_customer_whatsapp_validated_numbers.sql
# Reaplicar não pode falhar.
run -f supabase/migrations/20261224150000_customer_whatsapp_validation.sql
run -f supabase/migrations/20261226120000_customer_whatsapp_validated_numbers.sql
run -f scripts/customers/whatsapp_validation_test.sql
run -f supabase/migrations/20261229040000_customer_whatsapp_justifications.sql
run -f scripts/customers/whatsapp_justifications_test.sql

# Concorrência real: duas sessões ao mesmo tempo.
org='00000000-0000-4000-8000-00000000000a'
user='00000000-0000-4000-8000-000000000001'
context='00000000-0000-4000-8000-0000000000d1'
phone='5511933332222'
hmac="$(printf 'a%.0s' {1..64})"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

parallel() { # $1 = SQL da primeira sessão, $2 = SQL da segunda; a primeira segura a transação
  psql -X -q -A -t -d postgres -v ON_ERROR_STOP=1 -c "begin; $1; select pg_sleep(2); commit;" >"$tmp/a" &
  sleep 0.5
  psql -X -q -A -t -d postgres -v ON_ERROR_STOP=1 -c "$2;" >"$tmp/b"
  wait
}

start() { echo "select public.wa_validation_start_v1(gen_random_uuid(),'$org','$user','$context',null,'$phone','$hmac')->>'status'"; }
parallel "$(start)" "$(start)"
grep -qx ok "$tmp/a" && grep -qx cooldown "$tmp/b" || { echo 'FALHOU: envios simultâneos' >&2; cat "$tmp/a" "$tmp/b" >&2; exit 1; }

id="$(psql -X -q -A -t -d postgres -c "select id from public.customer_whatsapp_validation_challenges where phone_e164='$phone'")"
run -c "select public.wa_validation_mark_send_v1('$id','$org','sent')"
verify() { echo "select public.wa_validation_verify_v1('$id','$org','$user','$context','$phone','$hmac',encode(sha256(convert_to('$1','UTF8')),'hex'))->>'status'"; }
parallel "$(verify one)" "$(verify two)"
grep -qx verified "$tmp/a" && grep -qx not_found "$tmp/b" || { echo 'FALHOU: validações simultâneas' >&2; cat "$tmp/a" "$tmp/b" >&2; exit 1; }

echo 'customer_whatsapp_validation: ok'

