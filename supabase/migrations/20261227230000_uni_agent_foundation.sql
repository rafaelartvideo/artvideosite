-- Uni: catálogo, permissões, licença comercial, preços por modelo e razão de consumo.
-- Aditiva. O módulo nasce inativo (system_modules.is_active = false) e nenhuma empresa é habilitada.
begin;

insert into public.system_modules(key,name,description,category,sort_order,is_active)
values ('uni','Uni — Assistente técnico','Agente de IA para diagnóstico, reparos e consultas no CRM.','operation',335,false)
on conflict(key) do nothing;

-- Inserir permissões dispara grant_new_permissions_to_gestors, que as entregaria aos cargos Gestor
-- (na empresa operadora, mesmo sem o módulo). O gatilho é desligado só para este insert. A mudança
-- é transacional: outras sessões não a veem, e qualquer erro desfaz tudo, inclusive o desligamento.
set local lock_timeout = '5s';
do $$begin
 if (select tgenabled from pg_trigger where tgrelid='public.permissions'::regclass and tgname='grant_new_permissions_to_gestors') is distinct from 'O' then
  raise exception 'Gatilho grant_new_permissions_to_gestors ausente ou fora do estado normal';
 end if;
end$$;
alter table public.permissions disable trigger grant_new_permissions_to_gestors;

insert into public.permissions(key,label,description,module_name,sort_order) values
 ('uni.use','Utilizar Uni','Conversar com o agente e consultar dados que o próprio perfil já pode ver','Uni',3350),
 ('uni.knowledge.manage','Gerenciar conhecimento técnico','Cadastrar e validar a base técnica privada da empresa','Uni',3351),
 ('uni.knowledge.read','Consultar conhecimento técnico privado','Utilizar resumos aprovados da própria empresa','Uni',3352),
 ('uni.usage.view','Consultar consumo do Uni','Visualizar o consumo da empresa e por funcionário','Uni',3353)
on conflict(key) do nothing;

alter table public.permissions enable trigger grant_new_permissions_to_gestors;
do $$begin
 if exists(select 1 from public.role_permissions rp join public.permissions p on p.id=rp.permission_id where p.key like 'uni.%') then
  raise exception 'Nenhum cargo pode receber permissões do Uni nesta migration';
 end if;
end$$;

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

-- Um modelo ativo por faixa. Trocar de modelo ou provedor é atualizar uma linha, sem alterar o agente.
create table public.uni_model_prices(
 tier text primary key check(tier in ('standard','advanced','transcribe')),
 provider text not null,
 model text not null,
 input_usd_per_mtok numeric(12,6) not null check(input_usd_per_mtok>=0),
 cached_input_usd_per_mtok numeric(12,6) not null check(cached_input_usd_per_mtok>=0),
 cache_write_usd_per_mtok numeric(12,6) not null check(cache_write_usd_per_mtok>=0),
 output_usd_per_mtok numeric(12,6) not null check(output_usd_per_mtok>=0),
 web_call_usd numeric(12,6) not null default 0 check(web_call_usd>=0),
 embedding_usd_per_mtok numeric(12,6) not null default 0 check(embedding_usd_per_mtok>=0),
 -- Transcrição cobrada por duração do áudio, não por token.
 audio_minute_usd numeric(12,6) not null default 0 check(audio_minute_usd>=0),
 reserve_usd numeric(12,6) not null check(reserve_usd>0),
 search_reserve_usd numeric(12,6) not null default 0 check(search_reserve_usd>=0),
 updated_at timestamptz not null default now()
);
alter table public.uni_model_prices enable row level security;
revoke all on public.uni_model_prices from public,anon,authenticated;
grant select,insert,update on public.uni_model_prices to service_role;
-- Preços Standard da OpenAI conferidos em dezembro/2026. Revisar quando o provedor alterar a tabela.
insert into public.uni_model_prices(tier,provider,model,input_usd_per_mtok,cached_input_usd_per_mtok,cache_write_usd_per_mtok,output_usd_per_mtok,web_call_usd,embedding_usd_per_mtok,audio_minute_usd,reserve_usd,search_reserve_usd) values
 ('standard','openai','gpt-6.1-terra',1,0.05,1.25,5,0.01,0.02,0,0.10,0.40),
 ('advanced','openai','gpt-6.2-sol',2,0.10,2.50,10,0.01,0.02,0,0.20,0.40),
 ('transcribe','openai','gpt-transcribe',0,0,0,0,0,0,0.0045,0.02,0);

