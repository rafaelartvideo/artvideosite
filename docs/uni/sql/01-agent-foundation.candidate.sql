-- Candidate only: promote to a generated migration after isolated PostgreSQL validation.
begin;
insert into public.system_modules(key,name,description,category,sort_order,is_active)
values ('uni','Uni — Assistente técnico','Agente de IA para diagnóstico e reparos.','operation',335,false)
on conflict(key) do nothing;
insert into public.permissions(key,label,description,module_name,sort_order)
values ('uni.use','Utilizar Uni','Consultar o agente técnico contratado','Uni',3350)
on conflict(key) do nothing;
create table public.uni_agent_entitlements(
 organization_id uuid primary key references public.organizations(id),
 monthly_budget_usd numeric(10,2) not null default 0 check(monthly_budget_usd between 0 and 500),
 daily_request_limit integer not null default 40 check(daily_request_limit between 1 and 500),
 per_minute_limit integer not null default 5 check(per_minute_limit between 1 and 30),
 allow_advanced boolean not null default false,
 allow_web_search boolean not null default false,
 updated_by uuid not null,
 updated_at timestamptz not null default now()
);
alter table public.uni_agent_entitlements enable row level security;
revoke all on public.uni_agent_entitlements from public,anon,authenticated;
grant select,insert,update on public.uni_agent_entitlements to service_role;
create table if not exists public.uni_agent_usage(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 user_id uuid not null,
 model text not null check(model in ('gpt-6.1-terra','gpt-6.2-sol')),
 status text not null default 'reserved' check(status in ('reserved','success','failed')),
 reserved_usd numeric(12,8) not null check(reserved_usd>0),
 cost_usd numeric(12,8) not null default 0 check(cost_usd>=0),
 input_tokens integer not null default 0,
 output_tokens integer not null default 0,
 web_calls integer not null default 0 check(web_calls>=0),
 embedding_tokens integer not null default 0 check(embedding_tokens>=0),
 purpose text not null default 'chat' check(purpose in ('chat','index')),

 created_at timestamptz not null default now(),
 completed_at timestamptz
);
create index if not exists uni_agent_usage_org_date on public.uni_agent_usage(organization_id,created_at desc);
create index if not exists uni_agent_usage_user_date on public.uni_agent_usage(organization_id,user_id,created_at desc);
alter table public.uni_agent_usage enable row level security;
revoke all on public.uni_agent_usage from public,anon,authenticated;
grant select,insert,update on public.uni_agent_usage to service_role;
create or replace function public.uni_agent_reserve(p_org uuid,p_user uuid,p_advanced boolean,p_search boolean default false)
returns table(reservation_id uuid,model_id text)
language plpgsql security invoker set search_path='' as $$
declare cfg jsonb; budget numeric; spent numeric; daily integer; minute_limit integer; amount numeric; chosen text;
begin
 if current_user <> 'service_role' then raise exception 'Acesso restrito'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_org::text, 778321));
 select to_jsonb(ent) into cfg from public.organization_modules om
 join public.uni_agent_entitlements ent on ent.organization_id=om.organization_id
 join public.system_modules sm on sm.key=om.module_key and sm.is_active
 join public.organizations o on o.id=om.organization_id and o.status='active'
 where om.organization_id=p_org and om.module_key='uni' and om.is_enabled;
 if not found then raise exception 'Uni não contratado ou indisponível'; end if;
 -- Effective permission (including overrides) is checked by the authenticated Edge caller before this service-role-only RPC.
 if not exists(select 1 from public.organization_members m where m.organization_id=p_org and m.user_id=p_user and m.status='active')
 then raise exception 'Sem permissão para utilizar o Uni'; end if;
 if p_advanced is true and coalesce(cfg->'allow_advanced','false'::jsonb) <> 'true'::jsonb then raise exception 'Modo avançado não contratado'; end if;
 chosen:=case when p_advanced is true then 'gpt-6.2-sol' else 'gpt-6.1-terra' end;
 if p_search is true and coalesce(cfg->'allow_web_search','false'::jsonb)<>'true'::jsonb then raise exception 'Pesquisa externa não contratada'; end if;
 amount:=case when p_advanced is true then 0.20 else 0.10 end + case when p_search is true then 0.40 else 0 end;
 budget:=least(500,greatest(0,coalesce(nullif(cfg->>'monthly_budget_usd','')::numeric,0)));
 daily:=least(500,greatest(1,coalesce(nullif(cfg->>'daily_request_limit','')::integer,40)));
 minute_limit:=least(30,greatest(1,coalesce(nullif(cfg->>'per_minute_limit','')::integer,5)));
 select coalesce(sum(case when status='reserved' then reserved_usd else cost_usd end),0) into spent
 from public.uni_agent_usage where organization_id=p_org and created_at>=date_trunc('month',now(),'UTC') and status<>'failed';
 if spent+amount>budget then raise exception 'Limite mensal do Uni atingido'; end if;
 if (select count(*) from public.uni_agent_usage where organization_id=p_org and user_id=p_user and created_at>=date_trunc('day',now(),'UTC') and status<>'failed')>=daily then raise exception 'Limite diário do Uni atingido'; end if;
 if (select count(*) from public.uni_agent_usage where organization_id=p_org and user_id=p_user and created_at>=now()-interval '1 minute')>=minute_limit then raise exception 'Aguarde antes de enviar novamente'; end if;
 return query insert into public.uni_agent_usage(organization_id,user_id,model,reserved_usd)
 values(p_org,p_user,chosen,amount) returning id,model;
