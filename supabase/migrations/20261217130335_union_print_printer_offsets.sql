begin;
alter table public.union_print_servers add column printer_offsets jsonb not null default '{}'::jsonb
  check (jsonb_typeof(printer_offsets)='object' and not jsonb_path_exists(printer_offsets, '$.* ? (@.type() != "number" || @ < -5 || @ > 5)'));
grant select(printer_offsets), update(printer_offsets) on public.union_print_servers to authenticated;

create function public.set_union_printer_offset(p_organization_id uuid,p_server_id uuid,p_printer text,p_offset numeric)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 if auth.uid() is null or p_printer is null or char_length(p_printer) not between 1 and 300
 or (p_offset is not null and (p_offset < -5 or p_offset > 5 or p_offset::text='NaN')) then
  raise exception 'Invalid printer calibration';
 end if;
 update public.union_print_servers s
 set printer_offsets=case when p_offset is null then s.printer_offsets-p_printer else jsonb_set(s.printer_offsets,array[p_printer],to_jsonb(p_offset),true) end
 where s.id=p_server_id and s.organization_id=p_organization_id and s.printers ? p_printer;
 if not found then raise exception 'Printer unavailable or permission denied'; end if;
 return true;
end $$;
revoke all on function public.set_union_printer_offset(uuid,uuid,text,numeric) from public,anon,authenticated;
grant execute on function public.set_union_printer_offset(uuid,uuid,text,numeric) to authenticated;
notify pgrst,'reload schema';
commit;
