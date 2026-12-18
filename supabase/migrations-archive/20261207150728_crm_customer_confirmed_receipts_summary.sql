create or replace function public.crm_customer_receipts_summary(p_organization_id uuid,p_entity_id uuid)
returns table(receipts_count bigint,received_gross numeric,last_receipt_at timestamptz)
language sql stable security invoker set search_path='' as $$
select count(s.id),coalesce(sum(s.gross_amount),0),max(s.occurred_at)
from public.financial_entries e join public.financial_settlements s on s.organization_id=e.organization_id and s.financial_entry_id=e.id
where e.organization_id=p_organization_id and e.counterpart_entity_id=p_entity_id
and e.entry_type='receivable' and e.cancelled_at is null and e.reversed_at is null
and s.entry_type='receivable' and s.settlement_status='posted' and s.reversed_at is null
having private.crm_customer_relationship_allowed(p_organization_id,p_entity_id,false)
and private.can_access_finance(p_organization_id,'finance.receivables.view');
$$;
revoke all on function public.crm_customer_receipts_summary(uuid,uuid) from public,anon;
grant execute on function public.crm_customer_receipts_summary(uuid,uuid) to authenticated;