end $$;
create or replace function public.uni_agent_finalize(p_id uuid,p_input integer,p_output integer,p_web_calls integer default 0,p_embedding_tokens integer default 0)
returns numeric language plpgsql security invoker set search_path='' as $$
declare cost numeric;
begin
 if current_user<>'service_role' then raise exception 'Acesso restrito'; end if;
 if p_input is null or p_output is null or p_input<0 or p_output<0 or p_web_calls is null or p_web_calls<0 or p_embedding_tokens is null or p_embedding_tokens<0 then raise exception 'Consumo inválido'; end if;
 update public.uni_agent_usage set status='success',input_tokens=p_input,output_tokens=p_output,web_calls=p_web_calls,embedding_tokens=p_embedding_tokens,
 cost_usd=round((p_input::numeric*case when model='gpt-6.2-sol' then 2 else 1 end+p_output::numeric*case when model='gpt-6.2-sol' then 10 else 5 end)/1000000+p_web_calls*0.01+p_embedding_tokens::numeric*0.02/1000000,8),completed_at=now()
 where id=p_id and status='reserved' returning cost_usd into cost;
 if not found then raise exception 'Reserva inválida'; end if;
 return cost;
end $$;
revoke all on function public.uni_agent_reserve(uuid,uuid,boolean,boolean),public.uni_agent_finalize(uuid,integer,integer,integer,integer) from public,anon,authenticated;
grant execute on function public.uni_agent_reserve(uuid,uuid,boolean,boolean),public.uni_agent_finalize(uuid,integer,integer,integer,integer) to service_role;
insert into public.permissions(key,label,description,module_name,sort_order)
values ('uni.usage.view','Consultar consumo do Uni','Visualizar consumo da empresa e por funcionário','Uni',3353)
on conflict(key) do nothing;
create or replace function public.uni_agent_usage_summary(p_org uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 with monthly as (
  select * from public.uni_agent_usage where organization_id=p_org
   and created_at>=date_trunc('month',now(),'UTC')
 ), per_user as (
  select user_id,count(*) filter(where status='success' and purpose='chat') requests,
  coalesce(sum(cost_usd),0) cost_usd,coalesce(sum(web_calls),0) web_calls
  from monthly group by user_id order by cost_usd desc limit 100
 )
 select jsonb_build_object('spent_usd',coalesce(sum(cost_usd),0),
  'reserved_usd',coalesce(sum(reserved_usd) filter(where status='reserved'),0),
  'requests',count(*) filter(where status='success' and purpose='chat'),
  'index_jobs',count(*) filter(where status='success' and purpose='index'),
  'web_calls',coalesce(sum(web_calls),0),
  'embedding_tokens',coalesce(sum(embedding_tokens),0),
  'by_user',(select coalesce(jsonb_agg(to_jsonb(per_user)),'[]'::jsonb) from per_user)) from monthly
$$;
revoke all on function public.uni_agent_usage_summary(uuid) from public,anon,authenticated;
grant execute on function public.uni_agent_usage_summary(uuid) to service_role;
commit;
