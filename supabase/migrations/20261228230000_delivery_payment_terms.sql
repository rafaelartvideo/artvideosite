-- Pagamento na entrega: condições autorizadas no CRM e recebimento informado pelo motorista.
-- Aditiva: não apaga nem altera dados. Não cria lançamento nem baixa financeira.
-- O recebimento alimenta a conclusão da OS como "recebimento informado" (ver complete_service_order_v2).
-- Reversão: docs/android-entrega-pagamento-rollback.sql.

set lock_timeout = '5s';

alter table public.logistics_jobs
  add column if not exists payment_amount numeric(14,2),
  add column if not exists payment_cash_amount numeric(14,2),
  add column if not exists payment_max_installments smallint not null default 1,
  add column if not exists payment_received jsonb,
  add column if not exists payment_authorized jsonb;

alter table public.logistics_jobs
  add constraint logistics_jobs_payment_terms_check check (
    (payment_amount is null and payment_cash_amount is null and payment_max_installments = 1)
    or (collect_payment and kind = 'delivery' and payment_amount > 0 and payment_amount <> 'NaN'::numeric
        and (payment_cash_amount is null or (payment_cash_amount > 0 and payment_cash_amount <= payment_amount))
        and payment_max_installments between 1 and 12)) not valid;
alter table public.logistics_jobs validate constraint logistics_jobs_payment_terms_check;

-- O recebimento (payment_received) e o teto já autorizado (payment_authorized) não têm permissão de escrita
-- para o cliente: só as funções do banco gravam.
grant insert (payment_amount, payment_cash_amount, payment_max_installments) on table public.logistics_jobs to authenticated;

-- Parcelas que a empresa autoriza: à vista e as condições de pagamento ativas de Vendas.
create or replace function private.delivery_payment_installments(p_org uuid)
returns integer[] language sql stable security definer set search_path to '' as $$
  select array(select 1 union select p.installment_count from public.sales_payment_presets p
               where p.organization_id = p_org and p.is_active order by 1)
$$;

-- Total a cobrar da OS aberta (nulo quando o preço só é definido na conclusão) e os limites de desconto que
-- a conclusão aceitará: em reais (max_amount) ou em percentual sobre o serviço (max_pct sobre price).
create or replace function private.delivery_payment_base(p_org uuid, p_order uuid)
returns table(amount numeric, max_discount numeric, price numeric, max_amount numeric, max_pct numeric)
language plpgsql stable security definer set search_path to '' as $$
declare o public.service_orders%rowtype; s public.general_services%rowtype; charge boolean; parts numeric; unknown boolean;
begin
  select * into o from public.service_orders x where x.organization_id = p_org and x.id = p_order;
  if not found then return; end if;
  select coalesce(st.charge_customer, true) into charge from public.service_types st where st.id = o.service_type_id and st.organization_id = p_org;
  price := 0; max_pct := 0;
  if not coalesce(charge, true) or (o.return_root_id is not null and o.return_classification in ('covered', 'courtesy')) then
    amount := 0; max_discount := 0; max_amount := 0; return next; return;
  end if;
  if coalesce(o.commercial_pricing_enabled, false) then
    amount := coalesce(o.final_total, 0); max_discount := amount; max_amount := amount; return next; return;
  end if;
  select * into s from public.general_services g where g.organization_id = p_org and g.id = o.general_service_id;
  unknown := not found or coalesce(s.price_at_completion, false) or s.price is null;
  price := case when unknown then 0 else round(s.price, 2) end;
  select coalesce(round(sum(coalesce(u.total_sale_price, u.quantity * i.sale_price, 0)), 2), 0) into parts
    from public.service_order_used_items u left join public.inventory_items i on i.id = u.inventory_item_id
    where u.service_order_id = p_order;
  amount := case when unknown then null else round(price + parts, 2) end;
  max_amount := coalesce(s.max_discount_amount, 0);
  max_pct := coalesce(s.max_discount_percentage, 0);
  max_discount := greatest(max_amount, round(price * max_pct / 100, 2));
  return next;
