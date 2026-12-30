-- Disposable database only. No production data or secrets.
\set ON_ERROR_STOP on
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create table public.organizations(id uuid primary key,status text,settings jsonb default '{}');
create table public.system_modules(key text primary key,name text,description text,category text,sort_order integer,is_active boolean);
create table public.organization_modules(organization_id uuid references public.organizations(id),module_key text references public.system_modules(key),is_enabled boolean,settings jsonb default '{}',primary key(organization_id,module_key));
create table public.organization_members(organization_id uuid,user_id uuid,status text);
create table public.permissions(id uuid primary key default gen_random_uuid(),key text unique,label text,description text,module_name text,sort_order integer);
create table public.service_orders(id uuid primary key,organization_id uuid not null references public.organizations(id));
create table public.roles(id uuid primary key,organization_id uuid,name text);
create table public.role_permissions(role_id uuid,permission_id uuid,primary key(role_id,permission_id));
create function public.fixture_noop() returns trigger language plpgsql as $$begin return new; end$$;
create trigger grant_new_permissions_to_gestors after insert on public.permissions for each row execute function public.fixture_noop();
grant usage on schema public to service_role,authenticated,anon;
grant select on public.organizations,public.organization_modules,public.system_modules,public.organization_members to service_role;
\ir ../migrations/20261227230000_uni_agent_foundation.sql
\ir ../migrations/20261227230100_uni_conversations_knowledge.sql
-- Como em produção, a migration de operações precede esta; aqui bastam as colunas que o resumo usa.
alter table public.uni_agent_usage add column channel text not null default 'crm_web';
alter table public.uni_agent_usage add column tools text[] not null default '{}';
insert into public.organizations values ('00000000-0000-4000-8000-00000000000a','active','{}'),('00000000-0000-4000-8000-00000000000b','active','{}');
insert into public.organization_modules(organization_id,module_key,is_enabled) values ('00000000-0000-4000-8000-00000000000a','uni',true),('00000000-0000-4000-8000-00000000000b','uni',true);
update public.system_modules set is_active=true where key='uni';
insert into public.organization_members values
 ('00000000-0000-4000-8000-00000000000a','00000000-0000-4000-8000-000000000011','active'),
 ('00000000-0000-4000-8000-00000000000a','00000000-0000-4000-8000-000000000012','active'),
 ('00000000-0000-4000-8000-00000000000a','00000000-0000-4000-8000-000000000013','active');
insert into public.uni_agent_entitlements(organization_id,monthly_budget_usd,daily_request_limit,per_minute_limit,updated_by)
 values ('00000000-0000-4000-8000-00000000000a',5,40,30,'00000000-0000-4000-8000-000000000099');
\ir ../migrations/20261229010000_uni_licensing_speech_voice.sql

-- Uma chamada completa: dois trechos de supervisão, eventos repetidos e o histórico montado no fim.
create function public.test_full_call(p_session uuid) returns numeric language plpgsql as $$
declare a uuid:='00000000-0000-4000-8000-00000000000a'; u1 uuid:='00000000-0000-4000-8000-000000000011'; th uuid; cost numeric; expected numeric; t record; res record;
begin
 insert into public.uni_threads(organization_id,user_id,permission_scope,title) values(a,u1,'uni.use','Conversa por voz') returning id into th;
 update public.uni_voice_sessions set call_id='rtc_1',thread_id=th,save_history=true where id=p_session;
 if public.uni_voice_claim(p_session,120)<>1 then raise exception 'Primeiro trecho'; end if;
 if (select action from public.uni_voice_pulse(p_session,1))<>'continue' then raise exception 'Pulso'; end if;
 perform * from public.uni_voice_record(p_session,'turn:item_1','user');
 perform * from public.uni_voice_record(p_session,'turn:resp_1','assistant');
 if public.uni_voice_claim(p_session,120)<>2 then raise exception 'Renovação'; end if;
 if (select action from public.uni_voice_pulse(p_session,1))<>'superseded' or (select action from public.uni_voice_pulse(p_session,2))<>'continue' then raise exception 'Troca de supervisor'; end if;
 -- Os dois trechos recebem os mesmos eventos: cada um conta uma vez só.
 if not (select fresh from public.uni_voice_record(p_session,'usage:resp_1','usage',null,null,'{"text_in":2000,"text_cached":1000,"text_out":500,"audio_in":3000,"audio_cached":1000,"audio_out":4000}')) then raise exception 'Consumo novo'; end if;
 if (select fresh from public.uni_voice_record(p_session,'usage:resp_1','usage',null,null,'{"audio_out":4000}')) then raise exception 'Consumo duplicado'; end if;
 perform * from public.uni_voice_record(p_session,'stt:item_1','usage',null,null,null,6);
 perform * from public.uni_voice_record(p_session,'turn:resp_1','assistant','O saldo em aberto é de dez reais.');
 if not (select fresh from public.uni_voice_record(p_session,'tool:call_1','tool',null,'{"tool":"consultar_financeiro","label":"Contas a pagar"}')) then raise exception 'Consulta nova'; end if;
 if (select fresh from public.uni_voice_record(p_session,'tool:call_1','tool')) then raise exception 'Consulta executada duas vezes'; end if;
 -- A transcrição chega depois da resposta e completa a troca certa.
 perform * from public.uni_voice_record(p_session,'turn:item_1','user','Quanto tenho em aberto?');
 expected:=round((1000*0.60+1000*0.06+500*2.40+2000*10+1000*0.30+4000*20)/1000000.0,8)+round(6/60.0*0.0045,8);
 cost:=public.uni_voice_finish(p_session,'user');
 if cost<>expected then raise exception 'Custo de voz: % (esperado %)',cost,expected; end if;
 select * into t from public.uni_turns where thread_id=th;
 if t.question<>'Quanto tenho em aberto?' or t.answer<>'O saldo em aberto é de dez reais.' or jsonb_array_length(t.consulted)<>1 then raise exception 'Histórico da voz: % / %',t.question,t.answer; end if;
 select * into res from public.uni_agent_usage u join public.uni_voice_sessions s on s.reservation_id=u.id where s.id=p_session;
 if res.status<>'success' or res.audio_seconds<>6 or res.audio_output_tokens<>4000 then raise exception 'Consumo fechado'; end if;
 return cost;
