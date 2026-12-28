-- Pagamento na entrega: condições autorizadas no CRM e recebimento informado pelo motorista.
-- Aditiva: não apaga nem altera dados. Não cria lançamento nem baixa financeira.
-- O recebimento alimenta a conclusão da OS como "recebimento informado" (ver complete_service_order_v2).

set lock_timeout = '5s';

alter table public.logistics_jobs
  add column if not exists payment_amount numeric(14,2),
  add column if not exists payment_cash_amount numeric(14,2),
  add column if not exists payment_max_installments smallint not null default 1,
  add column if not exists payment_received jsonb;

alter table public.logistics_jobs
  add constraint logistics_jobs_payment_terms_check check (
    (payment_amount is null and payment_cash_amount is null and payment_max_installments = 1)
    or (collect_payment and kind = 'delivery' and payment_amount > 0
        and (payment_cash_amount is null or (payment_cash_amount > 0 and payment_cash_amount <= payment_amount))
        and payment_max_installments between 1 and 12)) not valid;
alter table public.logistics_jobs validate constraint logistics_jobs_payment_terms_check;

-- O recebimento (payment_received) não tem permissão de escrita para o cliente: só a função do motorista grava.
grant insert (payment_amount, payment_cash_amount, payment_max_installments) on table public.logistics_jobs to authenticated;

-- Parcelas que a empresa autoriza: à vista e as condições de pagamento ativas de Vendas.
create or replace function private.delivery_payment_installments(p_org uuid)
returns integer[] language sql stable security definer set search_path to '' as $$
  select array(select 1 union select p.installment_count from public.sales_payment_presets p
               where p.organization_id = p_org and p.is_active order by 1)
$$;

-- Total a cobrar da OS aberta, com a mesma base da conclusão, e o maior desconto que a conclusão aceitará.
create or replace function private.delivery_payment_base(p_org uuid, p_order uuid)
returns table(amount numeric, max_discount numeric) language plpgsql stable security definer set search_path to '' as $$
declare o public.service_orders%rowtype; s public.general_services%rowtype; charge boolean; parts numeric; price numeric;
begin
  select * into o from public.service_orders where organization_id = p_org and id = p_order;
  if not found then return; end if;
  select coalesce(st.charge_customer, true) into charge from public.service_types st where st.id = o.service_type_id and st.organization_id = p_org;
  if not coalesce(charge, true) or (o.return_root_id is not null and o.return_classification in ('covered', 'courtesy')) then
    amount := 0; max_discount := 0; return next; return;
  end if;
  if coalesce(o.commercial_pricing_enabled, false) then
    amount := coalesce(o.final_total, 0); max_discount := amount; return next; return;
  end if;
  select * into s from public.general_services where organization_id = p_org and id = o.general_service_id;
  price := case when coalesce(s.price_at_completion, false) then 0 else coalesce(round(s.price, 2), 0) end;
  select coalesce(round(sum(coalesce(u.total_sale_price, u.quantity * i.sale_price, 0)), 2), 0) into parts
    from public.service_order_used_items u left join public.inventory_items i on i.id = u.inventory_item_id
    where u.service_order_id = p_order;
  amount := round(price + parts, 2);
  max_discount := greatest(coalesce(s.max_discount_amount, 0), round(price * coalesce(s.max_discount_percentage, 0) / 100, 2));
  return next;
end $$;