end $$;

-- O que a OS já recebeu antes desta entrega: baixas no Financeiro, recibos avulsos (sem lançamento, para não
-- contar duas vezes) e o que motoristas receberam em outras entregas da mesma OS.
create or replace function private.delivery_payment_paid(p_org uuid, p_order uuid, p_job uuid)
returns numeric language sql stable security definer set search_path to '' as $$
  select coalesce((select sum(i.settled_amount) from public.financial_entries f
           join public.financial_installments i on i.financial_entry_id = f.id and i.organization_id = f.organization_id
           where f.organization_id = p_org and f.origin_type = 'service_order' and f.origin_reference = p_order::text
             and f.entry_type = 'receivable' and f.cancelled_at is null and f.reversed_at is null), 0)
       + coalesce((select sum(r.total_amount) from public.financial_receipts r
           where r.organization_id = p_org and r.service_order_id = p_order and r.direction = 'received'
             and r.financial_entry_id is null), 0)
       + coalesce((select sum((j.payment_received->>'amount')::numeric) from public.logistics_jobs j
           where j.organization_id = p_org and j.order_id = p_order and j.kind = 'delivery'
             and j.id is distinct from p_job and j.payment_received is not null), 0)
$$;

-- Saldo a receber. Nulo quando não há OS ou o preço ainda não está definido.
create or replace function private.delivery_payment_balance(p_org uuid, p_order uuid, p_job uuid)
returns numeric language sql stable security definer set search_path to '' as $$
  select case when b.amount is not null
    then greatest(b.amount - private.delivery_payment_paid(p_org, p_order, p_job), 0) end
  from private.delivery_payment_base(p_org, p_order) b
$$;

-- O que vale hoje para o motorista: nunca acima do saldo. O desconto à vista autorizado é mantido em reais.
create or replace function private.delivery_payment_effective(p_org uuid, p_job uuid)
returns table(amount numeric, cash numeric, max_installments integer)
language sql stable security definer set search_path to '' as $$
  select case when x.due > 0 then x.due end,
         case when x.due > 0 and x.discount > 0 and x.due > x.discount then x.due - x.discount end,
         case when x.due > 0 then x.installments else 1 end
  from (select least(j.payment_amount, private.delivery_payment_balance(j.organization_id, j.order_id, j.id)) as due,
               j.payment_amount - j.payment_cash_amount as discount,
               j.payment_max_installments::integer as installments
        from public.logistics_jobs j
        where j.organization_id = p_org and j.id = p_job and j.payment_amount is not null) x
$$;

