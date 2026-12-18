begin;
create view public.crm_customer_loyalty with (security_invoker=true) as
with receipts as (
 select e.organization_id,e.counterpart_entity_id entity_id,
 count(distinct e.id) filter(where s.occurred_at>=now()-interval '365 days') frequency_365,
 coalesce(sum(s.gross_amount) filter(where s.occurred_at>=now()-interval '365 days'),0) received_365,
 sum(s.gross_amount) historical_received,max(s.occurred_at) last_receipt_at
 from public.financial_entries e join public.financial_settlements s on s.organization_id=e.organization_id and s.financial_entry_id=e.id
 where private.can_access_finance(e.organization_id,'finance.receivables.view') and e.entry_type='receivable' and e.cancelled_at is null and e.reversed_at is null
 and s.entry_type='receivable' and s.settlement_status='posted' and s.reversed_at is null
 group by e.organization_id,e.counterpart_entity_id
), customers as (
 select p.*,coalesce(r.frequency_365,0) frequency_365,coalesce(r.received_365,0) received_365,coalesce(r.historical_received,0) historical_received,r.last_receipt_at,
 case when r.last_receipt_at is not null then greatest(0,(now() at time zone 'America/Maceio')::date-(r.last_receipt_at at time zone 'America/Maceio')::date) end days_since_receipt
 from public.crm_customer_portfolio p left join receipts r on r.organization_id=p.organization_id and r.entity_id=p.id
 where p.is_active and private.can_access_finance(p.organization_id,'finance.receivables.view')
), ranked as (
 select c.*,count(*) filter(where c.received_365>0) over(partition by c.organization_id) positive_customers,
 rank() over(partition by c.organization_id order by c.received_365 desc) monetary_rank
 from customers c
)
select r.*,case
 when r.last_receipt_at is null then 'no_history'
 when r.days_since_receipt>180 then 'reactivation'
 when r.days_since_receipt>90 then 'followup'
 when r.positive_customers>=10 and r.monetary_rank<=ceil(r.positive_customers*0.20) and r.frequency_365>=2 and r.received_365>0 then 'vip'
 when r.frequency_365>=2 then 'recurring'
 else 'recent' end loyalty_segment
from ranked r;
revoke all on public.crm_customer_loyalty from public,anon,authenticated;
grant select on public.crm_customer_loyalty to authenticated;
create function public.crm_campaign_financial_summary(p_org uuid,p_campaign uuid)
returns table(channel text,receivable_entries bigint,receivable_amount numeric,received_gross numeric,received_net numeric)
language sql stable security invoker set search_path='' as $$
with permitted as (
 select c.id from public.crm_campaign_drafts c where c.organization_id=p_org and c.id=p_campaign and private.can_access_finance(p_org,'finance.receivables.view')
), links as materialized (
 select l.deal_id,l.service_order_id,l.sale_id,l.proposal_id,d.entity_id,e.legacy_customer_id
 from public.crm_deal_operational_links l join public.crm_deals d on d.organization_id=l.organization_id and d.id=l.deal_id
 join public.entities e on e.organization_id=d.organization_id and e.id=d.entity_id
 where l.organization_id=p_org and exists(select 1 from permitted)
), sale_candidates as (
 select l.deal_id,l.entity_id,l.legacy_customer_id,l.sale_id from links l where l.sale_id is not null
 union
 select l.deal_id,l.entity_id,l.legacy_customer_id,p.converted_order_id from links l join public.sales_proposals p on p.organization_id=p_org and p.id=l.proposal_id and p.customer_id=l.legacy_customer_id where p.converted_order_id is not null
), unambiguous_sales as (
 select s.sale_id from sale_candidates s group by s.sale_id having count(distinct s.deal_id)=1
), entries as (
 select l.deal_id,f.id entry_id,f.original_amount from links l join public.service_orders o on o.organization_id=p_org and o.id=l.service_order_id and o.customer_id=l.legacy_customer_id
 join public.financial_entries f on f.organization_id=o.organization_id and f.origin_type='service_order' and f.origin_reference=o.id::text and f.counterpart_entity_id=l.entity_id
 where o.cancelled_at is null and o.completed_at is not null and o.is_solved and o.closure_outcome is null
 and f.entry_type='receivable' and f.cancelled_at is null and f.reversed_at is null
 union
 select l.deal_id,f.id,f.original_amount from sale_candidates l join unambiguous_sales u on u.sale_id=l.sale_id join public.sales_orders o on o.organization_id=p_org and o.id=l.sale_id and o.customer_id=l.legacy_customer_id
 join public.financial_entries f on f.organization_id=o.organization_id and f.id=o.financial_entry_id and f.origin_type='sales_order' and f.origin_reference=o.id::text and f.counterpart_entity_id=l.entity_id
 where o.status='confirmed' and o.cancelled_at is null and f.entry_type='receivable' and f.cancelled_at is null and f.reversed_at is null
), unique_entries as (
 select entry_id from entries group by entry_id having count(distinct deal_id)=1
), attributed as (
 select distinct l.campaign_channel channel,e.entry_id,e.original_amount
 from entries e join unique_entries u on u.entry_id=e.entry_id
 join public.crm_deals d on d.organization_id=p_org and d.id=e.deal_id
 join public.crm_manual_leads l on l.organization_id=d.organization_id and l.id=d.origin_lead_id and l.customer_entity_id=d.entity_id
 where l.campaign_id=p_campaign and exists(select 1 from permitted)
), totals as (
 select a.channel,a.entry_id,a.original_amount,coalesce(sum(s.gross_amount),0) gross,coalesce(sum(s.net_amount),0) net
 from attributed a left join public.financial_settlements s on s.organization_id=p_org and s.financial_entry_id=a.entry_id and s.entry_type='receivable' and s.settlement_status='posted' and s.reversed_at is null
 group by a.channel,a.entry_id,a.original_amount
)
select t.channel,count(*),sum(t.original_amount),sum(t.gross),sum(t.net) from totals t group by t.channel;
$$;
revoke all on function public.crm_campaign_financial_summary(uuid,uuid) from public,anon;
grant execute on function public.crm_campaign_financial_summary(uuid,uuid) to authenticated;
commit;