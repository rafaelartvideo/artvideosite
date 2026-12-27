alter table public.fiscal_nfse_production_drafts
 add column if not exists cancel_key uuid not null default gen_random_uuid(),
 add column if not exists cancel_state text check(cancel_state in ('sending','queued','processing','awaiting_confirmation','uncertain','rejected','authorized')),
 add column if not exists cancel_reason text,
 add column if not exists cancel_reason_code text,
 add column if not exists cancel_sequence integer,
 add column if not exists cancel_requested_at timestamptz,
 add column if not exists cancel_requested_by uuid;
create unique index if not exists fiscal_nfse_production_cancel_key_uidx on public.fiscal_nfse_production_drafts(cancel_key);