begin;
create function public.crm_customer_consumption(p_org uuid,p_entity uuid)
returns table(os_count bigint,sales_count bigint,last_operation_at timestamptz,paid_entries bigint,received_gross numeric,last_receipt_at timestamptz,days_since_receipt integer)
language sql stable security invoker set search_path='' as $$
with customer as (
 select e.legacy_customer_id from public.entities e
 where e.id=p_entity and e.organization_id=p_org and private.crm_customer_relationship_allowed(p_org,p_entity,false)
), permissions as (
 select private.has_effective_organization_permission(p_org,'orders.view_all') and private.is_organization_module_enabled(p_org,'orders') as orders_all,
 private.has_tenant_module_permission(p_org,'sales','sales.view') as sales_allowed,
 private.can_access_finance(p_org,'finance.receivables.view') as finance_allowed
), os as (
 select count(*) n,max(o.completed_at) last_at from public.service_orders o cross join customer c cross join permissions p
 where p.orders_all and o.organization_id=p_org and o.customer_id=c.legacy_customer_id and o.cancelled_at is null and o.completed_at is not null and o.is_solved is true
 and coalesce(o.return_sequence,0)=0 and o.closure_outcome is null
), sale as (
 select count(*) n,max(o.created_at) last_at from public.sales_orders o cross join customer c cross join permissions p
 where p.sales_allowed and o.organization_id=p_org and o.customer_id=c.legacy_customer_id and o.status='confirmed' and o.cancelled_at is null
), receipts as (
 select count(distinct e.id) n,coalesce(sum(s.gross_amount),0) total,max(s.occurred_at) last_at
 from public.financial_entries e join public.financial_settlements s on s.organization_id=e.organization_id and s.financial_entry_id=e.id
 cross join permissions p cross join customer c
 where p.finance_allowed and e.organization_id=p_org and e.counterpart_entity_id=p_entity
 and e.entry_type='receivable' and e.cancelled_at is null and e.reversed_at is null
 and s.entry_type='receivable' and s.settlement_status='posted' and s.reversed_at is null
)
select case when p.orders_all then os.n end,case when p.sales_allowed then sale.n end,
 greatest(os.last_at,sale.last_at),case when p.finance_allowed then receipts.n end,
 case when p.finance_allowed then receipts.total end,case when p.finance_allowed then receipts.last_at end,
 case when p.finance_allowed and receipts.last_at is not null then greatest(0,((now() at time zone 'America/Maceio')::date-(receipts.last_at at time zone 'America/Maceio')::date)) end
from customer c cross join permissions p cross join os cross join sale cross join receipts;
$$;
revoke all on function public.crm_customer_consumption(uuid,uuid) from public,anon;
grant execute on function public.crm_customer_consumption(uuid,uuid) to authenticated;
create view public.crm_lead_priority with (security_invoker=true) as
select l.*,
 case when l.stage in ('won','lost') then 0 else
 (case l.qualification when 'hot' then 50 when 'warm' then 25 when 'cold' then 5 else 0 end)
 +(case when l.next_contact_at<=now() then 30 else 0 end)
 +(case when l.estimated_value>0 then 10 else 0 end)
 +(case when char_length(btrim(l.need_notes))>0 then 10 else 0 end) end as priority_score
from public.crm_manual_leads l;
revoke all on public.crm_lead_priority from public,anon,authenticated;
grant select on public.crm_lead_priority to authenticated;
create index if not exists crm_leads_due_idx on public.crm_manual_leads(organization_id,next_contact_at) where stage not in ('won','lost') and next_contact_at is not null;
create index if not exists crm_deals_expected_close_idx on public.crm_deals(organization_id,expected_close) where stage not in ('won','lost');
commit;