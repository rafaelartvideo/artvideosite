begin;
alter table public.equipment_warranty_options add column price numeric(14,2);
alter table public.equipment_warranty_options add constraint equipment_warranty_options_paid_additional_only check(price is null or (price>0 and warranty_days>90 and not is_default));
alter table public.service_orders add column warranty_amount numeric(14,2) not null default 0 check(warranty_amount>=0);
alter table public.service_order_warranty_certificates add column warranty_amount numeric(14,2) not null default 0 check(warranty_amount>=0);
insert into public.permissions(key,label,description,module_name,sort_order)
values('orders.warranty.price.edit','Alterar valor da garantia','Permite alterar o valor da cobertura adicional durante a conclusão da OS.','Ordens de Serviço',1121)
on conflict(key) do update set label=excluded.label,description=excluded.description,module_name=excluded.module_name,sort_order=excluded.sort_order;
create or replace function private.guard_order_paid_warranty_amount() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='INSERT' then
   if new.warranty_amount<>0 then raise exception 'A garantia só pode ser contratada na conclusão da OS.' using errcode='42501'; end if;
 elsif new.warranty_amount is distinct from old.warranty_amount then
   if old.completed_at is not null or new.completed_at is null or current_setting('app.paid_warranty_completion',true) is distinct from new.id::text
      or auth.uid() is null or not private.has_effective_organization_permission(new.organization_id,'orders.complete') then
      raise exception 'Valor da garantia protegido pelo fluxo de conclusão.' using errcode='42501';
   end if;
 end if;
 return new;
end;
$$;
revoke all on function private.guard_order_paid_warranty_amount() from public;
create trigger guard_order_paid_warranty_amount before insert or update of warranty_amount on public.service_orders for each row execute function private.guard_order_paid_warranty_amount();

