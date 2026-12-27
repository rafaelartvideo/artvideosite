begin;
create or replace view public.finance_losses_unified_v1 with (security_invoker=true) as
with paired as (
 select e.id as closure_id,e.organization_id,e.service_order_id,l.id as loss_id
 from public.service_order_terminal_closures e
 join lateral (
  select q.id from public.financial_losses q
  where q.organization_id=e.organization_id and q.service_order_id=e.service_order_id
    and q.status in ('confirmed','pending_return') and q.occurred_at<=e.confirmed_at
  order by q.quote_version desc,q.occurred_at desc,q.id desc limit 1
 ) l on true
 where private.has_effective_organization_permission(e.organization_id,'finance.reports.view')
 and private.is_organization_module_enabled(e.organization_id,'finance')
)
select l.id,l.organization_id,l.service_order_id,l.quote_version,l.os_number,
       l.customer_name,l.amount,l.reason,l.items_snapshot,l.status,l.occurred_at,l.confirmed_at,
       l.source_type,null::uuid as signature_request_id,null::uuid as evidence_media_id,
       l.items_snapshot as quote_items_snapshot,l.reason as quote_reason,l.occurred_at as rejected_at,
       l.id as quote_loss_id
from public.financial_losses l
where not exists(select 1 from paired p where p.loss_id=l.id and p.organization_id=l.organization_id)
union all
select e.id,e.organization_id,e.service_order_id,coalesce(l.quote_version,0),
       coalesce(l.os_number,e.order_snapshot->>'os_number',''),
       coalesce(nullif(l.customer_name,''),c.full_name,c.legal_name,''),
       coalesce(l.amount,0::numeric(14,2)),e.reason,e.stock_snapshot,
       'confirmed'::text,e.confirmed_at,e.confirmed_at,e.outcome,e.signature_request_id,e.evidence_media_id,
       coalesce(l.items_snapshot,'[]'::jsonb),l.reason,l.occurred_at,l.id
from public.service_order_terminal_closures e
join public.service_orders o on o.id=e.service_order_id and o.organization_id=e.organization_id
left join public.customers c on c.id=o.customer_id and c.organization_id=e.organization_id
left join paired p on p.closure_id=e.id and p.organization_id=e.organization_id
left join public.financial_losses l on l.id=p.loss_id and l.organization_id=e.organization_id
where private.has_effective_organization_permission(e.organization_id,'finance.reports.view')
 and private.is_organization_module_enabled(e.organization_id,'finance');

notify pgrst,'reload schema';
commit;