create table public.uni_agent_usage(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 user_id uuid not null,
 provider text not null,
 model text not null,
 price jsonb not null,
 purpose text not null default 'chat' check(purpose in ('chat','index','transcribe')),
 -- unconfirmed: o provedor não confirmou o consumo; a reserva é contada como gasto.
 status text not null default 'reserved' check(status in ('reserved','success','failed','unconfirmed')),
 reserved_usd numeric(12,8) not null check(reserved_usd>0),
 cost_usd numeric(12,8) not null default 0 check(cost_usd>=0),
 input_tokens integer not null default 0 check(input_tokens>=0),
 cached_tokens integer not null default 0 check(cached_tokens>=0),
 cache_write_tokens integer not null default 0 check(cache_write_tokens>=0),
 output_tokens integer not null default 0 check(output_tokens>=0),
 web_calls integer not null default 0 check(web_calls>=0),
 embedding_tokens integer not null default 0 check(embedding_tokens>=0),
 audio_seconds integer not null default 0 check(audio_seconds>=0),
 created_at timestamptz not null default now(),
 completed_at timestamptz
);
create index uni_agent_usage_org_date on public.uni_agent_usage(organization_id,created_at desc);
create index uni_agent_usage_user_date on public.uni_agent_usage(organization_id,user_id,created_at desc);
alter table public.uni_agent_usage enable row level security;
revoke all on public.uni_agent_usage from public,anon,authenticated;
grant select,insert,update on public.uni_agent_usage to service_role;

create or replace function public.uni_agent_reserve(p_org uuid,p_user uuid,p_advanced boolean,p_search boolean default false,p_purpose text default 'chat')
returns table(reservation_id uuid,model_id text,provider_id text)
language plpgsql security invoker set search_path='' as $$
declare cfg public.uni_agent_entitlements%rowtype; price public.uni_model_prices%rowtype;
 spent numeric; amount numeric; chosen_tier text; transcription boolean;
begin
 if current_user <> 'service_role' then raise exception 'Acesso restrito'; end if;
 if p_purpose not in ('chat','index','transcribe') then raise exception 'Finalidade inválida'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_org::text, 778321));
 select ent.* into cfg from public.organization_modules om
  join public.uni_agent_entitlements ent on ent.organization_id=om.organization_id
  join public.system_modules sm on sm.key=om.module_key and sm.is_active
  join public.organizations o on o.id=om.organization_id and o.status='active'
  where om.organization_id=p_org and om.module_key='uni' and om.is_enabled;
 if not found then raise exception 'Uni não contratado ou indisponível'; end if;
 -- A permissão efetiva é conferida pela Edge Function autenticada antes desta RPC.
 if not exists(select 1 from public.organization_members m where m.organization_id=p_org and m.user_id=p_user and m.status='active')
 then raise exception 'Sem permissão para utilizar o Uni'; end if;
 if p_advanced is true and not cfg.allow_advanced then raise exception 'Modo avançado não contratado'; end if;
 if p_search is true and not cfg.allow_web_search then raise exception 'Pesquisa externa não contratada'; end if;
 transcription := p_purpose='transcribe';
 chosen_tier := case when transcription then 'transcribe' when p_advanced is true then 'advanced' else 'standard' end;
 select * into price from public.uni_model_prices where tier=chosen_tier;
 if not found then raise exception 'Uni não contratado ou indisponível'; end if;
 amount := price.reserve_usd + case when p_search is true then price.search_reserve_usd else 0 end;
 select coalesce(sum(case when u.status='reserved' then u.reserved_usd else u.cost_usd end),0) into spent
  from public.uni_agent_usage u where u.organization_id=p_org and u.created_at>=date_trunc('month',now(),'UTC') and u.status<>'failed';
 if spent+amount>cfg.monthly_budget_usd then raise exception 'Limite mensal do Uni atingido'; end if;
 -- Perguntas e transcrições têm contadores separados: uma pergunta falada não vale por duas.
 if (select count(*) from public.uni_agent_usage u where u.organization_id=p_org and u.user_id=p_user and (u.purpose='transcribe')=transcription
     and u.created_at>=date_trunc('day',now(),'UTC') and u.status<>'failed')>=cfg.daily_request_limit then raise exception 'Limite diário do Uni atingido'; end if;
 if (select count(*) from public.uni_agent_usage u where u.organization_id=p_org and u.user_id=p_user and (u.purpose='transcribe')=transcription
     and u.created_at>=now()-interval '1 minute')>=cfg.per_minute_limit then raise exception 'Aguarde antes de enviar novamente'; end if;
 return query insert into public.uni_agent_usage as u(organization_id,user_id,provider,model,price,purpose,reserved_usd)
  values(p_org,p_user,price.provider,price.model,to_jsonb(price),p_purpose,amount) returning u.id,u.model,u.provider;
