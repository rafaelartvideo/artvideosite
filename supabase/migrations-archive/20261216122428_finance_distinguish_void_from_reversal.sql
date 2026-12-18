-- Cancel erroneous financial titles without recreating debt. Explicit reversal keeps the title open.
CREATE OR REPLACE FUNCTION public.cancel_financial_reported_receipts_v1(p_organization_id uuid, p_entry_id uuid, p_reason text, p_password text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_user uuid:=auth.uid();
 v_hash text;
 v_attempt private.financial_cancellation_attempts%rowtype;
 v_entry public.financial_entries%rowtype;
 v_reports jsonb;
 v_keep jsonb;
 v_cancelled jsonb;
 v_amount numeric;
 v_void boolean := lower(btrim(p_reason)) not in ('estorno','estorno ou devolução do pagamento');
begin
 if v_user is null or not private.can_access_finance(p_organization_id,'finance.settlements.reverse')
  or not private.can_view_financial_entry(p_organization_id,p_entry_id) then
  raise exception 'Sem permissão para cancelar recebimentos.' using errcode='42501';
 end if;
 if nullif(btrim(coalesce(p_reason,'')),'') is null or char_length(p_reason)>1000 then
  raise exception 'Informe o motivo do cancelamento (até 1000 caracteres).' using errcode='22023';
 end if;
 select * into v_entry from public.financial_entries where organization_id=p_organization_id and id=p_entry_id for update;
 if not found or v_entry.entry_type<>'receivable' or v_entry.origin_type<>'service_order' or v_entry.approval_status in ('cancelled','reversed','rejected') then
  raise exception 'Conta sem recebimento informado elegível.' using errcode='22023';
 end if;
 perform 1 from public.financial_installments where organization_id=p_organization_id and financial_entry_id=p_entry_id order by id for update;
 v_reports:=v_entry.source_details->'reported_receipts';
 if jsonb_typeof(v_reports) is distinct from 'array' then
  return jsonb_build_object('success',false,'error','Não existe recebimento informado aguardando baixa.');
 end if;
 -- Cancel only the unconfirmed portion. Preserve the original report in the immutable event,
 -- and never generate a settlement, cash movement, or alter installment principal.
 with reports as (
  select x.value as receipt,x.ordinality as ordinal,
    case when x.value->>'installment_number' ~ '^[0-9]{1,9}$' then (x.value->>'installment_number')::integer end as installment,
    case when x.value->>'principal_amount' ~ '^[0-9]{1,15}(\.[0-9]{1,8})?$' then (x.value->>'principal_amount')::numeric end as amount
  from jsonb_array_elements(v_reports) with ordinality x
 ), eligible as (
  select r.*, greatest(0,least(r.amount,i.original_amount)-i.settled_amount) as pending
  from reports r join public.financial_installments i on i.organization_id=p_organization_id and i.financial_entry_id=p_entry_id and i.installment_number=r.installment
  where r.amount>0 and least(r.amount,i.original_amount)>i.settled_amount
 ), totals as (
  select coalesce(sum(pending),0) as amount from (select max(pending) pending from eligible group by installment) a
 )
 select (select coalesce(jsonb_agg(r.receipt order by r.ordinal),'[]'::jsonb) from reports r where not exists(select 1 from eligible e where e.ordinal=r.ordinal)),
 (select coalesce(jsonb_agg(e.receipt order by e.ordinal),'[]'::jsonb) from eligible e),
 (select amount from totals)
 into v_keep,v_cancelled,v_amount;
 if v_amount<=0 then return jsonb_build_object('success',false,'error','Não existe recebimento informado aguardando baixa.');end if;
 select password_hash into v_hash from private.financial_cancellation_passwords where organization_id=p_organization_id for share;
 if not found then return jsonb_build_object('success',false,'error','Configure a senha de cancelamento no Financeiro antes de continuar.');end if;
 insert into private.financial_cancellation_attempts(organization_id,user_id) values(p_organization_id,v_user) on conflict do nothing;
 select * into v_attempt from private.financial_cancellation_attempts where organization_id=p_organization_id and user_id=v_user for update;
 if v_attempt.window_started_at<=now()-interval '15 minutes' then
  update private.financial_cancellation_attempts set failures=0,window_started_at=now() where organization_id=p_organization_id and user_id=v_user;
  v_attempt.failures:=0;
 end if;
 if v_attempt.failures>=5 then return jsonb_build_object('success',false,'error','Limite de tentativas atingido. Aguarde 15 minutos.');end if;
 if p_password is null or octet_length(p_password)>72 or extensions.crypt(p_password,v_hash) is distinct from v_hash then
  update private.financial_cancellation_attempts set failures=failures+1 where organization_id=p_organization_id and user_id=v_user;
  return jsonb_build_object('success',false,'error','Senha de cancelamento incorreta.');
 end if;
 if v_void and (exists(select 1 from public.financial_settlements s where s.organization_id=p_organization_id and s.financial_entry_id=p_entry_id and s.settlement_status<>'reversed') or exists(select 1 from public.financial_installments i where i.organization_id=p_organization_id and i.financial_entry_id=p_entry_id and i.settled_amount>0)) then
  return jsonb_build_object('success',false,'error','Há outras baixas válidas nesta conta. Não é possível cancelar todo o lançamento sem regularizá-las.');
 end if;
 update public.financial_entries set source_details=coalesce(source_details,'{}'::jsonb) || jsonb_build_object('reported_receipts',v_keep,'cancelled_receipt_installments',coalesce(v_entry.source_details->'cancelled_receipt_installments','[]'::jsonb) || jsonb_path_query_array(v_cancelled,'$[*].installment_number')),updated_by=v_user,updated_at=now() where organization_id=p_organization_id and id=p_entry_id;
 if v_void then
  update public.financial_entries set approval_status='cancelled',cancelled_at=now(),updated_by=v_user,updated_at=now(),source_details=source_details||jsonb_build_object('financial_cancellation_kind','void','reported_receipts','[]'::jsonb) where organization_id=p_organization_id and id=p_entry_id;
 end if;
 insert into public.financial_events(organization_id,financial_entry_id,event_type,event_data,created_by)
 values(p_organization_id,p_entry_id,'reported_receipt_cancelled',jsonb_build_object('reason',btrim(p_reason),'amount',v_amount,'original_reports',v_cancelled,'cancellation_kind',case when v_void then 'void' else 'reversal' end),v_user);
 delete from private.financial_cancellation_attempts where organization_id=p_organization_id and user_id=v_user;
 return jsonb_build_object('success',true,'amount',v_amount,'entry_cancelled',v_void);
end;$function$;

CREATE OR REPLACE FUNCTION public.cancel_financial_settlement_v1(p_organization_id uuid, p_settlement_id uuid, p_reason text, p_password text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_user uuid:=auth.uid();
 v_hash text;
 v_attempt private.financial_cancellation_attempts%rowtype;
 v_entry uuid;
 v_result jsonb;
 v_void boolean := lower(btrim(p_reason)) not in ('estorno','estorno ou devolução do pagamento');
begin
 if v_user is null or not private.can_access_finance(p_organization_id,'finance.settlements.reverse') then
  raise exception 'Sem permissão para cancelar baixas.' using errcode='42501';
 end if;
 select s.financial_entry_id into v_entry from public.financial_settlements s where s.organization_id=p_organization_id and s.id=p_settlement_id;
 if not found or not private.can_view_financial_entry(p_organization_id,v_entry) then
  raise exception 'Baixa não encontrada ou sem acesso.' using errcode='42501';
 end if;
 if nullif(btrim(coalesce(p_reason,'')),'') is null or char_length(p_reason)>1000 then
  raise exception 'Informe o motivo do cancelamento (até 1000 caracteres).' using errcode='22023';
 end if;
 select password_hash into v_hash from private.financial_cancellation_passwords where organization_id=p_organization_id for share;
 if not found then return jsonb_build_object('success',false,'error','Configure a senha de cancelamento no Financeiro antes de continuar.');end if;
 insert into private.financial_cancellation_attempts(organization_id,user_id) values(p_organization_id,v_user) on conflict do nothing;
 select * into v_attempt from private.financial_cancellation_attempts where organization_id=p_organization_id and user_id=v_user for update;
 if v_attempt.window_started_at<=now()-interval '15 minutes' then
  update private.financial_cancellation_attempts set failures=0,window_started_at=now() where organization_id=p_organization_id and user_id=v_user;
  v_attempt.failures:=0;
 end if;
 if v_attempt.failures>=5 then return jsonb_build_object('success',false,'error','Limite de tentativas atingido. Aguarde 15 minutos.');end if;
 if p_password is null or octet_length(p_password)>72 or extensions.crypt(p_password,v_hash) is distinct from v_hash then
  update private.financial_cancellation_attempts set failures=failures+1 where organization_id=p_organization_id and user_id=v_user;
  -- Return a failure, rather than raising, so the attempt counter commits.
  return jsonb_build_object('success',false,'error','Senha de cancelamento incorreta.');
 end if;
 if v_void then
  perform 1 from public.financial_entries where organization_id=p_organization_id and id=v_entry for update;
  if exists(select 1 from public.financial_settlements s where s.organization_id=p_organization_id and s.financial_entry_id=v_entry and s.id<>p_settlement_id and s.settlement_status<>'reversed') then
   return jsonb_build_object('success',false,'error','Há outras baixas válidas nesta conta. Não é possível cancelar todo o lançamento sem regularizá-las.');
  end if;
 end if;
 v_result:=public.reverse_financial_settlement(p_organization_id,p_settlement_id,p_reason);
 if v_void then
  if exists(select 1 from public.financial_installments i where i.organization_id=p_organization_id and i.financial_entry_id=v_entry and i.settled_amount>0) then raise exception 'Há valores baixados que não podem ser cancelados automaticamente.'; end if;
  update public.financial_entries set approval_status='cancelled',cancelled_at=now(),updated_by=v_user,updated_at=now(),source_details=coalesce(source_details,'{}'::jsonb)||jsonb_build_object('financial_cancellation_kind','void','reported_receipts','[]'::jsonb) where organization_id=p_organization_id and id=v_entry;
  insert into public.financial_events(organization_id,financial_entry_id,event_type,event_data,created_by) values(p_organization_id,v_entry,'entry_cancelled',jsonb_build_object('reason',btrim(p_reason),'settlement_id',p_settlement_id,'cancellation_kind','void'),v_user);
 end if;
 delete from private.financial_cancellation_attempts where organization_id=p_organization_id and user_id=v_user;
 return v_result||jsonb_build_object('success',true,'entry_cancelled',v_void);
end;$function$;

CREATE OR REPLACE FUNCTION public.search_financial_entry_page_ids_v4(p_organization_id uuid, p_entry_type text, p_page integer DEFAULT 1, p_page_size integer DEFAULT 10, p_search text DEFAULT ''::text, p_approval_status text DEFAULT 'all'::text, p_name text DEFAULT ''::text, p_document text DEFAULT ''::text, p_os text DEFAULT ''::text, p_date_from date DEFAULT NULL::date, p_date_to date DEFAULT NULL::date, p_operational_status text DEFAULT 'all'::text, p_sort text DEFAULT 'newest'::text, p_created_by uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, total_count bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with access_context as materialized (
    select
      (select auth.uid()) as user_id,
      case
        when p_entry_type = 'receivable'
          then private.can_access_finance(p_organization_id, 'finance.receivables.view')
        when p_entry_type = 'payable'
          then private.can_access_finance(p_organization_id, 'finance.payables.view')
        else false
      end as can_view
  ),
  search_values as materialized (
    select lower(trim(coalesce(p_search, ''))) as needle
  ),
  filtered as (
    select
      entry.id,
      entry.issue_date,
      entry.created_at
    from public.financial_entries entry
    cross join access_context access
    cross join search_values search
    where access.user_id is not null
      and access.can_view
      and entry.organization_id = p_organization_id
      and entry.entry_type = p_entry_type
      and coalesce(entry.source_details->>'financial_cancellation_kind','') <> 'void'
      and (p_created_by is null or entry.created_by = p_created_by)
      and (nullif(trim(coalesce(p_name,'')),'') is null or lower(coalesce(entry.counterpart_name_snapshot,'')) like '%' || lower(trim(p_name)) || '%')
      and (nullif(trim(coalesce(p_document,'')),'') is null or regexp_replace(coalesce(entry.counterpart_document_snapshot,''),'[^0-9]','','g') like '%' || regexp_replace(p_document,'[^0-9]','','g') || '%')
      and (nullif(trim(coalesce(p_os,'')),'') is null or (entry.origin_type='service_order'
        and (coalesce(entry.source_details->>'os_number','') ilike '%'||trim(p_os)||'%' or coalesce(entry.origin_reference,'') ilike '%'||trim(p_os)||'%')))
      and (p_date_from is null or case when p_entry_type='receivable'
        then entry.created_at >= (p_date_from::timestamp at time zone 'America/Maceio')
        else exists(select 1 from public.financial_installments i where i.financial_entry_id=entry.id and i.due_date >= p_date_from) end)
      and (p_date_to is null or case when p_entry_type='receivable'
        then entry.created_at < ((p_date_to+1)::timestamp at time zone 'America/Maceio')
        else exists(select 1 from public.financial_installments i where i.financial_entry_id=entry.id and i.due_date <= p_date_to) end)
      and (coalesce(p_operational_status,'all')='all' or entry.approval_status not in ('cancelled','reversed'))
      and (coalesce(p_operational_status,'all')='all'
        or (p_operational_status='settled'
          and not (entry.source_details->>'billing_model'='partner_warranty'
            and entry.source_details->>'receivable_status'='pending_details')
          and not exists(select 1 from public.financial_installments i where i.financial_entry_id=entry.id and i.settled_amount<i.original_amount))
        or (p_operational_status='pending' and (
          exists(select 1 from public.financial_installments i where i.financial_entry_id=entry.id and i.settled_amount<i.original_amount)
          or (entry.source_details->>'billing_model'='partner_warranty'
            and entry.source_details->>'receivable_status'='pending_details')))
      )
      and (
        coalesce(p_approval_status, 'all') = 'all'
        or entry.approval_status = p_approval_status
      )
      and (
        search.needle = ''
        or lower(coalesce(entry.description, '')) like '%' || search.needle || '%'
        or lower(coalesce(entry.counterpart_name_snapshot, '')) like '%' || search.needle || '%'
        or lower(coalesce(entry.counterpart_document_snapshot, '')) like '%' || search.needle || '%'
        or lower(coalesce(entry.origin_reference, '')) like '%' || search.needle || '%'
        or lower(coalesce(entry.source_details->>'os_number', '')) like '%' || search.needle || '%'
        or lower(coalesce(entry.source_details->>'inventory_item_name', '')) like '%' || search.needle || '%'
        or lower(coalesce(entry.source_details->>'inventory_item_sku', '')) like '%' || search.needle || '%'
        or lower(coalesce(entry.source_details->>'document_reference', '')) like '%' || search.needle || '%'
        or lower(coalesce(entry.source_details->>'purchase_reference', '')) like '%' || search.needle || '%'
        or lower(
          case
            when entry.origin_type = 'manual' then 'manual'
            when entry.origin_type = 'service_order'
              and nullif(trim(coalesce(entry.source_details->>'os_number', '')), '') is not null
              then 'os #' || (entry.source_details->>'os_number')
            when entry.origin_type = 'service_order' then 'ordem de serviço'
            when entry.origin_type = 'inventory_purchase' then 'compra de estoque'
            when entry.origin_type = 'recurring' then 'recorrência'
            else 'outra origem'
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
  order by
    case when p_sort = 'oldest' and p_entry_type <> 'receivable' then ranked.issue_date end asc nulls last,
    case when p_sort = 'oldest' then ranked.created_at end asc nulls last,
    case when p_sort <> 'oldest' and p_entry_type <> 'receivable' then ranked.issue_date end desc nulls last,
    case when p_sort <> 'oldest' then ranked.created_at end desc nulls last,
    ranked.id
  limit greatest(1, least(p_page_size, 100))
  offset ((greatest(1, p_page) - 1) * greatest(1, least(p_page_size, 100)));
$function$;

-- Repair previously cancelled, fully erroneous reports only when no valid payment remains.
update public.financial_entries e set approval_status='cancelled',cancelled_at=f.created_at,updated_by=f.created_by,updated_at=now(),source_details=coalesce(e.source_details,'{}'::jsonb)||jsonb_build_object('financial_cancellation_kind','void','reported_receipts','[]'::jsonb)
from public.financial_events f
where f.organization_id=e.organization_id and f.financial_entry_id=e.id and f.event_type='reported_receipt_cancelled'
 and lower(btrim(coalesce(f.event_data->>'reason',''))) not in ('','estorno','estorno ou devolução do pagamento')
 and (f.event_data->>'amount')::numeric=e.original_amount
 and e.approval_status='approved' and e.origin_type='service_order'
 and e.source_details->'reported_receipts'='[]'::jsonb
 and not exists(select 1 from public.financial_settlements s where s.organization_id=e.organization_id and s.financial_entry_id=e.id and s.settlement_status<>'reversed')
 and not exists(select 1 from public.financial_installments i where i.organization_id=e.organization_id and i.financial_entry_id=e.id and i.settled_amount>0);
notify pgrst,'reload schema';
