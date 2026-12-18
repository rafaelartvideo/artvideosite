alter table public.fiscal_nfse_production_drafts
 add column if not exists issue_enabled boolean not null default false,
 add column if not exists issue_key uuid not null default gen_random_uuid(),
 add column if not exists official_number text,
 add column if not exists protocol text,
 add column if not exists issued_by uuid,
 add column if not exists issue_requested_at timestamptz;
alter table public.fiscal_nfse_production_drafts drop constraint if exists fiscal_nfse_production_drafts_state_check;
alter table public.fiscal_nfse_production_drafts add constraint fiscal_nfse_production_drafts_state_check check(state in ('creating','draft','create_uncertain','validating','validated','validation_rejected','validation_unknown','issuing','queued','processing','awaiting_confirmation','issue_uncertain','authorized','rejected','cancelled'));
create unique index if not exists fiscal_nfse_production_issue_key_uidx on public.fiscal_nfse_production_drafts(issue_key);