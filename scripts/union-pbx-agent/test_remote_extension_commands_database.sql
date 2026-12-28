\set ON_ERROR_STOP on
-- Disposable PostgreSQL cluster only; never run this fixture against production.

create role anon; create role authenticated;
create schema private; create schema auth;
grant usage on schema private,auth to authenticated;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
create function private.pbx_org_enabled(uuid) returns boolean language sql as $$ select $1='00000000-0000-4000-8000-000000000001'::uuid $$;
create function private.pbx_has_permission(uuid,text) returns boolean language sql stable as $$ select $1='00000000-0000-4000-8000-000000000001'::uuid and (auth.uid()='10000000-0000-4000-8000-000000000001'::uuid or ($2='pbx.view' and auth.uid()='10000000-0000-4000-8000-000000000002'::uuid)) $$;
create function private.pbx_queue_controls_ready(uuid) returns boolean language sql as $$ select private.pbx_has_permission($1,'pbx.manage') $$;
create table public.employees(id uuid,organization_id uuid,profile_id uuid,is_active boolean);
create table public.pbx_extensions(id uuid,organization_id uuid,employee_id uuid,is_managed boolean,desired_enabled boolean,provisioning_status text,endpoint_name text);
create table public.pbx_queues(id uuid,organization_id uuid,enabled boolean,provisioning_status text);
create table public.pbx_queue_members(queue_id uuid,extension_id uuid);
create table private.pbx_extension_presence(extension_id uuid,organization_id uuid,state text,sampled_at timestamptz);
create publication supabase_realtime;
insert into public.employees values('20000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002',true);
insert into public.pbx_extensions values('30000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',true,true,'applied','uw-test');
insert into public.pbx_queues values('40000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001',true,'applied');
insert into public.pbx_queue_members values('40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001');
\ir ../../supabase/migrations/20261228123116_pbx_remote_extension_commands.sql
set test.uid='10000000-0000-4000-8000-000000000003';
set role authenticated;
do $$ begin
  if exists(select 1 from public.pbx_remote_extension_commands) then raise exception 'Cross-user leak'; end if;
  begin
     perform public.pbx_request_remote_extension_command('00000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','connect');
     raise exception 'Unauthorized request accepted';
  exception when insufficient_privilege then null; end;
end $$;
set test.uid='10000000-0000-4000-8000-000000000001';
select set_config('test.cmd',public.pbx_request_remote_extension_command('00000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','connect')::text,false);
do $$ begin
  begin
    perform public.pbx_request_remote_extension_command('00000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','disconnect');
    raise exception 'Duplicate command accepted';
  exception when check_violation then null; end;
  if public.pbx_claim_remote_extension_command(current_setting('test.cmd')::uuid,'00000000-0000-4000-8000-000000000001','uw-test','50000000-0000-4000-8000-000000000001',false) then raise exception 'Manager can claim target command'; end if;
end $$;
set test.uid='10000000-0000-4000-8000-000000000002';
do $$ declare cmd uuid := current_setting('test.cmd')::uuid; org uuid := '00000000-0000-4000-8000-000000000001'; token uuid := '50000000-0000-4000-8000-000000000001'; begin
  if (select count(*) from public.pbx_remote_extension_commands)<>1 then raise exception 'Target cannot see command'; end if;
  if public.pbx_claim_remote_extension_command(cmd,'00000000-0000-4000-8000-000000000002','uw-test',token,false) then raise exception 'Cross-org claim'; end if;
  if public.pbx_claim_remote_extension_command(cmd,org,'wrong',token,false) then raise exception 'Wrong endpoint claim'; end if;
  if not public.pbx_claim_remote_extension_command(cmd,org,'uw-test',token,false) then raise exception 'Target claim failed'; end if;
  if public.pbx_claim_remote_extension_command(cmd,org,'uw-test',token,false) then raise exception 'Duplicate claim'; end if;
  if public.pbx_finish_remote_extension_command(cmd,org,token,'disconnected') then raise exception 'Incorrect result accepted'; end if;
  if not public.pbx_finish_remote_extension_command(cmd,org,token,'connected') then raise exception 'Valid result denied'; end if;
  if (select status from public.pbx_remote_extension_commands where id=cmd)<>'completed' then raise exception 'Status not confirmed'; end if;
  begin
    update public.pbx_remote_extension_commands set status='pending';
    raise exception 'Direct command mutation accepted';
  exception when insufficient_privilege then null; end;
end $$;
set test.uid='10000000-0000-4000-8000-000000000003';
do $$ begin
  if exists(select 1 from public.pbx_remote_extension_commands) then raise exception 'Completed command leaked'; end if;
end $$;
reset role;
