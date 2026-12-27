create table public.fiscal_tax_groups (
 id uuid primary key default gen_random_uuid(),
 binding_id uuid not null,
 organization_id uuid not null,
 account_id uuid not null,
 cnpj text not null check(cnpj ~ '^[0-9]{14}$'),
 environment integer not null check(environment in (1,2)),
 model text not null check(model in ('55','65','NFSE')),
 name text not null check(length(btrim(name)) between 1 and 100),
 profile_id jsonb not null check(jsonb_typeof(profile_id) in ('string','number')),
 profile_version jsonb not null check(jsonb_typeof(profile_version) in ('string','number')),
 session_revision bigint not null check(session_revision>0),
 revision integer not null default 1 check(revision>0),
 archived boolean not null default false,
 created_by uuid not null,
 updated_by uuid not null,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 foreign key(binding_id,organization_id,account_id,cnpj) references public.fiscal_organization_bindings(id,organization_id,account_id,cnpj) on delete restrict
);
create unique index fiscal_tax_groups_name_active on public.fiscal_tax_groups(binding_id,environment,model,lower(btrim(name))) where not archived;
create index fiscal_tax_groups_scope on public.fiscal_tax_groups(binding_id,environment,model,archived);
alter table public.fiscal_tax_groups enable row level security;
revoke all on public.fiscal_tax_groups from public,anon,authenticated;
grant select,insert,update on public.fiscal_tax_groups to service_role;