create or replace function private.logistics_payment_options(p_org uuid, p_order uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare b record;
begin
  if (select auth.uid()) is null or not (
       private.can_access_field_tracking(p_org, 'field_tracking.manage')
    or (private.can_access_field_tracking(p_org, 'field_tracking.jobs.request_delivery')
        and private.has_effective_organization_permission(p_org, 'orders.view'))
    or private.has_effective_organization_permission(p_org, 'orders.complete')
    or private.can_access_shared_organization_resource(p_org, 'orders', 'manage')) then
    raise exception 'Sem permissão para configurar o pagamento na entrega.' using errcode = '42501';
  end if;
  select * into b from private.delivery_payment_base(p_org, p_order);
  if not found then raise exception 'OS não encontrada.' using errcode = 'P0002'; end if;
  return jsonb_build_object('suggested_amount', b.amount, 'max_discount', b.max_discount,
    'installments', to_jsonb(private.delivery_payment_installments(p_org)),
    'can_discount', private.has_effective_organization_permission(p_org, 'orders.complete'));
end $$;
create or replace function public.logistics_payment_options_v1(p_org uuid, p_order uuid)
returns jsonb language sql stable set search_path to '' as
$$ select private.logistics_payment_options(p_org, p_order) $$;

-- Vale para a solicitação (insert) e para a edição das condições.
create or replace function private.validate_delivery_payment_terms()
returns trigger language plpgsql security definer set search_path to '' as $$
declare b record;
begin
  if new.payment_amount is null then return new; end if;
  if tg_op = 'UPDATE' and (new.payment_amount, new.payment_cash_amount, new.payment_max_installments)
     is not distinct from (old.payment_amount, old.payment_cash_amount, old.payment_max_installments) then return new; end if;
  if not new.collect_payment or new.kind <> 'delivery' then
    raise exception 'Condições de pagamento valem só para entrega com pagamento.' using errcode = '23514';
  end if;
  if not (new.payment_max_installments = any(private.delivery_payment_installments(new.organization_id))) then
    raise exception 'Quantidade de parcelas não autorizada pela empresa.' using errcode = '23514';
  end if;
  if new.payment_cash_amount is not null and new.payment_cash_amount < new.payment_amount then
    if not private.has_effective_organization_permission(new.organization_id, 'orders.complete') then
      raise exception 'Somente quem pode concluir OS autoriza valor à vista com desconto.' using errcode = '42501';
    end if;
    select * into b from private.delivery_payment_base(new.organization_id, new.order_id);
    if new.payment_amount - new.payment_cash_amount > coalesce(b.max_discount, 0) then
      raise exception 'O desconto à vista ultrapassa o máximo permitido para este serviço: R$ %.',
        to_char(coalesce(b.max_discount, 0), 'FM999999990D00') using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
create or replace trigger c_validate_delivery_payment_terms
  before insert or update of payment_amount, payment_cash_amount, payment_max_installments on public.logistics_jobs
  for each row execute function private.validate_delivery_payment_terms();

create or replace function private.set_delivery_payment_terms(p_org uuid, p_job uuid, p_amount numeric, p_cash numeric, p_max integer)
returns void language plpgsql security definer set search_path to '' as $$
begin
  if (select auth.uid()) is null or not (private.can_access_field_tracking(p_org, 'field_tracking.view')
     and private.can_access_field_tracking(p_org, 'field_tracking.manage')) then
    raise exception 'Sem permissão para alterar o pagamento na entrega.' using errcode = '42501';
  end if;
  update public.logistics_jobs set payment_amount = round(p_amount, 2), payment_cash_amount = round(p_cash, 2),
         payment_max_installments = p_max
   where organization_id = p_org and id = p_job and kind = 'delivery' and collect_payment
     and status in ('requested', 'assigned', 'loaded', 'arrived') and payment_received is null;
  if not found then
    raise exception 'O pagamento já foi informado pelo motorista ou a entrega foi encerrada.' using errcode = '23514';
  end if;
end $$;
create or replace function public.logistics_set_payment_terms_v1(p_org uuid, p_job uuid, p_amount numeric, p_cash numeric default null, p_max integer default 1)
returns void language sql set search_path to '' as
$$ select private.set_delivery_payment_terms(p_org, p_job, p_amount, p_cash, p_max) $$;

create or replace function private.driver_payment_methods(p_org uuid)
returns jsonb language sql stable security definer set search_path to '' as $$
  select case when private.can_access_field_tracking(p_org, 'field_tracking.share') then
    coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'type', m.method_type) order by m.name, m.id)
      from public.financial_payment_methods m
      where m.organization_id = p_org and m.is_active and m.method_type <> 'boleto'), '[]'::jsonb)
  else '[]'::jsonb end
$$;
create or replace function public.driver_payment_methods_v1(p_org uuid)
returns jsonb language sql stable set search_path to '' as
$$ select private.driver_payment_methods(p_org) $$;

-- O motorista informa o que recebeu. Um registro por entrega; repetir a mesma operação não duplica.
-- p_seen_*: condições que estavam no aparelho. Se o CRM mudou depois, o registro é guardado e marcado
-- para conferência: o dinheiro já foi recebido e não pode se perder.
create or replace function private.driver_record_delivery_payment(
  p_org uuid, p_job uuid, p_op uuid, p_amount numeric, p_method uuid, p_installments integer, p_condition text,
  p_seen_amount numeric, p_seen_cash numeric, p_seen_max integer, p_at timestamptz)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare j public.logistics_jobs%rowtype; m public.financial_payment_methods%rowtype; uid uuid := (select auth.uid());
  receipt text; changed boolean; received numeric := round(p_amount, 2); result jsonb;
