-- Exercise the actual migrations with restricted roles; Realtime transport is a stub.
insert into public.union_print_servers(id,organization_id,name,token_hash) values('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','Recepção',encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex'));
set role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000003',false);
do $$begin
 if public.bind_union_print_server('30000000-0000-0000-0000-000000000001',repeat('a',64),'["L42"]') is null then raise exception 'Binding failed';end if;
end$$;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',false);
insert into public.union_print_jobs(organization_id,name,printer_name,quantity,start_position,design,dispatch_id) values('10000000-0000-0000-0000-000000000001','Etiqueta','L42',1,1,'{}','40000000-0000-0000-0000-000000000001');
do $$begin
 if public.queue_union_print_dispatch('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','L42',104,23,'["AAAA"]','40000000-0000-0000-0000-000000000001') is distinct from '40000000-0000-0000-0000-000000000001'::uuid then raise exception 'Queue failed';end if;
 if public.get_union_print_dispatch_status('10000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001') is distinct from 'pending' then raise exception 'Status failed';end if;
end$$;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000002',false);
do $$begin
 if exists(select id from public.union_print_servers) then raise exception 'Cross tenant server exposure';end if;
 if public.get_union_print_dispatch_status('10000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001') is not null then raise exception 'Cross tenant status exposure';end if;
 if exists(select id from public.union_print_jobs) then raise exception 'Cross tenant history exposure';end if;
end$$;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000003',false);
select set_config('test.realtime.topic','union-print-crm:30000000-0000-0000-0000-000000000001',false);
do $$begin
 if (select count(*) from realtime.messages where payload='{}' and is_private)<>1 then raise exception 'Wake missing or payload leaked';end if;
 if (select count(*) from public.claim_union_print_dispatch('30000000-0000-0000-0000-000000000001',repeat('a',64)))<>1 then raise exception 'Claim failed';end if;
 if (select count(*) from public.claim_union_print_dispatch('30000000-0000-0000-0000-000000000001',repeat('a',64)))<>0 then raise exception 'Duplicate claim';end if;
 if not public.complete_union_print_dispatch('30000000-0000-0000-0000-000000000001',repeat('a',64),'40000000-0000-0000-0000-000000000001',true) then raise exception 'Complete failed';end if;
end$$;
reset role;
do $$begin
 if not exists(select 1 from private.union_print_dispatch where id='40000000-0000-0000-0000-000000000001' and status='submitted' and pages='[]') then raise exception 'Spool state or payload cleanup failed';end if;
end$$;

-- Simulate a crashed worker and a stale unclaimed request. Neither may be printed automatically.
insert into private.union_print_dispatch(id,organization_id,server_id,user_id,printer,width_mm,height_mm,pages,status,created_at,claimed_at)
values
 ('40000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','L42',104,23,'["AAAA"]','processing',now()-interval '10 minutes',now()-interval '6 minutes'),
 ('40000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','L42',104,23,'["AAAA"]','pending',now()-interval '16 minutes',null);
set role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000003',false);
do $$begin
 if (select count(*) from public.claim_union_print_dispatch('30000000-0000-0000-0000-000000000001',repeat('a',64)))<>0 then raise exception 'Stale work was claimed';end if;
end$$;
reset role;
do $$begin
 if not exists(select 1 from private.union_print_dispatch where id='40000000-0000-0000-0000-000000000002' and status='uncertain' and pages='[]') then raise exception 'Interrupted work not marked uncertain';end if;
 if not exists(select 1 from private.union_print_dispatch where id='40000000-0000-0000-0000-000000000003' and status='expired' and pages='[]') then raise exception 'Expired work not purged';end if;
end$$;
-- The owner rotates the pairing secret; old credentials and topic access must stop.
set role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',false);
update public.union_print_servers set token_hash=encode(sha256(convert_to(repeat('b',64),'UTF8')),'hex') where id='30000000-0000-0000-0000-000000000001';
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000003',false);
do $$declare denied boolean:=false;begin
 if exists(select 1 from realtime.messages) then raise exception 'Revoked device still authorized to subscribe';end if;
 begin perform public.claim_union_print_dispatch('30000000-0000-0000-0000-000000000001',repeat('a',64));
 exception when raise_exception then if sqlerrm='Invalid print server credentials' then denied:=true;else raise;end if;end;
 if not denied then raise exception 'Revoked token accepted';end if;
 if public.bind_union_print_server('30000000-0000-0000-0000-000000000001',repeat('b',64),'["L42"]') is null then raise exception 'New pairing failed';end if;
end$$;
reset role;
