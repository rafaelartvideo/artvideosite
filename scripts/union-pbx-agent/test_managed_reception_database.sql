-- Disposable cluster only. All records below are synthetic; rollback at end.
\set ON_ERROR_STOP on
begin;
do $$ begin
 if current_setting('pbx.disposable',true) is distinct from 'true' then raise exception 'Disposable test required';end if;
end $$;
create temporary table reception_test_ns(id integer);
create function pg_temp.expect_error(p_sql text,p_state text)
returns void language plpgsql as $$
begin
 begin execute p_sql;
 exception when others then
  if sqlstate=p_state then return;end if;
  raise exception 'Unexpected SQLSTATE %, expected %: %',sqlstate,p_state,sqlerrm;
 end;
 raise exception 'Expected SQLSTATE %, operation succeeded',p_state;
end $$;
do $$ declare ns text;begin
 select nspname into ns from pg_namespace where oid=pg_my_temp_schema();
 execute format('grant usage on schema %I to authenticated,anon',ns);
end $$;
grant execute on function pg_temp.expect_error(text,text) to authenticated,anon;

do $$ declare platform uuid=gen_random_uuid();org uuid=gen_random_uuid();other uuid=gen_random_uuid();
 tenant uuid=gen_random_uuid();operator uuid=gen_random_uuid();q uuid;own_prompt uuid=gen_random_uuid();foreign_prompt uuid=gen_random_uuid();
begin
 insert into auth.users values(tenant),(operator);
 insert into public.profiles(id) values(tenant),(operator);
 insert into public.organizations(id,name,slug,settings) values
  (platform,'Union fixture','union-reception-fixture','{"is_platform_operator":true}'),
  (org,'Tenant reception fixture','tenant-reception-fixture','{}'),
  (other,'Other reception fixture','other-reception-fixture','{}');
 insert into public.organization_modules(organization_id,module_key,is_enabled) values
  (platform,'pbx',true),(org,'pbx',true),(other,'pbx',true) on conflict do nothing;
 insert into public.organization_members(organization_id,user_id,is_owner,status) values
  (org,tenant,true,'active'),(org,operator,true,'active'),(platform,operator,true,'active');
 insert into public.pbx_queues(organization_id,name,test_extension,enabled) values(org,'Reception fixture',850,false) returning id into q;
 insert into public.pbx_queues(organization_id,name,test_extension,enabled) values(other,'Other fixture',850,false);
 insert into public.pbx_audio_prompts(id,organization_id,label,storage_path,sha256,duration_seconds,size_bytes,created_by,status) values
  (own_prompt,org,'Custom fixture',org::text||'/'||own_prompt::text||'.wav',repeat('a',64),1,16044,operator,'uploaded'),
  (foreign_prompt,other,'Other fixture',other::text||'/'||foreign_prompt::text||'.wav',repeat('b',64),1,16044,operator,'uploaded');
 insert into storage.objects(bucket_id,name,metadata) values
  ('pbx-audio-prompts',org::text||'/'||own_prompt::text||'.wav','{"size":16044,"mimetype":"audio/wav"}'),
  ('pbx-audio-prompts',other::text||'/'||foreign_prompt::text||'.wav','{"size":16044,"mimetype":"audio/wav"}');
 perform set_config('pbx.reception.org',org::text,true);
 perform set_config('pbx.reception.other',other::text,true);
 perform set_config('pbx.reception.queue',q::text,true);
 perform set_config('pbx.reception.tenant',tenant::text,true);
 perform set_config('pbx.reception.operator',operator::text,true);
 perform set_config('pbx.reception.prompt',own_prompt::text,true);
 perform set_config('pbx.reception.foreign_prompt',foreign_prompt::text,true);
 perform set_config('request.jwt.claim.sub',tenant::text,true);
 perform set_config('pbx.reception.config',jsonb_build_object('version',2,'mode','menu','prompt_id',null,'closed_prompt_id',null,
 'voice','masculino','phrases',jsonb_build_object('1','menu_atendente'),'welcome_id',null,
 'options',jsonb_build_array(jsonb_build_object('digit','1','target',jsonb_build_object('kind','hangup'))),
 'fallback',jsonb_build_object('kind','hangup'),'closed_target',jsonb_build_object('kind','hangup'),
 'timezone','UTC','schedule_enabled',false,'windows','[]'::jsonb,'holidays','[]'::jsonb,'timeout_seconds',10,'repeats',1)::text,true);
 if not private.pbx_has_permission(org,'pbx.manage') then raise exception 'Tenant fixture permission missing';end if;
 if exists(select 1 from public.pbx_queue_reception where queue_id=q) then raise exception 'Implicit activation';end if;
