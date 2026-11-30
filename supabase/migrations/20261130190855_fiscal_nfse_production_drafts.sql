create table if not exists public.fiscal_nfse_production_drafts (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null,
 binding_id uuid not null,
 account_id uuid not null,
 cnpj text not null,
 service_order_id uuid not null references public.service_orders(id) on delete restrict,
 order_draft_id uuid not null references public.fiscal_order_drafts(id) on delete restrict,
 external_company_id bigint not null check(external_company_id>0),
 session_revision bigint not null,
 source_updated_at timestamptz not null,
 profile_id text not null,
 profile_version text not null,
 payload jsonb not null check(payload->>'model'='NFSE'),
 state text not null default 'creating' check(state in ('creating','draft','create_uncertain','validating','validated','validation_rejected','validation_unknown')),
 remote_id uuid,
 remote_revision integer,
 error_code text,
 created_by uuid not null,
 updated_by uuid not null,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 foreign key(binding_id,organization_id,account_id,cnpj) references public.fiscal_organization_bindings(id,organization_id,account_id,cnpj) on delete restrict,
 unique(organization_id,service_order_id),
 unique(binding_id,remote_id),
 check(state in ('creating','create_uncertain') or remote_id is not null)
);
alter table public.fiscal_nfse_production_drafts enable row level security;
revoke all on table public.fiscal_nfse_production_drafts from public, anon, authenticated;
grant select,insert,update on table public.fiscal_nfse_production_drafts to service_role;
