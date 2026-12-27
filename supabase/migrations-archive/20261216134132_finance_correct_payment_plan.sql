-- Correct only the unposted portion of a title. No cash movement or new title.
create or replace function public.correct_financial_payment_plan_v1(p_organization_id uuid,p_entry_id uuid,p_expected_updated_at timestamptz,p_locked_count integer,p_rows jsonb,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare
 v_user uuid:=auth.uid(); v_entry public.financial_entries%rowtype; v_locked integer; v_count integer; v_n integer;
 v_row jsonb; v_amount numeric; v_total numeric:=0; v_locked_total numeric; v_method uuid; v_account uuid; v_due date; v_received boolean; v_occurred timestamptz;
 v_before jsonb; v_preferences jsonb; v_reports jsonb; v_plan jsonb; v_old_source jsonb;
begin
 if v_user is null or not private.can_view_financial_entry(p_organization_id,p_entry_id) then raise exception 'Sem permissão para acessar o lançamento.' using errcode='42501'; end if;
 select * into v_entry from public.financial_entries where organization_id=p_organization_id and id=p_entry_id for update;
 if not found then raise exception 'Lançamento não encontrado.'; end if;
 if not private.can_access_finance(p_organization_id,case when v_entry.entry_type='receivable' then 'finance.receivables.edit' else 'finance.payables.edit' end) or not private.can_access_finance(p_organization_id,'finance.settlements.create') then raise exception 'Sem permissão para corrigir pagamento.' using errcode='42501'; end if;
 if v_entry.approval_status not in ('pending','approved') or v_entry.original_amount<=0 then raise exception 'Lançamento indisponível para correção.'; end if;
 if v_entry.updated_at is distinct from p_expected_updated_at then raise exception 'O lançamento foi alterado. Atualize antes de corrigir.'; end if;
 if nullif(btrim(coalesce(p_reason,'')),'') is null or char_length(p_reason)>1000 then raise exception 'Informe o motivo da correção.'; end if;
 if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Informe as novas parcelas.'; end if;
 perform 1 from public.financial_installments where organization_id=p_organization_id and financial_entry_id=p_entry_id order by installment_number for update;
 select coalesce(max(i.installment_number),0) into v_locked from public.financial_installments i where i.organization_id=p_organization_id and i.financial_entry_id=p_entry_id and (i.settled_amount>0 or exists(select 1 from public.financial_settlements s where s.organization_id=i.organization_id and s.financial_installment_id=i.id) or exists(select 1 from public.financial_settlement_allocations s where s.organization_id=i.organization_id and s.financial_installment_id=i.id) or exists(select 1 from public.financial_collection_logs c where c.organization_id=i.organization_id and c.financial_installment_id=i.id));
 if v_locked is distinct from p_locked_count then raise exception 'Há histórico de baixa ou cobrança nas parcelas. Atualize os dados antes de corrigir.'; end if;
 select coalesce(sum(original_amount),0) into v_locked_total from public.financial_installments where organization_id=p_organization_id and financial_entry_id=p_entry_id and installment_number<=v_locked;
 v_count:=jsonb_array_length(p_rows)+v_locked;
 if jsonb_array_length(p_rows)<1 or v_count>60 or v_locked_total>=v_entry.original_amount then raise exception 'Não há parcelas disponíveis para correção.'; end if;
 select coalesce(jsonb_agg(to_jsonb(i) order by i.installment_number),'[]'::jsonb) into v_before from public.financial_installments i where i.organization_id=p_organization_id and i.financial_entry_id=p_entry_id;
 v_old_source:=v_entry.source_details;
 select coalesce(jsonb_agg(x),'[]'::jsonb) into v_preferences from jsonb_array_elements(case when jsonb_typeof(v_old_source->'payment_preferences')='array' then v_old_source->'payment_preferences' else '[]'::jsonb end) x where (x->>'installment_number') ~ '^[0-9]{1,2}$' and (x->>'installment_number')::integer<=v_locked;
 select coalesce(jsonb_agg(x),'[]'::jsonb) into v_reports from jsonb_array_elements(case when jsonb_typeof(v_old_source->'reported_receipts')='array' then v_old_source->'reported_receipts' else '[]'::jsonb end) x where (x->>'installment_number') ~ '^[0-9]{1,2}$' and (x->>'installment_number')::integer<=v_locked;
 delete from public.financial_installments where organization_id=p_organization_id and financial_entry_id=p_entry_id and installment_number>v_locked;
 update public.financial_installments set total_installments=v_count where organization_id=p_organization_id and financial_entry_id=p_entry_id;
 v_n:=v_locked;
 for v_row in select value from jsonb_array_elements(p_rows) loop
  v_n:=v_n+1;
  v_amount:=(v_row->>'amount')::numeric;
  v_due:=(v_row->>'due_date')::date;
  v_method:=nullif(v_row->>'payment_method_id','')::uuid;
  v_account:=nullif(v_row->>'financial_account_id','')::uuid;
  v_received:=coalesce((v_row->>'received')::boolean,false);
  v_occurred:=nullif(v_row->>'occurred_at','')::timestamptz;
  if v_amount is null or v_amount<=0 or v_amount<>round(v_amount,2) or v_due is null or not exists(select 1 from public.financial_payment_methods m where m.organization_id=p_organization_id and m.id=v_method and m.is_active) then raise exception 'Informe valor, vencimento e forma de pagamento válidos.'; end if;
  if v_account is not null and not exists(select 1 from public.financial_accounts a where a.organization_id=p_organization_id and a.id=v_account and a.is_active) then raise exception 'Conta financeira inválida.'; end if;
  if v_received and (v_entry.entry_type<>'receivable' or v_entry.origin_type<>'service_order' or v_occurred is null or v_occurred>now() or v_account is null) then raise exception 'Confira a data e a conta do recebimento informado.'; end if;
  v_total:=v_total+v_amount;
  insert into public.financial_installments(organization_id,financial_entry_id,installment_number,total_installments,due_date,original_amount) values(p_organization_id,p_entry_id,v_n,v_count,v_due,v_amount);
  v_preferences:=v_preferences||jsonb_build_array(jsonb_build_object('installment_number',v_n,'payment_method_id',v_method,'financial_account_id',v_account));
  if v_received then v_reports:=v_reports||jsonb_build_array(jsonb_build_object('installment_number',v_n,'principal_amount',v_amount,'payment_method_id',v_method,'financial_account_id',v_account,'occurred_at',v_occurred)); end if;
 end loop;
 if v_total+v_locked_total<>v_entry.original_amount then raise exception 'A soma das parcelas deve manter o valor original.'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('payment_method_id',p->>'payment_method_id','amount',i.original_amount,'installment_number',i.installment_number)),'[]'::jsonb) into v_plan from jsonb_array_elements(v_preferences) p join public.financial_installments i on i.organization_id=p_organization_id and i.financial_entry_id=p_entry_id and i.installment_number=(p->>'installment_number')::integer;
 update public.financial_entries set updated_by=v_user,updated_at=now(),source_details=(source_details-'cancelled_receipt_installments')||jsonb_build_object('payment_preferences',v_preferences,'payment_plan',v_plan,'reported_receipts',v_reports) where organization_id=p_organization_id and id=p_entry_id;
 insert into public.financial_events(organization_id,financial_entry_id,event_type,event_data,created_by) values(p_organization_id,p_entry_id,'payment_plan_corrected',jsonb_build_object('reason',btrim(p_reason),'before_installments',v_before,'before_preferences',v_old_source->'payment_preferences','before_plan',v_old_source->'payment_plan','before_reports',v_old_source->'reported_receipts','before_cancelled_receipt_installments',v_old_source->'cancelled_receipt_installments','after_rows',p_rows,'preserved_count',v_locked,'old_count',jsonb_array_length(v_before),'new_count',v_count,'amount',v_entry.original_amount),v_user);
 return jsonb_build_object('success',true,'entry_id',p_entry_id,'count',v_count);
end;
$function$;
revoke all on function public.correct_financial_payment_plan_v1(uuid,uuid,timestamptz,integer,jsonb,text) from public,anon;
grant execute on function public.correct_financial_payment_plan_v1(uuid,uuid,timestamptz,integer,jsonb,text) to authenticated;
notify pgrst,'reload schema';
