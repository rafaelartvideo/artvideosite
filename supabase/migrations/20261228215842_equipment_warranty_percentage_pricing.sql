-- Modalidade percentual; os preços fixos existentes permanecem intactos.
begin;
alter table public.equipment_warranty_options add column percentage numeric(5,2);
alter table public.equipment_warranty_options add constraint equipment_warranty_options_percentage_additional_only
  check (percentage is null or (price is null and percentage>0 and percentage<=100 and warranty_days>90 and not is_default));

-- Preservar as demais regras das RPCs vigentes e falhar em caso de divergência.
do $migration$
declare
  v_sql text;
  v_before text;
  v_after text;
begin
  v_sql:=pg_get_functiondef('public.save_equipment_warranty_options_v1(uuid,uuid,jsonb)'::regprocedure);
  v_before:=$before$v_price numeric;$before$;
  v_after:=$after$v_price numeric; v_percentage numeric;$after$;
  if position(v_before in v_sql)=0 or (length(v_sql)-length(replace(v_sql,v_before,'')))<>length(v_before) then
    raise exception 'Definição inesperada: save_equipment_warranty_options_v1';
  end if;
  v_sql:=replace(v_sql,v_before,v_after);
  v_before:=$before$   if v_option->>'price' is not null then$before$;
  v_after:=$after$   if v_option->>'percentage' is not null then
     if v_option->>'price' is not null or (v_option->>'percentage') !~ '^[0-9]{1,3}([.][0-9]{1,2})?$' then
       raise exception 'Selecione apenas uma forma de cobrança da garantia.' using errcode='22023';
     end if;
     v_percentage := (v_option->>'percentage')::numeric;
     if v_percentage<=0 or v_percentage>100 or v_days<=90 or coalesce((v_option->>'is_default')::boolean,false) then
       raise exception 'Porcentagem de 0,01 a 100 apenas para cobertura adicional acima de 90 dias.' using errcode='22023';
     end if;
   end if;
   if v_option->>'price' is not null then$after$;
  if position(v_before in v_sql)=0 or (length(v_sql)-length(replace(v_sql,v_before,'')))<>length(v_before) then
    raise exception 'Definição inesperada: save_equipment_warranty_options_v1';
  end if;
  v_sql:=replace(v_sql,v_before,v_after);
  v_before:=$before$sort_order,price)$before$;
  v_after:=$after$sort_order,price,percentage)$after$;
  if position(v_before in v_sql)=0 or (length(v_sql)-length(replace(v_sql,v_before,'')))<>length(v_before) then
    raise exception 'Definição inesperada: save_equipment_warranty_options_v1';
  end if;
  v_sql:=replace(v_sql,v_before,v_after);
  v_before:=$before$v_order,(v_option->>'price')::numeric);$before$;
  v_after:=$after$v_order,(v_option->>'price')::numeric,(v_option->>'percentage')::numeric);$after$;
  if position(v_before in v_sql)=0 or (length(v_sql)-length(replace(v_sql,v_before,'')))<>length(v_before) then
    raise exception 'Definição inesperada: save_equipment_warranty_options_v1';
  end if;
  v_sql:=replace(v_sql,v_before,v_after);
  execute v_sql;
  v_sql:=pg_get_functiondef('public.issue_service_order_warranty_v1(uuid,uuid,uuid)'::regprocedure);
  v_before:=$before$if v_option.price is not null and$before$;
  v_after:=$after$if (v_option.price is not null or v_option.percentage is not null) and$after$;
  if position(v_before in v_sql)=0 or (length(v_sql)-length(replace(v_sql,v_before,'')))<>length(v_before) then
    raise exception 'Definição inesperada: issue_service_order_warranty_v1';
  end if;
  v_sql:=replace(v_sql,v_before,v_after);
  v_before:=$before$if v_os.warranty_amount>0 and v_option.price is null then$before$;
  v_after:=$after$if v_os.warranty_amount>0 and v_option.price is null and v_option.percentage is null then$after$;
  if position(v_before in v_sql)=0 or (length(v_sql)-length(replace(v_sql,v_before,'')))<>length(v_before) then
    raise exception 'Definição inesperada: issue_service_order_warranty_v1';
  end if;
  v_sql:=replace(v_sql,v_before,v_after);
  execute v_sql;
  v_sql:=pg_get_functiondef('public.complete_service_order_v2(uuid,numeric,text,numeric,jsonb)'::regprocedure);
  v_before:=$before$v_warranty_requested numeric;$before$;
  v_after:=$after$v_warranty_requested numeric;
  v_warranty_expected numeric;$after$;
  if position(v_before in v_sql)=0 or (length(v_sql)-length(replace(v_sql,v_before,'')))<>length(v_before) then
    raise exception 'Definição inesperada: complete_service_order_v2';
  end if;
  v_sql:=replace(v_sql,v_before,v_after);
  v_before:=$before$if not found or v_warranty.price is null or$before$;
  v_after:=$after$if not found or (v_warranty.price is null and v_warranty.percentage is null) or$after$;
  if position(v_before in v_sql)=0 or (length(v_sql)-length(replace(v_sql,v_before,'')))<>length(v_before) then
    raise exception 'Definição inesperada: complete_service_order_v2';
  end if;
  v_sql:=replace(v_sql,v_before,v_after);
  v_before:=$before$    if v_warranty_requested<>v_warranty.price and not private.has_effective_organization_permission(v_order.organization_id,'orders.warranty.price.edit') then
      raise exception 'Sem permissão para alterar o preço da garantia.' using errcode='42501';
    end if;
$before$;
  v_after:=$after$$after$;
  if position(v_before in v_sql)=0 or (length(v_sql)-length(replace(v_sql,v_before,'')))<>length(v_before) then
    raise exception 'Definição inesperada: complete_service_order_v2';
  end if;
  v_sql:=replace(v_sql,v_before,v_after);
  v_before:=$before$    v_warranty_amount:=v_warranty_requested;
$before$;
  v_after:=$after$$after$;
  if position(v_before in v_sql)=0 or (length(v_sql)-length(replace(v_sql,v_before,'')))<>length(v_before) then
    raise exception 'Definição inesperada: complete_service_order_v2';
  end if;
  v_sql:=replace(v_sql,v_before,v_after);
  v_before:=$before$  v_subtotal:=round(v_subtotal+v_warranty_amount,2);$before$;
  v_after:=$after$  -- Calcular depois do desconto e antes de incluir a garantia no subtotal.
  if v_warranty_requested is not null then
    v_warranty_expected := case when v_warranty.percentage is not null
      then round(greatest(v_subtotal-v_discount_amount,0)*v_warranty.percentage/100,2)
      else v_warranty.price end;
    if v_warranty_requested<>v_warranty_expected and not private.has_effective_organization_permission(v_order.organization_id,'orders.warranty.price.edit') then
      raise exception 'Sem permissão para alterar o preço da garantia.' using errcode='42501';
    end if;
    v_warranty_amount:=v_warranty_requested;
  end if;
  v_subtotal:=round(v_subtotal+v_warranty_amount,2);$after$;
  if position(v_before in v_sql)=0 or (length(v_sql)-length(replace(v_sql,v_before,'')))<>length(v_before) then
    raise exception 'Definição inesperada: complete_service_order_v2';
  end if;
  v_sql:=replace(v_sql,v_before,v_after);
  execute v_sql;
end;
$migration$;
commit;
