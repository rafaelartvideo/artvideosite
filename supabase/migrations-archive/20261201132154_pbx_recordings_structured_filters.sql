CREATE OR REPLACE FUNCTION private.pbx_search_recordings_v2(p_organization_id uuid, p_search text, p_page integer, p_page_size integer, p_employee text, p_extension text, p_customer text, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb; term text; digits text; page_size integer; page_offset bigint; can_names boolean;
begin
 if not private.pbx_recording_permission(p_organization_id,'pbx.recordings.view') then raise exception 'Forbidden' using errcode='42501'; end if;
 term:=lower(left(btrim(coalesce(p_search,'')),100));
 digits:=regexp_replace(term,'[^0-9]','','g');
 page_size:=greatest(1,least(coalesce(p_page_size,10),50));
 page_offset:=(greatest(coalesce(p_page,1),1)::bigint-1)*page_size;
 can_names:=private.has_organization_permission(p_organization_id,'customers.view');
 with enriched as (
  select r.id,r.call_log_id,r.event_id,r.scope,r.status,r.size_bytes,r.duration_seconds,r.expires_at,c.started_at,c.source,c.destination,
    ext.number as extension_number,ext.display_name as extension_name,emp.full_name as employee_name,
    case when r.scope='inbound' then c.source when r.scope='outbound' then c.destination else c.destination end as contact_number,
    case when r.scope='internal' then other_ext.display_name else customer.full_name end as contact_name
  from public.pbx_call_recordings r
  join public.pbx_call_logs c on c.id=r.call_log_id and c.organization_id=r.organization_id and c.agent_id=r.agent_id
  left join public.pbx_extensions ext on ext.organization_id=r.organization_id and ext.id=case when r.scope='inbound' then c.destination_extension_id else c.source_extension_id end
  left join public.employees emp on emp.organization_id=r.organization_id and emp.id=ext.employee_id
  left join public.pbx_extensions other_ext on other_ext.organization_id=r.organization_id and other_ext.id=c.destination_extension_id and r.scope='internal'
  left join lateral (
   select case when count(*)=1 then max(cu.full_name) else null end as full_name
   from public.customers cu
   where can_names and r.scope in ('inbound','outbound') and cu.organization_id=r.organization_id
   and public.customer_whatsapp_canonical_v1(case when r.scope='inbound' then c.source else c.destination end) in
    (public.customer_whatsapp_canonical_v1(cu.phone),public.customer_whatsapp_canonical_v1(cu.whatsapp))
  ) customer on true
  where r.organization_id=p_organization_id and r.status='ready' and r.expires_at>now()
 ), filtered as (
 select * from enriched where (term='' or strpos(lower(concat_ws(' ',source,destination,extension_number,extension_name,employee_name,contact_name)),term)>0
 or (digits<>'' and term ~ '^[+()0-9 .-]+$' and (strpos(regexp_replace(coalesce(source,''),'[^0-9]','','g'),digits)>0 or strpos(regexp_replace(coalesce(destination,''),'[^0-9]','','g'),digits)>0 or strpos(coalesce(extension_number::text,''),digits)>0)))
 and (coalesce(btrim(p_employee),'')='' or strpos(lower(coalesce(employee_name,'')),lower(left(btrim(p_employee),100)))>0)
 and (coalesce(btrim(p_extension),'')='' or strpos(lower(concat_ws(' ',extension_number,extension_name)),lower(left(btrim(p_extension),100)))>0)
 and (coalesce(btrim(p_customer),'')='' or (can_names and scope<>'internal' and contact_name is not null and strpos(lower(contact_name),lower(left(btrim(p_customer),100)))>0))
 and (p_from is null or started_at >= p_from::timestamp at time zone 'America/Sao_Paulo')
 and (p_to is null or started_at < (p_to+1)::timestamp at time zone 'America/Sao_Paulo')
 ), paged as (select * from filtered order by started_at desc,id limit page_size offset page_offset)
 select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(p) order by p.started_at desc,p.id) from paged p),'[]'::jsonb),'total',(select count(*) from filtered)) into result;
 return result;
end;$function$;
revoke all on function private.pbx_search_recordings_v2(uuid,text,integer,integer,text,text,text,date,date) from public,anon,authenticated;
grant execute on function private.pbx_search_recordings_v2(uuid,text,integer,integer,text,text,text,date,date) to authenticated;
CREATE OR REPLACE FUNCTION public.pbx_search_recordings_v2(p_organization_id uuid, p_search text DEFAULT ''::text, p_page integer DEFAULT 1, p_page_size integer DEFAULT 10, p_employee text DEFAULT ''::text, p_extension text DEFAULT ''::text, p_customer text DEFAULT ''::text, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$select private.pbx_search_recordings_v2(p_organization_id,p_search,p_page,p_page_size,p_employee,p_extension,p_customer,p_from,p_to);$function$;
revoke all on function public.pbx_search_recordings_v2(uuid,text,integer,integer,text,text,text,date,date) from public,anon,authenticated;
grant execute on function public.pbx_search_recordings_v2(uuid,text,integer,integer,text,text,text,date,date) to authenticated;