end $$;
grant execute on function public.test_full_call(uuid) to service_role;

create function public.test_refused(p_sql text,p_message text) returns void language plpgsql as $$
begin
 begin execute p_sql; exception when others then
  if sqlerrm like '%'||p_message||'%' then return; end if;
  raise exception 'Recusa inesperada: % (esperado: %)',sqlerrm,p_message;
 end;
 raise exception 'Deveria ter sido recusado: %',p_message;
end $$;
grant execute on function public.test_refused(text,text) to service_role;

do $$begin
 if has_table_privilege('authenticated','public.uni_voice_sessions','select') or has_table_privilege('authenticated','public.uni_plans','select')
  or has_table_privilege('authenticated','public.uni_voice_events','select')
  or has_function_privilege('authenticated','public.uni_voice_reserve(uuid,uuid,boolean,uuid,boolean)','execute')
  or has_function_privilege('authenticated','public.uni_voice_finish(uuid,text)','execute')
  or has_function_privilege('authenticated','public.uni_voice_record(uuid,text,text,text,jsonb,jsonb,numeric)','execute')
  or has_function_privilege('authenticated','public.uni_voice_claim(uuid,integer)','execute')
  or has_function_privilege('authenticated','public.uni_voice_sweep(integer)','execute')
  or has_function_privilege('authenticated','public.uni_release_context(uuid,uuid,boolean)','execute')
  or has_function_privilege('anon','public.uni_voice_watchdog_check(text)','execute')
  or has_function_privilege('authenticated','public.uni_agent_settle_audio(uuid,jsonb,integer)','execute')
  or has_function_privilege('anon','public.uni_feature_licensed(uuid,text)','execute')
 then raise exception 'Cliente não pode acessar licenciamento ou sessões de voz'; end if;
end$$;

set role service_role;
do $$
declare a uuid:='00000000-0000-4000-8000-00000000000a'; u1 uuid:='00000000-0000-4000-8000-000000000011';
 u2 uuid:='00000000-0000-4000-8000-000000000012'; v record; w record; cost numeric; r record;
