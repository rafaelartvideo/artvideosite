set role workstation_device;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000081',false);
do $$declare a jsonb;b jsonb;begin
 a:=public.workstation_print_poll_v1('["L42"]');b:=public.workstation_print_poll_v1('["L42"]');
 if a->>'status'<>'ready' or a->>'server_id' is distinct from b->>'server_id' then raise exception 'Provisioning is not idempotent'; end if;
end$$;
reset role;
insert into private.union_print_dispatch(id,organization_id,server_id,user_id,printer,width_mm,height_mm,pages)
select '40000000-0000-0000-0000-000000000081',organization_id,id,'20000000-0000-0000-0000-000000000001','L42',104,23,'["AAAA"]'
from public.union_print_servers where workstation_id='50000000-0000-0000-0000-000000000001';
do $$begin
 if not exists(select 1 from realtime.messages where topic='wsdev:50000000-0000-0000-0000-000000000001' and event='print_wake' and payload='{}') then raise exception 'Wake missing';end if;
end$$;
set role workstation_device;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000082',false);
do $$begin
 if public.workstation_print_poll_v1('["L42"]')->'job' is not null then raise exception 'Cross-tenant queue claim'; end if;
 if public.workstation_print_complete_v1('40000000-0000-0000-0000-000000000081',true) then raise exception 'Cross-tenant completion';end if;
end$$;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000081',false);
do $$declare r jsonb;begin
 r:=public.workstation_print_poll_v1('["L42"]');
 if r->'job'->>'job_id' is distinct from '40000000-0000-0000-0000-000000000081' then raise exception 'Own job missing'; end if;
 if public.workstation_print_poll_v1('["L42"]')->'job' is not null then raise exception 'Job claimed twice'; end if;
 if not public.workstation_print_complete_v1('40000000-0000-0000-0000-000000000081',true) then raise exception 'Completion missing';end if;
end$$;
reset role;
do $$begin
 if not exists(select 1 from private.union_print_dispatch where id='40000000-0000-0000-0000-000000000081' and status='submitted' and pages='[]') then raise exception 'Completion not persisted';end if;
 if not exists(select 1 from public.union_print_servers where id='30000000-0000-0000-0000-000000000001' and workstation_id is null) then raise exception 'Legacy server lost';end if;
 if has_function_privilege('authenticated','public.workstation_print_poll_v1(jsonb)','execute') or has_function_privilege('anon','public.workstation_print_poll_v1(jsonb)','execute') then raise exception 'Non-device privilege';end if;
end$$;
update public.workstation_agents set enabled=false where workstation_id='50000000-0000-0000-0000-000000000001';
set role workstation_device;
do $$begin
 if public.workstation_print_poll_v1('["L42"]')->>'status' is distinct from 'disabled' then raise exception 'Disabled agent still allowed';end if;
end$$;
reset role;
do $$begin
 if exists(select 1 from public.union_print_servers where workstation_id='50000000-0000-0000-0000-000000000001' and last_seen_at is not null) then raise exception 'Disabled station still online';end if;
end$$;
