-- Candidate, after 01. No live deployment or automatic data import.
begin;
create table public.uni_threads (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 user_id uuid not null,
 order_id uuid references public.service_orders(id) on delete cascade,
 technician_context boolean not null default false,
 guided boolean not null default false,
 permission_scope text not null,
 title text not null check(char_length(title)<=100),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check(order_id is not null or (technician_context=false and guided=false)),
 unique(id,organization_id,user_id)
);
create index uni_threads_scope_idx on public.uni_threads(organization_id,user_id,order_id,updated_at desc);
create table public.uni_turns (
 id uuid primary key default gen_random_uuid(),
 thread_id uuid not null,
 organization_id uuid not null,
 user_id uuid not null,
 request_id uuid not null unique,
 question text not null check(char_length(question)<=4000),
 answer text not null check(char_length(answer)<=16000),
 model text not null,
 sources jsonb not null default '[]'::jsonb check(jsonb_typeof(sources)='array'),
 created_at timestamptz not null default now(),
 foreign key(thread_id,organization_id,user_id) references public.uni_threads(id,organization_id,user_id) on delete cascade
);
create index uni_turns_thread_idx on public.uni_turns(thread_id,created_at desc,id);
-- No client-side table access; the authenticated Edge function reauthorizes every operation.
alter table public.uni_threads enable row level security;
alter table public.uni_turns enable row level security;
revoke all on public.uni_threads,public.uni_turns from public,anon,authenticated;
grant select,insert,update,delete on public.uni_threads to service_role;
grant select,insert on public.uni_turns to service_role;

-- Curated content. Global entries contain public/licensed documentation only.
-- Private entries are technical summaries explicitly approved for sharing within a tenant.
create table public.uni_knowledge (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid references public.organizations(id),
 source_order_id uuid references public.service_orders(id) on delete set null,
 category text not null default '',
 brand text not null default '',
 model text not null default '',
 component text not null default '',
 title text not null check(char_length(title) between 1 and 180),
 body text not null check(char_length(body) between 1 and 6000),
 source_url text check(source_url is null or source_url ~ '^https://'),
 source_kind text not null check(source_kind in ('manual','bulletin','validated_repair','procedure')),
 status text not null default 'draft' check(status in ('draft','approved','archived')),
 approved_by uuid,
 approved_at timestamptz,
 created_by uuid not null,
 created_at timestamptz not null default now(),
 check(status<>'approved' or (approved_by is not null and approved_at is not null)),
 check(organization_id is not null or source_kind<>'validated_repair'),
 check(source_order_id is null or (organization_id is not null and source_kind='validated_repair')),
 search_vector tsvector generated always as (
 to_tsvector('simple',coalesce(category,'')||' '||coalesce(brand,'')||' '||coalesce(model,'')||' '||coalesce(component,'')||' '||coalesce(title,'')||' '||coalesce(body,''))
 ) stored
);
create index uni_knowledge_search_idx on public.uni_knowledge using gin(search_vector) where status='approved';
create unique index uni_knowledge_one_active_repair on public.uni_knowledge(organization_id,source_order_id) where source_order_id is not null and status<>'archived';
create index uni_knowledge_org_idx on public.uni_knowledge(organization_id,status);
alter table public.uni_knowledge enable row level security;
revoke all on public.uni_knowledge from public,anon,authenticated;
grant select,insert,update on public.uni_knowledge to service_role;
insert into public.permissions(key,label,description,module_name,sort_order)
values ('uni.knowledge.read','Consultar conhecimento técnico privado','Utilizar resumos aprovados da própria empresa','Uni',3352),
 ('uni.knowledge.manage','Gerenciar conhecimento técnico','Cadastrar e validar conhecimento técnico privado da empresa','Uni',3351)
on conflict(key) do nothing;
-- Global entries cannot be written by tenant endpoints.
create or replace function public.uni_knowledge_search(p_org uuid,p_query text,p_private boolean default false,p_equipment jsonb default '{}'::jsonb)
returns table(id uuid,title text,body text,source_url text,source_kind text,scope text)
language sql stable security invoker set search_path='' as $$
 select k.id,k.title,left(k.body,1200),k.source_url,k.source_kind,
 case when k.organization_id is null then 'union' else 'company' end
 from public.uni_knowledge k
 where k.status='approved'
 and (k.organization_id is null or (p_private is true and k.organization_id=p_org))
 and k.search_vector @@ websearch_to_tsquery('simple',left(p_query,500))
 order by
 (case when coalesce(p_equipment->>'model','')<>'' and coalesce(p_equipment->>'brand','')<>'' and
 regexp_replace(lower(k.model),'[^[:alnum:]]','','g')=regexp_replace(lower(p_equipment->>'model'),'[^[:alnum:]]','','g')
 and lower(btrim(k.brand))=lower(btrim(p_equipment->>'brand')) then 100 else 0 end
 + case when coalesce(p_equipment->>'brand','')<>'' and lower(btrim(k.brand))=lower(btrim(p_equipment->>'brand')) then 10 else 0 end
 + case when coalesce(p_equipment->>'category','')<>'' and lower(btrim(k.category))=lower(btrim(p_equipment->>'category')) then 5 else 0 end
 + ts_rank(k.search_vector,websearch_to_tsquery('simple',left(p_query,500)))) desc,k.id
 limit 4
$$;
revoke all on function public.uni_knowledge_search(uuid,text,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.uni_knowledge_search(uuid,text,boolean,jsonb) to service_role;
-- Bounded candidate retrieval for neural reranking. Apply scope and approval before any text leaves the database.
create or replace function public.uni_knowledge_semantic_candidates(p_org uuid,p_query text,p_private boolean default false,p_equipment jsonb default '{}'::jsonb)
returns table(id uuid,title text,body text,source_url text,source_kind text,scope text,category text,brand text,model text,component text)
language sql stable security invoker set search_path='' as $$
 select k.id,k.title,left(k.body,1200),k.source_url,k.source_kind,
 case when k.organization_id is null then 'union' else 'company' end,k.category,k.brand,k.model,k.component
 from public.uni_knowledge k
 where k.status='approved'
 and (k.organization_id is null or (p_private is true and k.organization_id=p_org))
 order by
 case when coalesce(p_equipment->>'brand','')<>'' and coalesce(p_equipment->>'model','')<>'' and
 regexp_replace(lower(k.model),'[^[:alnum:]]','','g')=regexp_replace(lower(p_equipment->>'model'),'[^[:alnum:]]','','g')
 and lower(btrim(k.brand))=lower(btrim(p_equipment->>'brand')) then 1 else 0 end desc,
 case when k.search_vector @@ websearch_to_tsquery('simple',left(p_query,500)) then 1 else 0 end desc,
 case when coalesce(p_equipment->>'category','')<>'' and lower(btrim(k.category))=lower(btrim(p_equipment->>'category')) then 1 else 0 end desc,
 case when coalesce(p_equipment->>'brand','')<>'' and lower(btrim(k.brand))=lower(btrim(p_equipment->>'brand')) then 1 else 0 end desc,
 ts_rank(k.search_vector,websearch_to_tsquery('simple',left(p_query,500))) desc,
 k.approved_at desc,k.id
 limit 12
$$;
revoke all on function public.uni_knowledge_semantic_candidates(uuid,text,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.uni_knowledge_semantic_candidates(uuid,text,boolean,jsonb) to service_role;
commit;
