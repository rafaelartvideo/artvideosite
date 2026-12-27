begin;
-- Keep both immutable source records, expose one operational loss per closure.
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
left join public.financial_losses l on l.id=p.loss_id and l.organization_id=e.organization_id;

create or replace function public.get_financial_losses_summary_v1(p_organization_id uuid,p_from timestamptz default null,p_until timestamptz default null)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
 'events',count(*) filter(where quote_loss_id is not null),
 'potential',coalesce(sum(amount) filter(where status='pending_return'),0),
 'confirmed',coalesce(sum(amount) filter(where status='confirmed'),0),
 'recovered',coalesce(sum(amount) filter(where status='recovered'),0),
 'pending_count',count(*) filter(where status='pending_return'),
 'confirmed_count',count(*) filter(where status='confirmed' and quote_loss_id is not null)
 )
 from public.finance_losses_unified_v1
 where organization_id=p_organization_id
 and (p_from is null or occurred_at>=p_from) and (p_until is null or occurred_at<p_until);
$$;
revoke all on public.finance_losses_unified_v1 from public,anon;
grant select on public.finance_losses_unified_v1 to authenticated;
revoke all on function public.get_financial_losses_summary_v1(uuid,timestamptz,timestamptz) from public,anon;
grant execute on function public.get_financial_losses_summary_v1(uuid,timestamptz,timestamptz) to authenticated;
notify pgrst,'reload schema';
commit;