begin;
create function private.valid_union_printer_media(value jsonb) returns boolean
language plpgsql immutable security invoker set search_path='' as $$
declare item record; p jsonb; k text; w numeric; h numeric; cols numeric; gap numeric; margin numeric; maxw numeric;
begin
 if jsonb_typeof(value) is distinct from 'object' or octet_length(value::text)>64000 then return false; end if;
 for item in select * from jsonb_each(value) loop
  if char_length(item.key) not between 1 and 300 or jsonb_typeof(item.value) is distinct from 'object' then return false; end if;
  if (item.value-'horizontalOffset'-'dpi'-'paper')<>'{}'::jsonb then return false; end if;
  if jsonb_typeof(item.value->'horizontalOffset') is distinct from 'number' or jsonb_typeof(item.value->'dpi') is distinct from 'number' then return false; end if;
  if (item.value->>'horizontalOffset')::numeric not between -5 and 5 or (item.value->>'dpi')::numeric not in (203,300) then return false;end if;
  p:=item.value->'paper';
  if p='null'::jsonb then continue;end if;
  if jsonb_typeof(p) is distinct from 'object' or (p-'width'-'height'-'columns'-'gap'-'margin'-'maxWidth'-'offset')<>'{}'::jsonb then return false;end if;
  foreach k in array array['width','height','columns','gap','margin','maxWidth','offset'] loop
   if jsonb_typeof(p->k) is distinct from 'number' then return false;end if;
  end loop;
  w:=(p->>'width')::numeric;h:=(p->>'height')::numeric;cols:=(p->>'columns')::numeric;gap:=(p->>'gap')::numeric;margin:=(p->>'margin')::numeric;maxw:=(p->>'maxWidth')::numeric;
  if w not between 10 and 200 or h not between 10 and 297 or cols not between 1 and 6 or trunc(cols)<>cols or gap not between 0 and 15 or margin not between 0 and 20 or maxw not between 20 and 210 or cols*w+(cols-1)*gap+2*margin>maxw or (p->>'offset')::numeric<>0 then return false;end if;
 end loop;
 return true;
end $$;
revoke all on function private.valid_union_printer_media(jsonb) from public,anon;
grant execute on function private.valid_union_printer_media(jsonb) to authenticated,service_role;
alter table public.union_print_servers add column printer_media jsonb not null default '{}'::jsonb check(private.valid_union_printer_media(printer_media));
grant select(printer_media),update(printer_media) on public.union_print_servers to authenticated;
create function public.set_union_printer_media(p_organization_id uuid,p_server_id uuid,p_printer text,p_media jsonb,p_vertical numeric)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 if auth.uid() is null or p_printer is null or char_length(p_printer) not between 1 and 300 or (p_vertical is not null and (p_vertical not between -5 and 5 or p_vertical::text='NaN')) then raise exception 'Invalid printer calibration';end if;
 if p_media is not null and not private.valid_union_printer_media(jsonb_build_object(p_printer,p_media)) then raise exception 'Invalid printer media';end if;
 update public.union_print_servers s set
 printer_media=case when p_media is null then s.printer_media-p_printer else jsonb_set(s.printer_media,array[p_printer],p_media,true) end,
 printer_offsets=case when p_vertical is null then s.printer_offsets-p_printer else jsonb_set(s.printer_offsets,array[p_printer],to_jsonb(p_vertical),true) end
 where s.id=p_server_id and s.organization_id=p_organization_id and s.printers ? p_printer;
 if not found then raise exception 'Printer unavailable or permission denied';end if;
 return true;
end $$;
revoke all on function public.set_union_printer_media(uuid,uuid,text,jsonb,numeric) from public,anon,authenticated;
grant execute on function public.set_union_printer_media(uuid,uuid,text,jsonb,numeric) to authenticated;
notify pgrst,'reload schema';
commit;
