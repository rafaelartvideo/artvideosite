create table if not exists public.fiscal_recipient_manifestations (
 id uuid primary key default gen_random_uuid(),
 binding_id uuid not null references public.fiscal_organization_bindings(id) on delete restrict,
 organization_id uuid not null, account_id uuid not null, cnpj text not null check(cnpj ~ '^[0-9]{14}$'),
 document_id uuid not null references public.fiscal_captured_documents(id) on delete restrict,
 fiscal_key text not null check(fiscal_key ~ '^[0-9]{44}$' and substring(fiscal_key from 21 for 2)='55'),
 manifestation integer not null check(manifestation in (210200,210210,210220,210240)),
 justification text not null default '' check(length(justification)<=255 and (manifestation<>210240 or length(btrim(justification))>=15)),
 state text not null check(state in ('sending','submitted_unverified','uncertain')),
 provider_http integer check(provider_http between 0 and 599), session_revision bigint not null check(session_revision>0),
 created_by uuid not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(binding_id,fiscal_key,manifestation)
);
create unique index if not exists fiscal_recipient_manifestations_final_once on public.fiscal_recipient_manifestations(binding_id,fiscal_key) where manifestation in (210200,210220,210240);
alter table public.fiscal_recipient_manifestations enable row level security;
revoke all on public.fiscal_recipient_manifestations from public,anon,authenticated;
grant select,insert,update on public.fiscal_recipient_manifestations to service_role;