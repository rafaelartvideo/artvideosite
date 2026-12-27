-- Uni: conversas, base técnica, vetores, preferências, ações confirmadas, auditoria e retenção.
-- Aditiva. Sem acesso direto do cliente às tabelas: a Edge Function reautoriza cada operação.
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
 -- O que o agente consultou no CRM para responder (rótulos, sem o conteúdo).
 consulted jsonb not null default '[]'::jsonb check(jsonb_typeof(consulted)='array'),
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
-- Persistent vectors, versioned by source fingerprint. Exact authorized scan; no extension required.
alter table public.uni_knowledge
 add column index_state text not null default 'unindexed' check(index_state in ('unindexed','pending','ready','failed')),
 add column index_vector real[],
 add column index_fingerprint text,
 add column index_reservation_id uuid references public.uni_agent_usage(id),
 add column indexed_at timestamptz,
 add constraint uni_index_dimension check(index_vector is null or (array_ndims(index_vector)=1 and cardinality(index_vector)=256 and array_position(index_vector,null) is null)),
 add constraint uni_index_ready check(index_state<>'ready' or (index_vector is not null and index_fingerprint is not null and indexed_at is not null));
create or replace function public.uni_knowledge_invalidate_index()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if old.index_state='ready' and (new.status<>'approved' or row(new.category,new.brand,new.model,new.component,new.title,new.body) is distinct from row(old.category,old.brand,old.model,old.component,old.title,old.body)) then
  new.index_state:='unindexed';new.index_vector:=null;new.index_fingerprint:=null;new.indexed_at:=null;
 end if;
 return new;
end $$;
revoke all on function public.uni_knowledge_invalidate_index() from public,anon,authenticated;
grant execute on function public.uni_knowledge_invalidate_index() to service_role;
create trigger uni_knowledge_invalidate_index before update on public.uni_knowledge for each row execute function public.uni_knowledge_invalidate_index();
create index uni_knowledge_ready_scope_idx on public.uni_knowledge(organization_id) where status='approved' and index_state='ready';
create or replace function public.uni_knowledge_fingerprint(p_category text,p_brand text,p_model text,p_component text,p_title text,p_body text)
returns text language sql immutable strict security invoker set search_path='' as $$
 select md5('text-embedding-3-small:256:v1:'||jsonb_build_array(p_category,p_brand,p_model,p_component,p_title,p_body)::text)
$$;
-- Lock the entry and reserve credits atomically, before sending anything to the provider.
create or replace function public.uni_knowledge_index_claim(p_org uuid,p_user uuid,p_entry uuid,p_global boolean default false)
returns table(reservation_id uuid,content text)
language plpgsql security invoker set search_path='' as $$
declare entry public.uni_knowledge%rowtype; rid uuid; fingerprint text;
begin
 if current_user<>'service_role' then raise exception 'Acesso restrito'; end if;
 select * into entry from public.uni_knowledge k where k.id=p_entry and k.status='approved'
 and ((p_global is true and k.organization_id is null) or (p_global is false and k.organization_id=p_org)) for update;
 if not found then raise exception 'Conhecimento aprovado indisponível'; end if;
 fingerprint:=public.uni_knowledge_fingerprint(entry.category,entry.brand,entry.model,entry.component,entry.title,entry.body);
 if entry.index_state='pending' then raise exception 'Indexação pendente de conciliação'; end if;
 if entry.index_state='ready' and entry.index_fingerprint=fingerprint then raise exception 'Conhecimento já indexado'; end if;
 select r.reservation_id into rid from public.uni_agent_reserve(p_org,p_user,false,false,'index') r;
 update public.uni_knowledge set index_state='pending',index_reservation_id=rid,index_fingerprint=fingerprint,index_vector=null,indexed_at=null where id=p_entry;
 return query select rid,concat_ws(E'\n',entry.category,entry.brand,entry.model,entry.component,entry.title,entry.body);
