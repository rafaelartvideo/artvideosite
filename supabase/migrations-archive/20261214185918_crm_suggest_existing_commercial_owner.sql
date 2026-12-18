create function public.crm_suggest_lead_owner(p_org uuid)
returns table(owner_id uuid,owner_name text,open_leads bigint,open_deals bigint)
language sql stable security invoker set search_path='' as $$
with allowed as materialized (
 select p_org organization_id where private.crm_pipeline_permission(p_org,true)
), lead_load as (
 select l.owner_employee_id,count(*) filter(where l.stage not in ('won','lost')) n
 from public.crm_manual_leads l join allowed a on a.organization_id=l.organization_id
 where l.owner_employee_id is not null group by l.owner_employee_id
), deal_load as (
 select d.owner_employee_id,count(*) filter(where d.stage not in ('won','lost')) n
 from public.crm_deals d join allowed a on a.organization_id=d.organization_id
 where d.owner_employee_id is not null group by d.owner_employee_id
), candidates as (
 select owner_employee_id from lead_load union select owner_employee_id from deal_load
 union select r.owner_employee_id from public.crm_customer_relationships r join allowed a on a.organization_id=r.organization_id where r.owner_employee_id is not null
)
select e.id,e.full_name,coalesce(l.n,0),coalesce(d.n,0)
from candidates c join public.employees e on e.organization_id=p_org and e.id=c.owner_employee_id
left join lead_load l on l.owner_employee_id=e.id left join deal_load d on d.owner_employee_id=e.id
where e.is_active and not e.is_test
order by coalesce(l.n,0)+coalesce(d.n,0),e.full_name,e.id limit 1;
$$;
revoke all on function public.crm_suggest_lead_owner(uuid) from public,anon;
grant execute on function public.crm_suggest_lead_owner(uuid) to authenticated;