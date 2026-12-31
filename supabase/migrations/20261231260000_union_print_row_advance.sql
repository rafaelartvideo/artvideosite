-- Avanço da bobina por impressora: espaçamento vertical entre fileiras (rowGap) e modo de avanço (feed).
-- Os dois campos são opcionais: as configurações já salvas continuam válidas, sem alteração de dados.
begin;
create or replace function private.valid_union_printer_media(value jsonb)
returns boolean language plpgsql immutable set search_path='' as $function$
declare item record; p jsonb; k text; w numeric; h numeric; cols numeric; gap numeric; margin numeric; maxw numeric;
begin
 if jsonb_typeof(value) is distinct from 'object' or octet_length(value::text)>64000 then return false; end if;
 for item in select * from jsonb_each(value) loop
  if char_length(item.key) not between 1 and 300 or jsonb_typeof(item.value) is distinct from 'object' then return false; end if;
  if (item.value-'horizontalOffset'-'dpi'-'paper'-'rowGap'-'feed')<>'{}'::jsonb then return false; end if;
  if jsonb_typeof(item.value->'horizontalOffset') is distinct from 'number' or jsonb_typeof(item.value->'dpi') is distinct from 'number' then return false; end if;
  if (item.value->>'horizontalOffset')::numeric not between -5 and 5 or (item.value->>'dpi')::numeric not in (203,300) then return false;end if;
  if item.value ? 'rowGap' then
   if jsonb_typeof(item.value->'rowGap') is distinct from 'number' then return false;end if;
   if (item.value->>'rowGap')::numeric not between 0 and 20 then return false;end if;
  end if;
  if item.value ? 'feed' and (jsonb_typeof(item.value->'feed') is distinct from 'string' or item.value->>'feed' not in ('sensor','continuous')) then return false;end if;
  -- O avanço contínuo depende do espaçamento informado.
  if item.value->>'feed'='continuous' and not item.value ? 'rowGap' then return false;end if;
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
end $function$;
commit;