end $$;
create or replace function public.uni_knowledge_index_finish(p_entry uuid,p_reservation uuid,p_vector real[],p_tokens integer,p_rejected boolean default false)
returns text language plpgsql security invoker set search_path='' as $$
declare entry public.uni_knowledge%rowtype; next_state text; norm double precision;
begin
 if current_user<>'service_role' then raise exception 'Acesso restrito'; end if;
 select * into entry from public.uni_knowledge where id=p_entry and index_state='pending' and index_reservation_id=p_reservation for update;
 if not found then raise exception 'Indexação indisponível'; end if;
 if p_tokens is null or p_tokens<0 then raise exception 'Consumo inválido'; end if;
 if p_rejected is true then
  if p_tokens<>0 or p_vector is not null then raise exception 'Rejeição inválida'; end if;
  update public.uni_agent_usage set status='failed',completed_at=now() where id=p_reservation and status='reserved' and purpose='index';
  if not found then raise exception 'Reserva inválida'; end if;
 else
  perform public.uni_agent_finalize(p_reservation,0,0,0,p_tokens);
 end if;
 select sum(x::double precision*x::double precision) into norm from unnest(p_vector) x;
 next_state:=case when p_rejected is false and p_tokens>0 and cardinality(p_vector)=256 and array_ndims(p_vector)=1 and array_position(p_vector,null) is null and norm between .99 and 1.01 and entry.status='approved'
 and entry.index_fingerprint=public.uni_knowledge_fingerprint(entry.category,entry.brand,entry.model,entry.component,entry.title,entry.body)
 then 'ready' else 'failed' end;
 update public.uni_knowledge set index_state=next_state,index_vector=case when next_state='ready' then p_vector else null end,indexed_at=case when next_state='ready' then now() else null end where id=p_entry;
 return next_state;
end $$;
create or replace function public.uni_knowledge_vector_search(p_org uuid,p_vector real[],p_private boolean default false,p_equipment jsonb default '{}'::jsonb)
returns table(id uuid,title text,body text,source_url text,source_kind text,scope text,category text,brand text,model text,component text,similarity double precision)
language sql stable security invoker set search_path='' as $$
 with candidates as materialized (
  select k.id,k.title,left(k.body,1200) body,k.source_url,k.source_kind,
   case when k.organization_id is null then 'union' else 'company' end scope,k.category,k.brand,k.model,k.component,
   (select sum(a.v::double precision*b.v::double precision) from unnest(k.index_vector) with ordinality a(v,i) join unnest(p_vector) with ordinality b(v,i) using(i)) similarity,
   (coalesce(p_equipment->>'brand','')<>'' and coalesce(p_equipment->>'model','')<>'' and lower(btrim(k.brand))=lower(btrim(p_equipment->>'brand'))
    and regexp_replace(lower(k.model),'[^[:alnum:]]','','g')=regexp_replace(lower(p_equipment->>'model'),'[^[:alnum:]]','','g')) exact_model
  from public.uni_knowledge k
  where k.status='approved' and k.index_state='ready'
   and k.index_fingerprint=public.uni_knowledge_fingerprint(k.category,k.brand,k.model,k.component,k.title,k.body)
   and (k.organization_id is null or (p_private is true and k.organization_id=p_org))
   and cardinality(p_vector)=256 and array_ndims(p_vector)=1 and array_position(p_vector,null) is null
 )
 select c.id,c.title,c.body,c.source_url,c.source_kind,c.scope,c.category,c.brand,c.model,c.component,c.similarity
 from candidates c where c.similarity between .40 and 1.001 or (c.exact_model and c.similarity between .25 and 1.001)
 order by c.exact_model desc,c.similarity desc,c.id limit 4
$$;
revoke all on function public.uni_knowledge_fingerprint(text,text,text,text,text,text),public.uni_knowledge_index_claim(uuid,uuid,uuid,boolean),public.uni_knowledge_index_finish(uuid,uuid,real[],integer,boolean),public.uni_knowledge_vector_search(uuid,real[],boolean,jsonb) from public,anon,authenticated;
grant execute on function public.uni_knowledge_fingerprint(text,text,text,text,text,text),public.uni_knowledge_index_claim(uuid,uuid,uuid,boolean),public.uni_knowledge_index_finish(uuid,uuid,real[],integer,boolean),public.uni_knowledge_vector_search(uuid,real[],boolean,jsonb) to service_role;

