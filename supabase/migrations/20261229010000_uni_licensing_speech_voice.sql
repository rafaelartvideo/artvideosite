-- Uni: planos e recursos por empresa, preços de áudio versionados, leitura em voz alta e conversa por
-- voz em tempo real com supervisão em trechos, histórico e vigia agendada. Aditiva: nenhum dado existente é
-- apagado; as duas restrições trocadas só ampliam valores.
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
 add column voice_max_session_seconds integer not null default 300 check(voice_max_session_seconds between 60 and 3600),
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
 tool_calls integer not null default 0 check(tool_calls>=0),
 -- Supervisão em trechos: quem segura o canal agora (generation) e até quando.
 generation integer not null default 0 check(generation>=0),
 lease_until timestamptz,
 segment_ends_at timestamptz,
 attach_failures integer not null default 0 check(attach_failures>=0),
 -- Presença do navegador. Sem ela a chamada é desligada: o servidor nunca depende do navegador para parar.
 client_seen_at timestamptz not null default now(),
 stop_reason text check(char_length(stop_reason)<=60),
 -- O que o próximo trecho precisa saber (OS, anexos escolhidos, canal). Sem conteúdo de conversa.
 context jsonb not null default '{}'::jsonb check(jsonb_typeof(context)='object'),
 save_history boolean not null default false,
 usage jsonb not null default '{}'::jsonb check(jsonb_typeof(usage)='object'),
 transcribe_seconds numeric(10,2) not null default 0 check(transcribe_seconds>=0),
 transcribe_minute_usd numeric(12,6) not null default 0 check(transcribe_minute_usd>=0),
 accrued_usd numeric(14,8) not null default 0 check(accrued_usd>=0),
 -- Parte de accrued_usd estimada por trechos em que nenhum supervisor ouviu a chamada.
 unobserved_usd numeric(14,8) not null default 0 check(unobserved_usd>=0)
);
create index uni_voice_sessions_open_idx on public.uni_voice_sessions(organization_id,expires_at) where status<>'ended';
create index uni_voice_sessions_org_idx on public.uni_voice_sessions(organization_id,started_at desc);
alter table public.uni_voice_sessions enable row level security;
revoke all on public.uni_voice_sessions from public,anon,authenticated;
grant select,insert,update on public.uni_voice_sessions to service_role;

-- Eventos da chamada em andamento. A chave torna cada fala, consulta e consumo únicos, mesmo quando
-- dois trechos de supervisão recebem o mesmo evento. O texto é apagado ao encerrar.
create table public.uni_voice_events(
 session_id uuid not null references public.uni_voice_sessions(id) on delete cascade,
 key text not null check(char_length(key) between 1 and 200),
 seq bigint generated always as identity,
 kind text not null check(kind in ('user','assistant','tool','usage')),
 body text check(char_length(body)<=16000),
 data jsonb,
 created_at timestamptz not null default clock_timestamp(),
 primary key(session_id,key)
);
alter table public.uni_voice_events enable row level security;
revoke all on public.uni_voice_events from public,anon,authenticated;
grant select,insert,update,delete on public.uni_voice_events to service_role;

-- A conversa por voz reescreve a própria troca quando a transcrição chega depois da resposta.
grant update on public.uni_turns to service_role;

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

-- Custo de um consumo de áudio e texto, com o preço gravado na reserva.
create or replace function public.uni_audio_cost(p_price jsonb,p_usage jsonb)
returns numeric language sql immutable security invoker set search_path='' as $$
 with u as (select coalesce((p_usage->>'text_in')::numeric,0) ti,coalesce((p_usage->>'text_cached')::numeric,0) tc,
  coalesce((p_usage->>'text_out')::numeric,0) t_out,coalesce((p_usage->>'audio_in')::numeric,0) ai,
  coalesce((p_usage->>'audio_cached')::numeric,0) ac,coalesce((p_usage->>'audio_out')::numeric,0) a_out)
 select round(((ti-tc)*(p_price->>'input_usd_per_mtok')::numeric+tc*(p_price->>'cached_input_usd_per_mtok')::numeric
  +t_out*(p_price->>'output_usd_per_mtok')::numeric+(ai-ac)*(p_price->>'audio_input_usd_per_mtok')::numeric
  +ac*(p_price->>'audio_cached_input_usd_per_mtok')::numeric+a_out*(p_price->>'audio_output_usd_per_mtok')::numeric)/1000000,8) from u
