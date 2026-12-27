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
create function public.fixture_permission_grant() returns trigger language plpgsql as $$begin
 insert into public.role_permissions select r.id,new.id from public.roles r where lower(btrim(r.name)) in ('gestor','gestor do sistema') on conflict do nothing;
 return new;
end$$;
create trigger grant_new_permissions_to_gestors after insert on public.permissions for each row execute function public.fixture_permission_grant();
insert into public.roles values
 ('00000000-0000-4000-8000-000000000031','00000000-0000-4000-8000-000000000001','Gestor'),
 ('00000000-0000-4000-8000-000000000032','00000000-0000-4000-8000-000000000002','Gestor Do Sistema'),
 ('00000000-0000-4000-8000-000000000033','00000000-0000-4000-8000-000000000002','Técnico');
-- Permissão de outro módulo, já concedida antes das migrations do Uni.
insert into public.permissions(key) values ('fixture.antes');
create table public.fixture_grants_before as select * from public.role_permissions;
grant usage on schema public to service_role,authenticated,anon;
grant select on public.organizations,public.organization_modules,public.system_modules,public.organization_members to service_role;
\ir ../migrations/20261227230000_uni_agent_foundation.sql
\ir ../migrations/20261227230100_uni_conversations_knowledge.sql
do $$begin
 if (select count(*) from public.fixture_grants_before)<>2 then raise exception 'fixture grant replica not working'; end if;
 if exists((table public.role_permissions except table public.fixture_grants_before) union all (table public.fixture_grants_before except table public.role_permissions))
  then raise exception 'Uni migrations changed role permissions'; end if;
 if (select tgenabled from pg_trigger where tgname='grant_new_permissions_to_gestors')<>'O' then raise exception 'permission trigger not restored'; end if;
 if (select count(*) from public.permissions where key like 'uni.%')<>4 then raise exception 'missing uni permissions'; end if;
end$$;
-- O comportamento normal volta: uma permissão nova depois das migrations segue para os gestores.
insert into public.permissions(key) values ('fixture.depois');
do $$begin
 if (select count(*) from public.role_permissions rp join public.permissions p on p.id=rp.permission_id where p.key='fixture.depois')<>2
  then raise exception 'permission trigger behaviour changed'; end if;
end$$;
insert into public.organizations(id,status) values ('00000000-0000-4000-8000-000000000001','active'),('00000000-0000-4000-8000-000000000002','active');
insert into public.organization_members values ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011','active'),('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000022','active');
insert into public.organization_modules values ('00000000-0000-4000-8000-000000000001','uni',true,'{"monthly_budget_usd":500}'),('00000000-0000-4000-8000-000000000002','uni',true,'{}');
insert into public.uni_agent_entitlements(organization_id,monthly_budget_usd,allow_advanced,allow_web_search,updated_by) values
 ('00000000-0000-4000-8000-000000000001',1,true,true,'00000000-0000-4000-8000-000000000011'),
 ('00000000-0000-4000-8000-000000000002',0,false,false,'00000000-0000-4000-8000-000000000022');
do $$begin
 if (select is_active from public.system_modules where key='uni') then raise exception 'Uni activated automatically'; end if;
end$$;
set role service_role;
do $$begin
 begin
 perform public.uni_agent_reserve('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011',false,false);
 raise exception 'unexpected success';
 exception when others then if sqlerrm not like '%não contratado%' then raise; end if; end;
end$$;
reset role;
update public.system_modules set is_active=true where key='uni';
set role service_role;
do $$
declare rid uuid; chosen text; amount numeric; report jsonb;
begin
 select reservation_id,model_id into rid,chosen from public.uni_agent_reserve('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011',true,true);
 if chosen<>'gpt-6.2-sol' then raise exception 'wrong model'; end if;
 amount:=public.uni_agent_finalize(rid,2500,600,1);
 if amount<>0.021 then raise exception 'wrong price %',amount; end if;
 report:=public.uni_agent_usage_summary('00000000-0000-4000-8000-000000000001');
 if (report->>'spent_usd')::numeric<>0.021 or (report->>'requests')::integer<>1 then raise exception 'wrong report %',report; end if;
 begin perform public.uni_agent_reserve('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000022',false,false); raise exception 'unexpected success'; exception when others then if sqlerrm not like '%Limite mensal%' then raise; end if; end;
 begin perform public.uni_agent_reserve('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000022',false,false); raise exception 'unexpected success'; exception when others then if sqlerrm not like '%Sem permissão%' then raise; end if; end;
 begin perform public.uni_agent_reserve('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000022',true,false); raise exception 'unexpected success'; exception when others then if sqlerrm not like '%avançado não contratado%' then raise; end if; end;