-- Preferências que o próprio funcionário grava. Nada aqui é inferido pelo agente.
create table public.uni_preferences(
 organization_id uuid not null references public.organizations(id),
 user_id uuid not null,
 notes text not null default '' check(char_length(notes)<=500),
 auto_speak boolean not null default false,
 image_consent_at timestamptz,
 updated_at timestamptz not null default now(),
 primary key(organization_id,user_id)
);
create table public.uni_settings(
 organization_id uuid primary key references public.organizations(id),
 history_retention_days integer not null default 180 check(history_retention_days between 7 and 730),
 updated_by uuid not null,
 updated_at timestamptz not null default now()
);
-- Alterações no CRM: o agente só propõe; a execução exige confirmação do funcionário.
create table public.uni_actions(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 user_id uuid not null,
 thread_id uuid references public.uni_threads(id) on delete set null,
 order_id uuid references public.service_orders(id) on delete set null,
 kind text not null check(kind in ('order_history_note','knowledge_draft')),
 summary text not null check(char_length(summary) between 1 and 300),
 payload jsonb not null check(jsonb_typeof(payload)='object'),
 status text not null default 'pending' check(status in ('pending','executing','executed','cancelled','failed','expired')),
 result jsonb,
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default now()+interval '30 minutes',
 decided_at timestamptz
);
create index uni_actions_owner_idx on public.uni_actions(organization_id,user_id,created_at desc);
create table public.uni_audit(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 actor_id uuid,
 event text not null check(char_length(event) between 1 and 60),
 entity_id uuid,
 metadata jsonb not null default '{}'::jsonb check(jsonb_typeof(metadata)='object'),
 created_at timestamptz not null default now()
);
create index uni_audit_org_idx on public.uni_audit(organization_id,created_at desc);
alter table public.uni_preferences enable row level security;
alter table public.uni_settings enable row level security;
alter table public.uni_actions enable row level security;
alter table public.uni_audit enable row level security;
revoke all on public.uni_preferences,public.uni_settings,public.uni_actions,public.uni_audit from public,anon,authenticated;
grant select,insert,update,delete on public.uni_preferences to service_role;
grant select,insert,update on public.uni_settings,public.uni_actions to service_role;
grant select,insert on public.uni_audit to service_role;
grant delete on public.uni_actions,public.uni_audit to service_role;

-- Expira ações, encerra reservas sem confirmação do provedor (contadas como gasto) e aplica a retenção.
create or replace function public.uni_maintenance()
returns jsonb language plpgsql security invoker set search_path='' as $$
declare expired integer; unconfirmed integer; purged integer;
begin
 update public.uni_actions set status='expired',decided_at=now() where status='pending' and expires_at<now();
 get diagnostics expired=row_count;
 update public.uni_agent_usage set status='unconfirmed',cost_usd=reserved_usd,completed_at=now()
  where status='reserved' and created_at<now()-interval '24 hours';
 get diagnostics unconfirmed=row_count;
 update public.uni_knowledge k set index_state='failed' from public.uni_agent_usage u
  where k.index_state='pending' and u.id=k.index_reservation_id and u.status='unconfirmed';
 delete from public.uni_threads t where t.updated_at < now()-make_interval(days=>coalesce(
  (select s.history_retention_days from public.uni_settings s where s.organization_id=t.organization_id),180));
 get diagnostics purged=row_count;
 delete from public.uni_actions where created_at<now()-interval '730 days';
 delete from public.uni_audit where created_at<now()-interval '730 days';
 return jsonb_build_object('expired_actions',expired,'unconfirmed_reservations',unconfirmed,'purged_threads',purged);
end $$;
revoke all on function public.uni_maintenance() from public,anon,authenticated;
grant execute on function public.uni_maintenance() to service_role;
do $$begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform cron.schedule('uni-maintenance','17 6 * * *','select public.uni_maintenance();');
 end if;
end$$;
commit;