begin
  select * into j from public.logistics_jobs where organization_id = p_org and id = p_job for update;
  if uid is null or not found or not private.owns_logistics_shift(p_org, j.shift_id) then
    raise exception 'Entrega indisponível para este motorista.' using errcode = '42501';
  end if;
  if j.payment_received->>'op' = p_op::text then return j.payment_received; end if;
  -- Sem valor no CRM mas com valor visto no aparelho: o CRM retirou enquanto o motorista estava offline.
  if j.kind <> 'delivery' or not j.collect_payment then
    raise exception 'Esta entrega não tem pagamento a receber.' using errcode = '23514';
  end if;
  if j.status not in ('assigned', 'loaded', 'arrived') then
    raise exception 'A entrega já foi encerrada.' using errcode = '23514';
  end if;
  if p_condition not in ('normal', 'cash') or p_seen_amount is null or p_seen_amount <= 0
     or (p_seen_cash is not null and (p_seen_cash <= 0 or p_seen_cash > p_seen_amount))
     or coalesce(p_seen_max, 0) not between 1 and 12 then
    raise exception 'Condições de pagamento inválidas.' using errcode = '22023';
  end if;
  if p_condition = 'cash' and (p_seen_cash is null or received <> p_seen_cash or p_installments <> 1) then
    raise exception 'O valor à vista é pago de uma vez e no valor autorizado.' using errcode = '23514';
  end if;
  if coalesce(received, 0) <= 0 or (p_condition = 'normal' and received > p_seen_amount) then
    raise exception 'O valor recebido precisa ser maior que zero e não passar do autorizado.' using errcode = '23514';
  end if;
  select * into m from public.financial_payment_methods where organization_id = p_org and id = p_method and method_type <> 'boleto';
  if not found then raise exception 'Forma de pagamento inválida.' using errcode = '23503'; end if;
  if coalesce(p_installments, 0) < 1 or p_installments > p_seen_max or (p_installments > 1 and m.method_type <> 'credit_card') then
    raise exception 'Quantidade de parcelas não autorizada.' using errcode = '23514';
  end if;
  select x.name into receipt from storage.objects x where x.bucket_id = 'logistics-evidence'
    and x.name like p_org::text || '/' || p_job::text || '/' || uid::text || '/payment-%'
    and x.created_at >= coalesce(j.assigned_at, j.created_at)
    order by x.created_at desc, x.name limit 1;
  if receipt is null then raise exception 'Anexe a foto do comprovante de pagamento.' using errcode = '23514'; end if;

  changed := (j.payment_amount, j.payment_cash_amount, j.payment_max_installments::integer)
             is distinct from (round(p_seen_amount, 2), round(p_seen_cash, 2), p_seen_max);
  result := jsonb_build_object('op', p_op, 'amount', received, 'condition', p_condition,
    'method_id', m.id, 'method_name', m.name, 'method_type', m.method_type, 'installments', p_installments,
    'terms', jsonb_build_object('amount', round(p_seen_amount, 2), 'cash_amount', round(p_seen_cash, 2), 'max_installments', p_seen_max),
    'conflict', changed, 'receipt_path', receipt, 'driver_user_id', uid,
    'paid_at', least(coalesce(p_at, now()), now()), 'recorded_at', now());
  update public.logistics_jobs set payment_received = result where organization_id = p_org and id = p_job;
  return result;
end $$;
create or replace function public.driver_record_delivery_payment_v1(
  p_org uuid, p_job uuid, p_op uuid, p_amount numeric, p_method uuid, p_installments integer, p_condition text,
  p_seen_amount numeric, p_seen_cash numeric default null, p_seen_max integer default 1, p_at timestamptz default null)
returns jsonb language sql set search_path to '' as
$$ select private.driver_record_delivery_payment(p_org, p_job, p_op, p_amount, p_method, p_installments, p_condition,
     p_seen_amount, p_seen_cash, p_seen_max, p_at) $$;

