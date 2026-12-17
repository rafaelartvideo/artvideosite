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
grant usage on schema public to service_role,authenticated,anon;
grant select on public.organizations,public.organization_modules,public.system_modules,public.organization_members to service_role;
\ir ../../docs/uni/sql/01-agent-foundation.candidate.sql
\ir ../../docs/uni/sql/02-conversations-knowledge.candidate.sql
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
select 'Uni SQL fixture passed' as result;