end $$;

set local role authenticated;
do $$ declare org uuid=current_setting('pbx.reception.org')::uuid;q uuid=current_setting('pbx.reception.queue')::uuid;
 p uuid=current_setting('pbx.reception.prompt')::uuid;f uuid=current_setting('pbx.reception.foreign_prompt')::uuid;
 c jsonb=current_setting('pbx.reception.config')::jsonb;
begin
 if public.pbx_can_publish_reception_audio(org) then raise exception 'Tenant can publish';end if;
 perform pg_temp.expect_error(format('select public.pbx_publish_reception_audio(%L,%L)',org,p),'42501');
 perform pg_temp.expect_error(format('select public.pbx_save_queue_reception(%L,%L,true,''feminino'',%L,30)',org,q,p),'42501');
 perform pg_temp.expect_error(format('select public.pbx_save_queue_reception(%L,%L,true,''feminino'',%L,30)',org,q,f),'42501');
 perform public.pbx_save_queue_reception(org,q,true,'masculino',null,30);
 if not exists(select 1 from public.pbx_queue_reception where queue_id=q and voice='masculino' and welcome_id is null) then raise exception 'Standard selection missing';end if;
 perform public.pbx_save_call_flow(org,null,'Native fixture',910,false,c);
 perform pg_temp.expect_error(format('select public.pbx_save_call_flow(%L,null,''Forged greeting'',911,false,%L::jsonb)',org,jsonb_set(c,'{welcome_id}',to_jsonb(p))),'42501');
 perform pg_temp.expect_error(format('select public.pbx_save_call_flow(%L,null,''Bad phrase'',911,false,%L::jsonb)',org,jsonb_set(c,'{phrases,1}','"../../file"')),'23514');
 perform pg_temp.expect_error(format('select public.pbx_save_call_flow(%L,null,''Legacy bypass'',911,false,%L::jsonb)',org,(c-array['voice','phrases','welcome_id'])||jsonb_build_object('version',1,'prompt_id',p)),'42501');
 perform pg_temp.expect_error('insert into storage.objects(bucket_id,name) values(''pbx-voice-previews'',''boas_vindas_feminino.wav'')','42501');
end $$;
reset role;

select set_config('request.jwt.claim.sub',current_setting('pbx.reception.operator'),true);
set local role authenticated;
do $$ declare org uuid=current_setting('pbx.reception.org')::uuid;p uuid=current_setting('pbx.reception.prompt')::uuid;
begin
 if not public.pbx_can_publish_reception_audio(org) then raise exception 'Union fixture permission missing';end if;
 perform public.pbx_publish_reception_audio(org,p);
 insert into storage.objects(bucket_id,name) values('pbx-voice-previews','boas_vindas_feminino.wav');
 perform pg_temp.expect_error('insert into storage.objects(bucket_id,name) values(''pbx-voice-previews'',''arbitrary.wav'')','42501');
end $$;
reset role;

select set_config('request.jwt.claim.sub',current_setting('pbx.reception.tenant'),true);
set local role authenticated;
do $$ declare org uuid=current_setting('pbx.reception.org')::uuid;q uuid=current_setting('pbx.reception.queue')::uuid;
 p uuid=current_setting('pbx.reception.prompt')::uuid;c jsonb=current_setting('pbx.reception.config')::jsonb;
begin
 perform public.pbx_save_queue_reception(org,q,true,'feminino',p,30);
 perform public.pbx_save_call_flow(org,null,'Authorized greeting',911,false,jsonb_set(c,'{welcome_id}',to_jsonb(p)));
 if not exists(select 1 from storage.objects where bucket_id='pbx-voice-previews' and name='boas_vindas_feminino.wav') then raise exception 'Voice sample inaccessible';end if;
 delete from storage.objects where bucket_id='pbx-audio-prompts' and name=org::text||'/'||p::text||'.wav';
 if not exists(select 1 from storage.objects where bucket_id='pbx-audio-prompts' and name=org::text||'/'||p::text||'.wav') then raise exception 'Released asset deleted';end if;
 if exists(select 1 from public.pbx_reception_audio where organization_id<>org) then raise exception 'Cross-company grant leak';end if;
end $$;
reset role;
rollback;