$$;
revoke all on function public.uni_audio_cost(jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.uni_audio_cost(jsonb,jsonb) to service_role;

-- Monta as mensagens da conversa a partir dos eventos: cada fala da pessoa abre uma troca.
-- Repetir não duplica: o identificador da mensagem é derivado da sessão e da posição.
create or replace function public.uni_voice_compose(p_session uuid)
returns integer language plpgsql security invoker set search_path='' as $$
declare s public.uni_voice_sessions%rowtype; total integer;
begin
 if current_user<>'service_role' then raise exception 'Acesso restrito'; end if;
 select * into s from public.uni_voice_sessions where id=p_session;
 if not found or s.thread_id is null then return 0; end if;
 if not exists(select 1 from public.uni_threads t where t.id=s.thread_id and t.organization_id=s.organization_id and t.user_id=s.user_id) then return 0; end if;
 with ordered as (
  select e.*,count(*) filter(where e.kind='user') over(order by e.seq) grp
  from public.uni_voice_events e where e.session_id=p_session and e.kind in ('user','assistant','tool')
 ), turns as (
  select grp,min(created_at) at_time,
   max(body) filter(where kind='user') question,
   string_agg(body,E'\n\n' order by seq) filter(where kind='assistant' and coalesce(body,'')<>'') answer,
   coalesce(jsonb_agg(data order by seq) filter(where kind='tool' and data is not null),'[]'::jsonb) consulted
  from ordered group by grp
 )
 insert into public.uni_turns as t(thread_id,organization_id,user_id,request_id,question,answer,model,sources,consulted,created_at)
 select s.thread_id,s.organization_id,s.user_id,md5(p_session::text||':'||grp)::uuid,
  left(coalesce(case when s.save_history then nullif(question,'') end,'Conversa por voz'),4000),
  left(coalesce(case when s.save_history then answer end,
    case when jsonb_array_length(consulted)>0 then 'Consultei: '||(select string_agg(c->>'label','; ') from jsonb_array_elements(consulted) c) else '' end),16000),
  (select u.model from public.uni_agent_usage u where u.id=s.reservation_id),'[]'::jsonb,
  (select coalesce(jsonb_agg(value),'[]'::jsonb) from (select value from jsonb_array_elements(consulted) with ordinality order by ordinality limit 8) c),at_time
 from turns
 where jsonb_array_length(consulted)>0 or (s.save_history and (coalesce(answer,'')<>'' or coalesce(question,'')<>''))
 on conflict(request_id) do update set question=excluded.question,answer=excluded.answer,consulted=excluded.consulted;
 get diagnostics total=row_count;
 if total>0 then update public.uni_threads set updated_at=now() where id=s.thread_id; end if;
 return total;
end $$;
revoke all on function public.uni_voice_compose(uuid) from public,anon,authenticated;
grant execute on function public.uni_voice_compose(uuid) to service_role;

-- Encerra a sessão e fecha a conta com o que foi registrado durante a chamada. Sem supervisor vivo,
-- o intervalo não observado é cobrado como estimativa. Repetir não cobra duas vezes.
create or replace function public.uni_voice_finish(p_session uuid,p_reason text)
returns numeric language plpgsql security invoker set search_path='' as $$
declare s public.uni_voice_sessions%rowtype; u public.uni_agent_usage%rowtype; closing timestamptz;
 gap numeric; estimate numeric:=0; cost numeric;
begin
 if current_user<>'service_role' then raise exception 'Acesso restrito'; end if;
 select * into s from public.uni_voice_sessions where id=p_session for update;
 if not found then raise exception 'Sessão inválida'; end if;
 if s.status='ended' then return (select x.cost_usd from public.uni_agent_usage x where x.id=s.reservation_id); end if;
 select * into u from public.uni_agent_usage where id=s.reservation_id for update;
 closing:=least(now(),s.expires_at);
 -- Só há intervalo não observado quando a chamada chegou a existir.
 if s.call_id is not null then
  gap:=extract(epoch from closing-greatest(coalesce(s.lease_until,s.started_at),s.started_at));
  if gap>30 then estimate:=round((u.price->>'reserve_usd')::numeric*gap/60.0,8); end if;
 end if;
 cost:=s.accrued_usd+estimate;
 if u.status='reserved' then
  update public.uni_agent_usage set status=case when estimate+s.unobserved_usd>0 then 'unconfirmed' else 'success' end,
   cost_source=case when estimate+s.unobserved_usd>0 then 'estimated' else 'reported' end,cost_usd=cost,
   input_tokens=coalesce((s.usage->>'text_in')::integer,0),cached_tokens=coalesce((s.usage->>'text_cached')::integer,0),
   output_tokens=coalesce((s.usage->>'text_out')::integer,0),audio_input_tokens=coalesce((s.usage->>'audio_in')::integer,0),
   audio_cached_tokens=coalesce((s.usage->>'audio_cached')::integer,0),audio_output_tokens=coalesce((s.usage->>'audio_out')::integer,0),
   audio_seconds=ceil(s.transcribe_seconds)::integer,
   duration_seconds=case when s.call_id is null then 0 else least(3600,greatest(0,extract(epoch from closing-s.started_at)::integer)) end,
   completed_at=now()
  where id=u.id;
 end if;
 update public.uni_voice_sessions set status='ended',ended_at=now(),end_reason=left(coalesce(p_reason,s.stop_reason,'ended'),60) where id=p_session;
 perform public.uni_voice_compose(p_session);
 delete from public.uni_voice_events where session_id=p_session;
 -- Conversa criada só para esta chamada e que ficou vazia não aparece na lista, encerre quem encerrar.
 if s.context->>'new_thread'='true' and s.thread_id is not null then
  delete from public.uni_threads t where t.id=s.thread_id and t.organization_id=s.organization_id and t.user_id=s.user_id
   and not exists(select 1 from public.uni_turns x where x.thread_id=t.id);
 end if;
 return cost;
end $$;
revoke all on function public.uni_voice_finish(uuid,text) from public,anon,authenticated;
grant execute on function public.uni_voice_finish(uuid,text) to service_role;

-- Abre uma sessão de voz: licença, concorrência, minutos e orçamento, numa única transação.
create or replace function public.uni_voice_reserve(p_org uuid,p_user uuid,p_full boolean default false,p_order uuid default null,p_save boolean default false)
returns table(session_id uuid,reservation_id uuid,model_id text,provider_id text,max_seconds integer,idle_seconds integer,transcribe_model text)
language plpgsql security invoker set search_path='' as $$
declare cfg public.uni_agent_entitlements%rowtype; price public.uni_model_prices%rowtype; stt public.uni_model_prices%rowtype;
 spent numeric; used_seconds bigint; seconds integer; affordable bigint; rid uuid; sid uuid; stale record;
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
 -- Sessão vencida que ninguém fechou: fecha antes de contar vagas, minutos e saldo.
 for stale in select s.id from public.uni_voice_sessions s where s.organization_id=p_org and s.status<>'ended' and s.expires_at<now()-interval '30 seconds'
 loop perform public.uni_voice_finish(stale.id,'expired'); end loop;
 if exists(select 1 from public.uni_voice_sessions s where s.organization_id=p_org and s.user_id=p_user and s.status<>'ended' and s.stop_reason is null)
 then raise exception 'Você já tem uma conversa por voz aberta'; end if;
 if (select count(*) from public.uni_voice_sessions s where s.organization_id=p_org and s.status<>'ended' and s.stop_reason is null)>=cfg.voice_max_concurrent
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
 -- O provedor encerra a sessão aos 60 minutos: a chamada termina um pouco antes.
 seconds:=least(cfg.voice_max_session_seconds::bigint,3540,cfg.voice_monthly_minutes::bigint*60-used_seconds)::integer;
 if seconds<30 then raise exception 'Limite mensal de minutos de voz atingido'; end if;
 select * into price from public.uni_model_prices where tier=case when p_full is true then 'realtime_full' else 'realtime' end;
 if not found then raise exception 'Uni não contratado ou indisponível'; end if;
 select * into stt from public.uni_model_prices where tier='transcribe';
 select coalesce(sum(case when u.status='reserved' then u.reserved_usd else u.cost_usd end),0) into spent
  from public.uni_agent_usage u where u.organization_id=p_org and u.created_at>=date_trunc('month',now(),'UTC') and u.status<>'failed';
 -- A duração permitida encolhe até caber no saldo; menos de um minuto não abre sessão.
 affordable:=floor(greatest(cfg.monthly_budget_usd-spent,0)/price.reserve_usd)::bigint*60;
 if affordable<60 then raise exception 'Limite mensal do Uni atingido'; end if;
 seconds:=least(seconds,affordable)::integer;
 -- Reserva só os próximos 5 minutos; ela cresce durante a chamada, sempre dentro do saldo.
 insert into public.uni_agent_usage(organization_id,user_id,provider,model,price,purpose,reserved_usd)
  values(p_org,p_user,price.provider,price.model,to_jsonb(price),'realtime',price.reserve_usd*least(5,ceil(seconds/60.0))) returning id into rid;
 insert into public.uni_voice_sessions(organization_id,user_id,order_id,reservation_id,expires_at,save_history,transcribe_minute_usd)
  values(p_org,p_user,p_order,rid,now()+make_interval(secs=>seconds),p_save is true,coalesce(stt.audio_minute_usd,0)) returning id into sid;
 return query select sid,rid,price.model,price.provider,seconds,cfg.voice_max_idle_seconds,stt.model;
end $$;
revoke all on function public.uni_voice_reserve(uuid,uuid,boolean,uuid,boolean) from public,anon,authenticated;
grant execute on function public.uni_voice_reserve(uuid,uuid,boolean,uuid,boolean) to service_role;

-- Um novo trecho assume o canal. O anterior percebe no próximo pulso e sai sem desligar a chamada.
create or replace function public.uni_voice_claim(p_session uuid,p_segment_seconds integer)
returns integer language plpgsql security invoker set search_path='' as $$
declare next_generation integer; s public.uni_voice_sessions%rowtype; gap numeric; estimate numeric;
begin
 if current_user<>'service_role' then raise exception 'Acesso restrito'; end if;
 select * into s from public.uni_voice_sessions where id=p_session for update;
 -- Retomada depois de um buraco: o que aconteceu sem supervisor entra como estimativa pelo tempo.
 if found and s.status<>'ended' and s.stop_reason is null and s.expires_at>now() and s.generation>0 then
  gap:=extract(epoch from now()-s.lease_until);
  if gap>30 then
   select round((u.price->>'reserve_usd')::numeric*gap/60.0,8) into estimate from public.uni_agent_usage u where u.id=s.reservation_id;
   update public.uni_voice_sessions set unobserved_usd=unobserved_usd+estimate,accrued_usd=accrued_usd+estimate where id=p_session;
  end if;
 end if;
 update public.uni_voice_sessions set generation=generation+1,lease_until=now()+interval '15 seconds',
  segment_ends_at=now()+make_interval(secs=>greatest(30,least(p_segment_seconds,390))),attach_failures=0,status='active'
  where id=p_session and status<>'ended' and stop_reason is null and expires_at>now()
  returning generation into next_generation;
 return next_generation;
end $$;

-- Pulso do trecho: continuar, sair porque outro assumiu, ou desligar.
create or replace function public.uni_voice_pulse(p_session uuid,p_generation integer)
returns table(action text,reason text) language plpgsql security invoker set search_path='' as $$
declare s public.uni_voice_sessions%rowtype;
begin
 if current_user<>'service_role' then raise exception 'Acesso restrito'; end if;
 select * into s from public.uni_voice_sessions where id=p_session for update;
 if not found or s.status='ended' then return query select 'ended'::text,coalesce(s.end_reason,'ended'); return; end if;
 if s.generation<>p_generation then return query select 'superseded'::text,null::text; return; end if;
 if s.stop_reason is not null then return query select 'stop'::text,s.stop_reason; return; end if;
 if s.expires_at<=now() then return query select 'stop'::text,'limit'::text; return; end if;
 if s.client_seen_at<now()-interval '45 seconds' then return query select 'stop'::text,'abandoned'::text; return; end if;
 update public.uni_voice_sessions set lease_until=now()+interval '12 seconds' where id=p_session;
 return query select 'continue'::text,null::text;
end $$;

-- A instância vai encerrar: solta o canal sem desligar, para o próximo sinal de presença retomar.
create or replace function public.uni_voice_release_lease(p_session uuid,p_generation integer)
returns void language sql security invoker set search_path='' as $$
 update public.uni_voice_sessions set lease_until=now(),segment_ends_at=now() where id=p_session and generation=p_generation and status<>'ended'
$$;

-- Sinal de presença do navegador: diz se a chamada segue viva e se precisa de um novo supervisor.
create or replace function public.uni_voice_client_seen(p_session uuid,p_org uuid,p_user uuid)
returns table(status text,reason text,needs_supervisor boolean,attach_failures integer)
language plpgsql security invoker set search_path='' as $$
declare s public.uni_voice_sessions%rowtype;
begin
 if current_user<>'service_role' then raise exception 'Acesso restrito'; end if;
 select * into s from public.uni_voice_sessions v where v.id=p_session and v.organization_id=p_org and v.user_id=p_user for update;
 if not found then return; end if;
 if s.status<>'ended' then update public.uni_voice_sessions v set client_seen_at=now() where v.id=p_session; end if;
 return query select s.status,coalesce(s.end_reason,s.stop_reason,case when s.expires_at<=now() then 'limit' end),
  s.status<>'ended' and s.stop_reason is null and (s.lease_until is null or s.lease_until<now() or s.segment_ends_at<now()+interval '30 seconds'),s.attach_failures;
end $$;

-- Registra um evento da chamada uma única vez e soma o consumo dele. A reserva cresce conforme o uso;
-- sem saldo para continuar, devolve 'budget'.
create or replace function public.uni_voice_record(p_session uuid,p_key text,p_kind text,p_body text default null,p_data jsonb default null,
 p_usage jsonb default null,p_transcribe_seconds numeric default 0)
returns table(fresh boolean,stop text) language plpgsql security invoker set search_path='' as $$
declare s public.uni_voice_sessions%rowtype; u public.uni_agent_usage%rowtype; cfg public.uni_agent_entitlements%rowtype;
 inserted integer; totals jsonb; seconds numeric; accrued numeric; minute numeric; others numeric; room numeric; verdict text;
begin
 if current_user<>'service_role' then raise exception 'Acesso restrito'; end if;
 if p_transcribe_seconds is null or p_transcribe_seconds<0 or p_transcribe_seconds>3600 then raise exception 'Consumo inválido'; end if;
 select * into s from public.uni_voice_sessions where id=p_session;
 if not found then raise exception 'Sessão inválida'; end if;
 perform pg_advisory_xact_lock(hashtextextended(s.organization_id::text, 778321));
 select * into s from public.uni_voice_sessions where id=p_session for update;
 if s.status='ended' then return query select false,'ended'::text; return; end if;
 insert into public.uni_voice_events(session_id,key,kind,body,data) values(p_session,p_key,p_kind,left(p_body,16000),p_data)
  on conflict(session_id,key) do nothing;
 get diagnostics inserted=row_count;
 if inserted=0 then
  update public.uni_voice_events e set body=coalesce(e.body,left(p_body,16000)),data=coalesce(e.data,p_data) where e.session_id=p_session and e.key=p_key;
  return query select false,null::text; return;
 end if;
 if p_usage is null and p_transcribe_seconds=0 then return query select true,null::text; return; end if;
 if exists(select 1 from jsonb_each_text(coalesce(p_usage,'{}'::jsonb)) x where x.value::numeric<0) then raise exception 'Consumo inválido'; end if;
 select coalesce(jsonb_object_agg(k,coalesce((s.usage->>k)::bigint,0)+coalesce((p_usage->>k)::bigint,0)),'{}'::jsonb) into totals
  from unnest(array['text_in','text_cached','text_out','audio_in','audio_cached','audio_out']) k;
 seconds:=s.transcribe_seconds+p_transcribe_seconds;
 select * into u from public.uni_agent_usage where id=s.reservation_id for update;
 accrued:=public.uni_audio_cost(u.price,totals)+round(seconds/60.0*s.transcribe_minute_usd,8)+s.unobserved_usd;
 update public.uni_voice_sessions set usage=totals,transcribe_seconds=seconds,accrued_usd=accrued where id=p_session;
 minute:=(u.price->>'reserve_usd')::numeric;
 select * into cfg from public.uni_agent_entitlements where organization_id=s.organization_id;
 cfg.monthly_budget_usd:=least(cfg.monthly_budget_usd,(cfg.company_rules#>>'{limits,monthly_budget_usd}')::numeric);
 select coalesce(sum(case when x.status='reserved' then x.reserved_usd else x.cost_usd end),0) into others
  from public.uni_agent_usage x where x.organization_id=s.organization_id and x.id<>s.reservation_id
   and x.created_at>=date_trunc('month',now(),'UTC') and x.status<>'failed';
 room:=coalesce(cfg.monthly_budget_usd,0)-others;
 if accrued>u.reserved_usd-minute then
  update public.uni_agent_usage set reserved_usd=greatest(accrued,least(accrued+5*minute,room)) where id=u.id and status='reserved';
 end if;
 if accrued>=room-minute/2 then verdict:='budget'; end if;
 return query select true,verdict;
end $$;

-- Sessões que precisam ser desligadas por fora: paradas sem ação, vencidas, sem supervisor ou sem navegador.
create or replace function public.uni_voice_sweep(p_limit integer default 25)
returns table(session_id uuid,organization_id uuid,user_id uuid,call_id text,reason text)
language plpgsql security invoker set search_path='' as $$
begin
 if current_user<>'service_role' then raise exception 'Acesso restrito'; end if;
 return query
 with due as (
  select s.id,case when s.expires_at<now() then 'limit' when s.stop_reason is not null then s.stop_reason
    when s.client_seen_at<now()-interval '60 seconds' then 'abandoned' else 'supervision_lost' end why
  from public.uni_voice_sessions s
  where s.status<>'ended' and s.started_at<now()-interval '20 seconds'
   and (s.expires_at<now()-interval '5 seconds'
     or (s.stop_reason is not null and coalesce(s.lease_until,s.started_at)<now()+interval '2 seconds')
     or s.client_seen_at<now()-interval '60 seconds'
     or coalesce(s.lease_until,s.started_at)<now()-interval '40 seconds')
  order by s.started_at limit greatest(1,least(p_limit,100)) for update skip locked
 )
 update public.uni_voice_sessions s set stop_reason=coalesce(s.stop_reason,due.why) from due where s.id=due.id
 returning s.id,s.organization_id,s.user_id,s.call_id,due.why;
end $$;

-- Troca de empresa: cancela o que não foi confirmado e manda parar as chamadas. p_others inverte o alvo
-- (tudo da pessoa fora da empresa informada). Devolve as chamadas a desligar.
create or replace function public.uni_release_context(p_org uuid,p_user uuid,p_others boolean default false)
returns table(session_id uuid,call_id text) language plpgsql security invoker set search_path='' as $$
begin
 if current_user<>'service_role' then raise exception 'Acesso restrito'; end if;
 update public.uni_actions a set status='cancelled',decided_at=now()
  where a.user_id=p_user and a.status='pending' and (case when p_others then a.organization_id<>p_org else a.organization_id=p_org end);
 return query update public.uni_voice_sessions s set stop_reason='company_changed'
  where s.user_id=p_user and s.status<>'ended' and s.stop_reason is null and (case when p_others then s.organization_id<>p_org else s.organization_id=p_org end)
  returning s.id,s.call_id;
end $$;
revoke all on function public.uni_voice_claim(uuid,integer),public.uni_voice_pulse(uuid,integer),public.uni_voice_release_lease(uuid,integer),
 public.uni_voice_client_seen(uuid,uuid,uuid),public.uni_voice_record(uuid,text,text,text,jsonb,jsonb,numeric),public.uni_voice_sweep(integer),
 public.uni_release_context(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.uni_voice_claim(uuid,integer),public.uni_voice_pulse(uuid,integer),public.uni_voice_release_lease(uuid,integer),
 public.uni_voice_client_seen(uuid,uuid,uuid),public.uni_voice_record(uuid,text,text,text,jsonb,jsonb,numeric),public.uni_voice_sweep(integer),
 public.uni_release_context(uuid,uuid,boolean) to service_role;

-- Vigia agendada: desliga chamadas órfãs mesmo sem navegador e sem supervisor. A URL e o segredo ficam
-- em tabela privada; o segredo é gerado aqui, sem chave nova para configurar.
create schema if not exists private;
create table private.uni_voice_worker(
 singleton boolean primary key default true check(singleton),
 function_url text not null,
 token text not null default replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','')
);
revoke all on table private.uni_voice_worker from public,anon,authenticated;
insert into private.uni_voice_worker(function_url)
values ('https://wmjmtcjpunmzvonlkjcu.supabase.co/functions/v1/union-ai-voice-watchdog') on conflict (singleton) do nothing;

create or replace function public.uni_voice_watchdog_check(p_token text)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from private.uni_voice_worker where token=p_token)
$$;
revoke all on function public.uni_voice_watchdog_check(text) from public,anon,authenticated;
grant execute on function public.uni_voice_watchdog_check(text) to service_role;

create or replace function private.uni_voice_watchdog_tick()
returns void language plpgsql security definer set search_path='' as $$
declare w private.uni_voice_worker%rowtype;
begin
 if not exists(select 1 from pg_extension where extname='pg_net') then return; end if;
 if not exists(select 1 from public.uni_voice_sessions where status<>'ended') then return; end if;
 select * into w from private.uni_voice_worker where singleton;
 if not found then return; end if;
 execute 'select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := 20000)'
  using w.function_url, jsonb_build_object('Content-Type','application/json','x-uni-watchdog-key',w.token), '{}'::jsonb;
end $$;
revoke all on function private.uni_voice_watchdog_tick() from public,anon,authenticated;

do $cron$
begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform cron.schedule('uni-voice-watchdog','20 seconds','select private.uni_voice_watchdog_tick();');
 else
  raise notice 'pg_cron ausente: a vigia das conversas por voz não foi agendada.';
 end if;
end
$cron$;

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