begin
 -- Nada que gere custo novo entra ligado.
 perform public.test_refused(format('select public.uni_voice_reserve(%L,%L)',a,u1),'voz não contratada');
 perform public.test_refused(format('select public.uni_agent_reserve(%L,%L,false,false,''speech'')',a,u1),'voz alta não contratada');
 perform * from public.uni_agent_reserve(a,u1,false,false,'chat');
 -- Plano libera; a exceção da empresa vale sobre o plano.
 insert into public.uni_plans(key,name,features,updated_by) values('voz','Plano com voz','{"realtime_voice":true,"read_aloud":true}',u1);
 update public.uni_agent_entitlements set plan_key='voz',features='{"read_aloud":false}' where organization_id=a;
 if not public.uni_feature_licensed(a,'realtime_voice') or public.uni_feature_licensed(a,'read_aloud') then raise exception 'Plano e exceção'; end if;
 perform public.test_refused(format('select public.uni_voice_reserve(%L,%L)',a,u1),'minutos de voz');
 update public.uni_agent_entitlements set features='{}',voice_monthly_minutes=20,voice_max_session_seconds=300 where organization_id=a;
 perform public.test_refused(format('select public.uni_voice_reserve(%L,%L,true)',a,u1),'avançado não contratado');
 select * into v from public.uni_voice_reserve(a,u1);
 if v.max_seconds<>300 or v.model_id<>'gpt-realtime-2.1-mini' then raise exception 'Sessão inesperada: % %',v.max_seconds,v.model_id; end if;
 if (select reserved_usd from public.uni_agent_usage where id=v.reservation_id)<>0.30 then raise exception 'Reserva de voz'; end if;
 perform public.test_refused(format('select public.uni_voice_reserve(%L,%L)',a,u1),'já tem uma conversa');
 perform public.test_refused(format('select public.uni_voice_reserve(%L,%L)',a,u2),'simultâneas');
 -- Consumo registrado durante a chamada, uma vez por evento. Fechar de novo não cobra duas vezes.
 cost:=test_full_call(v.session_id);
 if public.uni_voice_finish(v.session_id,'de novo')<>cost then raise exception 'Fechamento repetido mudou o custo'; end if;
 if (select count(*) from public.uni_voice_sessions where status<>'ended')<>0 then raise exception 'Sessão ficou aberta'; end if;
 if exists(select 1 from public.uni_voice_events) then raise exception 'Texto da chamada ficou guardado depois do encerramento'; end if;
 -- Sessão vencida sem ninguém fechar: a próxima abertura cobra o trecho sem supervisão e libera a vaga.
 select * into v from public.uni_voice_reserve(a,u1);
 update public.uni_voice_sessions set call_id='rtc_2',started_at=now()-interval '10 minutes',expires_at=now()-interval '5 minutes' where id=v.session_id;
 select * into w from public.uni_voice_reserve(a,u2);
 select * into r from public.uni_agent_usage where id=v.reservation_id;
 if r.status<>'unconfirmed' or r.cost_source<>'estimated' or r.cost_usd<>0.30 then raise exception 'Sessão vencida: % %',r.status,r.cost_usd; end if;
 -- Minutos: 20 contratados, 5 da vencida, 5 da aberta.
 update public.uni_agent_entitlements set voice_monthly_minutes=10,voice_max_concurrent=5 where organization_id=a;
 perform public.test_refused(format('select public.uni_voice_reserve(%L,%L)',a,'00000000-0000-4000-8000-000000000013'),'minutos de voz');
 -- Recusada antes de existir chamada: nada é cobrado.
 if public.uni_voice_finish(w.session_id,'failed')<>0 then raise exception 'Sessão sem chamada foi cobrada'; end if;
 -- Orçamento: a duração encolhe até caber no saldo; sem um minuto de saldo, não abre.
 update public.uni_agent_entitlements set voice_monthly_minutes=600,
  monthly_budget_usd=(select round(sum(case when status='reserved' then reserved_usd else cost_usd end)+0.13,2) from public.uni_agent_usage where status<>'failed') where organization_id=a;
 select * into v from public.uni_voice_reserve(a,'00000000-0000-4000-8000-000000000013');
 if v.max_seconds<>120 then raise exception 'Duração limitada pelo saldo: %',v.max_seconds; end if;
 -- Durante a chamada, sem saldo para continuar o registro manda parar.
 if (select stop from public.uni_voice_record(v.session_id,'usage:big','usage',null,null,'{"audio_out":20000}'))<>'budget' then raise exception 'Orçamento não interrompeu'; end if;
 perform public.uni_voice_finish(v.session_id,'budget');
 update public.uni_agent_entitlements set monthly_budget_usd=0 where organization_id=a;
 perform public.test_refused(format('select public.uni_voice_reserve(%L,%L)',a,u1),'Limite mensal');
 -- Leitura em voz alta: contador próprio e custo pelo áudio gerado.
 update public.uni_agent_entitlements set monthly_budget_usd=5 where organization_id=a;
 select * into r from public.uni_agent_reserve(a,u1,false,false,'speech');
 if r.model_id<>'gpt-audio-1.5' then raise exception 'Modelo de leitura'; end if;
 cost:=public.uni_agent_settle_audio(r.reservation_id,'{"text_in":200,"audio_out":1200}',20);
 if cost<>round((200*2.50+1200*64)/1000000.0,8) then raise exception 'Custo da leitura: %',cost; end if;
 -- O limite interno da empresa aperta o contratado e não o amplia.
 update public.uni_agent_entitlements set company_rules='{"limits":{"monthly_budget_usd":0.01}}' where organization_id=a;
 perform public.test_refused(format('select public.uni_agent_reserve(%L,%L,false,false,''chat'')',a,u1),'Limite mensal');
 update public.uni_agent_entitlements set monthly_budget_usd=0,company_rules='{"limits":{"monthly_budget_usd":500}}' where organization_id=a;
 perform public.test_refused(format('select public.uni_agent_reserve(%L,%L,false,false,''chat'')',a,u1),'Limite mensal');
 update public.uni_agent_entitlements set monthly_budget_usd=5,company_rules='{}' where organization_id=a;
 -- Outra empresa não herda a licença.
 perform public.test_refused(format('select public.uni_voice_reserve(%L,%L)','00000000-0000-4000-8000-00000000000b',u1),'não contratado');
 if (public.uni_agent_usage_summary(a)->>'voice_sessions')::integer<3 then raise exception 'Resumo de voz: %',public.uni_agent_usage_summary(a); end if;
 if jsonb_array_length(public.uni_agent_usage_summary(a)->'by_kind')<3 then raise exception 'Resumo por modalidade'; end if;
 -- Mudança de preço fica no histórico.
 update public.uni_model_prices set reserve_usd=0.07 where tier='realtime';
 if (select count(*) from public.uni_model_price_history where tier='realtime')<>2 then raise exception 'Histórico de preços'; end if;
