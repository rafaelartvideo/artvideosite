-- A legacy documents editor cannot manage print infrastructure without its new permission.
insert into auth.users(id) values('20000000-0000-0000-0000-000000000094'),('20000000-0000-0000-0000-000000000095');
insert into private.test_permissions values
 ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000094','documents.quick_print.use'),
 ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000095','documents.print_center.manage');
update public.union_print_servers set enabled=true,last_seen_at=clock_timestamp(),printers='["L42"]' where id='30000000-0000-0000-0000-000000000001';
set role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',false);
do $$begin
 update public.union_print_servers set enabled=false where id='30000000-0000-0000-0000-000000000001';
 if found then raise exception 'Legacy document edit grants print administration';end if;
end$$;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000094',false);
do $$begin
 if not exists(select id from public.union_print_servers where id='30000000-0000-0000-0000-000000000001') then raise exception 'Quick print cannot read destination';end if;
 if exists(select id from public.union_print_jobs) then raise exception 'Quick print reads other users history';end if;
 begin
  perform public.issue_union_print_pairing('10000000-0000-0000-0000-000000000001',null,'Unauthorized');
  raise exception 'unexpected success';
 exception when raise_exception then if sqlerrm='unexpected success' then raise;end if;end;
 begin
  perform public.set_union_printer_media('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','L42',null,null);
  raise exception 'unexpected success';
 exception when raise_exception then if sqlerrm='unexpected success' then raise;end if;end;
 begin
  insert into public.union_label_templates(organization_id,name,design) values('10000000-0000-0000-0000-000000000001','Denied','{}');
  raise exception 'unexpected success';
 exception when insufficient_privilege then null;end;
end$$;
insert into public.union_print_jobs(organization_id,name,printer_name,quantity,start_position,design,dispatch_id) values('10000000-0000-0000-0000-000000000001','Quick','L42',1,1,'{}','40000000-0000-0000-0000-000000000099');
select public.queue_union_print_dispatch('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','L42',104,23,'["AAAA"]','40000000-0000-0000-0000-000000000099');
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000095',false);
do $$begin
 if not exists(select id from public.union_print_jobs where dispatch_id='40000000-0000-0000-0000-000000000099') then raise exception 'Manager history unavailable';end if;
 if public.get_union_print_dispatch_status('10000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000099') is distinct from 'pending' then raise exception 'Manager status unavailable';end if;
 if not public.set_union_printer_media('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','L42',null,null) then raise exception 'Manager calibration failed';end if;
 if public.issue_union_print_pairing('10000000-0000-0000-0000-000000000001',null,'Manager station') is null then raise exception 'Manager pairing failed';end if;
end$$;
reset role;
