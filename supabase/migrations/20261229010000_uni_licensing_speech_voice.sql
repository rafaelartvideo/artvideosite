-- Uni: planos e recursos por empresa, preços de áudio versionados, leitura em voz alta e conversa por
-- voz em tempo real. Aditiva: nenhuma linha é apagada; as duas restrições trocadas só ampliam valores.
begin;

create table public.uni_plans(
 key text primary key check(key ~ '^[a-z0-9_-]{2,40}$'),
 name text not null check(char_length(name) between 2 and 80),
 features jsonb not null default '{}'::jsonb check(jsonb_typeof(features)='object'),
 limits jsonb not null default '{}'::jsonb check(jsonb_typeof(limits)='object'),
 is_active boolean not null default true,
 updated_by uuid not null,
 updated_at timestamptz not null default now()
);
alter table public.uni_plans enable row level security;
revoke all on public.uni_plans from public,anon,authenticated;
grant select,insert,update on public.uni_plans to service_role;

alter table public.uni_agent_entitlements
 add column features jsonb not null default '{}'::jsonb check(jsonb_typeof(features)='object'),
 add column company_rules jsonb not null default '{}'::jsonb check(jsonb_typeof(company_rules)='object'),
 add column plan_key text references public.uni_plans(key),
 add column voice_monthly_minutes integer not null default 0 check(voice_monthly_minutes between 0 and 6000),
 add column voice_max_session_seconds integer not null default 300 check(voice_max_session_seconds between 60 and 1800),
 add column voice_max_idle_seconds integer not null default 60 check(voice_max_idle_seconds between 15 and 300),
 add column voice_max_concurrent integer not null default 1 check(voice_max_concurrent between 1 and 10);

alter table public.uni_model_prices drop constraint uni_model_prices_tier_check;
alter table public.uni_model_prices add constraint uni_model_prices_tier_check
 check(tier in ('standard','advanced','transcribe','speech','realtime','realtime_full'));
alter table public.uni_model_prices
 add column audio_input_usd_per_mtok numeric(12,6) not null default 0 check(audio_input_usd_per_mtok>=0),
 add column audio_cached_input_usd_per_mtok numeric(12,6) not null default 0 check(audio_cached_input_usd_per_mtok>=0),
 add column audio_output_usd_per_mtok numeric(12,6) not null default 0 check(audio_output_usd_per_mtok>=0),
 add column effective_from date not null default current_date;

create table public.uni_model_price_history(
 id bigint generated always as identity primary key,
 tier text not null,
 price jsonb not null,
 effective_from date not null,
 recorded_at timestamptz not null default now()
);
alter table public.uni_model_price_history enable row level security;
revoke all on public.uni_model_price_history from public,anon,authenticated;
grant select,insert on public.uni_model_price_history to service_role;
insert into public.uni_model_price_history(tier,price,effective_from)
 select p.tier,to_jsonb(p),p.effective_from from public.uni_model_prices p;
create or replace function public.uni_record_model_price()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 insert into public.uni_model_price_history(tier,price,effective_from) values(new.tier,to_jsonb(new),new.effective_from);
 return new;
end $$;
revoke all on function public.uni_record_model_price() from public,anon,authenticated;
grant execute on function public.uni_record_model_price() to service_role;
create trigger uni_record_model_price after insert or update on public.uni_model_prices
 for each row execute function public.uni_record_model_price();

-- Preços da OpenAI (USD por 1 milhão de tokens) lidos em 28/12/2026. Para a voz em tempo real,
-- reserve_usd é a reserva por minuto de sessão; para a leitura, por pedido.
insert into public.uni_model_prices(tier,provider,model,input_usd_per_mtok,cached_input_usd_per_mtok,cache_write_usd_per_mtok,output_usd_per_mtok,
  audio_input_usd_per_mtok,audio_cached_input_usd_per_mtok,audio_output_usd_per_mtok,reserve_usd) values
 ('speech','openai','gpt-audio-1.5',2.50,2.50,0,10,32,32,64,0.20),
 ('realtime','openai','gpt-realtime-2.1-mini',0.60,0.06,0,2.40,10,0.30,20,0.06),
 ('realtime_full','openai','gpt-realtime-2.1',4,0.40,0,24,32,0.40,64,0.20);

