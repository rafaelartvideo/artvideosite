begin;
insert into public.permissions(key,label,description,module_name,sort_order) values
('fiscal.settings.manage','Configurar perfis e vínculos fiscais','Revisar preparação e vincular perfis fiscais da empresa','Fiscal',5303),
('fiscal.drafts.manage','Preparar rascunhos fiscais','Preparar e descartar rascunhos comerciais em homologação','Fiscal',5304),
('fiscal.homologation.issue','Emitir em homologação','Executar o piloto de emissão de NF-e sem validade fiscal','Fiscal',5305)
on conflict(key) do nothing;

create table public.fiscal_catalog_links (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 binding_id uuid not null references public.fiscal_organization_bindings(id) on delete cascade,
 environment integer not null default 2 check(environment=2),
 model text not null check(model in ('55','NFSE')),
 target_id uuid not null,
 profile_id jsonb not null check(jsonb_typeof(profile_id) in ('string','number')),
 profile_version jsonb not null check(jsonb_typeof(profile_version) in ('string','number')),
 catalog_code text,
 profile_label text not null default '' check(length(profile_label)<=160),
 session_revision bigint not null,
 updated_by uuid not null,
 updated_at timestamptz not null default now(),
 check ((model='55' and catalog_code is not null and catalog_code ~ '^[A-Za-z0-9_.-]{1,80}$') or (model='NFSE' and catalog_code is null)),
 unique(binding_id,environment,model,target_id)
);
create index fiscal_catalog_links_org_idx on public.fiscal_catalog_links(organization_id,binding_id,model);
alter table public.fiscal_catalog_links enable row level security;
revoke all on public.fiscal_catalog_links from public,anon,authenticated;
grant select,insert,update,delete on public.fiscal_catalog_links to service_role;

create table public.fiscal_order_drafts (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 binding_id uuid not null references public.fiscal_organization_bindings(id) on delete cascade,
 service_order_id uuid not null references public.service_orders(id) on delete restrict,
 os_number text not null,
 environment integer not null default 2 check(environment=2),
 model text not null check(model in ('55','NFSE','65')),
 state text not null default 'review' check(state in ('review','discarded')),
 summary jsonb not null check(jsonb_typeof(summary)='object'),
 source_updated_at timestamptz not null,
 created_by uuid not null,
 updated_by uuid not null,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create unique index fiscal_order_drafts_open_uidx on public.fiscal_order_drafts(binding_id,environment,model,service_order_id) where state='review';
create index fiscal_order_drafts_org_idx on public.fiscal_order_drafts(organization_id,binding_id,updated_at desc);
alter table public.fiscal_order_drafts enable row level security;
revoke all on public.fiscal_order_drafts from public,anon,authenticated;
grant select,insert,update on public.fiscal_order_drafts to service_role;
commit;
