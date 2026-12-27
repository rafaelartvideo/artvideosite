alter table public.fiscal_catalog_links drop constraint fiscal_catalog_links_environment_check;
alter table public.fiscal_catalog_links add constraint fiscal_catalog_links_environment_check check(environment in (1,2));
alter table public.fiscal_catalog_links drop constraint fiscal_catalog_links_model_check;
alter table public.fiscal_catalog_links add constraint fiscal_catalog_links_model_check check(model in ('55','65','NFSE'));
alter table public.fiscal_catalog_links drop constraint fiscal_catalog_links_check;
alter table public.fiscal_catalog_links add constraint fiscal_catalog_links_check check((model in ('55','65') and catalog_code is not null and catalog_code ~ '^[A-Za-z0-9_.-]{1,80}$') or (model='NFSE' and catalog_code is null));
create table if not exists public.fiscal_goods_production_operations (
 id uuid primary key default gen_random_uuid(),
 binding_id uuid not null, organization_id uuid not null, account_id uuid not null, cnpj text not null, external_company_id bigint not null,
 session_revision bigint not null check(session_revision>0), environment integer not null default 1 check(environment=1), model text not null check(model in ('55','65')),
 order_draft_id uuid not null references public.fiscal_order_drafts(id) on delete restrict,
 service_order_id uuid not null references public.service_orders(id) on delete restrict, source_updated_at timestamptz not null,
 profile_id jsonb not null check(jsonb_typeof(profile_id) in ('string','number')), profile_version jsonb not null check(jsonb_typeof(profile_version) in ('string','number')),
 payload jsonb not null check(jsonb_typeof(payload)='object' and payload->>'model'=model), issue_key uuid not null default gen_random_uuid() unique,
 state text not null default 'prepared' check(state in ('prepared','creating','draft','create_uncertain','validating','validated','validation_rejected','validation_unknown','issuing','queued','issue_uncertain','processing','awaiting_confirmation','authorized','rejected','cancelled','checking')),
 remote_id uuid, remote_revision integer check(remote_revision>=0), official_number text, access_key text, protocol text, error_code text,
 created_by uuid not null, updated_by uuid not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), issue_requested_at timestamptz,
 foreign key(binding_id,organization_id,account_id,cnpj,external_company_id) references public.fiscal_homologation_issuers(binding_id,organization_id,account_id,cnpj,external_company_id) on delete restrict,
 unique(binding_id,service_order_id), unique(account_id,external_company_id,remote_id),
 check(state not in ('authorized','cancelled') or (remote_id is not null and access_key is not null and official_number is not null and protocol is not null))
);
alter table public.fiscal_goods_production_operations enable row level security;
revoke all on public.fiscal_goods_production_operations from anon, authenticated, public;
grant select,insert,update on public.fiscal_goods_production_operations to service_role;
create index if not exists fiscal_goods_production_order_draft_idx on public.fiscal_goods_production_operations(order_draft_id);