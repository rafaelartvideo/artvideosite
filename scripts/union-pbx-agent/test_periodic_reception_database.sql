\set ON_ERROR_STOP on
begin;
do $$ begin if current_setting('pbx.disposable',true) is distinct from 'true' then raise exception 'Disposable only';end if;end $$;
do $$ declare org uuid=gen_random_uuid();other uuid=gen_random_uuid();u uuid=gen_random_uuid();q uuid;
begin
 insert into auth.users values(u);
 insert into public.profiles(id) values(u);
 insert into public.organizations(id,name,slug,settings) values(org,'Periodic fixture','periodic-fixture','{}'),(other,'Foreign fixture','foreign-periodic-fixture','{}');
 insert into public.organization_modules(organization_id,module_key,is_enabled) values(org,'pbx',true),(other,'pbx',true) on conflict do nothing;
 insert into public.organization_members(organization_id,user_id,is_owner,status) values(org,u,true,'active');
 insert into public.pbx_queues(organization_id,name,test_extension,enabled) values(org,'Periodic fixture',850,true) returning id into q;
 perform set_config('request.jwt.claim.sub',u::text,true);
 perform public.pbx_save_queue_reception(org,q,true,'feminino',null,30);
 if not exists(select 1 from public.pbx_queue_reception where queue_id=q and periodic_enabled) then raise exception 'Default changed';end if;
 begin
  perform public.pbx_save_queue_periodic_reception(org,q,true,'feminino',null,30,false,array['periodic']);
  raise exception 'Old agent accepted';
 exception when check_violation then null;end;
 insert into public.pbx_agents(organization_id,label,public_key,queue_periodic_ready_at) values(org,'Fixture agent',repeat('B',43)||'=',now());
 perform public.pbx_save_queue_periodic_reception(org,q,true,'feminino',null,30,false,array['periodic']);
 if not exists(select 1 from public.pbx_queue_reception where queue_id=q and not periodic_enabled) then raise exception 'Disable failed';end if;
 if not private.pbx_queue_preview_access(org::text||'/periodic_feminino.wav') or private.pbx_queue_preview_access(other::text||'/periodic_feminino.wav') then raise exception 'Preview tenant scope failed';end if;
 perform public.pbx_save_queue_periodic_reception(org,q,true,'feminino',null,30,true,array['periodic']);
 if not exists(select 1 from public.pbx_queue_reception where queue_id=q and periodic_enabled) then raise exception 'Enable failed';end if;
 begin
  perform public.pbx_save_queue_periodic_reception(org,q,true,'feminino',null,30,true,array['wait','periodic']);
  raise exception 'Unpublished asset accepted';
 exception when check_violation then null;end;
 insert into storage.objects(bucket_id,name,metadata) values('pbx-queue-previews',org::text||'/wait_feminino.wav','{"size":44,"mimetype":"audio/wav"}');
 perform public.pbx_save_queue_periodic_reception(org,q,true,'feminino',null,30,true,array['wait','periodic']);
 if not exists(select 1 from public.pbx_queue_reception where queue_id=q and periodic_sequence=array['wait','periodic']) then raise exception 'Order not preserved';end if;
end $$;
rollback;