end $$;
reset role;
set role service_role;
do $$
declare a uuid:='00000000-0000-4000-8000-00000000000a'; b uuid:='00000000-0000-4000-8000-00000000000b';
 u1 uuid:='00000000-0000-4000-8000-000000000011'; v record; x record; th uuid; t record; n integer;
begin
 update public.uni_agent_entitlements set monthly_budget_usd=50,voice_monthly_minutes=600,voice_max_session_seconds=3600,voice_max_concurrent=5 where organization_id=a;
 -- Conversa longa: a reserva começa em 5 minutos e cresce com o uso; o teto fica abaixo dos 60 minutos do provedor.
 select * into v from public.uni_voice_reserve(a,u1,false,null,false);
 if v.max_seconds<>3540 or (select reserved_usd from public.uni_agent_usage where id=v.reservation_id)<>0.35 then raise exception 'Conversa longa: %',v.max_seconds; end if;
 insert into public.uni_threads(organization_id,user_id,permission_scope,title) values(a,u1,'uni.use','Conversa por voz') returning id into th;
 update public.uni_voice_sessions set call_id='rtc_long',thread_id=th where id=v.session_id;
 perform public.uni_voice_claim(v.session_id,120);
 perform * from public.uni_voice_record(v.session_id,'usage:r1','usage',null,null,'{"audio_out":16000}');
 if (select reserved_usd from public.uni_agent_usage where id=v.reservation_id)<0.60 then raise exception 'Reserva não cresceu'; end if;
 -- Presença do navegador: pede novo supervisor quando o canal ficou sem dono.
 select * into x from public.uni_voice_client_seen(v.session_id,a,u1);
 if x.needs_supervisor then raise exception 'Pediu supervisor sem precisar'; end if;
 perform public.uni_voice_release_lease(v.session_id,1);
 select * into x from public.uni_voice_client_seen(v.session_id,a,u1);
 if not x.needs_supervisor then raise exception 'Não pediu novo supervisor'; end if;
 if exists(select 1 from public.uni_voice_client_seen(v.session_id,b,u1)) then raise exception 'Presença aceita de outra empresa'; end if;
 -- Sem presença, o pulso manda desligar e a vigia encontra a chamada.
 perform public.uni_voice_claim(v.session_id,120);
 update public.uni_voice_sessions set client_seen_at=now()-interval '2 minutes',started_at=now()-interval '3 minutes' where id=v.session_id;
 if (select reason from public.uni_voice_pulse(v.session_id,2))<>'abandoned' then raise exception 'Abandono não detectado'; end if;
 select * into x from public.uni_voice_sweep(10);
 if x.session_id<>v.session_id or x.call_id<>'rtc_long' or x.reason<>'abandoned' then raise exception 'Vigia: %',x.reason; end if;
 perform * from public.uni_voice_record(v.session_id,'turn:i1','user','Segredo falado');
 perform * from public.uni_voice_record(v.session_id,'tool:c1','tool',null,'{"tool":"consultar_estoque","label":"Estoque"}');
 perform public.uni_voice_finish(v.session_id,x.reason);
 -- Sem histórico pedido, a fala não é guardada; o cartão consultado continua.
 select * into t from public.uni_turns where thread_id=th;
 if t.question<>'Conversa por voz' or t.answer<>'Consultei: Estoque' then raise exception 'Fala guardada sem pedir: % / %',t.question,t.answer; end if;
 -- Supervisor morto há minutos: o trecho não observado entra como estimativa.
 select * into v from public.uni_voice_reserve(a,u1);
 update public.uni_voice_sessions set call_id='rtc_dead',started_at=now()-interval '10 minutes',lease_until=now()-interval '4 minutes' where id=v.session_id;
 perform public.uni_voice_finish(v.session_id,'supervision_lost');
 if (select cost_usd<0.23 or status<>'unconfirmed' from public.uni_agent_usage where id=v.reservation_id) then raise exception 'Trecho sem supervisão não cobrado'; end if;
 -- Retomada depois de dois minutos sem supervisor: o buraco entra na conta como estimativa e não se perde no próximo registro.
 select * into v from public.uni_voice_reserve(a,u1);
 update public.uni_voice_sessions set call_id='rtc_gap',started_at=now()-interval '5 minutes' where id=v.session_id;
 perform public.uni_voice_claim(v.session_id,120);
 if (select unobserved_usd from public.uni_voice_sessions where id=v.session_id)<>0 then raise exception 'Primeiro trecho não tem buraco'; end if;
 update public.uni_voice_sessions set lease_until=now()-interval '2 minutes' where id=v.session_id;
 perform public.uni_voice_claim(v.session_id,120);
 perform * from public.uni_voice_record(v.session_id,'usage:g','usage',null,null,'{"audio_out":1000}');
 if (select unobserved_usd<>0.14 or accrued_usd<>0.16 from public.uni_voice_sessions where id=v.session_id) then raise exception 'Buraco não contado'; end if;
 perform public.uni_voice_finish(v.session_id,'user');
 if (select status<>'unconfirmed' or cost_usd<>0.16 from public.uni_agent_usage where id=v.reservation_id) then raise exception 'Fechamento com buraco'; end if;
 -- Conversa criada só para a chamada e que ficou vazia some; a que já existia fica.
 insert into public.uni_threads(organization_id,user_id,permission_scope,title) values(a,u1,'uni.use','Vazia') returning id into th;
 select * into v from public.uni_voice_reserve(a,u1);
 update public.uni_voice_sessions set call_id='rtc_empty',thread_id=th,context='{"new_thread":true}' where id=v.session_id;
 perform public.uni_voice_finish(v.session_id,'user');
 if exists(select 1 from public.uni_threads where id=th) then raise exception 'Conversa vazia ficou na lista'; end if;
 -- Troca de empresa: prévias pendentes canceladas e chamada mandada parar, só na empresa deixada.
 insert into public.uni_actions(organization_id,user_id,kind,summary,payload) values(a,u1,'order_history_note','Nota A','{}'),(b,u1,'order_history_note','Nota B','{}');
 select * into v from public.uni_voice_reserve(a,u1);
 update public.uni_voice_sessions set call_id='rtc_switch' where id=v.session_id;
 select * into x from public.uni_release_context(a,u1);
 if x.call_id<>'rtc_switch' then raise exception 'Chamada não devolvida'; end if;
 if (select count(*) from public.uni_actions where status='pending')<>1 or (select organization_id from public.uni_actions where status='pending')<>b then raise exception 'Prévias'; end if;
 if (select stop_reason from public.uni_voice_sessions where id=v.session_id)<>'company_changed' then raise exception 'Parada por empresa'; end if;
 if public.uni_voice_claim(v.session_id,120) is not null then raise exception 'Supervisor assumiu chamada mandada parar'; end if;
 select count(*) into n from public.uni_release_context(a,u1,true);
 if (select count(*) from public.uni_actions where status='pending')<>0 then raise exception 'Prévia de outra empresa ficou'; end if;
 perform public.uni_voice_finish(v.session_id,'company_changed');
end $$;
reset role;
do $$begin
 if not public.uni_voice_watchdog_check((select token from private.uni_voice_worker)) or public.uni_voice_watchdog_check('outro') then raise exception 'Segredo da vigia'; end if;
end$$;
select 'Uni licensing SQL fixture passed' as result;
