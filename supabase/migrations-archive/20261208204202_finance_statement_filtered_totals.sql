begin;
create or replace function public.get_financial_movement_totals_v1(
 p_organization_id uuid,p_account_id uuid default null,p_start_at timestamptz default null,p_end_at timestamptz default null,p_document text default '',p_os text default '',p_search text default ''
) returns jsonb language sql stable security definer set search_path='' as $body$
  with access_context as materialized (
    select
      (select auth.uid()) as user_id,
      (
        private.can_access_finance(p_organization_id, 'finance.accounts.view')
        or private.can_access_finance(p_organization_id, 'finance.accounts.manage')
        or private.can_access_finance(p_organization_id, 'finance.reports.cash_flow')
      ) as can_view
  ),
  search_values as materialized (
    select lower(trim(coalesce(p_search, ''))) as needle,
      regexp_replace(coalesce(p_document,''),'[^0-9]','','g') as document_needle,
      lower(trim(coalesce(p_os,''))) as os_needle
  ),
  filtered as (
    select movement.direction, movement.amount
    from public.financial_movements movement
    left join public.financial_accounts account
      on account.id = movement.financial_account_id
     and account.organization_id = movement.organization_id
    left join public.financial_movements original
      on original.id=movement.reversal_of_movement_id and original.organization_id=movement.organization_id
    left join public.financial_settlements settlement
      on settlement.id=case when original.source_type='settlement' then original.source_id
        when movement.source_type in ('settlement','settlement_reversal') then movement.source_id end
      and settlement.organization_id=movement.organization_id
    left join public.financial_entries entry
      on entry.id=settlement.financial_entry_id and entry.organization_id=movement.organization_id
    left join public.service_orders os
      on entry.origin_type='service_order' and os.id::text=entry.origin_reference and os.organization_id=movement.organization_id
    left join public.customers customer
      on customer.id=os.customer_id and customer.organization_id=movement.organization_id
    cross join access_context access
    cross join search_values search
    where access.user_id is not null
      and access.can_view
      and movement.organization_id = p_organization_id
      and (p_account_id is null or movement.financial_account_id = p_account_id)
      and (p_start_at is null or movement.occurred_at >= p_start_at)
      and (p_end_at is null or movement.occurred_at < p_end_at)
      and (search.document_needle='' or (
        strpos(regexp_replace(coalesce(entry.counterpart_document_snapshot,''),'[^0-9]','','g'),search.document_needle)>0
        or strpos(regexp_replace(coalesce(customer.document,''),'[^0-9]','','g'),search.document_needle)>0
        or strpos(regexp_replace(coalesce(customer.cnpj,''),'[^0-9]','','g'),search.document_needle)>0
      ))
      and (search.os_needle='' or (entry.origin_type='service_order' and (
        strpos(lower(coalesce(entry.source_details->>'os_number','')),search.os_needle)>0
        or strpos(lower(coalesce(os.os_number,'')),search.os_needle)>0
      )))
      and (
        search.needle = ''
        or lower(coalesce(movement.description_snapshot, '')) like '%' || search.needle || '%'
        or lower(coalesce(account.name, '')) like '%' || search.needle || '%'
        or lower(
          case movement.movement_type
            when 'opening_balance' then 'saldo inicial'
            when 'receipt' then 'recebimento'
            when 'payment' then 'pagamento'
            when 'fee' then 'taxa financeira'
            when 'transfer_in' then 'transferência recebida'
            when 'transfer_out' then 'transferência enviada'
            when 'reversal' then 'estorno'
            when 'supply' then 'suprimento'
            when 'withdraw' then 'sangria'
            when 'cash_adjustment' then 'ajuste de caixa'
            else movement.movement_type
          end
        ) like '%' || search.needle || '%'
      )
  )
 select jsonb_build_object('entries',coalesce(sum(amount) filter(where direction='credit'),0),'exits',coalesce(sum(amount) filter(where direction='debit'),0)) from filtered;
$body$;
revoke all on function public.get_financial_movement_totals_v1(uuid,uuid,timestamptz,timestamptz,text,text,text) from public,anon;
grant execute on function public.get_financial_movement_totals_v1(uuid,uuid,timestamptz,timestamptz,text,text,text) to authenticated;
notify pgrst,'reload schema';
commit;