end$$;
reset role;
insert into public.uni_knowledge(organization_id,title,body,source_kind,status,approved_by,approved_at,created_by) values
 (null,'Manual Alpha','backlight fonte','manual','approved','00000000-0000-4000-8000-000000000011',now(),'00000000-0000-4000-8000-000000000011'),
 ('00000000-0000-4000-8000-000000000001','Caso A','backlight','validated_repair','approved','00000000-0000-4000-8000-000000000011',now(),'00000000-0000-4000-8000-000000000011'),
 ('00000000-0000-4000-8000-000000000002','Caso B','backlight','validated_repair','approved','00000000-0000-4000-8000-000000000022',now(),'00000000-0000-4000-8000-000000000022'),
 ('00000000-0000-4000-8000-000000000001','Rascunho','backlight','validated_repair','draft',null,null,'00000000-0000-4000-8000-000000000011');
set role service_role;
do $$declare result text[];begin
 select array_agg(title order by title) into result from public.uni_knowledge_search('00000000-0000-4000-8000-000000000001','backlight',true);
 if result<>array['Caso A','Manual Alpha'] then raise exception 'knowledge scope failure %',result; end if;
 select array_agg(title) into result from public.uni_knowledge_search('00000000-0000-4000-8000-000000000001','backlight',false);
 if result<>array['Manual Alpha'] then raise exception 'private knowledge without grant'; end if;
end$$;
reset role;
update public.uni_knowledge set category='TV',brand='Samsung',model='AB-C123' where title='Caso A';
update public.uni_knowledge set category='TV',brand='Samsung',model='DEF456' where title='Manual Alpha';
update public.uni_knowledge set category='TV',brand='Samsung',model='AB-C123' where title in ('Caso B','Rascunho');
insert into public.service_orders(id,organization_id) values ('00000000-0000-4000-8000-000000000101','00000000-0000-4000-8000-000000000001');
set role service_role;
do $$declare first_title text;begin
 select title into first_title from public.uni_knowledge_search('00000000-0000-4000-8000-000000000001','backlight',true,'{"category":"TV","brand":"Samsung","model":"ABC123"}') limit 1;
 if first_title is distinct from 'Caso A' then raise exception 'exact model should outrank generic match %',first_title; end if;
 select title into first_title from public.uni_knowledge_search('00000000-0000-4000-8000-000000000001','backlight',false,'{"category":"TV","brand":"Samsung","model":"ABC123"}') limit 1;
 if first_title is distinct from 'Manual Alpha' then raise exception 'private entry without permission %',first_title; end if;
 insert into public.uni_knowledge(organization_id,source_order_id,title,body,source_kind,created_by) values ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000101','Reparo confirmado','Memória em revisão','validated_repair','00000000-0000-4000-8000-000000000011');
 begin
 insert into public.uni_knowledge(organization_id,source_order_id,title,body,source_kind,created_by) values ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000101','Duplicado','Memória em revisão','validated_repair','00000000-0000-4000-8000-000000000011');
 raise exception 'duplicate repair was accepted';
 exception when unique_violation then null; end;
end$$;
reset role;
set role authenticated;
do $$begin
 begin perform public.uni_agent_reserve('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011',false,false);raise exception 'unexpected success';exception when insufficient_privilege then null;end;
 begin select count(*) from public.uni_threads;raise exception 'unexpected success';exception when insufficient_privilege then null;end;
 begin select count(*) from public.uni_knowledge;raise exception 'unexpected success';exception when insufficient_privilege then null;end;
 begin update public.uni_agent_entitlements set monthly_budget_usd=500;raise exception 'unexpected success';exception when insufficient_privilege then null;end;
end$$;
reset role;
set role service_role;
insert into public.uni_threads(organization_id,user_id,order_id,technician_context,guided,permission_scope,title) values
 ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000101',false,true,'uni.use','Diagnóstico guiado'),
 ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000101',false,false,'uni.use','Conversa livre');