alter table public.uni_agent_usage drop constraint uni_agent_usage_purpose_check;
alter table public.uni_agent_usage add constraint uni_agent_usage_purpose_check
 check(purpose in ('chat','index','transcribe','speech','realtime'));
alter table public.uni_agent_usage
 add column audio_input_tokens integer not null default 0 check(audio_input_tokens>=0),
 add column audio_cached_tokens integer not null default 0 check(audio_cached_tokens>=0),
 add column audio_output_tokens integer not null default 0 check(audio_output_tokens>=0),
 add column duration_seconds integer not null default 0 check(duration_seconds>=0),
 -- estimated: calculado por duração ou reserva porque o provedor não informou o consumo.
 add column cost_source text not null default 'reported' check(cost_source in ('reported','estimated'));

create table public.uni_voice_sessions(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 user_id uuid not null,
 thread_id uuid,
 order_id uuid references public.service_orders(id) on delete set null,
 reservation_id uuid not null references public.uni_agent_usage(id),
 call_id text check(char_length(call_id)<=200),
 status text not null default 'starting' check(status in ('starting','active','ended')),
 started_at timestamptz not null default now(),
 expires_at timestamptz not null,
 ended_at timestamptz,
 end_reason text check(char_length(end_reason)<=60),
 tool_calls integer not null default 0 check(tool_calls>=0)
);
create index uni_voice_sessions_open_idx on public.uni_voice_sessions(organization_id,expires_at) where status<>'ended';
create index uni_voice_sessions_org_idx on public.uni_voice_sessions(organization_id,started_at desc);
alter table public.uni_voice_sessions enable row level security;
revoke all on public.uni_voice_sessions from public,anon,authenticated;
grant select,insert,update on public.uni_voice_sessions to service_role;

-- Recurso liberado pela licença: exceção da empresa vale sobre o plano; sem nenhum dos dois, desligado.
create or replace function public.uni_feature_licensed(p_org uuid,p_feature text)
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce(
  (select case when jsonb_typeof(e.features->p_feature)='boolean' then (e.features->>p_feature)::boolean
               when jsonb_typeof(p.features->p_feature)='boolean' then (p.features->>p_feature)::boolean
               else false end
   from public.uni_agent_entitlements e left join public.uni_plans p on p.key=e.plan_key and p.is_active
   where e.organization_id=p_org),false)
$$;
revoke all on function public.uni_feature_licensed(uuid,text) from public,anon,authenticated;
grant execute on function public.uni_feature_licensed(uuid,text) to service_role;

create or replace function public.uni_agent_reserve(p_org uuid,p_user uuid,p_advanced boolean,p_search boolean default false,p_purpose text default 'chat')
returns table(reservation_id uuid,model_id text,provider_id text)
language plpgsql security invoker set search_path='' as $$
declare cfg public.uni_agent_entitlements%rowtype; price public.uni_model_prices%rowtype;
 spent numeric; amount numeric; chosen_tier text; counter text;
