create table if not exists public.fiscal_emission_preferences (
 binding_id uuid not null,
 organization_id uuid not null,
 account_id uuid not null,
 cnpj text not null check(cnpj ~ '^[0-9]{14}$'),
 environment integer not null check(environment in (1,2)),
 model text not null check(model in ('55','65','NFSE')),
 profile_id jsonb,
 profile_version jsonb,
 series text check(series is null or series ~ '^[0-9]{1,3}$'),
 session_revision bigint not null check(session_revision>0),
 updated_by uuid not null,
 updated_at timestamptz not null default now(),
 primary key(binding_id,environment,model),
 foreign key(binding_id,organization_id,account_id,cnpj) references public.fiscal_organization_bindings(id,organization_id,account_id,cnpj) on delete restrict,
 check ((profile_id is null and profile_version is null) or (profile_id is not null and profile_version is not null and jsonb_typeof(profile_id) in ('string','number') and jsonb_typeof(profile_version) in ('string','number')))
);
alter table public.fiscal_emission_preferences enable row level security;
revoke all on public.fiscal_emission_preferences from public,anon,authenticated;
grant select,insert,update on public.fiscal_emission_preferences to service_role;
