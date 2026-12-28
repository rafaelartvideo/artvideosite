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
  or has_function_privilege('authenticated','public.uni_voice_reserve(uuid,uuid,boolean,uuid)','execute')
  or has_function_privilege('authenticated','public.uni_voice_finish(uuid,jsonb,text)','execute')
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
 -- Consumo informado: texto e áudio, com parte em cache. Fechar de novo não cobra duas vezes.
 cost:=public.uni_voice_finish(v.session_id,'{"text_in":2000,"text_cached":1000,"text_out":500,"audio_in":3000,"audio_cached":1000,"audio_out":4000}','user');
 if cost<>round((1000*0.60+1000*0.06+500*2.40+2000*10+1000*0.30+4000*20)/1000000.0,8) then raise exception 'Custo de voz: %',cost; end if;
 if public.uni_voice_finish(v.session_id,null,'de novo')<>cost then raise exception 'Fechamento repetido mudou o custo'; end if;
 if (select count(*) from public.uni_voice_sessions where status<>'ended')<>0 then raise exception 'Sessão ficou aberta'; end if;
 -- Supervisor interrompido: a sessão vencida é cobrada pela reserva e libera a vaga.
 select * into v from public.uni_voice_reserve(a,u1);
 update public.uni_voice_sessions set started_at=now()-interval '10 minutes',expires_at=now()-interval '5 minutes' where id=v.session_id;
 select * into w from public.uni_voice_reserve(a,u2);
 select * into r from public.uni_agent_usage where id=v.reservation_id;
 if r.status<>'unconfirmed' or r.cost_source<>'estimated' or r.cost_usd<>r.reserved_usd then raise exception 'Sessão vencida: %',r.status; end if;
 -- Minutos: 20 contratados, 5 da vencida, 5 da aberta.
 update public.uni_agent_entitlements set voice_monthly_minutes=10,voice_max_concurrent=5 where organization_id=a;
 perform public.test_refused(format('select public.uni_voice_reserve(%L,%L)',a,'00000000-0000-4000-8000-000000000013'),'minutos de voz');
 perform public.uni_voice_finish(w.session_id,null,'network');
 -- Orçamento: a duração encolhe até caber no saldo; sem um minuto de saldo, não abre.
 update public.uni_agent_entitlements set voice_monthly_minutes=600,
  monthly_budget_usd=(select round(sum(case when status='reserved' then reserved_usd else cost_usd end)+0.13,2) from public.uni_agent_usage where status<>'failed') where organization_id=a;
 select * into v from public.uni_voice_reserve(a,'00000000-0000-4000-8000-000000000013');
 if v.max_seconds<>120 then raise exception 'Duração limitada pelo saldo: %',v.max_seconds; end if;
 perform public.uni_voice_finish(v.session_id,'{"audio_out":100}','user');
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
 if (public.uni_agent_usage_summary(a)->>'voice_sessions')::integer<>4 then raise exception 'Resumo de voz: %',public.uni_agent_usage_summary(a); end if;
 if jsonb_array_length(public.uni_agent_usage_summary(a)->'by_kind')<3 then raise exception 'Resumo por modalidade'; end if;
 -- Mudança de preço fica no histórico.
 update public.uni_model_prices set reserve_usd=0.07 where tier='realtime';
 if (select count(*) from public.uni_model_price_history where tier='realtime')<>2 then raise exception 'Histórico de preços'; end if;
end $$;
reset role;
select 'Uni licensing SQL fixture passed' as result;
