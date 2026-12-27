begin;
do $migration$
declare v_definition text; v_needle text := '  for v_payment in select value from jsonb_array_elements(v_reported_receipts) loop';
begin
 select pg_get_functiondef('public.complete_service_order_v2(uuid,numeric,text,numeric,jsonb)'::regprocedure) into v_definition;
 if strpos(v_definition,v_needle)=0 then raise exception 'Completion definition changed'; end if;
 if strpos(v_definition,'-- Timestamp único da conclusão e do recebimento informado')=0 then
   v_definition:=replace(v_definition,v_needle,$patch$  -- Timestamp único da conclusão e do recebimento informado
  select coalesce(jsonb_agg(r.value || jsonb_build_object('occurred_at',v_completed_at) order by r.ord),'[]'::jsonb)
    into v_reported_receipts from jsonb_array_elements(v_reported_receipts) with ordinality r(value,ord);
  for v_payment in select value from jsonb_array_elements(v_reported_receipts) loop$patch$);
   execute v_definition;
 end if;
end $migration$;
-- Atomic full settlement. The existing single-installment RPC owns authorization,
-- validation, financial movements, fee calculation and audit; no duplicated posting logic.
create or replace function public.register_financial_multi_settlement(
  p_organization_id uuid, p_entry_id uuid, p_parts jsonb
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_part jsonb;
  v_result jsonb;
  v_results jsonb := '[]'::jsonb;
  v_remaining numeric;
  v_entry_type text;
begin
  if auth.uid() is null then
    raise exception 'Usuário não autenticado.' using errcode='42501';
  end if;
  if jsonb_typeof(p_parts) is distinct from 'array' then
    raise exception 'Informe as formas de pagamento da quitação.' using errcode='22023';
  end if;
  if jsonb_array_length(p_parts) not between 1 and 200 then
    raise exception 'Quantidade inválida de pagamentos.' using errcode='22023';
  end if;
  select entry_type into v_entry_type from public.financial_entries
    where organization_id=p_organization_id and id=p_entry_id;
  if v_entry_type is distinct from 'receivable' then
    raise exception 'Conta a receber não encontrada ou sem acesso.' using errcode='42501';
  end if;
  -- Uma quitação com um único meio/conta/instante é uma única transação.
  -- Validar cada parcela antes de delegar ao RPC de quitação com rateio.
  if jsonb_array_length(p_parts)>1
     and (select count(distinct (p->>'payment_method_id',p->>'financial_account_id',(p->>'occurred_at')::timestamptz)) from jsonb_array_elements(p_parts) p)=1
     and not exists(select 1 from jsonb_array_elements(p_parts) p where
       p->>'payment_method_id' is null or p->>'financial_account_id' is null or p->>'occurred_at' is null
       or coalesce((p->>'principal_amount')::numeric,0)<=0
       or coalesce((p->>'interest_amount')::numeric,0)<0 or coalesce((p->>'penalty_amount')::numeric,0)<0
       or coalesce((p->>'other_additions')::numeric,0)<0 or coalesce((p->>'discount_amount')::numeric,0)<0)
  then
    if exists (
      with requested as (
        select (p->>'installment_id')::uuid id, sum(round((p->>'principal_amount')::numeric,2)) amount
        from jsonb_array_elements(p_parts) p group by 1
      ), outstanding as (
        select i.id,round(i.original_amount-i.settled_amount,2) amount from public.financial_installments i
        where i.organization_id=p_organization_id and i.financial_entry_id=p_entry_id and i.original_amount>i.settled_amount
      )
      select 1 from requested r full join outstanding o on o.id=r.id
      where r.amount is distinct from o.amount
    ) then raise exception 'O saldo mudou. Confira todas as parcelas.' using errcode='22023'; end if;
    select public.register_financial_bulk_settlement(
      p_organization_id,p_entry_id,
      sum(round((p->>'principal_amount')::numeric,2)),
      sum(round(coalesce((p->>'interest_amount')::numeric,0),2)),
      sum(round(coalesce((p->>'penalty_amount')::numeric,0),2)),
      sum(round(coalesce((p->>'other_additions')::numeric,0),2)),
      sum(round(coalesce((p->>'discount_amount')::numeric,0),2)),
      (p_parts->0->>'payment_method_id')::uuid,
      (p_parts->0->>'financial_account_id')::uuid,
      (p_parts->0->>'occurred_at')::timestamptz
    ) into v_result from jsonb_array_elements(p_parts) p;
    if (v_result->>'remaining')::numeric is distinct from 0 then
      raise exception 'O saldo mudou ou não foi totalmente distribuído.' using errcode='22023';
    end if;
    return jsonb_build_object('status','posted','remaining',0,'settlements',jsonb_build_array(v_result));
  end if;
  -- The first call locks the entry until this entire transaction finishes.
  -- Every subsequent call uses the same authorization and installment validation.
  for v_part in select value from jsonb_array_elements(p_parts) loop
    v_result := public.register_financial_settlement(
      p_organization_id,p_entry_id,(v_part->>'installment_id')::uuid,
      (v_part->>'principal_amount')::numeric,
      coalesce((v_part->>'interest_amount')::numeric,0),
      coalesce((v_part->>'penalty_amount')::numeric,0),
      coalesce((v_part->>'other_additions')::numeric,0),
      coalesce((v_part->>'discount_amount')::numeric,0),
      (v_part->>'payment_method_id')::uuid,
      (v_part->>'financial_account_id')::uuid,
      (v_part->>'occurred_at')::timestamptz
    );
    v_results := v_results || jsonb_build_array(v_result);
  end loop;
  select coalesce(sum(greatest(original_amount-settled_amount,0)),0) into v_remaining
    from public.financial_installments
    where organization_id=p_organization_id and financial_entry_id=p_entry_id;
  if v_remaining<>0 then
    raise exception 'O saldo mudou ou não foi totalmente distribuído. Confira todas as parcelas.' using errcode='22023';
  end if;
  return jsonb_build_object('status','posted','remaining',v_remaining,'settlements',v_results);
end;
$$;
revoke all on function public.register_financial_multi_settlement(uuid,uuid,jsonb) from public,anon;
grant execute on function public.register_financial_multi_settlement(uuid,uuid,jsonb) to authenticated;
commit;