begin
 if current_user <> 'service_role' then raise exception 'Acesso restrito'; end if;
 if p_purpose not in ('chat','index','transcribe','speech') then raise exception 'Finalidade inválida'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_org::text, 778321));
 select ent.* into cfg from public.organization_modules om
  join public.uni_agent_entitlements ent on ent.organization_id=om.organization_id
  join public.system_modules sm on sm.key=om.module_key and sm.is_active
  join public.organizations o on o.id=om.organization_id and o.status='active'
  where om.organization_id=p_org and om.module_key='uni' and om.is_enabled;
 if not found then raise exception 'Uni não contratado ou indisponível'; end if;
 -- A empresa pode apertar os próprios limites, nunca ampliar os contratados (least ignora o que não foi definido).
 cfg.monthly_budget_usd:=least(cfg.monthly_budget_usd,(cfg.company_rules#>>'{limits,monthly_budget_usd}')::numeric);
 cfg.daily_request_limit:=least(cfg.daily_request_limit,(cfg.company_rules#>>'{limits,daily_request_limit}')::integer);
 cfg.voice_monthly_minutes:=least(cfg.voice_monthly_minutes,(cfg.company_rules#>>'{limits,voice_monthly_minutes}')::integer);
 -- A permissão efetiva é conferida pela Edge Function autenticada antes desta RPC.
 if not exists(select 1 from public.organization_members m where m.organization_id=p_org and m.user_id=p_user and m.status='active')
 then raise exception 'Sem permissão para utilizar o Uni'; end if;
 if p_advanced is true and not cfg.allow_advanced then raise exception 'Modo avançado não contratado'; end if;
 if p_search is true and not cfg.allow_web_search then raise exception 'Pesquisa externa não contratada'; end if;
 if p_purpose='speech' and not public.uni_feature_licensed(p_org,'read_aloud') then raise exception 'Leitura em voz alta não contratada'; end if;
 chosen_tier := case when p_purpose in ('transcribe','speech') then p_purpose when p_advanced is true then 'advanced' else 'standard' end;
 select * into price from public.uni_model_prices where tier=chosen_tier;
 if not found then raise exception 'Uni não contratado ou indisponível'; end if;
 amount := price.reserve_usd + case when p_search is true then price.search_reserve_usd else 0 end;
 select coalesce(sum(case when u.status='reserved' then u.reserved_usd else u.cost_usd end),0) into spent
  from public.uni_agent_usage u where u.organization_id=p_org and u.created_at>=date_trunc('month',now(),'UTC') and u.status<>'failed';
 if spent+amount>cfg.monthly_budget_usd then raise exception 'Limite mensal do Uni atingido'; end if;
 -- Perguntas, transcrições e leituras têm contadores separados: uma pergunta falada não vale por duas.
 counter := case when p_purpose in ('transcribe','speech') then p_purpose else 'chat' end;
 if (select count(*) from public.uni_agent_usage u where u.organization_id=p_org and u.user_id=p_user
     and (case when u.purpose in ('transcribe','speech','realtime') then u.purpose else 'chat' end)=counter
     and u.created_at>=date_trunc('day',now(),'UTC') and u.status<>'failed')>=cfg.daily_request_limit then raise exception 'Limite diário do Uni atingido'; end if;
 if (select count(*) from public.uni_agent_usage u where u.organization_id=p_org and u.user_id=p_user
     and (case when u.purpose in ('transcribe','speech','realtime') then u.purpose else 'chat' end)=counter
     and u.created_at>=now()-interval '1 minute')>=cfg.per_minute_limit then raise exception 'Aguarde antes de enviar novamente'; end if;
 return query insert into public.uni_agent_usage as u(organization_id,user_id,provider,model,price,purpose,reserved_usd)
  values(p_org,p_user,price.provider,price.model,to_jsonb(price),p_purpose,amount) returning u.id,u.model,u.provider;
end $$;

-- Fecha uma reserva de áudio. Sem consumo informado pelo provedor, cobra a reserva como estimativa.
create or replace function public.uni_agent_settle_audio(p_id uuid,p_usage jsonb,p_duration integer)
returns numeric language plpgsql security invoker set search_path='' as $$
declare cost numeric; u public.uni_agent_usage%rowtype;
 text_in integer; text_cached integer; text_out integer; audio_in integer; audio_cached integer; audio_out integer;
begin
 if current_user<>'service_role' then raise exception 'Acesso restrito'; end if;
 if p_duration is null or p_duration<0 or p_duration>3600 then raise exception 'Consumo inválido'; end if;
 select * into u from public.uni_agent_usage where id=p_id for update;
 if not found then raise exception 'Reserva inválida'; end if;
 if u.status<>'reserved' then return u.cost_usd; end if;
 if p_usage is null then
  update public.uni_agent_usage set status='unconfirmed',cost_usd=reserved_usd,cost_source='estimated',duration_seconds=p_duration,completed_at=now() where id=p_id;
  return u.reserved_usd;
 end if;
 text_in:=coalesce((p_usage->>'text_in')::integer,0); text_cached:=coalesce((p_usage->>'text_cached')::integer,0);
 text_out:=coalesce((p_usage->>'text_out')::integer,0); audio_in:=coalesce((p_usage->>'audio_in')::integer,0);
 audio_cached:=coalesce((p_usage->>'audio_cached')::integer,0); audio_out:=coalesce((p_usage->>'audio_out')::integer,0);
 if least(text_in,text_cached,text_out,audio_in,audio_cached,audio_out)<0 or text_cached>text_in or audio_cached>audio_in then raise exception 'Consumo inválido'; end if;
 cost:=round(((text_in-text_cached)::numeric*(u.price->>'input_usd_per_mtok')::numeric
  + text_cached::numeric*(u.price->>'cached_input_usd_per_mtok')::numeric
  + text_out::numeric*(u.price->>'output_usd_per_mtok')::numeric
  + (audio_in-audio_cached)::numeric*(u.price->>'audio_input_usd_per_mtok')::numeric
  + audio_cached::numeric*(u.price->>'audio_cached_input_usd_per_mtok')::numeric
  + audio_out::numeric*(u.price->>'audio_output_usd_per_mtok')::numeric)/1000000,8);
 update public.uni_agent_usage set status='success',input_tokens=text_in,cached_tokens=text_cached,output_tokens=text_out,
  audio_input_tokens=audio_in,audio_cached_tokens=audio_cached,audio_output_tokens=audio_out,duration_seconds=p_duration,cost_usd=cost,completed_at=now() where id=p_id;
 return cost;
end $$;
revoke all on function public.uni_agent_settle_audio(uuid,jsonb,integer) from public,anon,authenticated;
grant execute on function public.uni_agent_settle_audio(uuid,jsonb,integer) to service_role;

-- Abre uma sessão de voz: licença, concorrência, minutos e orçamento, numa única transação.
create or replace function public.uni_voice_reserve(p_org uuid,p_user uuid,p_full boolean default false,p_order uuid default null)
returns table(session_id uuid,reservation_id uuid,model_id text,provider_id text,max_seconds integer,idle_seconds integer)
language plpgsql security invoker set search_path='' as $$
declare cfg public.uni_agent_entitlements%rowtype; price public.uni_model_prices%rowtype;
 spent numeric; used_seconds bigint; seconds integer; affordable integer; rid uuid; sid uuid;
begin
 if current_user <> 'service_role' then raise exception 'Acesso restrito'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_org::text, 778321));
 select ent.* into cfg from public.organization_modules om
  join public.uni_agent_entitlements ent on ent.organization_id=om.organization_id
  join public.system_modules sm on sm.key=om.module_key and sm.is_active
  join public.organizations o on o.id=om.organization_id and o.status='active'
  where om.organization_id=p_org and om.module_key='uni' and om.is_enabled;
 if not found then raise exception 'Uni não contratado ou indisponível'; end if;
 -- A empresa pode apertar os próprios limites, nunca ampliar os contratados (least ignora o que não foi definido).
 cfg.monthly_budget_usd:=least(cfg.monthly_budget_usd,(cfg.company_rules#>>'{limits,monthly_budget_usd}')::numeric);
 cfg.daily_request_limit:=least(cfg.daily_request_limit,(cfg.company_rules#>>'{limits,daily_request_limit}')::integer);
 cfg.voice_monthly_minutes:=least(cfg.voice_monthly_minutes,(cfg.company_rules#>>'{limits,voice_monthly_minutes}')::integer);
 if not exists(select 1 from public.organization_members m where m.organization_id=p_org and m.user_id=p_user and m.status='active')
 then raise exception 'Sem permissão para utilizar o Uni'; end if;
 if not public.uni_feature_licensed(p_org,'realtime_voice') then raise exception 'Conversa por voz não contratada'; end if;
 if p_full is true and not cfg.allow_advanced then raise exception 'Modo avançado não contratado'; end if;
 -- Sessão vencida sem fechamento (supervisor interrompido): cobra a reserva como estimativa e libera a vaga.
 perform public.uni_agent_settle_audio(s.reservation_id,null,greatest(0,extract(epoch from s.expires_at-s.started_at)::integer))
  from public.uni_voice_sessions s where s.organization_id=p_org and s.status<>'ended' and s.expires_at<now()-interval '30 seconds';
 update public.uni_voice_sessions s set status='ended',ended_at=now(),end_reason='expired'
  where s.organization_id=p_org and s.status<>'ended' and s.expires_at<now()-interval '30 seconds';
 if exists(select 1 from public.uni_voice_sessions s where s.organization_id=p_org and s.user_id=p_user and s.status<>'ended' and s.expires_at>now())
 then raise exception 'Você já tem uma conversa por voz aberta'; end if;
 if (select count(*) from public.uni_voice_sessions s where s.organization_id=p_org and s.status<>'ended' and s.expires_at>now())>=cfg.voice_max_concurrent
 then raise exception 'Limite de conversas por voz simultâneas atingido'; end if;
 if (select count(*) from public.uni_voice_sessions s where s.organization_id=p_org and s.user_id=p_user and s.started_at>=date_trunc('day',now(),'UTC'))>=cfg.daily_request_limit
 then raise exception 'Limite diário do Uni atingido'; end if;
 if (select count(*) from public.uni_voice_sessions s where s.organization_id=p_org and s.user_id=p_user and s.started_at>=now()-interval '1 minute')>=cfg.per_minute_limit
 then raise exception 'Aguarde antes de enviar novamente'; end if;
 -- Minutos do mês: o que já terminou pelo tempo real; o que está aberto pelo máximo reservado.
 select coalesce((select sum(u.duration_seconds) from public.uni_agent_usage u where u.organization_id=p_org and u.purpose='realtime'
    and u.status in ('success','unconfirmed') and u.created_at>=date_trunc('month',now(),'UTC')),0)
  + coalesce((select sum(extract(epoch from s.expires_at-s.started_at)::integer) from public.uni_voice_sessions s where s.organization_id=p_org and s.status<>'ended'),0)
  into used_seconds;
 seconds:=least(cfg.voice_max_session_seconds::bigint,cfg.voice_monthly_minutes::bigint*60-used_seconds)::integer;
 if seconds<30 then raise exception 'Limite mensal de minutos de voz atingido'; end if;
 select * into price from public.uni_model_prices where tier=case when p_full is true then 'realtime_full' else 'realtime' end;
 if not found then raise exception 'Uni não contratado ou indisponível'; end if;
 select coalesce(sum(case when u.status='reserved' then u.reserved_usd else u.cost_usd end),0) into spent
  from public.uni_agent_usage u where u.organization_id=p_org and u.created_at>=date_trunc('month',now(),'UTC') and u.status<>'failed';
 -- A duração permitida encolhe até caber no saldo; menos de um minuto não abre sessão.
 affordable:=floor(greatest(cfg.monthly_budget_usd-spent,0)/price.reserve_usd)::integer*60;
 if affordable<60 then raise exception 'Limite mensal do Uni atingido'; end if;
 seconds:=least(seconds,affordable);
 insert into public.uni_agent_usage(organization_id,user_id,provider,model,price,purpose,reserved_usd)
  values(p_org,p_user,price.provider,price.model,to_jsonb(price),'realtime',price.reserve_usd*ceil(seconds/60.0)) returning id into rid;
 insert into public.uni_voice_sessions(organization_id,user_id,order_id,reservation_id,expires_at)
  values(p_org,p_user,p_order,rid,now()+make_interval(secs=>seconds)) returning id into sid;
 return query select sid,rid,price.model,price.provider,seconds,cfg.voice_max_idle_seconds;
end $$;
revoke all on function public.uni_voice_reserve(uuid,uuid,boolean,uuid) from public,anon,authenticated;
grant execute on function public.uni_voice_reserve(uuid,uuid,boolean,uuid) to service_role;

-- Encerra a sessão e fecha a reserva. Repetir não cobra duas vezes.
create or replace function public.uni_voice_finish(p_session uuid,p_usage jsonb,p_reason text)
returns numeric language plpgsql security invoker set search_path='' as $$
declare s public.uni_voice_sessions%rowtype; cost numeric;
begin
 if current_user<>'service_role' then raise exception 'Acesso restrito'; end if;
 select * into s from public.uni_voice_sessions where id=p_session for update;
 if not found then raise exception 'Sessão inválida'; end if;
 if s.status='ended' then return (select u.cost_usd from public.uni_agent_usage u where u.id=s.reservation_id); end if;
 cost:=public.uni_agent_settle_audio(s.reservation_id,p_usage,
  least(3600,greatest(0,extract(epoch from least(now(),s.expires_at)-s.started_at)::integer)));
 update public.uni_voice_sessions set status='ended',ended_at=now(),end_reason=left(coalesce(p_reason,'ended'),60) where id=p_session;
 return cost;
end $$;
revoke all on function public.uni_voice_finish(uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.uni_voice_finish(uuid,jsonb,text) to service_role;

create or replace function public.uni_agent_usage_summary(p_org uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 with monthly as (
  select * from public.uni_agent_usage where organization_id=p_org and created_at>=date_trunc('month',now(),'UTC')
 ), per_user as (
  select user_id,count(*) filter(where status='success' and purpose='chat') requests,
   count(*) filter(where status='success' and purpose='transcribe') transcriptions,
   count(*) filter(where purpose='realtime' and status<>'failed') voice_sessions,
   coalesce(sum(duration_seconds) filter(where purpose='realtime'),0) voice_seconds,
   coalesce(sum(cost_usd),0) cost_usd,coalesce(sum(web_calls),0) web_calls
  from monthly group by user_id order by sum(cost_usd) desc limit 100
 ), per_channel as (
  select channel,count(*) filter(where status='success') requests,coalesce(sum(cost_usd),0) cost_usd
  from monthly group by channel order by channel
 ), per_tool as (
  select used.tool,count(*) uses,count(distinct m.user_id) users
  from monthly m cross join lateral unnest(m.tools) as used(tool) group by used.tool order by count(*) desc,used.tool limit 30
 ), per_kind as (
  select purpose as kind,model,count(*) filter(where status in ('success','unconfirmed')) requests,coalesce(sum(cost_usd),0) cost_usd,
   coalesce(sum(input_tokens),0) input_tokens,coalesce(sum(cached_tokens),0) cached_tokens,coalesce(sum(output_tokens),0) output_tokens,
   coalesce(sum(audio_input_tokens),0) audio_input_tokens,coalesce(sum(audio_output_tokens),0) audio_output_tokens,
   coalesce(sum(greatest(duration_seconds,audio_seconds)),0) seconds,
   coalesce(sum(cost_usd) filter(where cost_source='estimated'),0) estimated_usd
  from monthly group by purpose,model order by purpose,model
 ), months as (
  select to_char(date_trunc('month',created_at,'UTC'),'YYYY-MM') as month,coalesce(sum(cost_usd),0) cost_usd,count(*) filter(where status='success') requests
  from public.uni_agent_usage where organization_id=p_org and created_at>=date_trunc('month',now(),'UTC')-interval '11 months'
  group by 1 order by 1 desc
 )
 select jsonb_build_object('spent_usd',coalesce(sum(cost_usd),0),
  'reserved_usd',coalesce(sum(reserved_usd) filter(where status='reserved'),0),
  'unconfirmed_usd',coalesce(sum(cost_usd) filter(where status='unconfirmed'),0),
  'requests',count(*) filter(where status='success' and purpose='chat'),
  'transcriptions',count(*) filter(where status='success' and purpose='transcribe'),
  'speeches',count(*) filter(where status='success' and purpose='speech'),
  'voice_sessions',count(*) filter(where purpose='realtime' and status<>'failed'),
  'voice_seconds',coalesce(sum(duration_seconds) filter(where purpose='realtime'),0),
  'index_jobs',count(*) filter(where status='success' and purpose='index'),
  'input_tokens',coalesce(sum(input_tokens),0),
  'output_tokens',coalesce(sum(output_tokens),0),
  'web_calls',coalesce(sum(web_calls),0),
  'embedding_tokens',coalesce(sum(embedding_tokens),0),
  'by_user',(select coalesce(jsonb_agg(to_jsonb(per_user)),'[]'::jsonb) from per_user),
  'by_channel',(select coalesce(jsonb_agg(to_jsonb(per_channel)),'[]'::jsonb) from per_channel),
  'by_tool',(select coalesce(jsonb_agg(to_jsonb(per_tool)),'[]'::jsonb) from per_tool),
  'by_kind',(select coalesce(jsonb_agg(to_jsonb(per_kind)),'[]'::jsonb) from per_kind),
  'by_month',(select coalesce(jsonb_agg(to_jsonb(months)),'[]'::jsonb) from months)) from monthly
$$;
commit;