do $$begin
 if (select count(*) from public.uni_threads where guided and order_id='00000000-0000-4000-8000-000000000101')<>1 then raise exception 'guided thread scope mismatch'; end if;
 begin
 insert into public.uni_threads(organization_id,user_id,guided,permission_scope,title) values ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011',true,'uni.use','Sem OS');
 raise exception 'guided conversation without order accepted';
 exception when check_violation then null; end;
end$$;
reset role;
set role service_role;
do $$declare titles text[]; rid uuid; total numeric; report jsonb;begin
 select array_agg(title order by title) into titles from public.uni_knowledge_semantic_candidates('00000000-0000-4000-8000-000000000001','imagem escura',true,'{"brand":"Samsung","model":"ABC123"}');
 if titles is distinct from array['Caso A','Manual Alpha'] then raise exception 'semantic candidates scope failure %',titles; end if;
 select array_agg(title) into titles from public.uni_knowledge_semantic_candidates('00000000-0000-4000-8000-000000000001','imagem escura',false);
 if titles is distinct from array['Manual Alpha'] then raise exception 'semantic private permission failure %',titles; end if;
 select reservation_id into rid from public.uni_agent_reserve('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011',false,false);
 total:=public.uni_agent_finalize(rid,2500,600,0,10000);
 if total<>0.0057 then raise exception 'embedding price mismatch %',total; end if;
 report:=public.uni_agent_usage_summary('00000000-0000-4000-8000-000000000001');
 if (report->>'embedding_tokens')::integer<>10000 then raise exception 'embedding report mismatch %',report; end if;
end$$;
reset role;
set role authenticated;
do $$begin
 begin perform public.uni_knowledge_semantic_candidates('00000000-0000-4000-8000-000000000001','imagem',true);raise exception 'unexpected semantic access';exception when insufficient_privilege then null;end;
end$$;
reset role;
set role service_role;
do $$declare entry_id uuid; foreign_id uuid; rid uuid; v real[]; titles text[]; state text; report jsonb;
begin
 v:=array[1::real]||array_fill(0::real,array[255]);
 select id into entry_id from public.uni_knowledge where title='Caso A';
 select id into foreign_id from public.uni_knowledge where title='Caso B';
 begin perform public.uni_knowledge_index_claim('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011',foreign_id,false);raise exception 'unexpected foreign index';exception when others then if sqlerrm not like '%aprovado indisponível%' then raise; end if;end;
 select reservation_id into rid from public.uni_knowledge_index_claim('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011',entry_id,false);
 begin perform public.uni_knowledge_index_claim('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011',entry_id,false);raise exception 'duplicate index';exception when others then if sqlerrm not like '%pendente de conciliação%' then raise;end if;end;
 state:=public.uni_knowledge_index_finish(entry_id,rid,v,1000,false);
 if state<>'ready' then raise exception 'vector failed %',state;end if;
 select array_agg(title) into titles from public.uni_knowledge_vector_search('00000000-0000-4000-8000-000000000001',v,true);
 if titles is distinct from array['Caso A'] then raise exception 'vector match failed %',titles;end if;
 if exists(select 1 from public.uni_knowledge_vector_search('00000000-0000-4000-8000-000000000002',v,true)) then raise exception 'private vector leaked';end if;
 if exists(select 1 from public.uni_knowledge_vector_search('00000000-0000-4000-8000-000000000001',v,false)) then raise exception 'private vector without permission';end if;
 report:=public.uni_agent_usage_summary('00000000-0000-4000-8000-000000000001');
 if (report->>'index_jobs')::integer<>1 or (report->>'embedding_tokens')::integer<>11000 then raise exception 'index ledger mismatch %',report;end if;
 update public.uni_knowledge set status='archived' where id=entry_id;
 if exists(select 1 from public.uni_knowledge_vector_search('00000000-0000-4000-8000-000000000001',v,true)) then raise exception 'archived vector leaked';end if;
 if exists(select 1 from public.uni_knowledge where id=entry_id and index_vector is not null) then raise exception 'archived vector retained';end if;
