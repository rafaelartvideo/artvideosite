set role authenticated;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',false);
select public.set_union_printer_media('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','L42','{"horizontalOffset":-2,"dpi":300,"paper":{"width":50,"height":30,"columns":1,"gap":0,"margin":1,"maxWidth":52,"offset":0}}',4);
do $$begin
 if (select printer_media->'L42'->'paper'->>'width' from public.union_print_servers where id='30000000-0000-0000-0000-000000000001') is distinct from '50' then raise exception 'Media not saved';end if;
 if (select printer_offsets->>'L42' from public.union_print_servers where id='30000000-0000-0000-0000-000000000001') is distinct from '4' then raise exception 'Offset not saved';end if;
 begin
  perform public.set_union_printer_media('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','L42','{"horizontalOffset":0,"dpi":300,"paper":{"width":50,"height":30,"columns":3,"gap":0,"margin":1,"maxWidth":52,"offset":0}}',4);
  raise exception 'unexpected success';
 exception when raise_exception then if sqlerrm='unexpected success' then raise;end if;end;
end $$;
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000002',false);
do $$begin
 begin
  perform public.set_union_printer_media('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','L42',null,null);
  raise exception 'unexpected success';
 exception when raise_exception then if sqlerrm='unexpected success' then raise;end if;end;
end $$;
reset role;
do $$begin
 if (select printer_media->'L42'->'paper'->>'width' from public.union_print_servers where id='30000000-0000-0000-0000-000000000001') is distinct from '50' then raise exception 'Cross-tenant modification';end if;
 if private.valid_union_printer_media('{"X":{"horizontalOffset":0,"dpi":300}}') then raise exception 'Missing paper accepted';end if;
 if private.valid_union_printer_media('{"X":{"horizontalOffset":0,"dpi":999,"paper":null}}') then raise exception 'Invalid resolution accepted';end if;
end $$;