end $$;

create or replace function public.uni_agent_finalize(p_id uuid,p_input integer,p_output integer,p_web_calls integer default 0,p_embedding_tokens integer default 0,p_cached integer default 0,p_cache_write integer default 0,p_audio_seconds integer default 0)
returns numeric language plpgsql security invoker set search_path='' as $$
declare cost numeric; usage_row public.uni_agent_usage%rowtype; plain integer;
begin
 if current_user<>'service_role' then raise exception 'Acesso restrito'; end if;
 if p_input is null or p_output is null or p_input<0 or p_output<0 or p_web_calls is null or p_web_calls<0 or p_embedding_tokens is null or p_embedding_tokens<0
  or p_cached is null or p_cached<0 or p_cache_write is null or p_cache_write<0 or p_cached+p_cache_write>p_input
  or p_audio_seconds is null or p_audio_seconds<0 or p_audio_seconds>3600 then raise exception 'Consumo inválido'; end if;
 select * into usage_row from public.uni_agent_usage where id=p_id and status='reserved' for update;
 if not found then raise exception 'Reserva inválida'; end if;
 plain := p_input-p_cached-p_cache_write;
 cost := round((plain::numeric*(usage_row.price->>'input_usd_per_mtok')::numeric
  + p_cached::numeric*(usage_row.price->>'cached_input_usd_per_mtok')::numeric
  + p_cache_write::numeric*(usage_row.price->>'cache_write_usd_per_mtok')::numeric
  + p_output::numeric*(usage_row.price->>'output_usd_per_mtok')::numeric
  + p_embedding_tokens::numeric*(usage_row.price->>'embedding_usd_per_mtok')::numeric)/1000000
  + p_web_calls*(usage_row.price->>'web_call_usd')::numeric
  + p_audio_seconds::numeric*(usage_row.price->>'audio_minute_usd')::numeric/60,8);
 update public.uni_agent_usage set status='success',input_tokens=p_input,cached_tokens=p_cached,cache_write_tokens=p_cache_write,
  output_tokens=p_output,web_calls=p_web_calls,embedding_tokens=p_embedding_tokens,audio_seconds=p_audio_seconds,cost_usd=cost,completed_at=now() where id=p_id;
 return cost;
end $$;

create or replace function public.uni_agent_usage_summary(p_org uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 with monthly as (
  select * from public.uni_agent_usage where organization_id=p_org and created_at>=date_trunc('month',now(),'UTC')
 ), per_user as (
  select user_id,count(*) filter(where status='success' and purpose='chat') requests,
   count(*) filter(where status='success' and purpose='transcribe') transcriptions,
   coalesce(sum(cost_usd),0) cost_usd,coalesce(sum(web_calls),0) web_calls
  from monthly group by user_id order by sum(cost_usd) desc limit 100
 )
 select jsonb_build_object('spent_usd',coalesce(sum(cost_usd),0),
  'reserved_usd',coalesce(sum(reserved_usd) filter(where status='reserved'),0),
  'unconfirmed_usd',coalesce(sum(cost_usd) filter(where status='unconfirmed'),0),
  'requests',count(*) filter(where status='success' and purpose='chat'),
  'transcriptions',count(*) filter(where status='success' and purpose='transcribe'),
  'index_jobs',count(*) filter(where status='success' and purpose='index'),
  'input_tokens',coalesce(sum(input_tokens),0),
  'output_tokens',coalesce(sum(output_tokens),0),
  'web_calls',coalesce(sum(web_calls),0),
  'embedding_tokens',coalesce(sum(embedding_tokens),0),
  'by_user',(select coalesce(jsonb_agg(to_jsonb(per_user)),'[]'::jsonb) from per_user)) from monthly
$$;

revoke all on function public.uni_agent_reserve(uuid,uuid,boolean,boolean,text),public.uni_agent_finalize(uuid,integer,integer,integer,integer,integer,integer,integer),public.uni_agent_usage_summary(uuid) from public,anon,authenticated;
grant execute on function public.uni_agent_reserve(uuid,uuid,boolean,boolean,text),public.uni_agent_finalize(uuid,integer,integer,integer,integer,integer,integer,integer),public.uni_agent_usage_summary(uuid) to service_role;
commit;
