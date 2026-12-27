CREATE OR REPLACE FUNCTION public.pbx_directory_contact_count_v1(p_organization_id uuid, p_search text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with q as (
    select left(coalesce(p_search,''),45) as term
  ), entries as (
    select v.phone, (q.term='' or c.full_name ilike '%'||q.term||'%' or c.phone ilike '%'||q.term||'%' or c.whatsapp ilike '%'||q.term||'%') as matched
    from public.customers c cross join q cross join lateral (values (c.phone),(c.whatsapp)) v(phone)
    where c.organization_id=p_organization_id and nullif(btrim(c.full_name),'') is not null
    union all
    select c.phone, (q.term='' or c.display_name ilike '%'||q.term||'%' or c.phone ilike '%'||q.term||'%')
    from public.pbx_contacts c cross join q
    where c.organization_id=p_organization_id and nullif(btrim(c.display_name),'') is not null
    union all
    select c.contact_phone, (q.term='' or c.display_name ilike '%'||q.term||'%' or c.contact_phone ilike '%'||q.term||'%')
    from public.union_whatsapp_contacts c cross join q
    where c.organization_id=p_organization_id and nullif(btrim(coalesce(c.display_name,c.device_name,c.imported_name,c.profile_name)),'') is not null
  ), normalized as (
    select public.customer_whatsapp_canonical_v1(regexp_replace(regexp_replace(coalesce(phone,''),'[^0-9]','','g'),'^0(?=(55[1-9][0-9]{9,10}|[1-9][0-9]{9,10})$)','')) as number, matched
    from entries
  )
  select jsonb_build_object('total',count(distinct number),'matched',count(distinct number) filter(where matched))
  from normalized;
$function$;
revoke all on function public.pbx_directory_contact_count_v1(uuid,text) from public,anon,authenticated;
grant execute on function public.pbx_directory_contact_count_v1(uuid,text) to service_role;
