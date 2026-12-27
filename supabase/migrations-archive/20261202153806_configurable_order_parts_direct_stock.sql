CREATE OR REPLACE FUNCTION private.effective_order_rules_v1(p_organization_id uuid, p_service_type_id uuid, p_equipment_type_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 result jsonb:='{"fields":{"customer_notes":{"mode":"required","stage":"create"},"equipment_type_id":{"mode":"optional","stage":"create"},"equipment_brand_id":{"mode":"optional","stage":"create"},"equipment_model_id":{"mode":"optional","stage":"create"},"serial_number":{"mode":"optional","stage":"create"},"accessories":{"mode":"optional","stage":"create"},"internal_notes":{"mode":"optional","stage":"create"},"external_os_number":{"mode":"optional","stage":"create"},"diagnosis":{"mode":"required","stage":"finish"},"solution":{"mode":"required","stage":"finish"}},"photos":{"label":{"mode":"required","stage":"create","minCount":1},"equipment":{"mode":"optional","stage":"create","minCount":1}},"custom_fields":[]}'::jsonb || '{"parts_request_required":true}'::jsonb;
 layer jsonb;
begin
 for layer in select r.rules from public.organization_order_rules r
 where r.organization_id=p_organization_id and (
  r.scope='company'
  or (r.scope='service_type' and r.service_type_id=p_service_type_id)
  or (r.scope='equipment_type' and r.equipment_type_id=p_equipment_type_id)
  or (r.scope='combination' and r.service_type_id=p_service_type_id and r.equipment_type_id=p_equipment_type_id)
 ) order by case r.scope when 'company' then 1 when 'service_type' then 2 when 'equipment_type' then 3 else 4 end
 loop
  result:=jsonb_set(result,'{fields}',coalesce(result->'fields','{}'::jsonb)||coalesce(layer->'fields','{}'::jsonb));
  result:=jsonb_set(result,'{photos}',coalesce(result->'photos','{}'::jsonb)||coalesce(layer->'photos','{}'::jsonb));
  if jsonb_typeof(layer->'parts_request_required')='boolean' then
    result:=jsonb_set(result,'{parts_request_required}',layer->'parts_request_required');
  end if;
  if layer ? 'custom_fields' and jsonb_typeof(layer->'custom_fields')='array' then
   result:=jsonb_set(result,'{custom_fields}',layer->'custom_fields');
  end if;
 end loop;
 return result;
end $function$;

-- Direct mode is opt-in, with existing custody requests taking precedence.
create function private.order_parts_request_required_v1(p_order_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((
  select (private.effective_order_rules_v1(o.organization_id,o.service_type_id,o.equipment_type_id)->'parts_request_required') is distinct from 'false'::jsonb
  or exists(select 1 from public.service_order_part_requests r where r.service_order_id=o.id and r.organization_id=o.organization_id)
  from public.service_orders o where o.id=p_order_id
 ),true);
$$;
revoke all on function private.order_parts_request_required_v1(uuid) from public,anon,authenticated;

create table private.service_order_direct_stock_ledger (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 service_order_id uuid not null references public.service_orders(id),
 inventory_item_id uuid not null references public.inventory_items(id),
 quantity numeric not null check(quantity>0),
 out_movement_id uuid not null unique references public.inventory_movements(id),
 in_movement_id uuid unique references public.inventory_movements(id),
 solution_attempt_id uuid references public.service_order_solution_attempts(id),
 created_by uuid not null,
 created_at timestamptz not null default now(),
 returned_at timestamptz,
 check((in_movement_id is null)=(returned_at is null))
);
create unique index service_order_direct_stock_active_uidx on private.service_order_direct_stock_ledger(service_order_id,inventory_item_id) where returned_at is null;
alter table private.service_order_direct_stock_ledger enable row level security;
revoke all on private.service_order_direct_stock_ledger from public,anon,authenticated;

create function private.order_direct_expected_products_v1(p_order_id uuid)
returns table(inventory_item_id uuid,quantity numeric,name text,available numeric,active boolean)
language sql stable security definer set search_path='' as $$
 select i.inventory_item_id,
  sum(i.quantity::numeric * case when lower(coalesce(i.unit_snapshot,''))='cx' then greatest(1,coalesce(p.conversion_factor,1)) else 1 end),
  min(i.title_snapshot),
  greatest(0,p.quantity-coalesce((select sum(r.quantity_base) from public.sales_stock_reservations r where r.organization_id=o.organization_id and r.inventory_item_id=p.id and r.status='active' and r.expires_at>now()),0)),
  p.is_active and p.archived_at is null
 from public.service_orders o
 join public.service_order_items i on i.service_order_id=o.id and i.organization_id=o.organization_id and i.item_type='product'
 join public.inventory_items p on p.id=i.inventory_item_id and p.organization_id=o.organization_id
 where o.id=p_order_id group by i.inventory_item_id,p.id,p.quantity,p.is_active,p.archived_at,o.organization_id;
$$;
revoke all on function private.order_direct_expected_products_v1(uuid) from public,anon,authenticated;

create function public.get_service_order_parts_execution_v1(p_service_order_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_order public.service_orders%rowtype; v_direct boolean; v_return boolean;
begin
 perform private.require_service_order_action(p_service_order_id,'orders.solve','Sem permissão para consultar execução de peças desta OS.');
 select * into v_order from public.service_orders where id=p_service_order_id;
 if not found then raise exception 'OS não encontrada.'; end if;
 v_direct:=not private.order_parts_request_required_v1(v_order.id);
 v_return:=exists(select 1 from private.service_order_direct_stock_ledger l where l.service_order_id=v_order.id and l.organization_id=v_order.organization_id and l.returned_at is null);
 return jsonb_build_object('direct',v_direct,'directReturnRequired',v_return,
 'canMove',private.has_effective_organization_permission(v_order.organization_id,'inventory.movements.create'),
 'products',case when v_direct then coalesce((select jsonb_agg(to_jsonb(x) order by x.inventory_item_id) from private.order_direct_expected_products_v1(v_order.id) x),'[]'::jsonb) else '[]'::jsonb end);
end;
$$;
revoke all on function public.get_service_order_parts_execution_v1(uuid) from public,anon;
grant execute on function public.get_service_order_parts_execution_v1(uuid) to authenticated,service_role;

-- No concurrent request may be created after a direct withdrawal. Lock the same OS as the solution RPC.
create function private.guard_direct_stock_request_insert_v1() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.service_orders where id=new.service_order_id for update;
 if exists(select 1 from private.service_order_direct_stock_ledger l where l.service_order_id=new.service_order_id and l.returned_at is null) then
   raise exception 'A OS já possui baixa direta ativa. Desfaça a solução antes de solicitar peças.' using errcode='23514';
 end if;
 return new;
end;
$$;
revoke all on function private.guard_direct_stock_request_insert_v1() from public,anon,authenticated;
create trigger guard_direct_stock_request_insert_v1 before insert on public.service_order_part_requests
 for each row execute function private.guard_direct_stock_request_insert_v1();

create function private.guard_direct_used_item_mutation_v1() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from private.service_order_direct_stock_ledger l where l.service_order_id=old.service_order_id and l.inventory_item_id=old.inventory_item_id and l.returned_at is null) then
   raise exception 'Produto com baixa direta ativa. Desfaça a solução para devolver ao estoque.' using errcode='23514';
 end if;
 return case when tg_op='DELETE' then old else new end;
end;
$$;
revoke all on function private.guard_direct_used_item_mutation_v1() from public,anon,authenticated;
create trigger guard_direct_used_item_mutation_v1 before update or delete on public.service_order_used_items
 for each row execute function private.guard_direct_used_item_mutation_v1();

create function private.guard_direct_stock_cancel_v1() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if old.cancelled_at is null and new.cancelled_at is not null and exists(select 1 from private.service_order_direct_stock_ledger l where l.service_order_id=old.id and l.returned_at is null) then
  raise exception 'Desfaça a solução e confirme a devolução física das peças antes de cancelar esta OS.' using errcode='23514';
 end if;
 return new;
end;
$$;
revoke all on function private.guard_direct_stock_cancel_v1() from public,anon,authenticated;
create trigger guard_direct_stock_cancel_v1 before update of cancelled_at on public.service_orders
 for each row execute function private.guard_direct_stock_cancel_v1();

CREATE OR REPLACE FUNCTION public.validate_used_item_against_approved_parts()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
DECLARE
  v_approved_quantity numeric;
  v_already_used_quantity numeric;
BEGIN
  -- Direct withdrawal has already been validated and recorded in the same transaction.
  if exists(select 1 from private.service_order_direct_stock_ledger l
    join public.service_orders o on o.id=l.service_order_id and o.organization_id=l.organization_id
    where l.service_order_id=new.service_order_id and l.inventory_item_id=new.inventory_item_id
    and l.quantity=new.quantity and l.created_by=auth.uid()
    and l.returned_at is null and l.solution_attempt_id is null and o.is_solved is not true)
  then return new; end if;
  -- Soma somente quantidades aprovadas em pedidos destinados
  -- à resolução da OS.
  --
  -- COALESCE mantém compatibilidade com registros antigos que,
  -- por alguma razão, ainda estejam com purpose nulo.
  SELECT COALESCE(
    SUM(request_item.approved_quantity),
    0
  )
  INTO v_approved_quantity
  FROM public.service_order_part_request_items AS request_item
  JOIN public.service_order_part_requests AS request
    ON request.id = request_item.request_id
  WHERE request.service_order_id = NEW.service_order_id
    AND request.status = 'APPROVED'
    AND COALESCE(request.purpose, 'RESOLUTION') = 'RESOLUTION'
    AND request_item.inventory_item_id = NEW.inventory_item_id
    AND request_item.approved_quantity > 0;

  IF v_approved_quantity <= 0 THEN
    RAISE EXCEPTION
      'A peça selecionada não possui quantidade aprovada para resolução nesta OS.';
  END IF;

  -- Considera quantidades da mesma peça já registradas na OS.
  SELECT COALESCE(
    SUM(used_item.quantity),
    0
  )
  INTO v_already_used_quantity
  FROM public.service_order_used_items AS used_item
  WHERE used_item.service_order_id = NEW.service_order_id
    AND used_item.inventory_item_id = NEW.inventory_item_id;

  IF v_already_used_quantity + NEW.quantity > v_approved_quantity THEN
    RAISE EXCEPTION
      'A quantidade utilizada é maior que a quantidade aprovada para resolução nesta OS.';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.resolve_service_order_legacy_internal(p_service_order_id uuid, p_diagnosis text, p_solution text, p_used_items jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare
  v_order public.service_orders%rowtype;
  v_input record;
  v_existing public.service_order_used_items%rowtype;
  v_authorized numeric;
  v_user_id uuid := auth.uid();
  v_attempt_id uuid;
  v_attempt_number integer;
  v_solved_at timestamptz;
  v_direct boolean:=false;
  v_out uuid;
begin
  if v_user_id is null or not private.has_permission('orders.solve') then
    raise exception 'Você não possui permissão para solucionar esta OS.' using errcode = '42501';
  end if;
  if nullif(trim(coalesce(p_diagnosis, '')), '') is null and not exists (select 1 from public.service_orders os where os.id=p_service_order_id and os.order_rules_snapshot is not null and coalesce(os.order_rules_snapshot->'fields'->'diagnosis'->>'mode','required')<>'required') then
    raise exception 'Informe o diagnóstico antes de concluir a solução.';
  end if;
  if nullif(trim(coalesce(p_solution, '')), '') is null and not exists (select 1 from public.service_orders os where os.id=p_service_order_id and os.order_rules_snapshot is not null and coalesce(os.order_rules_snapshot->'fields'->'solution'->>'mode','required')<>'required') then
    raise exception 'Informe a solução antes de concluir a OS.';
  end if;
  if jsonb_typeof(coalesce(p_used_items, '[]'::jsonb)) <> 'array' then
    raise exception 'Produtos utilizados inválidos.';
  end if;
  if exists (
    select 1
    from jsonb_to_recordset(coalesce(p_used_items, '[]'::jsonb))
      as item(inventory_item_id uuid, quantity numeric)
    group by inventory_item_id
    having count(*) > 1
  ) then
    raise exception 'Não informe o mesmo produto mais de uma vez.';
  end if;

  select * into v_order
  from public.service_orders
  where id = p_service_order_id
  for update;
  if not found then raise exception 'OS não encontrada.' using errcode = 'P0002'; end if;
  if v_order.is_solved then
    raise exception 'Esta OS já foi solucionada e não pode ser solucionada novamente.';
  end if;
  if v_order.completed_at is not null then
    raise exception 'Uma OS fechada não pode ser solucionada novamente.' using errcode = '42501';
  end if;
  if v_order.cancelled_at is not null then
    raise exception 'Uma OS cancelada não pode ser solucionada.' using errcode = '42501';
  end if;

  v_direct:=not private.order_parts_request_required_v1(v_order.id);
  if v_direct then
    if exists(select 1 from private.service_order_direct_stock_ledger l where l.service_order_id=v_order.id and l.returned_at is null)
       or exists(select 1 from public.service_order_used_items u where u.service_order_id=v_order.id)
    then raise exception 'A OS possui peças utilizadas de uma execução anterior; revise os registros.'; end if;
    if exists (
      select 1 from private.order_direct_expected_products_v1(v_order.id) e
      full join jsonb_to_recordset(coalesce(p_used_items,'[]'::jsonb)) as u(inventory_item_id uuid,quantity numeric) using(inventory_item_id)
      where e.inventory_item_id is null or u.inventory_item_id is null or e.quantity is distinct from u.quantity or e.active is not true or e.available<e.quantity
    ) then raise exception 'Confira os produtos e quantidades da OS e o saldo disponível antes de solucionar.' using errcode='23514'; end if;
    if jsonb_array_length(coalesce(p_used_items,'[]'::jsonb))>0 and not private.has_effective_organization_permission(v_order.organization_id,'inventory.movements.create') then
      raise exception 'A baixa direta requer permissão para movimentar o estoque.' using errcode='42501'; end if;
  end if;

  if exists (
    select 1
    from public.service_order_part_request_items item
    join public.service_order_part_requests request on request.id = item.request_id
    where request.service_order_id = p_service_order_id
      and request.status = 'APPROVED'
      and request.purpose = 'RESOLUTION'
      and item.source_test_item_id is null
      and coalesce(item.approved_quantity, 0) > item.technician_received_quantity
  ) then
    raise exception 'Existem peças aprovadas para resolução que ainda não foram entregues e confirmadas ao técnico.';
  end if;

  if exists (
    select 1
    from public.service_order_part_request_items item
    join public.service_order_part_requests request on request.id = item.request_id
    where request.service_order_id = p_service_order_id
      and item.return_pending_quantity > 0
  ) then
    raise exception 'Existem devoluções aguardando recebimento pelo estoque.';
  end if;

  if exists (
    select 1
    from public.service_order_part_request_items test_item
    join public.service_order_part_requests test_request on test_request.id = test_item.request_id
    where test_request.service_order_id = p_service_order_id
      and test_request.purpose = 'TEST'
      and test_item.technician_received_quantity >
          test_item.returned_quantity + test_item.damaged_quantity + coalesce((
            select sum(greatest(
              coalesce(linked.approved_quantity, 0) - coalesce(linked.resolution_reverted_quantity, 0),
              0
            ))
            from public.service_order_part_request_items linked
            join public.service_order_part_requests linked_request on linked_request.id = linked.request_id
            where linked.source_test_item_id = test_item.id
              and linked_request.status = 'APPROVED'
          ), 0)
  ) then
    raise exception 'Existem peças de teste sem destino definitivo.';
  end if;

  if not v_direct and exists (
    select authorized.inventory_item_id
    from (
      select item.inventory_item_id,
        sum(case
          when item.source_test_item_id is not null then greatest(
            coalesce(item.approved_quantity, 0) - coalesce(item.resolution_reverted_quantity, 0),
            0
          )
          else greatest(item.technician_received_quantity - item.returned_quantity - item.damaged_quantity, 0)
        end) as quantity
      from public.service_order_part_request_items item
      join public.service_order_part_requests request on request.id = item.request_id
      where request.service_order_id = p_service_order_id
        and request.status = 'APPROVED'
        and request.purpose = 'RESOLUTION'
      group by item.inventory_item_id
    ) authorized
    where authorized.quantity <> coalesce((
      select sum((input_item ->> 'quantity')::numeric)
      from jsonb_array_elements(coalesce(p_used_items, '[]'::jsonb)) input_item
      where (input_item ->> 'inventory_item_id')::uuid = authorized.inventory_item_id
    ), 0)
  ) then
    raise exception 'Produtos utilizados deve corresponder às peças aprovadas, entregues e não devolvidas.';
  end if;

  for v_input in
    select *
    from jsonb_to_recordset(coalesce(p_used_items, '[]'::jsonb))
      as item(inventory_item_id uuid, quantity numeric)
    order by inventory_item_id
  loop
    if v_input.inventory_item_id is null or v_input.quantity is null or v_input.quantity <= 0 then
      raise exception 'Informe quantidades positivas para todos os produtos.';
    end if;

    if v_direct then
      v_out:=public.record_inventory_movement(v_order.organization_id,v_input.inventory_item_id,'OUT',v_input.quantity,
        null,null,'Baixa direta na solução da OS',null,v_order.id,'service_order',null,'un');
      insert into private.service_order_direct_stock_ledger(organization_id,service_order_id,inventory_item_id,quantity,out_movement_id,created_by)
      values(v_order.organization_id,v_order.id,v_input.inventory_item_id,v_input.quantity,v_out,v_user_id);
    else
    select coalesce(sum(case
      when item.source_test_item_id is not null then greatest(
        coalesce(item.approved_quantity, 0) - coalesce(item.resolution_reverted_quantity, 0),
        0
      )
      else greatest(item.technician_received_quantity - item.returned_quantity - item.damaged_quantity, 0)
    end), 0)
    into v_authorized
    from public.service_order_part_request_items item
    join public.service_order_part_requests request on request.id = item.request_id
    where request.service_order_id = p_service_order_id
      and request.status = 'APPROVED'
      and request.purpose = 'RESOLUTION'
      and item.inventory_item_id = v_input.inventory_item_id;

    if v_input.quantity <> v_authorized then
      raise exception 'Quantidade utilizada sem aprovação ou entrega correspondente.';
    end if;
    end if;

    select * into v_existing
    from public.service_order_used_items
    where service_order_id = p_service_order_id
      and inventory_item_id = v_input.inventory_item_id
    for update;

    if found then
      update public.service_order_used_items
      set quantity = v_input.quantity
      where id = v_existing.id;
    else
      insert into public.service_order_used_items (
        organization_id,
        service_order_id,
        inventory_item_id,
        quantity,
        created_by
      ) values (
        v_order.organization_id,
        p_service_order_id,
        v_input.inventory_item_id,
        v_input.quantity,
        v_user_id
      );
    end if;
  end loop;

  perform set_config('app.resolve_service_order', 'true', true);
  update public.service_orders
  set diagnosis = trim(p_diagnosis),
      solution = trim(p_solution),
      is_solved = true,
      updated_at = now()
  where id = p_service_order_id
  returning solved_at into v_solved_at;
  perform set_config('app.resolve_service_order', 'false', true);

  select coalesce(max(attempt_number), 0) + 1
  into v_attempt_number
  from public.service_order_solution_attempts
  where service_order_id = p_service_order_id;

  insert into public.service_order_solution_attempts (
    organization_id,
    service_order_id,
    attempt_number,
    diagnosis,
    solution,
    loose_parts,
    solved_at,
    solved_by
  ) values (
    v_order.organization_id,
    p_service_order_id,
    v_attempt_number,
    trim(p_diagnosis),
    trim(p_solution),
    (select loose_parts from public.service_orders where id = p_service_order_id),
    coalesce(v_solved_at, now()),
    v_user_id
  ) returning id into v_attempt_id;
  if v_direct then
    update private.service_order_direct_stock_ledger set solution_attempt_id=v_attempt_id where service_order_id=v_order.id and organization_id=v_order.organization_id and returned_at is null and solution_attempt_id is null;
  end if;

  insert into public.service_order_solution_attempt_items (
    solution_attempt_id,
    inventory_item_id,
    inventory_name_snapshot,
    unit_snapshot,
    quantity,
    unit_sale_price,
    total_sale_price
  )
  select
    v_attempt_id,
    used.inventory_item_id,
    inventory.name,
    coalesce(inventory.unit, 'un'),
    used.quantity,
    used.unit_sale_price,
    used.total_sale_price
  from public.service_order_used_items used
  join public.inventory_items inventory on inventory.id = used.inventory_item_id
  where used.service_order_id = p_service_order_id;

  return jsonb_build_object(
    'success', true,
    'service_order_id', p_service_order_id,
    'is_solved', true,
    'solution_attempt_id', v_attempt_id,
    'attempt_number', v_attempt_number
  );
end;
$function$;

CREATE FUNCTION private.undo_service_order_solution_impl_v2(p_service_order_id uuid, p_reason text,p_confirm_direct_return boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_order public.service_orders%rowtype;
  v_attempt public.service_order_solution_attempts%rowtype;
  v_item record;
  v_source public.service_order_part_request_items%rowtype;
  v_source_request public.service_order_part_requests%rowtype;
  v_contribution numeric;
  v_solution_count integer;
  v_direct boolean:=false;
  v_return_id uuid;
  v_direct_item record;
begin
  if v_user_id is null then
    raise exception 'Usuário não autenticado.' using errcode = '42501';
  end if;

  perform private.require_service_order_action(
    p_service_order_id,
    'orders.solve',
    'Você não possui permissão para desfazer a solução desta OS nesta empresa.'
  );

  if nullif(trim(coalesce(p_reason, '')), '') is null then
    raise exception 'Informe o motivo para desfazer a solução.' using errcode = '23514';
  end if;

  select * into v_order
  from public.service_orders
  where id = p_service_order_id
  for update;

  if not found then raise exception 'OS não encontrada.' using errcode = 'P0002'; end if;
  if v_order.cancelled_at is not null then
    raise exception 'Uma OS cancelada não pode ter a solução desfeita.' using errcode = '42501';
  end if;
  if v_order.completed_at is not null then
    raise exception 'Uma OS fechada não pode ter a solução desfeita.' using errcode = '42501';
  end if;
  if v_order.is_solved is not true then
    raise exception 'Esta OS não possui uma solução ativa para desfazer.';
  end if;

  select * into v_attempt
  from public.service_order_solution_attempts
  where service_order_id = p_service_order_id
    and reverted_at is null
  order by attempt_number desc
  limit 1
  for update;

  if not found then
    raise exception 'O registro da solução ativa não foi encontrado. Atualize os dados antes de tentar novamente.';
  end if;

  if exists (
    select 1
    from public.service_order_part_request_items item
    join public.service_order_part_requests request on request.id = item.request_id
    where request.service_order_id = p_service_order_id
      and item.return_pending_quantity > 0
  ) then
    raise exception 'Existem devoluções já pendentes nesta OS. Confirme o recebimento delas antes de desfazer a solução.';
  end if;

  v_direct:=exists(select 1 from private.service_order_direct_stock_ledger l where l.service_order_id=v_order.id and l.returned_at is null);
  if v_direct then
    if p_confirm_direct_return is distinct from true then
      raise exception 'Confirme a devolução física dos produtos para estornar a baixa direta.' using errcode='23514'; end if;
    if exists(select 1 from public.service_order_part_requests r where r.service_order_id=v_order.id) or exists(
      select 1 from (
       select inventory_item_id,quantity,solution_attempt_id from private.service_order_direct_stock_ledger
       where service_order_id=v_order.id and organization_id=v_order.organization_id and returned_at is null
      ) l full join (
       select inventory_item_id,quantity from public.service_order_used_items where service_order_id=v_order.id and organization_id=v_order.organization_id
      ) u using(inventory_item_id)
      where l.quantity is distinct from u.quantity or l.solution_attempt_id is distinct from v_attempt.id
    ) then raise exception 'As peças de baixa direta não conferem com a solução ativa.'; end if;
  end if;
  if not v_direct and exists (
    with authorized as (
      select item.inventory_item_id,
        sum(case
          when item.source_test_item_id is not null then greatest(
            coalesce(item.approved_quantity, 0) - coalesce(item.resolution_reverted_quantity, 0),
            0
          )
          else greatest(item.technician_received_quantity - item.returned_quantity - item.damaged_quantity, 0)
        end) as quantity
      from public.service_order_part_request_items item
      join public.service_order_part_requests request on request.id = item.request_id
      where request.service_order_id = p_service_order_id
        and request.status = 'APPROVED'
        and request.purpose = 'RESOLUTION'
      group by item.inventory_item_id
    ), used as (
      select inventory_item_id, quantity
      from public.service_order_used_items
      where service_order_id = p_service_order_id
    )
    select 1
    from authorized
    full join used using (inventory_item_id)
    where coalesce(authorized.quantity, 0) <> coalesce(used.quantity, 0)
  ) then
    raise exception 'As peças da OS mudaram depois da solução e não podem ser revertidas automaticamente. Regularize a custódia antes de continuar.';
  end if;

  insert into public.service_order_solution_attempt_items (
    solution_attempt_id,
    inventory_item_id,
    inventory_name_snapshot,
    unit_snapshot,
    quantity,
    unit_sale_price,
    total_sale_price
  )
  select
    v_attempt.id,
    used.inventory_item_id,
    inventory.name,
    coalesce(inventory.unit, 'un'),
    used.quantity,
    used.unit_sale_price,
    used.total_sale_price
  from public.service_order_used_items used
  join public.inventory_items inventory on inventory.id = used.inventory_item_id
  where used.service_order_id = p_service_order_id
  on conflict (solution_attempt_id, inventory_item_id) do nothing;

  insert into public.service_order_solution_attempt_media (
    solution_attempt_id,
    media_id,
    sort_order,
    file_name_snapshot
  )
  select
    v_attempt.id,
    order_media.media_id,
    order_media.sort_order,
    media.file_name
  from public.service_order_media order_media
  join public.media media on media.id = order_media.media_id
  where order_media.service_order_id = p_service_order_id
    and order_media.sort_order >= 1000
  on conflict (solution_attempt_id, media_id) do nothing;

  for v_item in
    select
      item.id,
      item.request_id,
      item.inventory_item_id,
      item.source_test_item_id,
      item.approved_quantity,
      item.resolution_reverted_quantity,
      item.technician_received_quantity,
      item.returned_quantity,
      item.damaged_quantity,
      request.organization_id,
      case
        when item.source_test_item_id is not null then greatest(
          coalesce(item.approved_quantity, 0) - coalesce(item.resolution_reverted_quantity, 0),
          0
        )
        else greatest(item.technician_received_quantity - item.returned_quantity - item.damaged_quantity, 0)
      end as contribution
    from public.service_order_part_request_items item
    join public.service_order_part_requests request on request.id = item.request_id
    where request.service_order_id = p_service_order_id
      and request.status = 'APPROVED'
      and request.purpose = 'RESOLUTION'
    order by item.created_at, item.id
    for update of item
  loop
    v_contribution := coalesce(v_item.contribution, 0);
    if v_contribution <= 0 then
      continue;
    end if;

    if v_item.source_test_item_id is null then
      update public.service_order_part_request_items
      set return_pending_quantity = return_pending_quantity + v_contribution,
          return_registered_at = now(),
          return_registered_by = v_user_id
      where id = v_item.id;

      insert into public.service_order_part_custody_events (
        organization_id,
        service_order_id,
        request_id,
        request_item_id,
        event_type,
        quantity,
        notes,
        created_by
      ) values (
        v_order.organization_id,
        p_service_order_id,
        v_item.request_id,
        v_item.id,
        'RETURN_REGISTERED',
        v_contribution,
        'Devolução automática após desfazer a solução da OS.',
        v_user_id
      );
    else
      select source_item.*
      into v_source
      from public.service_order_part_request_items source_item
      where source_item.id = v_item.source_test_item_id
      for update;

      if not found then
        raise exception 'A peça original de teste vinculada à solução não foi encontrada.';
      end if;

      select * into v_source_request
      from public.service_order_part_requests
      where id = v_source.request_id
      for update;

      if not found
         or v_source_request.service_order_id <> p_service_order_id
         or v_source_request.purpose <> 'TEST' then
        raise exception 'A origem de teste de uma das peças não é válida para esta OS.';
      end if;

      if v_source.inventory_item_id <> v_item.inventory_item_id then
        raise exception 'A peça de teste vinculada não corresponde ao produto utilizado.';
      end if;

      if v_source.returned_quantity
           + v_source.return_pending_quantity
           + v_source.damaged_quantity
           + v_contribution
         > v_source.technician_received_quantity then
        raise exception 'A peça de teste não possui quantidade física suficiente para registrar a devolução.';
      end if;

      update public.service_order_part_request_items
      set return_pending_quantity = return_pending_quantity + v_contribution,
          return_registered_at = now(),
          return_registered_by = v_user_id
      where id = v_source.id;

      update public.service_order_part_request_items
      set resolution_reverted_quantity = resolution_reverted_quantity + v_contribution
      where id = v_item.id;

      insert into public.service_order_part_custody_events (
        organization_id,
        service_order_id,
        request_id,
        request_item_id,
        event_type,
        quantity,
        notes,
        created_by
      ) values (
        v_order.organization_id,
        p_service_order_id,
        v_source_request.id,
        v_source.id,
        'RETURN_REGISTERED',
        v_contribution,
        'Devolução automática da peça de teste após desfazer a solução da OS.',
        v_user_id
      );
    end if;
  end loop;

  if v_direct then
    for v_direct_item in
      select l.id,l.inventory_item_id,l.quantity,coalesce(m.unit_cost,m.average_cost_before,0) as unit_cost
      from private.service_order_direct_stock_ledger l
      join public.inventory_movements m on m.id=l.out_movement_id and m.organization_id=l.organization_id and m.inventory_item_id=l.inventory_item_id
      where l.service_order_id=v_order.id and l.organization_id=v_order.organization_id and l.solution_attempt_id=v_attempt.id and l.returned_at is null
      order by l.inventory_item_id for update of l
    loop
      v_return_id:=public.record_inventory_movement(v_order.organization_id,v_direct_item.inventory_item_id,'IN',v_direct_item.quantity,
        null,v_direct_item.unit_cost,'Estorno de baixa direta após devolução física',null,v_order.id,'return',trim(p_reason),'un');
      update private.service_order_direct_stock_ledger set in_movement_id=v_return_id,returned_at=now() where id=v_direct_item.id;
    end loop;
  end if;

  update public.service_order_solution_attempts
  set reverted_at = now(),
      reverted_by = v_user_id,
      revert_reason = trim(p_reason)
  where id = v_attempt.id;

  delete from public.service_order_used_items
  where service_order_id = p_service_order_id;

  delete from public.service_order_media
  where service_order_id = p_service_order_id
    and sort_order >= 1000;

  perform set_config('app.resolve_service_order', 'true', true);
  update public.service_orders
  set diagnosis = null,
      solution = null,
      loose_parts = null,
      is_solved = false,
      updated_at = now()
  where id = p_service_order_id;
  perform set_config('app.resolve_service_order', 'false', true);

  select count(*)::integer
  into v_solution_count
  from public.service_order_solution_attempts
  where service_order_id = p_service_order_id;

  return jsonb_build_object(
    'success', true,
    'service_order_id', p_service_order_id,
    'reverted_attempt_id', v_attempt.id,
    'solution_count', v_solution_count,
    'parts_return_pending', not v_direct, 'direct_stock_returned',v_direct
  );
end;
$function$;

revoke all on function private.undo_service_order_solution_impl_v2(uuid,text,boolean) from public,anon,authenticated;
create or replace function public.undo_service_order_solution(p_service_order_id uuid,p_reason text)
returns jsonb language sql security definer set search_path='' as $$
 select private.undo_service_order_solution_impl_v2(p_service_order_id,p_reason,false);
$$;
create function public.undo_service_order_solution_v2(p_service_order_id uuid,p_reason text,p_confirm_direct_return boolean)
returns jsonb language sql security definer set search_path='' as $$
 select private.undo_service_order_solution_impl_v2(p_service_order_id,p_reason,p_confirm_direct_return);
$$;
revoke all on function public.undo_service_order_solution_v2(uuid,text,boolean) from public,anon;
grant execute on function public.undo_service_order_solution_v2(uuid,text,boolean) to authenticated,service_role;