create or replace function private.logistics_payment_options(p_org uuid, p_order uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare b record;
begin
  if (select auth.uid()) is null or not (
       private.can_access_field_tracking(p_org, 'field_tracking.manage')
    or (private.can_access_field_tracking(p_org, 'field_tracking.jobs.request_delivery')
        and private.has_effective_organization_permission(p_org, 'orders.view'))
    or private.has_effective_organization_permission(p_org, 'orders.complete')) then
    raise exception 'Sem permissão para configurar o pagamento na entrega.' using errcode = '42501';
  end if;
  select * into b from private.delivery_payment_base(p_org, p_order);
  if not found then raise exception 'OS não encontrada.' using errcode = 'P0002'; end if;
  return jsonb_build_object('suggested_amount', private.delivery_payment_balance(p_org, p_order, null),
    'total', b.amount, 'paid', private.delivery_payment_paid(p_org, p_order, null), 'max_discount', b.max_discount,
    'installments', to_jsonb(private.delivery_payment_installments(p_org)),
    'can_discount', private.has_effective_organization_permission(p_org, 'orders.complete'));
end $$;
create or replace function public.logistics_payment_options_v1(p_org uuid, p_order uuid)
returns jsonb language sql stable set search_path to '' as
$$ select private.logistics_payment_options(p_org, p_order) $$;

-- Vale para a solicitação (insert) e para a edição das condições. Quem solicita entrega cobra o saldo; cobrar
-- menos ou dar desconto à vista exige a permissão de concluir OS, a mesma que concede desconto na conclusão.
create or replace function private.validate_delivery_payment_terms()
returns trigger language plpgsql security definer set search_path to '' as $$
declare b record; diff numeric; due numeric; can boolean; amount_changed boolean;
begin
  if new.payment_amount is null then return new; end if;
  if tg_op = 'UPDATE' and (new.payment_amount, new.payment_cash_amount, new.payment_max_installments)
     is not distinct from (old.payment_amount, old.payment_cash_amount, old.payment_max_installments) then return new; end if;
  amount_changed := tg_op = 'INSERT';
  if tg_op = 'UPDATE' then amount_changed := new.payment_amount is distinct from old.payment_amount; end if;
  if not new.collect_payment or new.kind <> 'delivery' then
    raise exception 'Condições de pagamento valem só para entrega com pagamento.' using errcode = '23514';
  end if;
  if not (new.payment_max_installments = any(private.delivery_payment_installments(new.organization_id))) then
    raise exception 'Quantidade de parcelas não autorizada pela empresa.' using errcode = '23514';
  end if;
  can := private.has_effective_organization_permission(new.organization_id, 'orders.complete');
  due := private.delivery_payment_balance(new.organization_id, new.order_id, new.id);
  if due is null then
    if amount_changed and not can then
      raise exception 'O valor desta OS ainda não está definido: somente quem pode concluir OS informa a cobrança.' using errcode = '42501';
    end if;
  else
    if due <= 0 then raise exception 'Não há saldo a receber nesta OS.' using errcode = '23514'; end if;
    if new.payment_amount > due then
      raise exception 'O valor passa do saldo a receber da OS: R$ %.', to_char(due, 'FM999999990D00') using errcode = '23514';
    end if;
    if amount_changed and new.payment_amount < due and not can then
      raise exception 'Somente quem pode concluir OS autoriza cobrar menos que o saldo da OS.' using errcode = '42501';
    end if;
  end if;
  if new.payment_cash_amount is not null and new.payment_cash_amount < new.payment_amount then
    if not can then
      raise exception 'Somente quem pode concluir OS autoriza valor à vista com desconto.' using errcode = '42501';
    end if;
    select * into b from private.delivery_payment_base(new.organization_id, new.order_id);
    diff := new.payment_amount - new.payment_cash_amount;
    -- O desconto precisa caber em um dos dois modos da conclusão; em percentual, sem sobrar centavo.
    if diff > coalesce(b.max_amount, 0) and not (coalesce(b.price, 0) > 0
         and round(diff * 100 / b.price, 2) <= b.max_pct and round(b.price * round(diff * 100 / b.price, 2) / 100, 2) = diff) then
      raise exception 'O desconto à vista ultrapassa o máximo permitido para este serviço: R$ %.',
        to_char(coalesce(b.max_discount, 0), 'FM999999990D00') using errcode = '23514';
    end if;
  end if;
  -- Teto do que já foi autorizado: um recebimento offline pode usar condições antigas, nunca acima delas.
  if tg_op = 'INSERT' then
    new.payment_authorized := jsonb_build_object('amount', new.payment_amount, 'installments', new.payment_max_installments);
  else
    new.payment_authorized := jsonb_build_object(
      'amount', greatest((old.payment_authorized->>'amount')::numeric, new.payment_amount),
      'installments', greatest((old.payment_authorized->>'installments')::integer, new.payment_max_installments));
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
  if p_amount is null then
    raise exception 'Informe o valor do pagamento.' using errcode = '23514';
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

-- Motorista que esteve nesta entrega, mesmo depois de encerrada, cancelada ou retirada da jornada (até
-- 30 dias): o dinheiro recebido offline precisa chegar ao CRM.
create or replace function private.driver_was_on_delivery(p_org uuid, p_job uuid)
returns boolean language sql stable security definer set search_path to '' as $$
  select (select auth.uid()) is not null
    and private.can_access_field_tracking(p_org, 'field_tracking.share')
    and exists(select 1 from public.logistics_jobs j
      join public.logistics_shifts s on s.organization_id = j.organization_id
        and (s.id = j.shift_id or exists(select 1 from jsonb_array_elements(coalesce(j.events, '[]'::jsonb)) e where e->>'shift_id' = s.id::text))
      join public.logistics_drivers d on d.organization_id = s.organization_id and d.id = s.driver_id
      join public.employees e on e.organization_id = d.organization_id and e.id = d.employee_id
      where j.organization_id = p_org and j.id = p_job and j.kind = 'delivery' and j.collect_payment
        and d.is_active and e.is_active and e.profile_id = (select auth.uid())
        and coalesce(j.finished_at, j.assigned_at, j.created_at) > now() - interval '30 days')
$$;

-- Envio do comprovante que chega atrasado (usada pela política do bucket).
create or replace function private.driver_late_payment_upload(p_org text, p_job text)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists(select 1 from public.logistics_jobs j
    where j.organization_id::text = p_org and j.id::text = p_job and j.payment_received is null
      and private.driver_was_on_delivery(j.organization_id, j.id))
$$;

-- O motorista informa o que recebeu. Um registro vigente por entrega; repetir a operação não duplica e
-- um registro diferente guarda o anterior em "history". Depois de encerrada, só o primeiro registro entra.
-- p_seen_*: condições que estavam no aparelho. Se não batem com as atuais, ou se chegou atrasado, fica
-- marcado para conferência: o dinheiro já foi recebido e não pode se perder.
create or replace function private.driver_record_delivery_payment(
  p_org uuid, p_job uuid, p_op uuid, p_amount numeric, p_method uuid, p_installments integer, p_condition text,
  p_seen_amount numeric, p_seen_cash numeric, p_seen_max integer, p_at timestamptz)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare j public.logistics_jobs%rowtype; m public.financial_payment_methods%rowtype; uid uuid := (select auth.uid());
  receipt text; late boolean; received numeric := round(p_amount, 2); previous jsonb; result jsonb; current_terms record;
begin
  if p_op is null or p_condition is null or p_condition not in ('normal', 'cash')
     or received is null or received = 'NaN'::numeric
     or p_seen_amount is null or p_seen_amount = 'NaN'::numeric or p_seen_amount <= 0
     or (p_seen_cash is not null and (p_seen_cash = 'NaN'::numeric or p_seen_cash <= 0 or p_seen_cash > p_seen_amount))
     or p_seen_max is null or p_seen_max not between 1 and 12 then
    raise exception 'Condições de pagamento inválidas.' using errcode = '22023';
  end if;
  select * into j from public.logistics_jobs where organization_id = p_org and id = p_job for update;
  if uid is null or not found then
    raise exception 'Entrega indisponível para este motorista.' using errcode = '42501';
  end if;
  late := not (private.owns_logistics_shift(p_org, j.shift_id) and j.status in ('assigned', 'loaded', 'arrived'));
  if late and not private.driver_was_on_delivery(p_org, p_job) then
    raise exception 'Entrega indisponível para este motorista.' using errcode = '42501';
  end if;
  previous := j.payment_received;
  if previous->>'op' = p_op::text
     or exists(select 1 from jsonb_array_elements(coalesce(previous->'history', '[]'::jsonb)) h where h->>'op' = p_op::text) then
    return previous;
  end if;
  if j.kind <> 'delivery' or not j.collect_payment or j.payment_authorized is null then
    raise exception 'Esta entrega não tem pagamento a receber.' using errcode = '23514';
  end if;
  if p_condition = 'cash' and (p_seen_cash is null or received <> round(p_seen_cash, 2) or coalesce(p_installments, 0) <> 1) then
    raise exception 'O valor à vista é pago de uma vez e no valor autorizado.' using errcode = '23514';
  end if;
  if received <= 0 or (p_condition = 'normal' and received > round(p_seen_amount, 2))
     or received > (j.payment_authorized->>'amount')::numeric then
    raise exception 'O valor recebido precisa ser maior que zero e não passar do autorizado.' using errcode = '23514';
  end if;
  select * into m from public.financial_payment_methods where organization_id = p_org and id = p_method and method_type <> 'boleto';
  if not found then raise exception 'Forma de pagamento inválida.' using errcode = '23503'; end if;
  if coalesce(p_installments, 0) < 1 or p_installments > p_seen_max
     or p_installments > (j.payment_authorized->>'installments')::integer
     or (p_installments > 1 and m.method_type <> 'credit_card') then
    raise exception 'Quantidade de parcelas não autorizada.' using errcode = '23514';
  end if;
  if previous is not null and previous->>'driver_user_id' = uid::text and (previous->>'amount')::numeric = received
     and previous->>'condition' = p_condition and previous->>'method_id' = m.id::text
     and (previous->>'installments')::integer = p_installments then
    return previous;
  end if;
  if previous is not null and late then
    raise exception 'O recebimento desta entrega já foi informado.' using errcode = '23514';
  end if;
  select x.name into receipt from storage.objects x where x.bucket_id = 'logistics-evidence'
    and x.name like p_org::text || '/' || p_job::text || '/' || uid::text || '/payment-%'
    -- Desde a criação da entrega: a reatribuição não pode invalidar um comprovante já enviado.
    and x.created_at >= j.created_at
    order by x.created_at desc, x.name limit 1;
  if receipt is null then raise exception 'Anexe a foto do comprovante de pagamento.' using errcode = '23514'; end if;

  select * into current_terms from private.delivery_payment_effective(p_org, p_job);
  result := jsonb_build_object('op', p_op, 'amount', received, 'condition', p_condition,
    'method_id', m.id, 'method_name', m.name, 'method_type', m.method_type, 'installments', p_installments,
    'terms', jsonb_build_object('amount', round(p_seen_amount, 2), 'cash_amount', round(p_seen_cash, 2), 'max_installments', p_seen_max),
    'conflict', late or previous is not null
      or (current_terms.amount, current_terms.cash, current_terms.max_installments)
         is distinct from (round(p_seen_amount, 2), round(p_seen_cash, 2), p_seen_max),
    'late', late, 'receipt_path', receipt, 'driver_user_id', uid,
    'paid_at', greatest(least(coalesce(p_at, now()), now()), j.created_at), 'recorded_at', now());
  if previous is not null then
    result := result || jsonb_build_object('history',
      coalesce(previous->'history', '[]'::jsonb) || jsonb_build_array(previous - 'history'));
  end if;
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
       and to_jsonb(new) - '{payment_amount,payment_cash_amount,payment_max_installments,payment_received,payment_authorized}'::text[]
         = to_jsonb(old) - '{payment_amount,payment_cash_amount,payment_max_installments,payment_received,payment_authorized}'::text[] then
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
       and to_jsonb(new) - '{payment_amount,payment_cash_amount,payment_max_installments,payment_received,payment_authorized}'::text[]
         = to_jsonb(old) - '{payment_amount,payment_cash_amount,payment_max_installments,payment_received,payment_authorized}'::text[] then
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
    -- Coleta não cobra: as condições saem junto com a troca de operação.
    if new.kind='pickup' then
      new.payment_amount:=null; new.payment_cash_amount:=null; new.payment_max_installments:=1; new.payment_authorized:=null;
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

-- Mesmo atalho para a proteção da OS encerrada: registrar o recebimento não altera a logística.
create or replace function private.guard_logistics_order_lifecycle()
returns trigger language plpgsql security definer set search_path to '' as $function$
declare o public.service_orders; v_exit text; v_changed boolean;
begin
  if tg_op='UPDATE' then
    if to_jsonb(new) is distinct from to_jsonb(old)
       and to_jsonb(new) - '{payment_amount,payment_cash_amount,payment_max_installments,payment_received,payment_authorized}'::text[]
         = to_jsonb(old) - '{payment_amount,payment_cash_amount,payment_max_installments,payment_received,payment_authorized}'::text[] then
      return new;
    end if;
  end if;
 if new.order_id is null then return new;end if;
 -- Acquire the order row lock even on an insert, link or reschedule.
 select * into o from public.service_orders where organization_id=new.organization_id and id=new.order_id for update;
 if not found then raise exception 'OS indisponível nesta empresa.' using errcode='23514';end if;
 if tg_op='INSERT' then v_changed:=true;
 else v_changed:=new.status is distinct from old.status or new.order_id is distinct from old.order_id or new.kind is distinct from old.kind;end if;
 if (o.completed_at is not null or o.cancelled_at is not null) then
  if tg_op='UPDATE' and new.status='cancelled' and old.status in ('requested','assigned') then return new;end if;
  raise exception 'Não é permitido alterar a logística de uma OS encerrada.' using errcode='23514';
 end if;
 if v_changed and new.status not in ('cancelled','received','delivered') and exists(select 1 from private.order_logistics_counter_receipts c where c.organization_id=o.organization_id and c.service_order_id=o.id) then
 raise exception 'A retirada na assistência já foi confirmada.' using errcode='23514';end if;
 v_exit:=private.active_order_exit_kind(o.organization_id,o.id);
 if (tg_op='INSERT' or (tg_op='UPDATE' and (new.kind is distinct from old.kind or new.order_id is distinct from old.order_id))) and exists(select 1 from public.logistics_jobs j where j.organization_id=o.organization_id and j.order_id=o.id and j.id<>new.id and j.kind='delivery' and j.status='delivered') then
 raise exception 'A entrega desta OS já foi confirmada. Use o fluxo de retorno para um novo atendimento.' using errcode='23514';end if;
 if v_changed and new.kind='delivery' and new.status in ('loaded','arrived','delivered') then
  if not o.is_solved and coalesce(v_exit,'')<>'unrepaired' and not exists(
    select 1 from public.service_order_quote_proposals q where q.organization_id=o.organization_id and q.service_order_id=o.id and q.status='rejected' and q.applied_at is null) then
   raise exception 'Solucione a OS ou autorize formalmente a devolução sem reparo antes de iniciar a entrega.' using errcode='23514';
  end if;
  if cardinality(o.equipment_provisional_fields)>0 and o.equipment_received_at is null then
   raise exception 'Confirme o recebimento do equipamento antes de iniciar a entrega.' using errcode='23514';
  end if;
  if v_exit='disposal' then raise exception 'Esta OS está em fluxo de descarte.' using errcode='23514';end if;
 end if;
 if v_changed and new.kind='pickup' and new.status not in ('cancelled','received') and (o.is_solved or v_exit is not null) then
  raise exception 'A coleta não é compatível com o estado atual da OS.' using errcode='23514';
 end if;
 return new;
end $function$;

-- Versão vigente mais o envio atrasado do comprovante.
create or replace function private.logistics_evidence_access(p_name text, p_write boolean)
returns boolean language sql stable set search_path to '' as $function$
 select (select auth.uid()) is not null
 and p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/(photo-[0-9a-f-]{36}[.](jpg|png|webp|mp4|mov|webm)|(label|payment)-[0-9a-f-]{36}[.](jpg|png|webp)|signature-[0-9a-f-]{36}[.]png)$'
 and ((not p_write and (private.can_read_linked_logistics_evidence(p_name) or private.driver_owns_closed_evidence(p_name)))
  or exists(select 1 from public.logistics_jobs j
 where j.organization_id::text=split_part(p_name,'/',1) and j.id::text=split_part(p_name,'/',2)
 and (not p_write or (
  split_part(p_name,'/',3)=(select auth.uid())::text
  and (
   -- Motorista da jornada, da atribuição até a confirmação.
   (private.owns_logistics_shift(j.organization_id,j.shift_id) and j.status in ('assigned','loaded','arrived')
     and (split_part(p_name,'/',4) not like 'payment-%' or j.kind='delivery'))
   -- Gestão: foto do recebimento da coleta na assistência e foto da etiqueta.
   or (private.can_access_field_tracking(j.organization_id,'field_tracking.view') and private.can_access_field_tracking(j.organization_id,'field_tracking.manage')
     and ((split_part(p_name,'/',4) like 'photo-%' and j.kind='pickup' and j.status='collected')
       or (split_part(p_name,'/',4) like 'label-%' and j.status in ('requested','assigned','loaded'))))
  )
 )))
  -- Comprovante de pagamento que chega depois de a entrega encerrar ou sair da jornada.
  or (p_write and split_part(p_name,'/',3)=(select auth.uid())::text and split_part(p_name,'/',4) like 'payment-%'
    and private.driver_late_payment_upload(split_part(p_name,'/',1), split_part(p_name,'/',2))))
$function$;

-- Motorista não confirma entrega com valor definido sem informar o recebimento. A confirmação
-- administrativa do CRM continua como está. Entregas sem valor (criadas antes) não mudam.
create or replace function private.require_delivery_payment_record()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.status = 'delivered' and old.status is distinct from 'delivered' and old.collect_payment
     and old.payment_amount is not null and old.payment_received is null
     and exists(select 1 from private.delivery_payment_effective(old.organization_id, old.id) e where e.amount is not null)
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
  if (select auth.uid()) is null or not private.has_effective_organization_permission(p_org, 'orders.complete') then
    raise exception 'Sem permissão para concluir a OS.' using errcode = '42501';
  end if;
  return (select j.payment_received || jsonb_build_object('job_id', j.id, 'status', j.status,
            'other_amount', coalesce((select sum((o.payment_received->>'amount')::numeric) from public.logistics_jobs o
              where o.organization_id = p_org and o.order_id = p_order and o.kind = 'delivery' and o.id <> j.id
                and o.payment_received is not null), 0),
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
revoke all on function private.delivery_payment_paid(uuid, uuid, uuid), private.delivery_payment_balance(uuid, uuid, uuid),
  private.delivery_payment_effective(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.driver_was_on_delivery(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.driver_late_payment_upload(text, text) from public, anon, authenticated, service_role;
grant execute on function private.driver_late_payment_upload(text, text) to authenticated;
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

-- Aplicativo 1.9.5 em diante: condições vigentes (limitadas ao saldo) e formas de pagamento.
CREATE OR REPLACE FUNCTION public.driver_app_snapshot_v2(p_org uuid)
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
  select j.id,j.order_id,j.order_number,j.kind,j.status,j.address,j.window_start,j.window_end,j.notes,j.recipient,j.collect_payment,
   terms.amount as payment_amount,terms.cash as payment_cash_amount,coalesce(terms.max_installments,1) as payment_max_installments,
   j.payment_received is not null as payment_recorded,
   j.payment_amount is not null and terms.amount is null and j.payment_received is null as payment_settled,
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
  left join lateral private.delivery_payment_effective(j.organization_id,j.id) terms on true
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

revoke all on function public.driver_app_snapshot_v2(uuid) from public, anon, authenticated, service_role;
grant execute on function public.driver_app_snapshot_v2(uuid) to authenticated;

-- Versões anteriores do aplicativo não informam o pagamento: o aviso aparece em "Observações" da parada
-- afetada, antes da confirmação. As demais paradas e funções seguem iguais.
CREATE OR REPLACE FUNCTION public.driver_app_snapshot_v1(p_org uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
declare r jsonb;
begin
 r:=public.driver_app_snapshot_v2(p_org);
 if r is null then return null; end if;
 return jsonb_set(r,'{jobs}',coalesce((
   select jsonb_agg(case when e.job->>'payment_amount' is not null and not (e.job->>'payment_recorded')::boolean
       and e.job->>'kind'='delivery' and e.job->>'status' in ('assigned','loaded','arrived')
     then jsonb_set(e.job,'{notes}',to_jsonb(concat_ws(E'\n',
       'Atualize o aplicativo para confirmar esta entrega: há pagamento a receber.',nullif(e.job->>'notes',''))))
     else e.job end order by e.n)
   from jsonb_array_elements(r->'jobs') with ordinality e(job,n)),'[]'::jsonb));
end $$;

notify pgrst, 'reload schema';
reset lock_timeout;
