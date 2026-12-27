-- Calibration is stored by station and exact Windows printer name, never by user/browser.
update public.union_print_servers set printers='["L42","A4"]'::jsonb
 where id='30000000-0000-0000-0000-000000000001';
set role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',false);
select public.set_union_printer_offset('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','L42',4);
select public.set_union_printer_offset('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','A4',0);
do $$begin
 if (select printer_offsets from public.union_print_servers where id='30000000-0000-0000-0000-000000000001') <> '{"L42":4,"A4":0}'::jsonb then raise exception 'Calibration not isolated by printer';end if;
 begin
  perform public.set_union_printer_offset('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','L42',6);
  raise exception 'unexpected success';
 exception when raise_exception then if sqlerrm='unexpected success' then raise;end if;end;
end $$;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000002',false);
do $$begin
 begin
  perform public.set_union_printer_offset('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','L42',-4);
  raise exception 'unexpected success';
 exception when raise_exception then if sqlerrm='unexpected success' then raise;end if;end;
end $$;
reset role;
update public.union_print_servers set enabled=false where id='30000000-0000-0000-0000-000000000001';
update public.union_print_servers set enabled=true where id='30000000-0000-0000-0000-000000000001';
do $$begin
 if (select printer_offsets from public.union_print_servers where id='30000000-0000-0000-0000-000000000001') <> '{"L42":4,"A4":0}'::jsonb then raise exception 'Pause cleared calibration';end if;
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',false);
select public.set_union_printer_offset('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','L42',null);
do $$begin
 if (select printer_offsets from public.union_print_servers where id='30000000-0000-0000-0000-000000000001') <> '{"A4":0}'::jsonb then raise exception 'Reset cleared other printer';end if;
end $$;
reset role;