-- As duas validações existentes recusam alteração que não muda a etapa. Condições e recebimento
-- não mudam a etapa: passam só quando nada além das colunas de pagamento mudou. Clientes não têm
-- permissão de UPDATE nessas colunas; só as funções acima gravam nelas. Restante igual à versão vigente.
create or replace function private.guard_logistics_driver_transition()
returns trigger language plpgsql set search_path to '' as $function$
begin
  if tg_op='UPDATE' then
    if to_jsonb(new) is distinct from to_jsonb(old)
       and to_jsonb(new) - '{payment_amount,payment_cash_amount,payment_max_installments,payment_received}'::text[]
         = to_jsonb(old) - '{payment_amount,payment_cash_amount,payment_max_installments,payment_received}'::text[] then
      return new;
    end if;
  end if;
  if private.can_access_field_tracking(old.organization_id,'field_tracking.view') and private.can_access_field_tracking(old.organization_id,'field_tracking.manage') then return new; end if;
  if not private.owns_logistics_shift(old.organization_id,old.shift_id)
     or new.shift_id is distinct from old.shift_id or new.status not in ('loaded','arrived','collected','delivered') then
    raise exception 'Etapa reservada à gestão logística.';
  end if;
  return new;
end $function$;

create or replace function private.validate_logistics_job()
returns trigger language plpgsql set search_path to '' as $function$
begin
  if tg_op='UPDATE' then
    if to_jsonb(new) is distinct from to_jsonb(old)
       and to_jsonb(new) - '{payment_amount,payment_cash_amount,payment_max_installments,payment_received}'::text[]
         = to_jsonb(old) - '{payment_amount,payment_cash_amount,payment_max_installments,payment_received}'::text[] then
      return new;
    end if;
  end if;
  if tg_op='INSERT' then
    if new.order_id is not null then
      select o.os_number into new.order_number from public.service_orders o where o.organization_id=new.organization_id and o.id=new.order_id and o.cancelled_at is null;
      if not found then raise exception 'OS não disponível nesta empresa.'; end if;
    end if;
    new.events := jsonb_build_array(jsonb_build_object('status','requested','at',now(),'actor',auth.uid()));
    return new;
  end if;
  if old.status='assigned' and new.status='requested' and old.shift_id is not null and new.shift_id is null and new.assigned_at is null
     and (to_jsonb(new)-array['status','shift_id','assigned_at'])=(to_jsonb(old)-array['status','shift_id','assigned_at'])
     and auth.uid() is not null and private.can_access_field_tracking(old.organization_id,'field_tracking.view') and private.can_access_field_tracking(old.organization_id,'field_tracking.manage')
     and exists(select 1 from public.logistics_shifts s where s.organization_id=old.organization_id and s.id=old.shift_id and s.ended_at is not null and s.cancel_reason is not null) then
    new.last_actor:=auth.uid();
    new.events:=old.events||jsonb_build_array(jsonb_build_object('action','journey_cancelled','status','requested','at',now(),'actor',auth.uid(),'shift_id',old.shift_id));
    return new;
  end if;
  if new.kind is distinct from old.kind or new.address is distinct from old.address
     or (old.status='requested' and old.order_id is not null and new.status=old.status and new.notes is not distinct from old.notes
         and (new.window_start is distinct from old.window_start or new.window_end is distinct from old.window_end)) then
    if auth.uid() is null or not (private.can_access_field_tracking(old.organization_id,'field_tracking.view') and private.can_access_field_tracking(old.organization_id,'field_tracking.manage')) then
      raise exception 'Somente a gestão pode editar a solicitação.';
    end if;
    if old.status<>'requested' or old.shift_id is not null or old.order_id is null
       or new.status is distinct from old.status or new.shift_id is distinct from old.shift_id
       or new.order_id is distinct from old.order_id or new.organization_id is distinct from old.organization_id
       or new.recipient is distinct from old.recipient or new.notes is distinct from old.notes
       or not exists(select 1 from public.service_orders o where o.id=old.order_id and o.organization_id=old.organization_id and o.cancelled_at is null) then
      raise exception 'A solicitação já foi atribuída ou não pode ser editada.';
    end if;
    if new.kind not in ('pickup','delivery') or length(btrim(coalesce(new.address,''))) not between 5 and 1000 then
      raise exception 'Informe a operação e o endereço.';
    end if;
    if new.window_start is null or new.window_end is null then
      if new.kind<>'pickup' or new.window_start is not null or new.window_end is not null then raise exception 'Informe o período do agendamento.'; end if;
    elsif new.window_end<=new.window_start or ((new.window_start is distinct from old.window_start or new.window_end is distinct from old.window_end) and new.window_end<=now()) then
      raise exception 'Informe uma janela futura válida.';
    end if;
    new.last_actor:=auth.uid();
    new.events:=old.events||jsonb_build_array(jsonb_build_object('action','edited','status',old.status,'at',now(),'actor',auth.uid(),
      'previous_kind',old.kind,'kind',new.kind,'previous_address',old.address,'address',new.address,
      'previous_start',old.window_start,'previous_end',old.window_end,'window_start',new.window_start,'window_end',new.window_end));
    return new;
  end if;
  if new.order_id is distinct from old.order_id then
    if not (private.can_access_field_tracking(old.organization_id,'field_tracking.view') and private.can_access_field_tracking(old.organization_id,'field_tracking.manage')) or old.order_id is not null or new.order_id is null or old.kind<>'pickup' or old.status<>'received' or new.status is distinct from old.status or new.shift_id is distinct from old.shift_id or new.window_start is distinct from old.window_start or new.window_end is distinct from old.window_end or new.recipient is distinct from old.recipient or new.notes is distinct from old.notes then raise exception 'Vínculo de OS não permitido.'; end if;
    select o.os_number into new.order_number from public.service_orders o where o.organization_id=new.organization_id and o.id=new.order_id and o.cancelled_at is null;
    if not found then raise exception 'OS não disponível nesta empresa.'; end if;
    new.last_actor:=auth.uid();
    new.events:=old.events||jsonb_build_array(jsonb_build_object('action','order_linked','status',old.status,'at',now(),'actor',auth.uid(),'order_id',new.order_id,'order_number',new.order_number));
    return new;
  end if;
  if old.status in ('received','delivered','cancelled') then raise exception 'Operação já encerrada.'; end if;
  if new.window_start is distinct from old.window_start or new.window_end is distinct from old.window_end then
    if not (private.can_access_field_tracking(old.organization_id,'field_tracking.view') and private.can_access_field_tracking(old.organization_id,'field_tracking.manage')) then raise exception 'Somente a gestão pode reagendar.'; end if;
    if old.status not in ('requested','assigned','arrived','loaded') or new.status is distinct from old.status or new.shift_id is distinct from old.shift_id or new.recipient is distinct from old.recipient then raise exception 'Reagendamento indisponível nesta etapa.'; end if;
    if new.window_end<=new.window_start or new.window_end<=now() or length(btrim(coalesce(new.notes,'')))=0 then raise exception 'Informe uma janela futura válida e o motivo.'; end if;
    new.last_actor:=auth.uid();
    new.events:=old.events||jsonb_build_array(jsonb_build_object('status',old.status,'action','rescheduled','at',now(),'actor',auth.uid(),'previous_start',old.window_start,'previous_end',old.window_end,'window_start',new.window_start,'window_end',new.window_end,'notes',new.notes));
    return new;
  end if;
  if new.status=old.status then raise exception 'Informe a próxima etapa.'; end if;
  if not (
    (old.status='requested' and new.status in ('assigned','cancelled')) or
    (old.status='assigned' and new.status='cancelled') or
    (old.kind='pickup' and old.status='assigned' and new.status='arrived') or
    (old.kind='pickup' and old.status in ('assigned','arrived') and new.status='collected') or
    (old.kind='pickup' and old.status='collected' and new.status='received') or
    (old.kind='delivery' and old.status='assigned' and new.status='loaded') or
    (old.kind='delivery' and old.status='loaded' and new.status='arrived') or
    (old.kind='delivery' and old.status in ('assigned','loaded','arrived') and new.status='delivered')
  ) then raise exception 'Transição logística inválida.'; end if;
  if new.status='assigned' then
    perform 1 from public.logistics_shifts s where s.organization_id=new.organization_id and s.id=new.shift_id and s.ended_at is null for share;
    if not found then raise exception 'Selecione uma jornada aberta.'; end if;
    new.assigned_at := now();
  elsif new.shift_id is distinct from old.shift_id then raise exception 'Não é permitido trocar a jornada nesta etapa.';
  end if;
  if new.status='cancelled' and length(btrim(coalesce(new.notes,'')))=0 then raise exception 'Informe o motivo do cancelamento.'; end if;
  if new.status in ('collected','received','delivered','loaded') and length(btrim(coalesce(new.recipient,'')))=0 then raise exception 'Informe quem entregou ou recebeu o aparelho.'; end if;
  if new.status='loaded' then new.loaded_at:=now(); end if;
  if new.status='arrived' then new.arrived_at:=now(); end if;
  if new.status='collected' then new.collected_at:=now(); end if;
  if new.status in ('received','delivered','cancelled') then new.finished_at:=now(); end if;
  new.last_actor:=auth.uid();
  new.events := old.events || jsonb_build_array(jsonb_build_object('status',new.status,'at',now(),'actor',auth.uid(),'recipient',case when new.status in ('loaded','collected','received','delivered') then new.recipient else null end,'notes',new.notes));
  return new;