CREATE OR REPLACE FUNCTION public.save_equipment_warranty_options_v1(p_organization_id uuid, p_equipment_type_id uuid, p_options jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_option jsonb; v_count int; v_label text; v_days int; v_default boolean; v_order int := 0; v_labels text[] := '{}'; v_price numeric; 
begin
 if auth.uid() is null then raise exception 'Sessão inválida.' using errcode='42501'; end if;
 if not (private.has_effective_organization_permission(p_organization_id,'equipment.edit')
      or private.has_effective_organization_permission(p_organization_id,'equipment.create'))
 then raise exception 'Sem permissão para configurar a garantia.' using errcode='42501'; end if;
 if not exists(select 1 from public.equipment_types e where e.id=p_equipment_type_id and e.organization_id=p_organization_id)
 then raise exception 'Equipamento inválido.' using errcode='23503'; end if;
 if jsonb_typeof(p_options)<>'array' or jsonb_array_length(p_options)>10
 then raise exception 'Use até 10 opções de garantia.' using errcode='22023'; end if;
 v_count:=jsonb_array_length(p_options);
 if v_count>0 and (select count(*) from jsonb_array_elements(p_options) x where coalesce((x->>'is_default')::boolean,false))<>1
 then raise exception 'Defina uma única opção padrão.' using errcode='22023'; end if;
 -- Valida completamente antes da escrita; todo o catálogo é salvo em uma transação.
 for v_option in select value from jsonb_array_elements(p_options) loop
   v_label:=trim(coalesce(v_option->>'label',''));
   if length(v_label)<2 or length(v_label)>100 then raise exception 'Informe um nome válido para a garantia.' using errcode='22023'; end if;
   if lower(v_label)=any(v_labels) then raise exception 'Não repita nomes de garantia.' using errcode='23505'; end if;
   v_labels:=array_append(v_labels,lower(v_label));
   if (v_option->>'warranty_days') is null or (v_option->>'warranty_days') !~ '^[0-9]{1,4}$'
   then raise exception 'Prazo de garantia inválido.' using errcode='22023'; end if;
   v_days:=(v_option->>'warranty_days')::int;
   if v_days<1 or v_days>3650 then raise exception 'Prazo permitido: 1 a 3650 dias.' using errcode='22023'; end if;
   if v_option->>'price' is not null then
     if (v_option->>'price') !~ '^[0-9]{1,12}([.][0-9]{1,2})?
 end loop;
 delete from public.equipment_warranty_options where organization_id=p_organization_id and equipment_type_id=p_equipment_type_id;
 for v_option in select value from jsonb_array_elements(p_options) loop
   insert into public.equipment_warranty_options(organization_id,equipment_type_id,label,warranty_days,is_default,sort_order,price)
   values(p_organization_id,p_equipment_type_id,trim(v_option->>'label'),(v_option->>'warranty_days')::int,
     coalesce((v_option->>'is_default')::boolean,false),v_order,(v_option->>'price')::numeric);
   v_order:=v_order+1;
 end loop;
end $function$
 then raise exception 'Valor da garantia inválido.' using errcode='22023'; end if;
     v_price := (v_option->>'price')::numeric;
     if v_price<=0 or v_days<=90 or coalesce((v_option->>'is_default')::boolean,false) then
       raise exception 'A garantia padrão é sem preço. Só cobertura adicional pode ter valor positivo.' using errcode='22023';
     end if;
   end if;
 end loop;
 delete from public.equipment_warranty_options where organization_id=p_organization_id and equipment_type_id=p_equipment_type_id;
 for v_option in select value from jsonb_array_elements(p_options) loop
   insert into public.equipment_warranty_options(organization_id,equipment_type_id,label,warranty_days,is_default,sort_order)
   values(p_organization_id,p_equipment_type_id,trim(v_option->>'label'),(v_option->>'warranty_days')::int,
     coalesce((v_option->>'is_default')::boolean,false),v_order);
   v_order:=v_order+1;
 end loop;
end $function$;

CREATE OR REPLACE FUNCTION public.issue_service_order_warranty_v1(p_organization_id uuid, p_service_order_id uuid, p_warranty_option_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_os public.service_orders%rowtype;
  v_option public.equipment_warranty_options%rowtype;
  v_label text;
  v_days int;
  v_begin date;
  v_customer jsonb;
  v_customer_address public.customer_addresses%rowtype;
  v_brand text;
  v_model text;
  v_equipment text;
  v_service text;
  v_org text;
  v_record public.service_order_warranty_certificates%rowtype;
begin
 if auth.uid() is null or not private.has_effective_organization_permission(p_organization_id,'orders.complete')
 then raise exception 'Sem permissão para emitir certificado.' using errcode='42501'; end if;
 select * into v_record from public.service_order_warranty_certificates
 where organization_id=p_organization_id and service_order_id=p_service_order_id;
 if found then return to_jsonb(v_record); end if;
 select * into v_os from public.service_orders
 where id=p_service_order_id and organization_id=p_organization_id for update;
 if v_os.closure_outcome in ('rejected_quote_return','returned_unrepaired','disposal_confirmed') then
   raise exception 'Devolução sem reparo e descarte não geram certificado de garantia.' using errcode='23514';
 end if;
 if not found or v_os.completed_at is null or v_os.cancelled_at is not null
 then raise exception 'O certificado só pode ser emitido após concluir a OS.' using errcode='22023'; end if;
 if not exists (
    select 1 from public.service_types st
      where st.id=v_os.service_type_id and st.organization_id=p_organization_id
        and st.quote_workflow_enabled and st.generates_warranty
 ) then
   raise exception 'Este tipo de atendimento nao emite garantia. Ajuste a configuracao do tipo de atendimento.'
      using errcode='23514';
 end if;
 if p_warranty_option_id is not null then
   select * into v_option from public.equipment_warranty_options w
   where w.id=p_warranty_option_id and w.organization_id=p_organization_id
     and w.equipment_type_id=v_os.equipment_type_id;
   if not found then raise exception 'Garantia não corresponde ao equipamento desta OS.' using errcode='22023'; end if;
 else
   select * into v_option from public.equipment_warranty_options w
   where w.organization_id=p_organization_id and w.equipment_type_id=v_os.equipment_type_id
   order by w.is_default desc,w.sort_order asc limit 1;
 end if;
 if v_option.price is not null and (v_os.warranty_amount<=0 or current_setting('app.paid_warranty_completion',true) is distinct from v_os.id::text) then
   raise exception 'Garantia adicional paga deve ser contratada na conclusão da OS.' using errcode='22023';
 end if;
 if v_os.warranty_amount>0 and v_option.price is null then
   raise exception 'Modalidade de garantia não corresponde à cobrança.' using errcode='22023';
 end if;
 v_days:=coalesce(v_option.warranty_days,90);
 v_label:=coalesce(v_option.label,'Garantia do serviço');
 v_begin:=(v_os.completed_at at time zone 'America/Sao_Paulo')::date;
 select to_jsonb(c) into v_customer from public.customers c
   where c.id=v_os.customer_id and c.organization_id=p_organization_id;
 select a.* into v_customer_address from public.customer_addresses a
   where a.customer_id=v_os.customer_id and a.organization_id=p_organization_id
   order by a.is_default desc, a.created_at desc limit 1;
 select name into v_brand from public.equipment_brands
   where id=v_os.equipment_brand_id and organization_id=p_organization_id;
 select name into v_model from public.equipment_models
   where id=v_os.equipment_model_id and organization_id=p_organization_id;
 select name into v_equipment from public.equipment_types
   where id=v_os.equipment_type_id and organization_id=p_organization_id;
 select name into v_service from public.general_services
   where id=v_os.general_service_id and organization_id=p_organization_id;
 select name into v_org from public.organizations where id=p_organization_id and status='active';
 if v_org is null then raise exception 'Empresa inválida.' using errcode='23503'; end if;
 insert into public.service_order_warranty_certificates (
  organization_id,service_order_id,equipment_type_id,warranty_option_label,warranty_days,starts_at,expires_at,issued_by,warranty_amount,snapshot
 ) values (
  p_organization_id,p_service_order_id,v_os.equipment_type_id,v_label,v_days,v_begin,v_begin+v_days,auth.uid(),v_os.warranty_amount,
  jsonb_build_object(
    'organization_name',v_org,'os_number',v_os.os_number,
    'customer_name',coalesce(v_customer->>'trade_name',v_customer->>'full_name','Cliente'),
    'customer_document',coalesce(nullif(v_customer->>'cnpj',''),v_customer->>'document'),
    'customer_phone',coalesce(nullif(v_customer->>'whatsapp',''),v_customer->>'phone'),
    'customer_city',coalesce(nullif(btrim(v_os.service_city),''),nullif(btrim(v_customer_address.city),'')),
    'customer_state',coalesce(nullif(btrim(v_os.service_state),''),nullif(btrim(v_customer_address.state),'')),
    'equipment_name',coalesce(v_equipment,'Equipamento'),'equipment_brand',coalesce(v_brand,''),
    'equipment_model',coalesce(v_model,v_os.model,''),'serial_number',v_os.serial_number,
    'accessories',v_os.accessories,'solution',coalesce(nullif(trim(v_os.solution),''),nullif(v_service,''),'Serviço descrito na Ordem de Serviço')
  )
 ) on conflict (organization_id,service_order_id) do nothing
 returning * into v_record;
 if v_record.id is null then
   select * into v_record from public.service_order_warranty_certificates
   where organization_id=p_organization_id and service_order_id=p_service_order_id;
 end if;
 return to_jsonb(v_record);
end $function$;

CREATE OR REPLACE FUNCTION public.prevent_direct_service_order_resolution()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  changed_outside_workflow boolean;
begin

  if private.is_authorized_unrepaired_return_transition(old,new) then return new; end if;

  -- Fechamento por devolução: não representa serviço solucionado.
  if current_setting('app.return_rejected_quote',true)='true' then
    if old.completed_at is not null or old.cancelled_at is not null or old.is_solved
       or new.completed_at is null or new.cancelled_at is not null
       or new.is_solved is distinct from false
       or new.closure_outcome is distinct from 'rejected_quote_return'
       or (to_jsonb(new)-'status_id'-'completed_at'-'completed_by'-'closure_outcome'-'updated_at')
          is distinct from
          (to_jsonb(old)-'status_id'-'completed_at'-'completed_by'-'closure_outcome'-'updated_at') then
      raise exception 'Transição de devolução inválida.' using errcode='42501';
    end if;
    return new;
  end if;
  if old.completed_at is not null and old.closure_outcome='rejected_quote_return' then
    raise exception 'OS devolvida e concluída; não pode ser alterada diretamente.' using errcode='42501';
  end if;
  if current_setting('app.resolve_service_order',true)='true' then
    if old.cancelled_at is not null then
      raise exception 'Uma OS cancelada não pode ser resolvida.' using errcode='42501';
    end if;
    if old.cannot_be_solved=true and new.is_solved=true then
      raise exception 'Esta OS está marcada como não solucionável e não pode ser concluída como solucionada.' using errcode='42501';
    end if;
    return new;
  end if;

  if current_setting('app.cancel_service_order',true)='true' then
    return new;
  end if;

  if current_setting('app.update_order_commercial_totals',true)='true' then
    if old.completed_at is not null then
      raise exception 'Uma OS concluída não pode ter os valores comerciais alterados.' using errcode='42501';
    end if;
    if old.cancelled_at is not null then
      raise exception 'Uma OS cancelada não pode ter os valores comerciais alterados.' using errcode='42501';
    end if;
    if (
      to_jsonb(new)
        -'service_price'-'parts_total'-'subtotal'-'discount_type'-'discount_percentage'
        -'discount_amount'-'final_total'-'commercial_pricing_enabled'-'updated_at'
    ) is distinct from (
      to_jsonb(old)
        -'service_price'-'parts_total'-'subtotal'-'discount_type'-'discount_percentage'
        -'discount_amount'-'final_total'-'commercial_pricing_enabled'-'updated_at'
    ) then
      raise exception 'A atualização comercial só pode alterar os totais da OS.' using errcode='42501';
    end if;
    return new;
  end if;

  if current_setting('app.complete_service_order',true)='true' then
    if old.cancelled_at is not null then
      raise exception 'Uma OS cancelada não pode ser concluída.' using errcode='42501';
    end if;
    if old.is_solved is not true then
      raise exception 'Resolva a OS antes de concluir.' using errcode='42501';
    end if;
    if old.completed_at is not null then
      raise exception 'Esta OS já foi concluída.' using errcode='42501';
    end if;
    if (
      to_jsonb(new)
        -'status_id'-'completed_at'-'completed_by'-'service_price'-'parts_total'-'warranty_amount'
        -'subtotal'-'discount_type'-'discount_percentage'-'discount_amount'-'final_total'
        -'commercial_pricing_enabled'-'updated_at'
    ) is distinct from (
      to_jsonb(old)
        -'status_id'-'completed_at'-'completed_by'-'service_price'-'parts_total'-'warranty_amount'
        -'subtotal'-'discount_type'-'discount_percentage'-'discount_amount'-'final_total'
        -'commercial_pricing_enabled'-'updated_at'
    ) then
      raise exception 'A conclusão só pode alterar os campos financeiros da OS.' using errcode='42501';
    end if;
    return new;
  end if;

  if old.cancelled_at is not null then
    if (to_jsonb(new)-'status_id') is distinct from (to_jsonb(old)-'status_id') then
      raise exception 'Esta OS está cancelada e não pode mais ser alterada.' using errcode='42501';
    end if;
    return new;
  end if;

  changed_outside_workflow :=
    (to_jsonb(new)-'status_id'-'situation_id'-'customer_equipment_id')
    is distinct from
    (to_jsonb(old)-'status_id'-'situation_id'-'customer_equipment_id');

  if old.is_solved=true then
    if changed_outside_workflow then
      raise exception 'Esta OS está solucionada e somente situação, cancelamento ou a conclusão financeira podem ser alterados.' using errcode='42501';
    end if;
    return new;
  end if;

  if old.cannot_be_solved=true then
    if (
      to_jsonb(new)-'status_id'-'situation_id'-'cannot_be_solved'-'cannot_be_solved_reason'-'customer_equipment_id'
    ) is distinct from (
      to_jsonb(old)-'status_id'-'situation_id'-'cannot_be_solved'-'cannot_be_solved_reason'-'customer_equipment_id'
    ) then
      raise exception 'Esta OS não pode ser solucionada e somente situação ou o resultado explícito podem ser alterados.' using errcode='42501';
    end if;
  end if;

  if new.cannot_be_solved=true and nullif(trim(new.cannot_be_solved_reason),'') is null then
    raise exception 'Informe a justificativa para esta OS não solucionável.' using errcode='23514';
  end if;
  if new.cannot_be_solved is not true and new.cannot_be_solved_reason is not null then
    raise exception 'A justificativa deve ser removida ao retirar o estado não solucionável.' using errcode='23514';
  end if;
  if new.is_solved=true and new.cannot_be_solved=true then
    raise exception 'Uma OS solucionada não pode ser marcada como não solucionável.' using errcode='23514';
  end if;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.complete_service_order_v2(p_service_order_id uuid, p_service_price numeric, p_discount_type text, p_discount_value numeric, p_finance_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_order public.service_orders%rowtype;
  v_service public.general_services%rowtype;
  v_customer public.customers%rowtype;
  v_commercial_mode boolean := false;
  v_commercial_parts_total numeric(14,2) := 0;
  v_resolution_parts_total numeric(14,2) := 0;
  v_user_id uuid := auth.uid();
  v_service_price numeric(14,2);
  v_parts_total numeric(14,2);
  v_subtotal numeric(14,2);
  v_discount_type text;
  v_discount_value numeric(14,2);
  v_discount_percentage numeric(5,2);
  v_discount_amount numeric(14,2);
  v_final_total numeric(14,2);
  v_completed_at timestamptz := now();
  v_installments jsonb := coalesce(p_finance_payload->'installments','[]'::jsonb);
  v_payments jsonb := coalesce(p_finance_payload->'payments','[]'::jsonb);
  v_reported_receipts jsonb := coalesce(p_finance_payload->'reported_receipts',p_finance_payload->'payments','[]'::jsonb);
  v_preferences jsonb := coalesce(p_finance_payload->'payment_preferences','[]'::jsonb);
  v_payment_plan jsonb := coalesce(p_finance_payload->'payment_plan','[]'::jsonb);
  v_entry_id uuid;
  v_payment jsonb;
  v_installment public.financial_installments%rowtype;
  v_method public.financial_payment_methods%rowtype;
  v_account public.financial_accounts%rowtype;
  v_installment_number integer;
  v_principal numeric(14,2);
  v_paid_total numeric(14,2) := 0;
  v_fee numeric(14,2);
  v_net numeric(14,2);
  v_expected timestamptz;
  v_occurred timestamptz;
  v_settlement_status text;
  v_settlement_id uuid;
  v_settlement_ids jsonb := '[]'::jsonb;
  v_customer_name text;
  v_customer_document text;
  v_charge_customer boolean := true;
  v_partner_receivable jsonb;
  v_partner_amount numeric(14,2);
  v_partner_id uuid;
  v_partner_due_date date;
  v_partner_name text;
  v_partner_document text;
  v_type_title text;
  v_warranty public.equipment_warranty_options%rowtype;
  v_warranty_amount numeric(14,2) := 0;
  v_warranty_payload jsonb := p_finance_payload->'warranty';
  v_warranty_requested numeric;
begin
  if v_user_id is null then
    raise exception 'Usuário não autenticado.' using errcode='42501';
  end if;

  select * into v_order
  from public.service_orders
  where id=p_service_order_id
  for update;

  if not found then raise exception 'OS não encontrada.' using errcode='P0002'; end if;
  if not private.has_effective_organization_permission(v_order.organization_id,'orders.complete') then
    raise exception 'Você não possui permissão para concluir esta OS.' using errcode='42501';
  end if;
  if not coalesce(v_order.is_solved,false) then
    raise exception 'Resolva a OS antes de concluir.' using errcode='22023';
  end if;
  if v_order.completed_at is not null then
    raise exception 'Esta OS já foi concluída.' using errcode='22023';
  end if;
  if v_order.return_root_id is not null and coalesce(v_order.return_classification,'analysis')='analysis' then
    raise exception 'Classifique a garantia do retorno antes de concluir.' using errcode='23514';
  end if;
  if v_order.return_root_id is not null
      and v_order.return_classification in ('unrelated','not_covered')
      and not exists (select 1 from public.service_order_quote_proposals q
        where q.service_order_id=v_order.id and q.organization_id=v_order.organization_id
          and q.status='approved' and q.approved_at is not null) then
    raise exception 'O orcamento da nova peca precisa ser aprovado antes de concluir o retorno.' using errcode='23514';
  end if;
  v_commercial_mode:=coalesce(v_order.commercial_pricing_enabled,false);
  select coalesce(st.charge_customer,true),st.title
    into v_charge_customer,v_type_title
    from public.service_types st
    where st.id=v_order.service_type_id and st.organization_id=v_order.organization_id;
  v_charge_customer:=coalesce(v_charge_customer,true);
  if not v_charge_customer and v_order.return_root_id is not null
     and v_order.return_classification in ('unrelated','not_covered') then
    raise exception 'Retornos fora da garantia exigem um atendimento com cobrança.' using errcode='22023';
  end if;

  if v_warranty_payload is not null and v_warranty_payload <> 'null'::jsonb then
    if jsonb_typeof(v_warranty_payload)<>'object' or nullif(v_warranty_payload->>'option_id','') is null
       or (v_warranty_payload->>'amount') is null or (v_warranty_payload->>'amount') !~ '^[0-9]{1,12}([.][0-9]{1,2})?
      coalesce(round(sum(case when item.item_type in ('service','custom_service') then coalesce(item.subtotal,0) else 0 end),2),0),
      coalesce(round(sum(case when item.item_type='product' then coalesce(item.subtotal,0) else 0 end),2),0)
    into v_service_price,v_commercial_parts_total
    from public.service_order_items item
    where item.service_order_id=p_service_order_id
      and item.organization_id=v_order.organization_id;

    select coalesce(round(sum(coalesce(
      used.total_sale_price,
      used.quantity*inventory.sale_price,
      0
    )),2),0)
    into v_resolution_parts_total
    from public.service_order_used_items used
    left join public.inventory_items inventory
      on inventory.id=used.inventory_item_id
     and inventory.organization_id=v_order.organization_id
    where used.service_order_id=p_service_order_id
      and not exists (
        select 1
        from public.service_order_items item
        where item.service_order_id=p_service_order_id
          and item.organization_id=v_order.organization_id
          and item.item_type='product'
          and item.inventory_item_id=used.inventory_item_id
      );

    v_parts_total:=round(v_commercial_parts_total+v_resolution_parts_total,2);
  else
    if v_order.general_service_id is null and v_charge_customer then
      raise exception 'A OS não possui um serviço geral vinculado.' using errcode='22023';
    end if;

    select * into v_service
    from public.general_services
    where id=v_order.general_service_id
      and organization_id=v_order.organization_id;

    if not found and v_charge_customer then
      raise exception 'Serviço geral da OS não encontrado.' using errcode='P0002';
    end if;

    if not v_charge_customer then
      -- Valor de referência opcional; não pedir preço de serviço numa garantia.
      v_service_price:=coalesce(round(v_service.price,2),0);
    elsif coalesce(v_service.price_at_completion,false) then
      if p_service_price is null then
        raise exception 'Informe o valor do serviço antes de concluir a OS.' using errcode='22023';
      end if;
      v_service_price:=round(p_service_price,2);
      if v_service_price<0 then
        raise exception 'O valor do serviço não pode ser negativo.' using errcode='22023';
      end if;
    else
      if v_service.price is null then
        raise exception 'Cadastre o valor do serviço geral antes de concluir a OS.' using errcode='22023';
      end if;
      v_service_price:=round(v_service.price,2);
    end if;

    select coalesce(round(sum(coalesce(
      used.total_sale_price,
      used.quantity*inventory.sale_price,
      0
    )),2),0)
    into v_parts_total
    from public.service_order_used_items used
    left join public.inventory_items inventory on inventory.id=used.inventory_item_id
    where used.service_order_id=p_service_order_id;
  end if;

  v_subtotal:=round(v_service_price+v_parts_total,2);
  v_discount_type:=lower(coalesce(nullif(btrim(p_discount_type),''),'percentage'));
  v_discount_value:=round(coalesce(p_discount_value,0),2);

  if not v_charge_customer
     or (v_order.return_root_id is not null and v_order.return_classification in ('covered','courtesy')) then
    -- Cobertura integral: mantem os valores dos itens como referencia, sem cobrar o cliente.
    v_discount_type:='amount';
    v_discount_value:=v_subtotal;
    v_discount_amount:=v_subtotal;
    v_discount_percentage:=case when v_subtotal>0 then 100 else 0 end;
  else
  if v_discount_value<0 then
    raise exception 'O desconto não pode ser negativo.' using errcode='22023';
  end if;

  if v_discount_type='percentage' then
    if v_commercial_mode then
      if v_discount_value>100 then
        raise exception 'O desconto percentual não pode ser maior que 100%%.' using errcode='22023';
      end if;
      v_discount_percentage:=v_discount_value;
      v_discount_amount:=round(v_subtotal*v_discount_percentage/100,2);
    else
      if v_discount_value>coalesce(v_service.max_discount_percentage,0) then
        raise exception 'O desconto informado ultrapassa o máximo permitido de % por cento.',
          coalesce(v_service.max_discount_percentage,0) using errcode='22023';
      end if;
      v_discount_percentage:=v_discount_value;
      v_discount_amount:=round(v_service_price*v_discount_percentage/100,2);
    end if;
  elsif v_discount_type='amount' then
    if v_commercial_mode then
      if v_discount_value>v_subtotal then
        raise exception 'O desconto não pode ser maior que o subtotal da OS.' using errcode='22023';
      end if;
      v_discount_amount:=v_discount_value;
      v_discount_percentage:=case
        when v_subtotal>0 then round(v_discount_amount*100/v_subtotal,2)
        else 0
      end;
    else
      if v_discount_value>coalesce(v_service.max_discount_amount,0) then
        raise exception 'O desconto informado ultrapassa o máximo permitido de R$ %.',
          to_char(coalesce(v_service.max_discount_amount,0),'FM999999990D00') using errcode='22023';
      end if;
      v_discount_amount:=v_discount_value;
      v_discount_percentage:=case
        when v_service_price>0 then round(v_discount_amount*100/v_service_price,2)
        else 0
      end;
    end if;
  else
    raise exception 'Tipo de desconto inválido.' using errcode='22023';
  end if;

  if v_discount_amount>(case when v_commercial_mode then v_subtotal else v_service_price end) then
    raise exception 'O desconto não pode ser maior que a base de cálculo da OS.' using errcode='22023';
  end if;

  end if;
  v_subtotal:=round(v_subtotal+v_warranty_amount,2);
  v_final_total:=greatest(round(v_subtotal-v_discount_amount,2),0);
  if not v_charge_customer then
    -- Dados de cobrança do fabricante só serão definidos no Financeiro.
    if v_final_total<>0 then
      raise exception 'O atendimento sem cobrança deve ter valor zero ao cliente.' using errcode='22023';
    end if;
    if jsonb_array_length(coalesce(p_finance_payload->'payments','[]'::jsonb))>0
       or jsonb_array_length(coalesce(p_finance_payload->'reported_receipts','[]'::jsonb))>0 then
      raise exception 'Não informe recebimentos na conclusão de atendimento sem cobrança.' using errcode='22023';
    end if;
    if not exists(select 1 from public.organization_modules om
      where om.organization_id=v_order.organization_id and om.module_key='finance' and om.is_enabled=true) then
      raise exception 'O módulo Financeiro precisa estar habilitado para registrar a conta da garantia.' using errcode='22023';
    end if;
  end if;

  select * into v_customer
  from public.customers c
  where c.id=v_order.customer_id
    and c.organization_id=v_order.organization_id;

  if found then
    v_customer_name:=coalesce(
      nullif(btrim(v_customer.trade_name),''),
      nullif(btrim(v_customer.full_name),''),
      nullif(btrim(v_customer.legal_name),''),
      'Cliente'
    );
    v_customer_document:=coalesce(
      nullif(btrim(v_customer.cnpj),''),
      nullif(btrim(v_customer.document),'')
    );
  else
    v_customer_name:='Cliente';
    v_customer_document:=null;
  end if;

  if jsonb_typeof(v_installments)<>'array'
    or jsonb_typeof(v_payments)<>'array'
    or jsonb_typeof(v_reported_receipts)<>'array'
    or jsonb_typeof(coalesce(p_finance_payload->'payment_plan','[]'::jsonb))<>'array'
    or jsonb_typeof(coalesce(p_finance_payload->'payment_preferences','[]'::jsonb))<>'array' then
    raise exception 'Dados financeiros da conclusão são inválidos.' using errcode='22023';
  end if;

  -- Guardar relatos por parcela para conferência financeira posterior, sem inserção
  -- em financial_settlements, financial_movements ou alteração de settled_amount.
  if v_final_total <= 0 and jsonb_array_length(v_reported_receipts) > 0 then
    raise exception 'Uma OS de valor zero não pode ter recebimento informado.' using errcode='22023';
  end if;
  if jsonb_array_length(v_reported_receipts)>jsonb_array_length(v_installments) then
    raise exception 'Há recebimentos informados para parcelas inexistentes.' using errcode='22023';
  end if;
  if (select count(*) from jsonb_array_elements(v_reported_receipts)) <>
     (select count(distinct value->>'installment_number') from jsonb_array_elements(v_reported_receipts)) then
    raise exception 'Uma parcela não pode ter dois recebimentos informados na conclusão.' using errcode='22023';
  end if;
  for v_payment in select value from jsonb_array_elements(v_reported_receipts) loop
    begin
      v_principal:=round((v_payment->>'principal_amount')::numeric,2);
      v_installment_number:=(v_payment->>'installment_number')::integer;
      v_occurred:=nullif(v_payment->>'occurred_at','')::timestamptz;
    exception when others then
      raise exception 'Há recebimento informado com dados inválidos.' using errcode='22023';
    end;
    if coalesce(v_principal,0)<=0 or coalesce(v_installment_number,0)<1 or v_occurred is null
       or not exists (
         select 1 from jsonb_array_elements(v_installments) part
         where (part.value->>'installment_number')::integer=v_installment_number
           and round((part.value->>'amount')::numeric,2)=v_principal
       ) then
      raise exception 'Recebimento informado não corresponde à parcela e à data cadastradas.' using errcode='22023';
    end if;
    if not exists (
      select 1 from public.financial_payment_methods method
      where method.id=nullif(v_payment->>'payment_method_id','')::uuid
        and method.organization_id=v_order.organization_id and method.is_active
    ) then
      raise exception 'Forma de recebimento informada inválida ou inativa.' using errcode='23503';
    end if;
    if nullif(v_payment->>'financial_account_id','') is not null and not exists (
      select 1 from public.financial_accounts account
      where account.id=(v_payment->>'financial_account_id')::uuid
        and account.organization_id=v_order.organization_id and account.is_active
    ) then
      raise exception 'Conta informada para recebimento é inválida ou inativa.' using errcode='23503';
    end if;
  end loop;

  -- Validate optional forecasts by installment and tenant, without posting any payment.
  if jsonb_array_length(v_preferences)>jsonb_array_length(v_installments)
    or (select count(*) from jsonb_array_elements(v_preferences)) <>
       (select count(distinct value->>'installment_number') from jsonb_array_elements(v_preferences)) then
    raise exception 'Preferências de pagamento duplicadas ou parcelas inválidas.' using errcode='22023';
  end if;
  for v_payment in select value from jsonb_array_elements(v_preferences) loop
    if not exists(select 1 from jsonb_array_elements(v_installments) i
      where i.value->>'installment_number'=v_payment->>'installment_number') then
      raise exception 'Forma de pagamento não corresponde à parcela.' using errcode='22023';
    end if;
    if nullif(v_payment->>'payment_method_id','') is not null and not exists(
      select 1 from public.financial_payment_methods m where m.organization_id=v_order.organization_id
        and m.id=nullif(v_payment->>'payment_method_id','')::uuid and m.is_active
    ) then raise exception 'Forma de pagamento prevista inválida ou inativa.' using errcode='23503'; end if;
    if nullif(v_payment->>'financial_account_id','') is not null and not exists(
      select 1 from public.financial_accounts a where a.organization_id=v_order.organization_id
        and a.id=nullif(v_payment->>'financial_account_id','')::uuid and a.is_active
    ) then raise exception 'Conta financeira prevista inválida ou inativa.' using errcode='23503'; end if;
  end loop;
  -- Preserve method labels even when the payment method is later disabled or renamed.
  select coalesce(jsonb_agg(pref.value || jsonb_build_object(
    'payment_method_name_snapshot',m.name,'financial_account_name_snapshot',a.name
  ) order by (pref.value->>'installment_number')::integer),'[]'::jsonb) into v_preferences
  from jsonb_array_elements(v_preferences) pref(value)
  left join public.financial_payment_methods m on m.organization_id=v_order.organization_id
    and m.id=nullif(pref.value->>'payment_method_id','')::uuid
  left join public.financial_accounts a on a.organization_id=v_order.organization_id
    and a.id=nullif(pref.value->>'financial_account_id','')::uuid;

  if v_final_total>0 then
    if jsonb_array_length(v_installments)=0 then
      v_installments:=jsonb_build_array(
        jsonb_build_object('installment_number',1,'due_date',current_date,'amount',v_final_total)
      );
    end if;

    v_entry_id:=private.create_integrated_financial_entry(
      v_order.organization_id,
      'receivable',
      'service_order',
      v_order.id::text,
      'OS #'||v_order.os_number,
      v_completed_at::date,
      v_completed_at::date,
      v_final_total,
      null,
      v_customer_name,
      v_customer_document,
      jsonb_build_object(
        'service_order_id',v_order.id,
        'os_number',v_order.os_number,
        'general_service_id',case when v_commercial_mode then null else v_service.id end,
        'general_service_name',case when v_commercial_mode then 'Produtos e Serviços da OS' else v_service.name end,
        'service_price',v_service_price,
        'parts_total',v_parts_total,
        'warranty_amount',v_warranty_amount,
        'warranty_label',v_warranty.label,
        'subtotal',v_subtotal,
        'discount_type',v_discount_type,
        'discount_value',v_discount_value,
        'discount_percentage',v_discount_percentage,
        'discount_amount',v_discount_amount,
        'final_total',v_final_total,
        'reported_receipts',v_reported_receipts,
        'payment_plan',v_payment_plan,
        'payment_preferences',v_preferences
      ),
      v_installments,
      'approved',
      v_user_id
    );

    -- Recebimentos relatados são conferidos e baixados exclusivamente no Financeiro.
  end if;

  if not v_charge_customer then
    -- Registro real a receber, ainda sem valor, fabricante ou vencimento.
    -- A baixa financeira exige qualificar este título primeiro.
    insert into public.financial_entries (
      organization_id,entry_type,description,issue_date,competence_date,
      original_amount,approval_status,required_approvals,origin_type,origin_reference,
      source_details,created_by,updated_by
    ) values (
      v_order.organization_id,'receivable','Garantia de fabricante · OS #'||v_order.os_number,
      v_completed_at::date,v_completed_at::date,
      0,'draft',1,'service_order',v_order.id::text,
      jsonb_build_object(
        'service_order_id',v_order.id,
        'os_number',v_order.os_number,
        'service_type_id',v_order.service_type_id,
        'service_type_name',v_type_title,
        'billing_model','partner_warranty',
        'receivable_status','pending_details',
        'customer_amount',0
      ),v_user_id,v_user_id
    ) returning id into v_entry_id;
    insert into public.financial_events(
      organization_id,financial_entry_id,event_type,event_data,created_by
    ) values (
      v_order.organization_id,v_entry_id,'warranty_receivable_created',
      jsonb_build_object('service_order_id',v_order.id,'awaiting_partner_details',true),
      v_user_id
    );
  end if;

  perform set_config('app.complete_service_order','true',true);
  if v_warranty_amount>0 then perform set_config('app.paid_warranty_completion',v_order.id::text,true); end if;

  update public.service_orders
  set completed_at=v_completed_at,
      completed_by=v_user_id,
      service_price=v_service_price,
      parts_total=v_parts_total,
      warranty_amount=v_warranty_amount,
      subtotal=v_subtotal,
      discount_type=v_discount_type,
      discount_percentage=v_discount_percentage,
      discount_amount=v_discount_amount,
      final_total=v_final_total,
      updated_at=v_completed_at
  where id=p_service_order_id;

  if v_warranty_amount>0 then
    perform public.issue_service_order_warranty_v1(v_order.organization_id,v_order.id,v_warranty.id);
    perform set_config('app.paid_warranty_completion','',true);
  end if;

  return jsonb_build_object(
    'success',true,
    'service_order_id',p_service_order_id,
    'completed_at',v_completed_at,
    'completed_by',v_user_id,
    'service_price',v_service_price,
    'parts_total',v_parts_total,
    'warranty_amount',v_warranty_amount,
    'subtotal',v_subtotal,
    'discount_type',v_discount_type,
    'discount_percentage',v_discount_percentage,
    'discount_amount',v_discount_amount,
    'final_total',v_final_total,
    'financial_entry_id',v_entry_id,
    'partner_receivable_pending',not v_charge_customer,
    'charge_customer',v_charge_customer,
    'settlement_ids',v_settlement_ids,
    'received_now',v_paid_total,
    'open_amount',greatest(round(v_final_total-v_paid_total,2),0)
  );
end;
$function$
 then
      raise exception 'Dados da garantia inválidos.' using errcode='22023';
    end if;
    select * into v_warranty from public.equipment_warranty_options w
      where w.id=(v_warranty_payload->>'option_id')::uuid and w.organization_id=v_order.organization_id
      and w.equipment_type_id=v_order.equipment_type_id for share;
    if not found or v_warranty.price is null or v_warranty.is_default or v_warranty.warranty_days<=90
      or not exists(select 1 from public.service_types st where st.id=v_order.service_type_id
        and st.organization_id=v_order.organization_id and st.generates_warranty and st.quote_workflow_enabled and st.charge_customer)
      or not v_charge_customer or (v_order.return_root_id is not null and v_order.return_classification in ('covered','courtesy'))
      or v_order.closure_outcome is not null then
      raise exception 'Garantia adicional indisponível para esta OS.' using errcode='22023';
    end if;
    v_warranty_requested:=(v_warranty_payload->>'amount')::numeric;
    if v_warranty_requested<=0 then raise exception 'Informe valor positivo para a garantia adicional.' using errcode='22023'; end if;
    if v_warranty_requested<>v_warranty.price and not private.has_effective_organization_permission(v_order.organization_id,'orders.warranty.price.edit') then
      raise exception 'Sem permissão para alterar o preço da garantia.' using errcode='42501';
    end if;
    if not exists(select 1 from public.organization_modules om where om.organization_id=v_order.organization_id and om.module_key='finance' and om.is_enabled) then
      raise exception 'Habilite o Financeiro para contratar garantia adicional.' using errcode='22023';
    end if;
    v_warranty_amount:=v_warranty_requested;
  end if;

  if v_commercial_mode then
    select
      coalesce(round(sum(case when item.item_type in ('service','custom_service') then coalesce(item.subtotal,0) else 0 end),2),0),
      coalesce(round(sum(case when item.item_type='product' then coalesce(item.subtotal,0) else 0 end),2),0)
    into v_service_price,v_commercial_parts_total
    from public.service_order_items item
    where item.service_order_id=p_service_order_id
      and item.organization_id=v_order.organization_id;

    select coalesce(round(sum(coalesce(
      used.total_sale_price,
      used.quantity*inventory.sale_price,
      0
    )),2),0)
    into v_resolution_parts_total
    from public.service_order_used_items used
    left join public.inventory_items inventory
      on inventory.id=used.inventory_item_id
     and inventory.organization_id=v_order.organization_id
    where used.service_order_id=p_service_order_id
      and not exists (
        select 1
        from public.service_order_items item
        where item.service_order_id=p_service_order_id
          and item.organization_id=v_order.organization_id
          and item.item_type='product'
          and item.inventory_item_id=used.inventory_item_id
      );

    v_parts_total:=round(v_commercial_parts_total+v_resolution_parts_total,2);
  else
    if v_order.general_service_id is null and v_charge_customer then
      raise exception 'A OS não possui um serviço geral vinculado.' using errcode='22023';
    end if;

    select * into v_service
    from public.general_services
    where id=v_order.general_service_id
      and organization_id=v_order.organization_id;

    if not found and v_charge_customer then
      raise exception 'Serviço geral da OS não encontrado.' using errcode='P0002';
    end if;

    if not v_charge_customer then
      -- Valor de referência opcional; não pedir preço de serviço numa garantia.
      v_service_price:=coalesce(round(v_service.price,2),0);
    elsif coalesce(v_service.price_at_completion,false) then
      if p_service_price is null then
        raise exception 'Informe o valor do serviço antes de concluir a OS.' using errcode='22023';
      end if;
      v_service_price:=round(p_service_price,2);
      if v_service_price<0 then
        raise exception 'O valor do serviço não pode ser negativo.' using errcode='22023';
      end if;
    else
      if v_service.price is null then
        raise exception 'Cadastre o valor do serviço geral antes de concluir a OS.' using errcode='22023';
      end if;
      v_service_price:=round(v_service.price,2);
    end if;

    select coalesce(round(sum(coalesce(
      used.total_sale_price,
      used.quantity*inventory.sale_price,
      0
    )),2),0)
    into v_parts_total
    from public.service_order_used_items used
    left join public.inventory_items inventory on inventory.id=used.inventory_item_id
    where used.service_order_id=p_service_order_id;
  end if;

  v_subtotal:=round(v_service_price+v_parts_total,2);
  v_discount_type:=lower(coalesce(nullif(btrim(p_discount_type),''),'percentage'));
  v_discount_value:=round(coalesce(p_discount_value,0),2);

  if not v_charge_customer
     or (v_order.return_root_id is not null and v_order.return_classification in ('covered','courtesy')) then
    -- Cobertura integral: mantem os valores dos itens como referencia, sem cobrar o cliente.
    v_discount_type:='amount';
    v_discount_value:=v_subtotal;
    v_discount_amount:=v_subtotal;
    v_discount_percentage:=case when v_subtotal>0 then 100 else 0 end;
  else
  if v_discount_value<0 then
    raise exception 'O desconto não pode ser negativo.' using errcode='22023';
  end if;

  if v_discount_type='percentage' then
    if v_commercial_mode then
      if v_discount_value>100 then
        raise exception 'O desconto percentual não pode ser maior que 100%%.' using errcode='22023';
      end if;
      v_discount_percentage:=v_discount_value;
      v_discount_amount:=round(v_subtotal*v_discount_percentage/100,2);
    else
      if v_discount_value>coalesce(v_service.max_discount_percentage,0) then
        raise exception 'O desconto informado ultrapassa o máximo permitido de % por cento.',
          coalesce(v_service.max_discount_percentage,0) using errcode='22023';
      end if;
      v_discount_percentage:=v_discount_value;
      v_discount_amount:=round(v_service_price*v_discount_percentage/100,2);
    end if;
  elsif v_discount_type='amount' then
    if v_commercial_mode then
      if v_discount_value>v_subtotal then
        raise exception 'O desconto não pode ser maior que o subtotal da OS.' using errcode='22023';
      end if;
      v_discount_amount:=v_discount_value;
      v_discount_percentage:=case
        when v_subtotal>0 then round(v_discount_amount*100/v_subtotal,2)
        else 0
      end;
    else
      if v_discount_value>coalesce(v_service.max_discount_amount,0) then
        raise exception 'O desconto informado ultrapassa o máximo permitido de R$ %.',
          to_char(coalesce(v_service.max_discount_amount,0),'FM999999990D00') using errcode='22023';
      end if;
      v_discount_amount:=v_discount_value;
      v_discount_percentage:=case
        when v_service_price>0 then round(v_discount_amount*100/v_service_price,2)
        else 0
      end;
    end if;
  else
    raise exception 'Tipo de desconto inválido.' using errcode='22023';
  end if;

  if v_discount_amount>(case when v_commercial_mode then v_subtotal else v_service_price end) then
    raise exception 'O desconto não pode ser maior que a base de cálculo da OS.' using errcode='22023';
  end if;

  end if;
  v_final_total:=greatest(round(v_subtotal-v_discount_amount,2),0);
  if not v_charge_customer then
    -- Dados de cobrança do fabricante só serão definidos no Financeiro.
    if v_final_total<>0 then
      raise exception 'O atendimento sem cobrança deve ter valor zero ao cliente.' using errcode='22023';
    end if;
    if jsonb_array_length(coalesce(p_finance_payload->'payments','[]'::jsonb))>0
       or jsonb_array_length(coalesce(p_finance_payload->'reported_receipts','[]'::jsonb))>0 then
      raise exception 'Não informe recebimentos na conclusão de atendimento sem cobrança.' using errcode='22023';
    end if;
    if not exists(select 1 from public.organization_modules om
      where om.organization_id=v_order.organization_id and om.module_key='finance' and om.is_enabled=true) then
      raise exception 'O módulo Financeiro precisa estar habilitado para registrar a conta da garantia.' using errcode='22023';
    end if;
  end if;

  select * into v_customer
  from public.customers c
  where c.id=v_order.customer_id
    and c.organization_id=v_order.organization_id;

  if found then
    v_customer_name:=coalesce(
      nullif(btrim(v_customer.trade_name),''),
      nullif(btrim(v_customer.full_name),''),
      nullif(btrim(v_customer.legal_name),''),
      'Cliente'
    );
    v_customer_document:=coalesce(
      nullif(btrim(v_customer.cnpj),''),
      nullif(btrim(v_customer.document),'')
    );
  else
    v_customer_name:='Cliente';
    v_customer_document:=null;
  end if;

  if jsonb_typeof(v_installments)<>'array'
    or jsonb_typeof(v_payments)<>'array'
    or jsonb_typeof(v_reported_receipts)<>'array'
    or jsonb_typeof(coalesce(p_finance_payload->'payment_plan','[]'::jsonb))<>'array'
    or jsonb_typeof(coalesce(p_finance_payload->'payment_preferences','[]'::jsonb))<>'array' then
    raise exception 'Dados financeiros da conclusão são inválidos.' using errcode='22023';
  end if;

  -- Guardar relatos por parcela para conferência financeira posterior, sem inserção
  -- em financial_settlements, financial_movements ou alteração de settled_amount.
  if v_final_total <= 0 and jsonb_array_length(v_reported_receipts) > 0 then
    raise exception 'Uma OS de valor zero não pode ter recebimento informado.' using errcode='22023';
  end if;
  if jsonb_array_length(v_reported_receipts)>jsonb_array_length(v_installments) then
    raise exception 'Há recebimentos informados para parcelas inexistentes.' using errcode='22023';
  end if;
  if (select count(*) from jsonb_array_elements(v_reported_receipts)) <>
     (select count(distinct value->>'installment_number') from jsonb_array_elements(v_reported_receipts)) then
    raise exception 'Uma parcela não pode ter dois recebimentos informados na conclusão.' using errcode='22023';
  end if;
  for v_payment in select value from jsonb_array_elements(v_reported_receipts) loop
    begin
      v_principal:=round((v_payment->>'principal_amount')::numeric,2);
      v_installment_number:=(v_payment->>'installment_number')::integer;
      v_occurred:=nullif(v_payment->>'occurred_at','')::timestamptz;
    exception when others then
      raise exception 'Há recebimento informado com dados inválidos.' using errcode='22023';
    end;
    if coalesce(v_principal,0)<=0 or coalesce(v_installment_number,0)<1 or v_occurred is null
       or not exists (
         select 1 from jsonb_array_elements(v_installments) part
         where (part.value->>'installment_number')::integer=v_installment_number
           and round((part.value->>'amount')::numeric,2)=v_principal
       ) then
      raise exception 'Recebimento informado não corresponde à parcela e à data cadastradas.' using errcode='22023';
    end if;
    if not exists (
      select 1 from public.financial_payment_methods method
      where method.id=nullif(v_payment->>'payment_method_id','')::uuid
        and method.organization_id=v_order.organization_id and method.is_active
    ) then
      raise exception 'Forma de recebimento informada inválida ou inativa.' using errcode='23503';
    end if;
    if nullif(v_payment->>'financial_account_id','') is not null and not exists (
      select 1 from public.financial_accounts account
      where account.id=(v_payment->>'financial_account_id')::uuid
        and account.organization_id=v_order.organization_id and account.is_active
    ) then
      raise exception 'Conta informada para recebimento é inválida ou inativa.' using errcode='23503';
    end if;
  end loop;

  -- Validate optional forecasts by installment and tenant, without posting any payment.
  if jsonb_array_length(v_preferences)>jsonb_array_length(v_installments)
    or (select count(*) from jsonb_array_elements(v_preferences)) <>
       (select count(distinct value->>'installment_number') from jsonb_array_elements(v_preferences)) then
    raise exception 'Preferências de pagamento duplicadas ou parcelas inválidas.' using errcode='22023';
  end if;
  for v_payment in select value from jsonb_array_elements(v_preferences) loop
    if not exists(select 1 from jsonb_array_elements(v_installments) i
      where i.value->>'installment_number'=v_payment->>'installment_number') then
      raise exception 'Forma de pagamento não corresponde à parcela.' using errcode='22023';
    end if;
    if nullif(v_payment->>'payment_method_id','') is not null and not exists(
      select 1 from public.financial_payment_methods m where m.organization_id=v_order.organization_id
        and m.id=nullif(v_payment->>'payment_method_id','')::uuid and m.is_active
    ) then raise exception 'Forma de pagamento prevista inválida ou inativa.' using errcode='23503'; end if;
    if nullif(v_payment->>'financial_account_id','') is not null and not exists(
      select 1 from public.financial_accounts a where a.organization_id=v_order.organization_id
        and a.id=nullif(v_payment->>'financial_account_id','')::uuid and a.is_active
    ) then raise exception 'Conta financeira prevista inválida ou inativa.' using errcode='23503'; end if;
  end loop;
  -- Preserve method labels even when the payment method is later disabled or renamed.
  select coalesce(jsonb_agg(pref.value || jsonb_build_object(
    'payment_method_name_snapshot',m.name,'financial_account_name_snapshot',a.name
  ) order by (pref.value->>'installment_number')::integer),'[]'::jsonb) into v_preferences
  from jsonb_array_elements(v_preferences) pref(value)
  left join public.financial_payment_methods m on m.organization_id=v_order.organization_id
    and m.id=nullif(pref.value->>'payment_method_id','')::uuid
  left join public.financial_accounts a on a.organization_id=v_order.organization_id
    and a.id=nullif(pref.value->>'financial_account_id','')::uuid;

  if v_final_total>0 then
    if jsonb_array_length(v_installments)=0 then
      v_installments:=jsonb_build_array(
        jsonb_build_object('installment_number',1,'due_date',current_date,'amount',v_final_total)
      );
    end if;

    v_entry_id:=private.create_integrated_financial_entry(
      v_order.organization_id,
      'receivable',
      'service_order',
      v_order.id::text,
      'OS #'||v_order.os_number,
      v_completed_at::date,
      v_completed_at::date,
      v_final_total,
      null,
      v_customer_name,
      v_customer_document,
      jsonb_build_object(
        'service_order_id',v_order.id,
        'os_number',v_order.os_number,
        'general_service_id',case when v_commercial_mode then null else v_service.id end,
        'general_service_name',case when v_commercial_mode then 'Produtos e Serviços da OS' else v_service.name end,
        'service_price',v_service_price,
        'parts_total',v_parts_total,
        'subtotal',v_subtotal,
        'discount_type',v_discount_type,
        'discount_value',v_discount_value,
        'discount_percentage',v_discount_percentage,
        'discount_amount',v_discount_amount,
        'final_total',v_final_total,
        'reported_receipts',v_reported_receipts,
        'payment_plan',v_payment_plan,
        'payment_preferences',v_preferences
      ),
      v_installments,
      'approved',
      v_user_id
    );

    -- Recebimentos relatados são conferidos e baixados exclusivamente no Financeiro.
  end if;

  if not v_charge_customer then
    -- Registro real a receber, ainda sem valor, fabricante ou vencimento.
    -- A baixa financeira exige qualificar este título primeiro.
    insert into public.financial_entries (
      organization_id,entry_type,description,issue_date,competence_date,
      original_amount,approval_status,required_approvals,origin_type,origin_reference,
      source_details,created_by,updated_by
    ) values (
      v_order.organization_id,'receivable','Garantia de fabricante · OS #'||v_order.os_number,
      v_completed_at::date,v_completed_at::date,
      0,'draft',1,'service_order',v_order.id::text,
      jsonb_build_object(
        'service_order_id',v_order.id,
        'os_number',v_order.os_number,
        'service_type_id',v_order.service_type_id,
        'service_type_name',v_type_title,
        'billing_model','partner_warranty',
        'receivable_status','pending_details',
        'customer_amount',0
      ),v_user_id,v_user_id
    ) returning id into v_entry_id;
    insert into public.financial_events(
      organization_id,financial_entry_id,event_type,event_data,created_by
    ) values (
      v_order.organization_id,v_entry_id,'warranty_receivable_created',
      jsonb_build_object('service_order_id',v_order.id,'awaiting_partner_details',true),
      v_user_id
    );
  end if;

  perform set_config('app.complete_service_order','true',true);

  update public.service_orders
  set completed_at=v_completed_at,
      completed_by=v_user_id,
      service_price=v_service_price,
      parts_total=v_parts_total,
      subtotal=v_subtotal,
      discount_type=v_discount_type,
      discount_percentage=v_discount_percentage,
      discount_amount=v_discount_amount,
      final_total=v_final_total,
      updated_at=v_completed_at
  where id=p_service_order_id;

  return jsonb_build_object(
    'success',true,
    'service_order_id',p_service_order_id,
    'completed_at',v_completed_at,
    'completed_by',v_user_id,
    'service_price',v_service_price,
    'parts_total',v_parts_total,
    'subtotal',v_subtotal,
    'discount_type',v_discount_type,
    'discount_percentage',v_discount_percentage,
    'discount_amount',v_discount_amount,
    'final_total',v_final_total,
    'financial_entry_id',v_entry_id,
    'partner_receivable_pending',not v_charge_customer,
    'charge_customer',v_charge_customer,
    'settlement_ids',v_settlement_ids,
    'received_now',v_paid_total,
    'open_amount',greatest(round(v_final_total-v_paid_total,2),0)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.artvideo_customer_order_details_v1(p_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_org uuid:=public.artvideo_organization_id();
 v_customer uuid:=private.artvideo_verified_portal_customer_v1();
 v_order jsonb; v_items jsonb; v_photos jsonb; v_documents jsonb; v_certificate jsonb; v_situations jsonb;
begin
 if (select auth.uid()) is null or v_customer is null then
   raise exception 'Acesso não autorizado.' using errcode='42501';
 end if;
 select jsonb_build_object(
    'id',o.id,'os_number',o.os_number,
    'status',coalesce(case when s.visible_to_customer then s.name end,'Em acompanhamento'),
    'status_slug',case when o.cancelled_at is not null then 'cancelada'
         when o.completed_at is not null then 'fechada'
         when s.visible_to_customer then s.slug else 'em-acompanhamento' end,
    'created_at',o.created_at,'started_at',o.started_at,'completed_at',o.completed_at,
    'cancelled_at',o.cancelled_at,'scheduled_at',o.scheduled_at,
    'problem',coalesce(o.customer_notes,''), 'model',coalesce(o.model,''),
    'serial_number',coalesce(o.serial_number,''),'accessories',coalesce(o.accessories,''),
    'equipment_type',coalesce(et.name,''),'brand',coalesce(eb.name,''),'equipment_model',coalesce(em.name,'')
 ) into v_order
 from public.service_orders o
 left join public.order_statuses s on s.id=o.status_id and s.organization_id=o.organization_id
 left join public.equipment_types et on et.id=o.equipment_type_id and et.organization_id=o.organization_id
 left join public.equipment_brands eb on eb.id=o.equipment_brand_id and eb.organization_id=o.organization_id
 left join public.equipment_models em on em.id=o.equipment_model_id and em.organization_id=o.organization_id
 where o.id=p_order_id and o.customer_id=v_customer and o.organization_id=v_org;
 if v_order is null then raise exception 'OS não encontrada.' using errcode='42501'; end if;

 -- Somente etapas vinculadas ao tipo desta OS, mais situações efetivamente
 -- percorridas ou atualmente selecionadas. Nunca usa o status geral como etapa.
 with current_order as (
   select o.situation_id, o.service_type_id
   from public.service_orders o
   where o.id=p_order_id and o.organization_id=v_org and o.customer_id=v_customer
 ), linked as (
   select s.id,s.name,s.color,coalesce(sts.sort_order,0)::bigint as position
   from current_order o
   join public.service_type_situations sts
     on sts.service_type_id=o.service_type_id and sts.organization_id=v_org
   join public.os_situations s on s.id=sts.situation_id and s.organization_id=v_org
 ), visited as (
   select distinct on (v.situation_id) v.situation_id,v.situation_name_snapshot,
     v.situation_color_snapshot,v.entered_at
   from public.service_order_situation_visits v
   where v.service_order_id=p_order_id and v.organization_id=v_org
     and v.situation_id is not null
   order by v.situation_id,v.entered_at desc
 ), extra as (
   select v.situation_id as id,v.situation_name_snapshot as name,
     v.situation_color_snapshot as color,
     (1000000+row_number() over(order by v.entered_at,v.situation_id))::bigint as position
   from visited v
   where not exists(select 1 from linked l where l.id=v.situation_id)
 ), current_only as (
   select s.id,s.name,s.color,2000000::bigint as position
   from current_order o
   join public.os_situations s on s.id=o.situation_id and s.organization_id=v_org
   where not exists(select 1 from linked l where l.id=s.id)
     and not exists(select 1 from visited v where v.situation_id=s.id)
 ), steps as (
   select id,name,color,position from linked
   union all select id,name,color,position from extra
   union all select id,name,color,position from current_only
 )
 select coalesce(jsonb_agg(jsonb_build_object(
   'id',steps.id,'name',steps.name,'color',steps.color,
   'visited',exists(select 1 from public.service_order_situation_visits v
      where v.service_order_id=p_order_id and v.organization_id=v_org
        and v.situation_id=steps.id),
   'current',steps.id=(select situation_id from current_order)
 ) order by steps.position,steps.id),'[]'::jsonb) into v_situations
 from steps;

 select coalesce(jsonb_agg(jsonb_build_object(
     'title',x.title_snapshot,'description',coalesce(x.description_snapshot,''),
     'quantity',x.quantity,'item_type',x.item_type
   ) order by x.created_at), '[]'::jsonb) into v_items
 from public.service_order_items x
 where x.organization_id=v_org and x.service_order_id=p_order_id
   and x.item_type in ('service','custom_service','product','servico','produto');
 select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.file_name,'mime_type',x.mime_type)
    order by x.created_at), '[]'::jsonb) into v_photos
 from (
   select distinct on(m.id) m.id,m.file_name,m.mime_type,m.created_at
   from public.media m
   where m.organization_id=v_org and m.mime_type like 'image/%' and (
     exists(select 1 from public.service_order_media som where som.service_order_id=p_order_id
       and som.organization_id=v_org and som.media_id=m.id)
     or exists(select 1 from public.service_order_situation_media sm where sm.service_order_id=p_order_id
       and sm.organization_id=v_org and sm.media_id=m.id)
   ) and not exists (
      -- Nota fiscal é documento do cliente, não foto comum do equipamento.
      select 1 from public.service_order_situation_media inv_link
      join public.attachment_types inv_type
        on inv_type.id=inv_link.attachment_type_id
       and inv_type.organization_id=inv_link.organization_id
      where inv_link.organization_id=v_org
        and inv_link.service_order_id=p_order_id
        and inv_link.media_id=m.id
        and lower(btrim(inv_type.name))='nota fiscal'
   ) order by m.id,m.created_at
 ) x;
 -- Expor SOMENTE notas fiscais classificadas como tal em Documentos > Anexos.
 -- A lista não contém bucket, storage_path nem URLs de acesso.
 select coalesce(jsonb_agg(jsonb_build_object(
     'id',d.id,'title',d.title,'signed_at',d.signed_at,
     'type',d.doc_type,'created_at',d.created_at,
     'file_name',d.file_name,'mime_type',d.mime_type
   ) order by d.created_at desc),'[]'::jsonb) into v_documents
 from (
   select r.id,r.template_name_snapshot as title,r.signed_at,
      'signature'::text as doc_type,r.created_at,
      null::text as file_name,'application/pdf'::text as mime_type
   from public.document_signature_requests r
   where r.organization_id=v_org and r.service_order_id=p_order_id
     and r.require_external_signature
     and r.signed_at is not null and r.final_pdf_storage_path is not null
     and r.cancelled_at is null
   union all
   select sm.id,'Nota Fiscal'::text as title,null::timestamptz as signed_at,
     'invoice'::text as doc_type,sm.created_at,m.file_name,m.mime_type
   from public.service_order_situation_media sm
   join public.attachment_types at on at.id=sm.attachment_type_id
      and at.organization_id=v_org
   join public.media m on m.id=sm.media_id and m.organization_id=v_org
   where sm.organization_id=v_org and sm.service_order_id=p_order_id
     and lower(btrim(at.name))='nota fiscal'
     and m.storage_path is not null and length(m.storage_path)>0
 ) d;
 -- Financial values are only returned for the customer's own issued certificate.
 select jsonb_build_object('id',c.id,'number',c.certificate_number,'issued_at',c.issued_at,
   'starts_at',c.starts_at,'expires_at',c.expires_at,'warranty',c.warranty_option_label,
   'financial',jsonb_build_object(
     'service_price',case when not charge.no_charge then o.service_price end,
     'parts_total',case when not charge.no_charge then o.parts_total end,
      'warranty_amount',case when not charge.no_charge then o.warranty_amount end,
     'subtotal',case when not charge.no_charge then o.subtotal end,
     'discount_amount',case when not charge.no_charge then o.discount_amount end,
     'final_total',o.final_total,'no_charge',charge.no_charge),
   'items',coalesce((
      select jsonb_agg(jsonb_build_object('title',items.title,'description',items.description,
        'quantity',items.quantity,'item_type',items.item_type,'amount',items.amount) order by items.position,items.created_at,items.title)
      from (
        select x.title_snapshot as title,coalesce(x.description_snapshot,'') as description,
          x.quantity::numeric as quantity,x.item_type,case when not charge.no_charge then x.subtotal end as amount,
          0 as position,x.created_at
        from public.service_order_items x
        where x.organization_id=v_org and x.service_order_id=o.id
          and x.item_type in ('service','custom_service','product','servico','produto')
        union all
        select coalesce(gs.name,ls.title),'',1::numeric,'service',
          case when not charge.no_charge then o.service_price end,1,o.created_at
        where coalesce(gs.name,ls.title) is not null
          and not exists(select 1 from public.service_order_items x where x.organization_id=v_org
            and x.service_order_id=o.id and x.item_type in ('service','custom_service','servico'))
        union all
        select i.name,'',u.quantity::numeric,'product',null::numeric,2,o.created_at
        from public.service_order_used_items u
        join public.inventory_items i on i.id=u.inventory_item_id and i.organization_id=v_org
        where u.organization_id=v_org and u.service_order_id=o.id
          and not exists(select 1 from public.service_order_items x where x.organization_id=v_org
            and x.service_order_id=o.id and x.item_type in ('product','produto') and x.inventory_item_id=u.inventory_item_id)
      ) items where nullif(btrim(items.title),'') is not null
   ),'[]'::jsonb))
 into v_certificate
 from public.service_order_warranty_certificates c
 join public.service_orders o on o.id=c.service_order_id and o.organization_id=c.organization_id
 left join public.service_types st on st.id=o.service_type_id and st.organization_id=v_org
 left join public.general_services gs on gs.id=o.general_service_id and gs.organization_id=v_org
 left join public.services ls on ls.id=o.service_id and ls.organization_id=v_org
 cross join lateral (select coalesce(st.charge_customer is false and o.final_total=0,false) as no_charge) charge
 where c.organization_id=v_org and c.service_order_id=p_order_id and o.customer_id=v_customer limit 1;
 return jsonb_build_object('order',v_order,'items',v_items,'photos',v_photos,
   'documents',v_documents,'certificate',v_certificate,'situations',v_situations);
end $function$;
commit;
