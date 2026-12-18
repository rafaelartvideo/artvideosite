-- The cancelled receipt must not be used as a payment default; preserve the original plan for audit.
create or replace function public.cancel_financial_reported_receipts_v1(p_organization_id uuid,p_entry_id uuid,p_reason text,p_password text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_user uuid:=auth.uid();
 v_hash text;
 v_attempt private.financial_cancellation_attempts%rowtype;
 v_entry public.financial_entries%rowtype;
 v_reports jsonb;
 v_keep jsonb;
 v_cancelled jsonb;
 v_amount numeric;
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
 update public.financial_entries set source_details=coalesce(source_details,'{}'::jsonb) || jsonb_build_object('reported_receipts',v_keep,'cancelled_receipt_installments',coalesce(v_entry.source_details->'cancelled_receipt_installments','[]'::jsonb) || jsonb_path_query_array(v_cancelled,'$[*].installment_number')),updated_by=v_user,updated_at=now() where organization_id=p_organization_id and id=p_entry_id;
 insert into public.financial_events(organization_id,financial_entry_id,event_type,event_data,created_by)
 values(p_organization_id,p_entry_id,'reported_receipt_cancelled',jsonb_build_object('reason',btrim(p_reason),'amount',v_amount,'original_reports',v_cancelled),v_user);
 delete from private.financial_cancellation_attempts where organization_id=p_organization_id and user_id=v_user;
 return jsonb_build_object('success',true,'amount',v_amount);
end;$$;

-- Restore marker for already cancelled receipts, using only the recorded cancellation events.
with cancelled as (
 select f.organization_id,f.financial_entry_id,jsonb_agg(r.value->'installment_number') as numbers
 from public.financial_events f
 cross join lateral jsonb_array_elements(f.event_data->'original_reports') as r(value)
 where f.event_type='reported_receipt_cancelled'
 group by f.organization_id,f.financial_entry_id
)
update public.financial_entries e
set source_details=coalesce(e.source_details,'{}'::jsonb) || jsonb_build_object('cancelled_receipt_installments',c.numbers)
from cancelled c
where e.organization_id=c.organization_id and e.id=c.financial_entry_id and e.entry_type='receivable' and e.origin_type='service_order';
notify pgrst,'reload schema';