end $function$;

-- Motorista não confirma entrega com valor definido sem informar o recebimento. A confirmação
-- administrativa do CRM continua como está. Entregas sem valor (criadas antes) não mudam.
create or replace function private.require_delivery_payment_record()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.status = 'delivered' and old.status is distinct from 'delivered' and old.collect_payment
     and old.payment_amount is not null and old.payment_received is null
     and private.owns_logistics_shift(old.organization_id, old.shift_id) then
    raise exception 'Atualize o aplicativo e informe o pagamento recebido para confirmar esta entrega.' using errcode = '23514';
  end if;
  return new;
end $$;
create or replace trigger ac_require_delivery_payment_record
  before update of status on public.logistics_jobs
  for each row execute function private.require_delivery_payment_record();

-- Conclusão da OS: quem conclui pode não ter acesso à Logística, mas precisa ver o que já foi recebido.
create or replace function private.order_delivery_payment(p_org uuid, p_order uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if (select auth.uid()) is null or not (
       private.has_effective_organization_permission(p_org, 'orders.complete')
    or private.can_access_shared_organization_resource(p_org, 'orders', 'manage')) then
    raise exception 'Sem permissão para concluir a OS.' using errcode = '42501';
  end if;
  return (select j.payment_received || jsonb_build_object('job_id', j.id, 'status', j.status,
            'driver_name', (select e.full_name from public.employees e
              where e.organization_id = j.organization_id and e.profile_id = (j.payment_received->>'driver_user_id')::uuid limit 1))
          from public.logistics_jobs j
          where j.organization_id = p_org and j.order_id = p_order and j.kind = 'delivery' and j.payment_received is not null
          order by (j.status = 'cancelled'), j.payment_received->>'recorded_at' desc limit 1);
end $$;
create or replace function public.order_delivery_payment_v1(p_org uuid, p_order uuid)
returns jsonb language sql stable set search_path to '' as
$$ select private.order_delivery_payment(p_org, p_order) $$;

revoke all on function private.delivery_payment_installments(uuid) from public, anon, authenticated, service_role;
revoke all on function private.delivery_payment_base(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.validate_delivery_payment_terms() from public, anon, authenticated, service_role;
revoke all on function private.require_delivery_payment_record() from public, anon, authenticated, service_role;
revoke all on function private.logistics_payment_options(uuid, uuid), public.logistics_payment_options_v1(uuid, uuid),
  private.set_delivery_payment_terms(uuid, uuid, numeric, numeric, integer), public.logistics_set_payment_terms_v1(uuid, uuid, numeric, numeric, integer),
  private.driver_payment_methods(uuid), public.driver_payment_methods_v1(uuid),
  private.driver_record_delivery_payment(uuid, uuid, uuid, numeric, uuid, integer, text, numeric, numeric, integer, timestamptz),
  public.driver_record_delivery_payment_v1(uuid, uuid, uuid, numeric, uuid, integer, text, numeric, numeric, integer, timestamptz),
  private.order_delivery_payment(uuid, uuid), public.order_delivery_payment_v1(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.logistics_payment_options(uuid, uuid), public.logistics_payment_options_v1(uuid, uuid),
  private.set_delivery_payment_terms(uuid, uuid, numeric, numeric, integer), public.logistics_set_payment_terms_v1(uuid, uuid, numeric, numeric, integer),
  private.driver_payment_methods(uuid), public.driver_payment_methods_v1(uuid),
  private.driver_record_delivery_payment(uuid, uuid, uuid, numeric, uuid, integer, text, numeric, numeric, integer, timestamptz),
  public.driver_record_delivery_payment_v1(uuid, uuid, uuid, numeric, uuid, integer, text, numeric, numeric, integer, timestamptz),
  private.order_delivery_payment(uuid, uuid), public.order_delivery_payment_v1(uuid, uuid)
  to authenticated;

-- Aplicativo: condições nas paradas e formas de pagamento (chaves novas; versões antigas ignoram).
CREATE OR REPLACE FUNCTION public.driver_app_snapshot_v1(p_org uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
declare uid uuid:=(select auth.uid()); ctx jsonb; sid uuid; jobs jsonb; plan jsonb;
begin
 if uid is null then return null; end if;
 ctx:=private.driver_portal_context(p_org);
 if ctx is null then return null; end if;
 sid:=(ctx->'shift'->>'id')::uuid;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.window_start nulls last,x.id),'[]'::jsonb) into jobs from (
  select j.id,j.order_id,j.order_number,j.kind,j.status,j.address,j.window_start,j.window_end,j.notes,j.recipient,j.collect_payment,j.payment_amount,j.payment_cash_amount,j.payment_max_installments,
   j.loaded_at,j.arrived_at,j.collected_at,j.finished_at,
   case when j.status in ('assigned','loaded','arrived') then coalesce(j.pickup_contact,nullif(c.full_name,''),c.trade_name,c.legal_name) end as customer_name,
   case when j.status in ('assigned','loaded','arrived') then coalesce(j.pickup_phone,nullif(c.whatsapp,''),c.phone) end as customer_phone,
   jsonb_build_object(
    'type',coalesce(nullif(ce.equipment_type_name,''),et.name,split_part(j.pickup_equipment,' · ',1)),
    'brand',coalesce(nullif(ce.equipment_brand_name,''),eb.name,nullif(split_part(j.pickup_equipment,' · ',2),'')),
    'model',coalesce(nullif(ce.equipment_model_name,''),em.name,o.model),
    'serial_number',ce.serial_number) as equipment,
   case when j.kind='delivery' and j.status in ('assigned','loaded','arrived') then (
     select m.storage_path from public.service_order_media l
     join public.media m on m.id=l.media_id and m.organization_id=j.organization_id
     where l.service_order_id=o.id and l.sort_order>=500 and l.sort_order<1000
       and m.bucket_id='service-images' and nullif(m.storage_path,'') is not null
     order by l.sort_order,l.id limit 1) end as label_path,
   case when j.kind='delivery' and j.order_id is not null then private.order_released_for_delivery(j.organization_id,j.order_id) else true end as released,
   (select d.started_at from public.logistics_displacements d where d.organization_id=j.organization_id and d.job_id=j.id) as displacement_at,
   exists(select 1 from storage.objects x where x.bucket_id='logistics-evidence'
     and x.name like j.organization_id::text||'/'||j.id::text||'/'||uid::text||'/photo-%'
     and x.created_at>=coalesce(j.arrived_at,j.created_at)) as has_photo
  from public.logistics_jobs j
  left join public.service_orders o on o.organization_id=j.organization_id and o.id=j.order_id
  left join public.customers c on c.organization_id=j.organization_id and c.id=o.customer_id
  left join public.customer_equipments ce on ce.id=o.customer_equipment_id and ce.organization_id=j.organization_id
  left join public.equipment_types et on et.id=coalesce(o.equipment_type_id,j.pickup_equipment_type_id) and et.organization_id=j.organization_id
  left join public.equipment_brands eb on eb.id=o.equipment_brand_id and eb.organization_id=j.organization_id
  left join public.equipment_models em on em.id=o.equipment_model_id and em.organization_id=j.organization_id
  where j.organization_id=p_org and j.shift_id=sid
  order by j.window_start nulls last,j.id limit 201
 ) x;
 select to_jsonb(p) into plan from (
  select rp.stops,rp.origin_address,rp.origin_lat,rp.origin_lon,rp.destination,rp.return_to_origin
  from public.logistics_route_plans rp where rp.organization_id=p_org and rp.shift_id=sid
  order by rp.created_at desc,rp.id desc limit 1) p;
 return ctx || jsonb_build_object('payment_methods',private.driver_payment_methods(p_org),'jobs',jobs,'plan',coalesce(plan,'{}'::jsonb),'server_time',now());
end $$;

notify pgrst, 'reload schema';
reset lock_timeout;
