begin;
create function public.crm_customer_purchase_profile(p_org uuid,p_entity uuid)
returns table(kind text,label text,operations bigint,quantity numeric,last_operation timestamptz)
language sql stable security invoker set search_path='' as $$
with customer as materialized (
 select e.legacy_customer_id from public.entities e
 where e.organization_id=p_org and e.id=p_entity and private.crm_customer_relationship_allowed(p_org,p_entity,false)
), orders as materialized (
 select o.id,o.completed_at,o.equipment_type_id,o.customer_equipment_id
 from public.service_orders o join customer c on c.legacy_customer_id=o.customer_id
 where o.organization_id=p_org and o.cancelled_at is null and o.completed_at is not null and o.is_solved and o.closure_outcome is null and coalesce(o.return_sequence,0)=0
), records as (
 select 'equipment'::text kind,coalesce(nullif(btrim(eq.equipment_type_name),''),nullif(btrim(t.name),'')) label,o.id operation_id,1::numeric quantity,o.completed_at last_at
 from orders o left join public.customer_equipments eq on eq.organization_id=p_org and eq.id=o.customer_equipment_id and eq.customer_id=(select legacy_customer_id from customer)
 left join public.equipment_types t on t.organization_id=p_org and t.id=o.equipment_type_id
 union all
 select case when i.item_type='product' then 'product' else 'service' end,i.title_snapshot,o.id,i.quantity::numeric,o.completed_at
 from orders o join public.service_order_items i on i.organization_id=p_org and i.service_order_id=o.id
 where i.item_type in ('service','custom_service','product')
 union all
 select 'product',i.product_name_snapshot,o.id,i.quantity,o.created_at
 from public.sales_orders o join customer c on c.legacy_customer_id=o.customer_id join public.sales_order_items i on i.organization_id=o.organization_id and i.order_id=o.id
 where o.organization_id=p_org and o.status='confirmed' and o.cancelled_at is null
 union all
 select 'product',i.product_name_snapshot,o.id,i.quantity,o.sold_at
 from public.pdv_sales o join customer c on c.legacy_customer_id=o.customer_id join public.pdv_sale_items i on i.organization_id=o.organization_id and i.sale_id=o.id
 where o.organization_id=p_org and o.status='completed' and o.cancelled_at is null
), grouped as (
 select r.kind,btrim(r.label) label,count(distinct r.operation_id) operations,sum(r.quantity) quantity,max(r.last_at) last_operation
 from records r where nullif(btrim(r.label),'') is not null and lower(btrim(r.label)) not in ('não informado','nao informado','outros','outro') group by r.kind,btrim(r.label)
), ranked as (
 select g.*,row_number() over(partition by g.kind order by g.operations desc,g.last_operation desc,g.label) pos from grouped g
)
select r.kind,r.label,r.operations,r.quantity,r.last_operation from ranked r where r.pos<=10 order by r.kind,r.pos;
$$;
revoke all on function public.crm_customer_purchase_profile(uuid,uuid) from public,anon;
grant execute on function public.crm_customer_purchase_profile(uuid,uuid) to authenticated;
create function public.crm_commercial_productivity(p_org uuid,p_start date,p_end date)
returns table(owner_id uuid,owner_name text,leads_created bigint,leads_converted bigint,open_deals bigint,won_deals bigint,lost_deals bigint,won_estimated numeric,overdue_leads bigint)
language sql stable security invoker set search_path='' as $$
with allowed as materialized (
 select p_org organization_id where private.crm_pipeline_permission(p_org,false) and p_end>p_start and p_end-p_start<=366
), leads as (
 select l.owner_employee_id,count(*) filter(where l.created_at>=p_start::timestamp at time zone 'America/Maceio' and l.created_at<p_end::timestamp at time zone 'America/Maceio') created,
 count(*) filter(where l.converted_at>=p_start::timestamp at time zone 'America/Maceio' and l.converted_at<p_end::timestamp at time zone 'America/Maceio') converted,
 count(*) filter(where l.stage not in ('won','lost') and l.next_contact_at<now()) overdue
 from public.crm_manual_leads l join allowed a on a.organization_id=l.organization_id group by l.owner_employee_id
), deals as (
 select d.owner_employee_id,count(*) filter(where d.stage not in ('won','lost')) opened,
 count(*) filter(where d.stage='won' and d.closed_at>=p_start::timestamp at time zone 'America/Maceio' and d.closed_at<p_end::timestamp at time zone 'America/Maceio') won,
 count(*) filter(where d.stage='lost' and d.closed_at>=p_start::timestamp at time zone 'America/Maceio' and d.closed_at<p_end::timestamp at time zone 'America/Maceio') lost,
 coalesce(sum(d.estimated_value) filter(where d.stage='won' and d.closed_at>=p_start::timestamp at time zone 'America/Maceio' and d.closed_at<p_end::timestamp at time zone 'America/Maceio'),0) value
 from public.crm_deals d join allowed a on a.organization_id=d.organization_id group by d.owner_employee_id
), owners as (select owner_employee_id from leads union select owner_employee_id from deals)
select o.owner_employee_id,e.full_name,coalesce(l.created,0),coalesce(l.converted,0),coalesce(d.opened,0),coalesce(d.won,0),coalesce(d.lost,0),coalesce(d.value,0),coalesce(l.overdue,0)
from owners o left join leads l on l.owner_employee_id is not distinct from o.owner_employee_id left join deals d on d.owner_employee_id is not distinct from o.owner_employee_id
left join public.employees e on e.organization_id=p_org and e.id=o.owner_employee_id
order by coalesce(d.won,0) desc,coalesce(l.created,0) desc,e.full_name;
$$;
revoke all on function public.crm_commercial_productivity(uuid,date,date) from public,anon;
grant execute on function public.crm_commercial_productivity(uuid,date,date) to authenticated;
commit;