\set ON_ERROR_STOP on
begin;
do $$ begin
 if current_setting('pbx.disposable',true) is distinct from 'true' then raise exception 'Disposable test required';end if;
end $$;
do $$ declare org uuid=gen_random_uuid();other uuid=gen_random_uuid();u uuid=gen_random_uuid();q1 uuid;q2 uuid;q3 uuid;
begin
 insert into auth.users values(u);
 insert into public.profiles(id) values(u);
 insert into public.organizations(id,name,slug,settings) values(org,'Timeout fixture','timeout-fixture','{}'),(other,'Foreign fixture','foreign-timeout-fixture','{}');
 insert into public.organization_modules(organization_id,module_key,is_enabled) values(org,'pbx',true),(other,'pbx',true) on conflict do nothing;
 insert into public.organization_members(organization_id,user_id,is_owner,status) values(org,u,true,'active');
 insert into public.pbx_queues(organization_id,name,test_extension,enabled,provisioning_status) values(org,'Queue A',850,true,'applied') returning id into q1;
 insert into public.pbx_queues(organization_id,name,test_extension,enabled,provisioning_status) values(org,'Queue B',851,true,'applied') returning id into q2;
 insert into public.pbx_queues(organization_id,name,test_extension,enabled,provisioning_status) values(other,'Foreign',850,true,'applied') returning id into q3;
 perform set_config('request.jwt.claim.sub',u::text,true);
 begin
  perform public.pbx_save_queue_reception_v2(org,q1,true,'masculino',null,30,'hangup',null,true,array['periodic']);
  raise exception 'Unsupported agent allowed';
 exception when check_violation then null;end;
 insert into public.pbx_agents(organization_id,label,public_key,queue_timeout_ready_at,queue_periodic_ready_at) values(org,'Fixture agent',repeat('A',43)||'=',now(),now());
 if not public.pbx_queue_timeout_ready(org) or public.pbx_queue_timeout_ready(other) then raise exception 'Capability scope incorrect';end if;
 perform public.pbx_save_queue_reception_v2(org,q1,true,'masculino',null,30,'queue',q2,true,array['periodic']);
 -- q1 has become pending after save; mark applied to test cycle detection independently.
 update public.pbx_queues set provisioning_status='applied' where id=q1;
 begin
  perform public.pbx_save_queue_reception_v2(org,q2,true,'feminino',null,30,'queue',q1,true,array['periodic']);
  raise exception 'Cycle allowed';
 exception when check_violation then null;end;
 begin
  perform public.pbx_save_queue_reception_v2(org,q1,true,'masculino',null,30,'queue',q3,true,array['periodic']);
  raise exception 'Cross-company target allowed';
 exception when check_violation then null;end;
 perform public.pbx_save_queue_reception_v2(org,q1,true,'masculino',null,30,'hangup',null,true,array['periodic']);
 if not exists(select 1 from public.pbx_queue_reception where queue_id=q1 and timeout_action='hangup' and timeout_target_id is null) then raise exception 'Hangup not saved';end if;
end $$;
rollback;
