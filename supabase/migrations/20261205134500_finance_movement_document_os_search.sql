-- Server-side document and OS filters; preserve v2 for other consumers.
create or replace function public.search_financial_movement_page_ids_v3(
  p_organization_id uuid,
  p_page integer default 1,
  p_page_size integer default 20,
  p_search text default '',
  p_account_id uuid default null,
  p_start_at timestamptz default null,
  p_end_at timestamptz default null,
  p_document text default '',
  p_os text default ''
)
returns table(id uuid, total_count bigint)
language sql
stable
security definer
set search_path = ''
as $function$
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
    select movement.id, movement.occurred_at, movement.created_at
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
  ),
  ranked as (
    select filtered.*, count(*) over () as total_count
    from filtered
  )
  select ranked.id, ranked.total_count
  from ranked
  order by ranked.occurred_at desc, ranked.created_at desc, ranked.id
  limit greatest(1, least(p_page_size, 100))
  offset ((greatest(1, p_page) - 1) * greatest(1, least(p_page_size, 100)));
$function$;

revoke all on function public.search_financial_movement_page_ids_v3(
  uuid, integer, integer, text, uuid, timestamptz, timestamptz, text, text
) from public, anon;

grant execute on function public.search_financial_movement_page_ids_v3(
  uuid, integer, integer, text, uuid, timestamptz, timestamptz, text, text
) to authenticated;

