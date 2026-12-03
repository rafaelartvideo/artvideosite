begin;
create table if not exists public.fiscal_additional_information_defaults (
 organization_id uuid not null references public.organizations(id) on delete cascade,
 binding_id uuid not null references public.fiscal_organization_bindings(id) on delete cascade,
 environment integer not null check(environment in (1,2)),
 model text not null check(model in ('55','65','NFSE')),
 profile_key text not null default '' check(length(profile_key)<=80 and profile_key ~ '^[A-Za-z0-9_.-]*$'),
 content text not null check(length(content)<=case when model='NFSE' then 2000 else 5000 end),
 updated_by uuid not null,
 updated_at timestamptz not null default now(),
 primary key(binding_id,environment,model,profile_key)
);
alter table public.fiscal_additional_information_defaults enable row level security;
revoke all on public.fiscal_additional_information_defaults from public,anon,authenticated;
grant select,insert,update,delete on public.fiscal_additional_information_defaults to service_role;
commit;
