-- An explicit pause does not revoke a paired identity or erase last contact.
do $$
declare sid uuid:='30000000-0000-0000-0000-000000000001'; uid uuid; seen timestamptz; saved_printers jsonb;
begin
 select realtime_user_id,last_seen_at,s.printers into uid,seen,saved_printers from public.union_print_servers s where id=sid;
 if uid is null or seen is null then raise exception 'Fixture not paired';end if;
 update public.union_print_servers set enabled=false where id=sid;
 if not exists(select 1 from public.union_print_servers s where id=sid and not enabled and realtime_user_id=uid and last_seen_at=seen and s.printers=saved_printers) then raise exception 'Pause cleared identity or printers';end if;
 if exists(select 1 from private.union_print_dispatch where server_id=sid and status in ('pending','processing')) then raise exception 'Paused jobs left active';end if;
 update public.union_print_servers set enabled=true where id=sid;
 if not exists(select 1 from public.union_print_servers s where id=sid and enabled and realtime_user_id=uid and last_seen_at=seen and s.printers=saved_printers) then raise exception 'Resume lost binding';end if;
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000004',false);
do $$begin
 if public.bind_union_print_server('30000000-0000-0000-0000-000000000001',repeat('c',64),'["L42"]') is null then raise exception 'Resume with original credentials failed';end if;
end$$;
reset role;
update public.union_print_servers set token_hash=repeat('f',64) where id='30000000-0000-0000-0000-000000000001';
do $$begin
 if exists(select 1 from public.union_print_servers where id='30000000-0000-0000-0000-000000000001' and (realtime_user_id is not null or last_seen_at is not null or printers<>'[]'::jsonb)) then raise exception 'Token rotation did not revoke binding';end if;
end$$;