end$$;
reset role;
set role authenticated;
do $$begin
 begin perform public.uni_knowledge_vector_search('00000000-0000-4000-8000-000000000001',array_fill(0::real,array[256]),true);raise exception 'unexpected vector access';exception when insufficient_privilege then null;end;
end$$;
reset role;
-- Preço com cache, contadores separados da transcrição, ações, retenção e reservas sem confirmação.
update public.uni_agent_entitlements set monthly_budget_usd=100,per_minute_limit=30 where organization_id='00000000-0000-4000-8000-000000000001';
set role service_role;
do $$
declare org uuid:='00000000-0000-4000-8000-000000000001'; usr uuid:='00000000-0000-4000-8000-000000000011';
 rid uuid; chosen text; provider text; total numeric; result jsonb; thread uuid; used integer;
begin
 select reservation_id into rid from public.uni_agent_reserve(org,usr,false,false);
 total:=public.uni_agent_finalize(rid,1000,100,0,0,600,200);
 -- 200 tokens comuns a US$1, 600 em cache a US$0,05, 200 gravados a US$1,25 e 100 de saída a US$5.
 if total<>0.00098 then raise exception 'cached price mismatch %',total; end if;
 begin perform public.uni_agent_finalize(rid,1,1); raise exception 'double finalize'; exception when others then if sqlerrm not like '%Reserva inválida%' then raise; end if; end;
 select reservation_id,model_id,provider_id into rid,chosen,provider from public.uni_agent_reserve(org,usr,false,false,'transcribe');
 if chosen<>'gpt-transcribe' or provider<>'openai' then raise exception 'wrong transcription model %',chosen; end if;
 total:=public.uni_agent_finalize(rid,14,45,0,0,0,0,30);
 -- Meio minuto a US$0,0045 por minuto; os tokens não são cobrados nesta faixa.
 if total<>0.00225 then raise exception 'transcription price mismatch %',total; end if;
 select count(*) into used from public.uni_agent_usage where organization_id=org and purpose<>'transcribe' and status<>'failed';
 update public.uni_agent_entitlements set daily_request_limit=used+1 where organization_id=org;
 select reservation_id into rid from public.uni_agent_reserve(org,usr,false,false);
 begin perform public.uni_agent_reserve(org,usr,false,false); raise exception 'daily limit ignored'; exception when others then if sqlerrm not like '%Limite diário%' then raise; end if; end;
 perform public.uni_agent_reserve(org,usr,false,false,'transcribe');
 insert into public.uni_threads(organization_id,user_id,permission_scope,title,updated_at) values (org,usr,'uni.use','Antiga',now()-interval '200 days') returning id into thread;
 insert into public.uni_turns(thread_id,organization_id,user_id,request_id,question,answer,model) values (thread,org,usr,gen_random_uuid(),'p','r','m');
 insert into public.uni_actions(organization_id,user_id,thread_id,kind,summary,payload,expires_at) values (org,usr,thread,'order_history_note','Nota','{}',now()-interval '1 minute');
 update public.uni_agent_usage set created_at=now()-interval '30 hours' where id=rid;
 result:=public.uni_maintenance();
 if (result->>'expired_actions')::integer<>1 or (result->>'unconfirmed_reservations')::integer<>1 or (result->>'purged_threads')::integer<>1 then raise exception 'maintenance mismatch %',result; end if;
 if exists(select 1 from public.uni_turns where thread_id=thread) then raise exception 'retention kept turns'; end if;
 if not exists(select 1 from public.uni_actions where status='expired' and thread_id is null) then raise exception 'action audit trail lost'; end if;
 if not exists(select 1 from public.uni_agent_usage where id=rid and status='unconfirmed' and cost_usd=reserved_usd) then raise exception 'stale reservation not charged'; end if;
end$$;
reset role;
set role authenticated;
do $$declare t text;begin
 foreach t in array array['uni_preferences','uni_settings','uni_actions','uni_audit','uni_model_prices','uni_agent_usage','uni_turns'] loop
  begin execute format('select 1 from public.%I limit 1',t); raise exception 'unexpected access to %',t; exception when insufficient_privilege then null; end;
 end loop;
 begin perform public.uni_maintenance(); raise exception 'unexpected maintenance'; exception when insufficient_privilege then null; end;
end$$;
reset role;
select 'Uni SQL fixture passed' as result;
