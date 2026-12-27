begin;
create function public.cancel_financial_reported_receipts_v1(p_organization_id uuid,p_entry_id uuid,p_reason text,p_password text)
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
 update public.financial_entries set source_details=jsonb_set(coalesce(source_details,'{}'::jsonb),'{reported_receipts}',v_keep,true),updated_by=v_user,updated_at=now() where organization_id=p_organization_id and id=p_entry_id;
 insert into public.financial_events(organization_id,financial_entry_id,event_type,event_data,created_by)
 values(p_organization_id,p_entry_id,'reported_receipt_cancelled',jsonb_build_object('reason',btrim(p_reason),'amount',v_amount,'original_reports',v_cancelled),v_user);
 delete from private.financial_cancellation_attempts where organization_id=p_organization_id and user_id=v_user;
 return jsonb_build_object('success',true,'amount',v_amount);
end;$$;
revoke all on function public.cancel_financial_reported_receipts_v1(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.cancel_financial_reported_receipts_v1(uuid,uuid,text,text) to authenticated;
-- Both types of cancellation retain their original record; the invoker view obeys
-- RLS on settlements, events and entries. It is read-only for authenticated users.
create view public.financial_cancellation_history with (security_invoker=true) as
select s.id,s.organization_id,s.financial_entry_id,s.entry_type,s.occurred_at,s.reversed_at,s.reversed_by,s.reversal_reason,s.gross_amount,
 s.payment_method_name_snapshot,s.financial_account_name_snapshot,s.settlement_status,'settlement'::text as cancellation_kind,
 e.description,e.counterpart_name_snapshot,e.origin_reference,e.source_details->>'os_number' as os_number,
 jsonb_build_object('id',e.id,'description',e.description,'origin_type',e.origin_type,'origin_reference',e.origin_reference,'source_details',jsonb_build_object('os_number',e.source_details->>'os_number'),'counterpart_name_snapshot',e.counterpart_name_snapshot) as entry
from public.financial_settlements s join public.financial_entries e on e.organization_id=s.organization_id and e.id=s.financial_entry_id
where s.settlement_status='reversed'
union all
select f.id,f.organization_id,f.financial_entry_id,e.entry_type,null::timestamptz,f.created_at,f.created_by,f.event_data->>'reason',(f.event_data->>'amount')::numeric,
 'Informado na OS'::text,null::text,'reversed'::text,'reported_receipt'::text,
 e.description,e.counterpart_name_snapshot,e.origin_reference,e.source_details->>'os_number',
 jsonb_build_object('id',e.id,'description',e.description,'origin_type',e.origin_type,'origin_reference',e.origin_reference,'source_details',jsonb_build_object('os_number',e.source_details->>'os_number'),'counterpart_name_snapshot',e.counterpart_name_snapshot)
from public.financial_events f join public.financial_entries e on e.organization_id=f.organization_id and e.id=f.financial_entry_id
where f.event_type='reported_receipt_cancelled';
revoke all on public.financial_cancellation_history from public,anon,authenticated;
grant select on public.financial_cancellation_history to authenticated;
notify pgrst,'reload schema';
commit;
