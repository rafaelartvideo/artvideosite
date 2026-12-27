-- Cancel an unpaid title without inventing a settlement or cash reversal.
create or replace function public.cancel_unpaid_financial_entry_v1(p_organization_id uuid,p_entry_id uuid,p_reason text,p_password text)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare
 v_user uuid:=auth.uid();
 v_hash text;
 v_attempt private.financial_cancellation_attempts%rowtype;
 v_entry public.financial_entries%rowtype;
begin
 if v_user is null or not private.can_access_finance(p_organization_id,'finance.settlements.reverse') or not private.can_view_financial_entry(p_organization_id,p_entry_id) then
  raise exception 'Sem permissão para cancelar lançamentos.' using errcode='42501';
 end if;
 if nullif(btrim(coalesce(p_reason,'')),'') is null or char_length(p_reason)>1000 then raise exception 'Informe o motivo do cancelamento.' using errcode='22023'; end if;
 if lower(btrim(p_reason)) in ('estorno','estorno ou devolução do pagamento') then return jsonb_build_object('success',false,'error','Não existe pagamento para estornar. Selecione um motivo de cancelamento.'); end if;
 select * into v_entry from public.financial_entries where organization_id=p_organization_id and id=p_entry_id for update;
 if not found or v_entry.approval_status not in ('draft','pending','approved') then return jsonb_build_object('success',false,'error','Lançamento não está disponível para cancelamento.'); end if;
 perform 1 from public.financial_installments where organization_id=p_organization_id and financial_entry_id=p_entry_id order by id for update;
 if exists(select 1 from public.financial_settlements s where s.organization_id=p_organization_id and s.financial_entry_id=p_entry_id and s.settlement_status<>'reversed')
 or exists(select 1 from public.financial_installments i where i.organization_id=p_organization_id and i.financial_entry_id=p_entry_id and i.settled_amount>0)
 then return jsonb_build_object('success',false,'error','Há baixas válidas. Utilize o cancelamento da baixa.'); end if;
 if jsonb_array_length(case when jsonb_typeof(v_entry.source_details->'reported_receipts')='array' then v_entry.source_details->'reported_receipts' else '[]'::jsonb end)>0 then
  return jsonb_build_object('success',false,'error','Há recebimento informado. Utilize o cancelamento do recebimento.'); end if;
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

 update public.financial_entries set approval_status='cancelled',cancelled_at=now(),updated_by=v_user,updated_at=now(),source_details=coalesce(source_details,'{}'::jsonb)||jsonb_build_object('financial_cancellation_kind','void','reported_receipts','[]'::jsonb) where organization_id=p_organization_id and id=p_entry_id;
 insert into public.financial_events(organization_id,financial_entry_id,event_type,event_data,created_by) values(p_organization_id,p_entry_id,'unpaid_entry_cancelled',jsonb_build_object('reason',btrim(p_reason),'amount',v_entry.original_amount,'cancellation_kind','void'),v_user);
 delete from private.financial_cancellation_attempts where organization_id=p_organization_id and user_id=v_user;
 return jsonb_build_object('success',true,'entry_cancelled',true,'amount',v_entry.original_amount);
end;$function$;
revoke all on function public.cancel_unpaid_financial_entry_v1(uuid,uuid,text,text) from public,anon;
grant execute on function public.cancel_unpaid_financial_entry_v1(uuid,uuid,text,text) to authenticated;
create or replace view public.financial_cancellation_history with (security_invoker=true) as
SELECT s.id,
    s.organization_id,
    s.financial_entry_id,
    s.entry_type,
    s.occurred_at,
    s.reversed_at,
    s.reversed_by,
    s.reversal_reason,
    s.gross_amount,
    s.payment_method_name_snapshot,
    s.financial_account_name_snapshot,
    s.settlement_status,
    'settlement'::text AS cancellation_kind,
    e.description,
    e.counterpart_name_snapshot,
    e.origin_reference,
    e.source_details ->> 'os_number'::text AS os_number,
    jsonb_build_object('id', e.id, 'description', e.description, 'origin_type', e.origin_type, 'origin_reference', e.origin_reference, 'source_details', jsonb_build_object('os_number', e.source_details ->> 'os_number'::text), 'counterpart_name_snapshot', e.counterpart_name_snapshot) AS entry
   FROM financial_settlements s
     JOIN financial_entries e ON e.organization_id = s.organization_id AND e.id = s.financial_entry_id
  WHERE s.settlement_status = 'reversed'::text
UNION ALL
 SELECT f.id,
    f.organization_id,
    f.financial_entry_id,
    e.entry_type,
    NULL::timestamp with time zone AS occurred_at,
    f.created_at AS reversed_at,
    f.created_by AS reversed_by,
    f.event_data ->> 'reason'::text AS reversal_reason,
    (f.event_data ->> 'amount'::text)::numeric AS gross_amount,
    'Informado na OS'::text AS payment_method_name_snapshot,
    NULL::text AS financial_account_name_snapshot,
    'reversed'::text AS settlement_status,
    'reported_receipt'::text AS cancellation_kind,
    e.description,
    e.counterpart_name_snapshot,
    e.origin_reference,
    e.source_details ->> 'os_number'::text AS os_number,
    jsonb_build_object('id', e.id, 'description', e.description, 'origin_type', e.origin_type, 'origin_reference', e.origin_reference, 'source_details', jsonb_build_object('os_number', e.source_details ->> 'os_number'::text), 'counterpart_name_snapshot', e.counterpart_name_snapshot) AS entry
   FROM financial_events f
     JOIN financial_entries e ON e.organization_id = f.organization_id AND e.id = f.financial_entry_id
  WHERE f.event_type = 'reported_receipt_cancelled'::text
union all
select f.id,f.organization_id,f.financial_entry_id,e.entry_type,null::timestamptz,f.created_at,f.created_by,f.event_data->>'reason',(f.event_data->>'amount')::numeric,null::text,null::text,'reversed'::text,'unpaid_entry'::text,e.description,e.counterpart_name_snapshot,e.origin_reference,e.source_details->>'os_number',jsonb_build_object('id',e.id,'description',e.description,'origin_type',e.origin_type,'origin_reference',e.origin_reference,'source_details',jsonb_build_object('os_number',e.source_details->>'os_number'),'counterpart_name_snapshot',e.counterpart_name_snapshot)
from public.financial_events f join public.financial_entries e on e.organization_id=f.organization_id and e.id=f.financial_entry_id where f.event_type='unpaid_entry_cancelled';
notify pgrst,'reload schema';
