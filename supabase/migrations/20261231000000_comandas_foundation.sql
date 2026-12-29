-- Union World Comandas: base da primeira versão (restaurante self-service).
-- Aditiva: cria o módulo, as permissões, as tabelas comanda_* e as rotinas. A única mudança em objeto
-- existente é AMPLIAR a lista de origens de movimento de estoque com 'comanda_sale'.
-- Limite conhecido: o que está em comanda aberta não é reservado para PDV, vendas e OS. Se o estoque sair
-- por outro caminho, a saída da comanda não é bloqueada e a diferença fica em comanda_tabs.stock_shortfall.
-- Toda gravação passa pelas rotinas abaixo: o servidor calcula os valores; o cliente nunca envia preço.
-- As mesmas contas estão em src/features/comandas/domain/comanda-rules.mjs.
-- Reversão: ver o bloco no fim do arquivo.
begin;
set local lock_timeout = '5s';

insert into public.system_modules(key,name,description,category,sort_order,is_active)
values ('comandas','Comandas','Comandas de restaurante self-service: balança, garçom, saída e mesas.','operation',90,true)
on conflict (key) do nothing;

insert into public.permissions(key,label,description,module_name,sort_order) values
  ('comandas.view','Ver comandas','Consultar comandas, mesas, consumo e preços.','Comandas',6000),
  ('comandas.scale','Lançar pratos','Ler a comanda na balança e lançar o prato.','Comandas',6010),
  ('comandas.serve','Lançar itens e mesas','Lançar bebidas e sobremesas e vincular comandas a mesas.','Comandas',6020),
  ('comandas.exit','Conferir saída','Ler a comanda na saída e liberá-la.','Comandas',6030),
  ('comandas.manage','Gerenciar comandas','Preços, cartões, produtos, cancelamentos, bloqueios e recebimento por fora.','Comandas',6040)
on conflict (key) do nothing;

create table public.comanda_settings (
  organization_id uuid primary key references public.organizations(id),
  price_per_kg_cents integer not null default 0 check (price_per_kg_cents >= 0),
  buffet_price_cents integer not null default 0 check (buffet_price_cents >= 0),
  child_price_cents integer not null default 0 check (child_price_cents >= 0),
  tare_grams integer not null default 0 check (tare_grams between 0 and 5000),
  cap_at_buffet boolean not null default true,
  manual_receipt_enabled boolean not null default false,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

create table public.comanda_cards (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  number integer not null check (number between 1 and 9999),
  qr_token uuid not null default gen_random_uuid() unique,
  blocked_at timestamptz,
  blocked_by uuid,
  created_at timestamptz not null default now(),
  unique (organization_id, number),
  unique (organization_id, id)
);

create table public.comanda_tables (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  number integer not null check (number between 1 and 999),
  seats integer not null default 4 check (seats between 1 and 50),
  is_active boolean not null default true,
  unique (organization_id, number),
  unique (organization_id, id)
);

create table public.comanda_products (
  organization_id uuid not null references public.organizations(id),
  inventory_item_id uuid not null,
  price_cents integer not null check (price_cents > 0),
  category text not null default 'other' check (category in ('drink','dessert','other')),
  is_active boolean not null default true,
  primary key (organization_id, inventory_item_id),
  foreign key (inventory_item_id, organization_id) references public.inventory_items(id, organization_id)
);

-- Um atendimento por uso do cartão.
create table public.comanda_tabs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  card_id uuid not null,
  table_id uuid,
  status text not null default 'open' check (status in ('open','closed')),
  opened_at timestamptz not null default now(),
  opened_by uuid not null,
  bill_requested_at timestamptz,
  closed_at timestamptz,
  closed_by uuid,
  close_note text,
  stock_shortfall numeric(10,2) not null default 0,
  unique (organization_id, id),
  foreign key (organization_id, card_id) references public.comanda_cards(organization_id, id),
  foreign key (organization_id, table_id) references public.comanda_tables(organization_id, id)
);
create unique index comanda_tabs_one_open_per_card on public.comanda_tabs(organization_id, card_id) where status='open';
create index comanda_tabs_status_idx on public.comanda_tabs(organization_id, status);

create table public.comanda_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  tab_id uuid not null,
  kind text not null check (kind in ('plate_weight','plate_buffet','plate_child','product')),
  inventory_item_id uuid,
  description text not null,
  net_grams integer,
  quantity integer not null default 1 check (quantity between 1 and 999),
  unit_price_cents integer not null check (unit_price_cents >= 0),
  total_cents integer not null check (total_cents >= 0),
  request_id uuid not null,
  -- O pedido original, para conferir reenvios (o atendimento pode mudar de cartão).
  request_card_number integer not null,
  request_grams integer,
  cap_cents integer,
  seq bigint generated always as identity,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text,
  unique (organization_id, request_id),
  foreign key (inventory_item_id, organization_id) references public.inventory_items(id, organization_id),
  foreign key (organization_id, tab_id) references public.comanda_tabs(organization_id, id)
);
create index comanda_items_tab_idx on public.comanda_items(organization_id, tab_id);
create index comanda_items_stock_idx on public.comanda_items(organization_id, inventory_item_id)
  where kind='product' and cancelled_at is null;

create table public.comanda_payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  tab_id uuid not null,
  method text not null check (method in ('pix','manual')),
  amount_cents integer not null check (amount_cents > 0),
  status text not null default 'pending' check (status in ('pending','confirmed','cancelled')),
  provider_reference text,
  -- Dinheiro que entrou fora do esperado (atendimento fechado, cobrança cancelada ou valor a mais).
  needs_review boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz,
  unique (organization_id, provider_reference, tab_id),
  foreign key (organization_id, tab_id) references public.comanda_tabs(organization_id, id)
);
create index comanda_payments_tab_idx on public.comanda_payments(organization_id, tab_id);

create function private.comanda_can(p_organization_id uuid, p_permission_key text)
returns boolean language sql stable security definer set search_path to '' as $$
  select private.is_organization_module_enabled(p_organization_id, 'comandas')
     and private.has_organization_permission(p_organization_id, p_permission_key);
$$;
revoke all on function private.comanda_can(uuid, text) from public, anon;
grant execute on function private.comanda_can(uuid, text) to authenticated;

create function private.comanda_require(p_organization_id uuid, p_permission_key text)
returns void language plpgsql stable security definer set search_path to '' as $$
begin
  if (select auth.uid()) is null or not coalesce(private.comanda_can(p_organization_id, p_permission_key), false) then
    raise exception 'Sem permissão para esta operação nas comandas.' using errcode='42501';
  end if;
end $$;
revoke all on function private.comanda_require(uuid, text) from public, anon, authenticated;

do $rls$
declare t text;
begin
  foreach t in array array['comanda_settings','comanda_cards','comanda_tables','comanda_products','comanda_tabs','comanda_items','comanda_payments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (private.comanda_can(organization_id, ''comandas.view''))', t||'_tenant_select', t);
  end loop;
end $rls$;

-- Trava o cartão (serializa lançamentos, pagamento e saída) e devolve o atendimento aberto.
create function private.comanda_open_tab(p_organization_id uuid, p_card_number integer, p_create boolean default true)
returns public.comanda_tabs language plpgsql security definer set search_path to '' as $$
declare v_card public.comanda_cards%rowtype; v_tab public.comanda_tabs%rowtype;
begin
  select * into v_card from public.comanda_cards where organization_id=p_organization_id and number=p_card_number for update;
  if not found then raise exception 'Comanda não encontrada.' using errcode='P0002'; end if;
  if v_card.blocked_at is not null then raise exception 'Comanda bloqueada.' using errcode='22023'; end if;
  select * into v_tab from public.comanda_tabs where organization_id=p_organization_id and card_id=v_card.id and status='open' for update;
  if not found and p_create then
    insert into public.comanda_tabs(organization_id, card_id, opened_by) values (p_organization_id, v_card.id, auth.uid()) returning * into v_tab;
  end if;
  return v_tab;
end $$;
revoke all on function private.comanda_open_tab(uuid, integer, boolean) from public, anon, authenticated;

create function private.comanda_totals(p_tab_id uuid, out total_cents bigint, out paid_cents bigint, out plate_cents bigint, out has_plate boolean, out has_fixed boolean)
language sql stable security definer set search_path to '' as $$
  select coalesce(sum(i.total_cents),0),
         (select coalesce(sum(p.amount_cents),0) from public.comanda_payments p where p.tab_id=p_tab_id and p.status='confirmed'),
         coalesce(sum(i.total_cents) filter (where i.kind<>'product'),0),
         coalesce(bool_or(i.kind<>'product'), false),
         coalesce(bool_or(i.kind in ('plate_buffet','plate_child')), false)
    from public.comanda_items i where i.tab_id=p_tab_id and i.cancelled_at is null;
$$;
revoke all on function private.comanda_totals(uuid) from public, anon, authenticated;

-- Trava o cartão e procura o mesmo pedido antes de olhar bloqueio ou abrir atendimento.
create function private.comanda_replay(p_organization_id uuid, p_request_id uuid, p_card_number integer, p_kind text,
  p_inventory_item_id uuid, p_quantity integer, p_grams integer)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_item public.comanda_items%rowtype;
begin
  perform 1 from public.comanda_cards where organization_id=p_organization_id and number=p_card_number for update;
  select * into v_item from public.comanda_items where organization_id=p_organization_id and request_id=p_request_id;
  if not found then return null; end if;
  if v_item.request_card_number<>p_card_number or v_item.kind<>p_kind or v_item.quantity<>p_quantity
     or v_item.inventory_item_id is distinct from p_inventory_item_id or v_item.request_grams is distinct from p_grams then
    raise exception 'Identificador já usado em outro lançamento.' using errcode='22023';
  end if;
  return jsonb_build_object('item_id', v_item.id, 'total_cents', v_item.total_cents);
end $$;
revoke all on function private.comanda_replay(uuid, uuid, integer, text, uuid, integer, integer) from public, anon, authenticated;

create function public.comanda_save_settings_v1(p_organization_id uuid, p_price_per_kg_cents integer, p_buffet_price_cents integer,
  p_child_price_cents integer, p_tare_grams integer, p_cap_at_buffet boolean, p_manual_receipt_enabled boolean)
returns void language plpgsql security definer set search_path to '' as $$
begin
  perform private.comanda_require(p_organization_id, 'comandas.manage');
  insert into public.comanda_settings values (p_organization_id, p_price_per_kg_cents, p_buffet_price_cents, p_child_price_cents,
    p_tare_grams, p_cap_at_buffet, p_manual_receipt_enabled, auth.uid(), now())
  on conflict (organization_id) do update set price_per_kg_cents=excluded.price_per_kg_cents,
    buffet_price_cents=excluded.buffet_price_cents, child_price_cents=excluded.child_price_cents, tare_grams=excluded.tare_grams,
    cap_at_buffet=excluded.cap_at_buffet, manual_receipt_enabled=excluded.manual_receipt_enabled,
    updated_by=excluded.updated_by, updated_at=excluded.updated_at;
end $$;

create function public.comanda_setup_v1(p_organization_id uuid, p_cards integer, p_tables integer)
returns void language plpgsql security definer set search_path to '' as $$
begin
  perform private.comanda_require(p_organization_id, 'comandas.manage');
  if p_cards is null or p_tables is null or p_cards not between 0 and 1000 or p_tables not between 0 and 300 then
    raise exception 'Informe até 1000 comandas e 300 mesas.' using errcode='22023';
  end if;
  insert into public.comanda_cards(organization_id, number)
    select p_organization_id, n from generate_series(1, p_cards) n on conflict (organization_id, number) do nothing;
  insert into public.comanda_tables(organization_id, number)
    select p_organization_id, n from generate_series(1, p_tables) n on conflict (organization_id, number) do nothing;
end $$;

create function public.comanda_save_product_v1(p_organization_id uuid, p_inventory_item_id uuid, p_price_cents integer, p_category text, p_is_active boolean)
returns void language plpgsql security definer set search_path to '' as $$
begin
  perform private.comanda_require(p_organization_id, 'comandas.manage');
  if not exists (select 1 from public.inventory_items where id=p_inventory_item_id and organization_id=p_organization_id) then
    raise exception 'Item de estoque não encontrado nesta empresa.' using errcode='23503';
  end if;
  insert into public.comanda_products values (p_organization_id, p_inventory_item_id, p_price_cents, p_category, p_is_active)
  on conflict (organization_id, inventory_item_id) do update set price_cents=excluded.price_cents, category=excluded.category, is_active=excluded.is_active;
end $$;

create function public.comanda_launch_plate_v1(p_organization_id uuid, p_card_number integer, p_mode text, p_grams integer, p_request_id uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_tab public.comanda_tabs; v_item public.comanda_items%rowtype; v_cfg public.comanda_settings%rowtype;
  v_totals record; v_price integer; v_value integer; v_net integer; v_cap integer; v_name text; v_replay jsonb;
  v_request_grams integer := case when p_mode='weight' then p_grams end;
begin
  perform private.comanda_require(p_organization_id, 'comandas.scale');
  if p_request_id is null then raise exception 'Identificador do lançamento não informado.' using errcode='22023'; end if;
  v_replay := private.comanda_replay(p_organization_id, p_request_id, p_card_number, 'plate_'||p_mode, null, 1, v_request_grams);
  if v_replay is not null then return v_replay; end if;
  v_tab := private.comanda_open_tab(p_organization_id, p_card_number);
  select * into v_cfg from public.comanda_settings where organization_id=p_organization_id;
  if not found then raise exception 'Configure os preços antes de lançar.' using errcode='22023'; end if;
  select * into v_totals from private.comanda_totals(v_tab.id);
  if v_totals.has_fixed then raise exception 'Esta comanda já tem buffet livre.' using errcode='22023'; end if;

  if p_mode='weight' then
    v_net := coalesce(p_grams,0) - v_cfg.tare_grams;
    if v_cfg.price_per_kg_cents <= 0 then raise exception 'Preço do quilo não configurado.' using errcode='22023'; end if;
    if v_net <= 0 or v_net > 10000 then raise exception 'Peso inválido.' using errcode='22023'; end if;
    v_value := round(v_cfg.price_per_kg_cents::numeric * v_net / 1000);
    if v_cfg.cap_at_buffet and v_cfg.buffet_price_cents > 0 then
      v_cap := v_cfg.buffet_price_cents;
      v_value := least(v_value, greatest(0, v_cap - v_totals.plate_cents));
    end if;
    v_price := v_cfg.price_per_kg_cents;
    v_name := 'Prato por quilo (' || v_net || ' g)';
  elsif p_mode in ('buffet','child') then
    v_price := case when p_mode='buffet' then v_cfg.buffet_price_cents else v_cfg.child_price_cents end;
    if v_price <= 0 then raise exception 'Preço fixo não configurado.' using errcode='22023'; end if;
    v_value := greatest(0, v_price - v_totals.plate_cents);
    v_name := case when p_mode='buffet' then 'Buffet livre' else 'Buffet livre infantil' end;
  else
    raise exception 'Modo de cobrança inválido.' using errcode='22023';
  end if;

  insert into public.comanda_items(organization_id, tab_id, kind, description, net_grams, unit_price_cents, total_cents,
    request_id, request_card_number, request_grams, cap_cents, created_by)
  values (p_organization_id, v_tab.id, 'plate_'||p_mode, v_name, v_net, v_price, v_value,
    p_request_id, p_card_number, v_request_grams, v_cap, auth.uid())
  returning * into v_item;
  return jsonb_build_object('item_id', v_item.id, 'total_cents', v_item.total_cents);
end $$;

create function public.comanda_add_product_v1(p_organization_id uuid, p_card_number integer, p_inventory_item_id uuid, p_quantity integer, p_request_id uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_tab public.comanda_tabs; v_item public.comanda_items%rowtype; v_product public.comanda_products%rowtype;
  v_stock public.inventory_items%rowtype; v_available numeric; v_replay jsonb;
begin
  perform private.comanda_require(p_organization_id, 'comandas.serve');
  if p_request_id is null then raise exception 'Identificador do lançamento não informado.' using errcode='22023'; end if;
  if p_quantity is null or p_quantity not between 1 and 99 then raise exception 'Quantidade inválida.' using errcode='22023'; end if;
  v_replay := private.comanda_replay(p_organization_id, p_request_id, p_card_number, 'product', p_inventory_item_id, p_quantity, null);
  if v_replay is not null then return v_replay; end if;
  v_tab := private.comanda_open_tab(p_organization_id, p_card_number);
  select * into v_product from public.comanda_products
    where organization_id=p_organization_id and inventory_item_id=p_inventory_item_id and is_active;
  if not found then raise exception 'Produto não disponível nas comandas.' using errcode='23503'; end if;
  -- A trava do item de estoque impede dois garçons de venderem a última unidade.
  select * into v_stock from public.inventory_items
    where id=p_inventory_item_id and organization_id=p_organization_id and is_active for update;
  if not found then raise exception 'Item de estoque inativo.' using errcode='23503'; end if;
  v_available := floor(v_stock.quantity
      - (select coalesce(sum(r.quantity_base),0) from public.sales_stock_reservations r
          where r.organization_id=p_organization_id and r.inventory_item_id=v_stock.id and r.status='active' and r.expires_at>now()))
    - (select coalesce(sum(i.quantity),0) from public.comanda_items i
        join public.comanda_tabs t on t.id=i.tab_id and t.status='open'
       where i.organization_id=p_organization_id and i.inventory_item_id=v_stock.id and i.kind='product' and i.cancelled_at is null);
  if v_available < p_quantity then
    raise exception 'Estoque insuficiente: disponível %.', greatest(0, v_available) using errcode='22023';
  end if;
  insert into public.comanda_items(organization_id, tab_id, kind, inventory_item_id, description, quantity, unit_price_cents, total_cents,
    request_id, request_card_number, created_by)
  values (p_organization_id, v_tab.id, 'product', v_stock.id, v_stock.name, p_quantity, v_product.price_cents, v_product.price_cents*p_quantity,
    p_request_id, p_card_number, auth.uid())
  returning * into v_item;
  return jsonb_build_object('item_id', v_item.id, 'total_cents', v_item.total_cents);
end $$;

create function public.comanda_set_table_v1(p_organization_id uuid, p_card_number integer, p_table_number integer)
returns void language plpgsql security definer set search_path to '' as $$
declare v_tab public.comanda_tabs; v_table uuid;
begin
  perform private.comanda_require(p_organization_id, 'comandas.serve');
  if p_table_number is not null then
    select id into v_table from public.comanda_tables where organization_id=p_organization_id and number=p_table_number and is_active;
    if v_table is null then raise exception 'Mesa não encontrada.' using errcode='P0002'; end if;
  end if;
  v_tab := private.comanda_open_tab(p_organization_id, p_card_number, v_table is not null);
  update public.comanda_tabs set table_id=v_table where id=v_tab.id;
end $$;

create function public.comanda_request_bill_v1(p_organization_id uuid, p_table_number integer)
returns integer language plpgsql security definer set search_path to '' as $$
declare v_count integer;
begin
  perform private.comanda_require(p_organization_id, 'comandas.serve');
  update public.comanda_tabs t set bill_requested_at=now()
    from public.comanda_tables m
   where m.organization_id=p_organization_id and m.number=p_table_number
     and t.organization_id=p_organization_id and t.table_id=m.id and t.status='open';
  get diagnostics v_count = row_count;
  return v_count;
end $$;

create function public.comanda_cancel_item_v1(p_organization_id uuid, p_item_id uuid, p_reason text)
returns void language plpgsql security definer set search_path to '' as $$
declare v_card integer; v_tab public.comanda_tabs; v_plate public.comanda_items%rowtype; v_before integer := 0; v_value integer;
begin
  perform private.comanda_require(p_organization_id, 'comandas.manage');
  if length(btrim(coalesce(p_reason,''))) < 5 then raise exception 'Informe o motivo do cancelamento.' using errcode='22023'; end if;
  select c.number into v_card from public.comanda_items i
    join public.comanda_tabs t on t.id=i.tab_id and t.status='open'
    join public.comanda_cards c on c.id=t.card_id
   where i.organization_id=p_organization_id and i.id=p_item_id and i.cancelled_at is null;
  if v_card is null then raise exception 'Lançamento não encontrado em atendimento aberto.' using errcode='P0002'; end if;
  v_tab := private.comanda_open_tab(p_organization_id, v_card, false);
  update public.comanda_items set cancelled_at=now(), cancelled_by=auth.uid(), cancel_reason=btrim(p_reason)
   where organization_id=p_organization_id and id=p_item_id and tab_id=v_tab.id and cancelled_at is null;
  if not found then raise exception 'O atendimento mudou. Leia a comanda novamente.' using errcode='40001'; end if;
  -- Recalcula os pratos que sobraram: teto e "diferença do preço fixo" dependem dos anteriores.
  for v_plate in select * from public.comanda_items
     where organization_id=p_organization_id and tab_id=v_tab.id and kind<>'product' and cancelled_at is null order by seq
  loop
    if v_plate.kind='plate_weight' then
      v_value := round(v_plate.unit_price_cents::numeric * v_plate.net_grams / 1000);
      if v_plate.cap_cents is not null then v_value := least(v_value, greatest(0, v_plate.cap_cents - v_before)); end if;
    else
      v_value := greatest(0, v_plate.unit_price_cents - v_before);
    end if;
    update public.comanda_items set total_cents=v_value where id=v_plate.id and total_cents<>v_value;
    v_before := v_before + v_value;
  end loop;
end $$;

create function public.comanda_register_manual_payment_v1(p_organization_id uuid, p_card_number integer)
returns integer language plpgsql security definer set search_path to '' as $$
declare v_tab public.comanda_tabs; v_totals record; v_amount integer;
begin
  perform private.comanda_require(p_organization_id, 'comandas.manage');
  if not exists (select 1 from public.comanda_settings where organization_id=p_organization_id and manual_receipt_enabled) then
    raise exception 'Recebimento por fora está desativado.' using errcode='22023';
  end if;
  v_tab := private.comanda_open_tab(p_organization_id, p_card_number, false);
  if v_tab.id is null then raise exception 'Comanda sem consumo.' using errcode='22023'; end if;
  select * into v_totals from private.comanda_totals(v_tab.id);
  v_amount := v_totals.total_cents - v_totals.paid_cents;
  if v_amount <= 0 then raise exception 'Nada a receber nesta comanda.' using errcode='22023'; end if;
  -- A cobrança Pix pendente deixa de valer (o provedor também terá de cancelá-la quando for ligado).
  update public.comanda_payments set status='cancelled' where tab_id=v_tab.id and method='pix' and status='pending';
  insert into public.comanda_payments(organization_id, tab_id, method, amount_cents, status, created_by, confirmed_at)
  values (p_organization_id, v_tab.id, 'manual', v_amount, 'confirmed', auth.uid(), now());
  return v_amount;
end $$;

-- Chamada só pelo servidor (futuro webhook do provedor de Pix). Repetir o aviso não paga duas vezes.
-- Dinheiro recebido é sempre registrado; o que não era esperado fica marcado em needs_review.
create function public.comanda_confirm_pix_v1(p_organization_id uuid, p_provider_reference text)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_confirmed integer; v_review integer;
begin
  perform 1 from public.comanda_tabs t
   where t.organization_id=p_organization_id and t.id in (select p.tab_id from public.comanda_payments p
     where p.organization_id=p_organization_id and p.provider_reference=p_provider_reference and p.method='pix')
   order by t.id for update;
  if not found then return jsonb_build_object('status','unknown_reference'); end if;
  with changed as (
    update public.comanda_payments p set status='confirmed', confirmed_at=now(),
      needs_review = p.status='cancelled' or t.status='closed' or p.amount_cents
        + (select coalesce(sum(q.amount_cents),0) from public.comanda_payments q where q.tab_id=p.tab_id and q.status='confirmed')
        > (select coalesce(sum(i.total_cents),0) from public.comanda_items i where i.tab_id=p.tab_id and i.cancelled_at is null)
      from public.comanda_tabs t
     where t.id=p.tab_id and p.organization_id=p_organization_id and p.provider_reference=p_provider_reference
       and p.method='pix' and p.status in ('pending','cancelled')
    returning p.needs_review)
  select count(*), count(*) filter (where needs_review) into v_confirmed, v_review from changed;
  return jsonb_build_object('status', case when v_confirmed=0 then 'already_confirmed' when v_review>0 then 'needs_review' else 'confirmed' end);
end $$;

create function public.comanda_exit_status_v1(p_organization_id uuid, p_card_number integer)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_card public.comanda_cards%rowtype; v_tab uuid; v_totals record; v_status text;
begin
  perform private.comanda_require(p_organization_id, 'comandas.exit');
  select * into v_card from public.comanda_cards where organization_id=p_organization_id and number=p_card_number;
  if not found then raise exception 'Comanda não encontrada.' using errcode='P0002'; end if;
  if v_card.blocked_at is not null then return jsonb_build_object('status','blocked'); end if;
  select id into v_tab from public.comanda_tabs where organization_id=p_organization_id and card_id=v_card.id and status='open';
  if v_tab is null then return jsonb_build_object('status','empty'); end if;
  select * into v_totals from private.comanda_totals(v_tab);
  v_status := case when v_totals.total_cents > v_totals.paid_cents then 'owes'
                   when v_totals.paid_cents > v_totals.total_cents then 'refund'
                   when not v_totals.has_plate then 'check' else 'ok' end;
  return jsonb_build_object('status', v_status, 'total_cents', v_totals.total_cents, 'paid_cents', v_totals.paid_cents, 'has_plate', v_totals.has_plate);
end $$;

-- Saída: fecha o atendimento e baixa o estoque. Sem prato ou com devolução, exige anotação de conferência.
-- Divergência de estoque não prende o cliente: baixa o que houver e anota a diferença.
create function public.comanda_release_v1(p_organization_id uuid, p_card_number integer, p_note text default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_tab public.comanda_tabs; v_totals record; v_line record; v_stock public.inventory_items%rowtype;
  v_reserved numeric; v_take numeric; v_short numeric := 0; v_note text := nullif(btrim(coalesce(p_note,'')),'');
begin
  perform private.comanda_require(p_organization_id, 'comandas.exit');
  v_tab := private.comanda_open_tab(p_organization_id, p_card_number, false);
  if v_tab.id is null then return jsonb_build_object('status','empty'); end if;
  select * into v_totals from private.comanda_totals(v_tab.id);
  if v_totals.total_cents > v_totals.paid_cents then
    raise exception 'Comanda ainda não paga.' using errcode='22023';
  end if;
  if (not v_totals.has_plate or v_totals.paid_cents > v_totals.total_cents) and coalesce(length(v_note),0) < 5 then
    raise exception 'Anote a conferência para liberar esta comanda.' using errcode='22023';
  end if;
  for v_line in
    select inventory_item_id, sum(quantity)::numeric as quantity from public.comanda_items
     where organization_id=p_organization_id and tab_id=v_tab.id and kind='product' and cancelled_at is null
     group by inventory_item_id order by inventory_item_id
  loop
    select * into v_stock from public.inventory_items where organization_id=p_organization_id and id=v_line.inventory_item_id for update;
    select coalesce(sum(r.quantity_base),0) into v_reserved from public.sales_stock_reservations r
     where r.organization_id=p_organization_id and r.inventory_item_id=v_stock.id and r.status='active' and r.expires_at>now();
    v_take := least(v_line.quantity, greatest(0, floor(v_stock.quantity - v_reserved)));
    v_short := v_short + (v_line.quantity - v_take);
    if v_take > 0 then
      insert into public.inventory_movements(organization_id, inventory_item_id, movement_type, quantity, reason, created_by,
        input_unit, input_quantity, conversion_factor_snapshot, unit_cost, total_cost, previous_quantity, resulting_quantity,
        average_cost_before, average_cost_after, notes, movement_origin)
      values (p_organization_id, v_stock.id, 'OUT', v_take, 'Venda por comanda ' || p_card_number, auth.uid(),
        'un', v_take, 1, v_stock.average_cost, round(v_stock.average_cost * v_take, 2), v_stock.quantity, v_stock.quantity - v_take,
        v_stock.average_cost, v_stock.average_cost, 'Atendimento ' || v_tab.id, 'comanda_sale');
      update public.inventory_items set quantity = v_stock.quantity - v_take, updated_at = now() where id = v_stock.id;
    end if;
  end loop;
  update public.comanda_payments set status='cancelled' where tab_id=v_tab.id and method='pix' and status='pending';
  update public.comanda_tabs set status='closed', closed_at=now(), closed_by=auth.uid(), close_note=v_note, stock_shortfall=v_short
   where id=v_tab.id;
  return jsonb_build_object('status','released','stock_shortfall', v_short);
end $$;

-- Cartão perdido: bloqueia e leva o atendimento aberto para outro cartão livre.
create function public.comanda_block_card_v1(p_organization_id uuid, p_card_number integer, p_transfer_to integer default null)
returns void language plpgsql security definer set search_path to '' as $$
declare v_tab public.comanda_tabs; v_target public.comanda_tabs; v_card uuid;
begin
  perform private.comanda_require(p_organization_id, 'comandas.manage');
  -- Trava os dois cartões em ordem de número para duas transferências não se cruzarem.
  perform 1 from public.comanda_cards where organization_id=p_organization_id and number in (p_card_number, p_transfer_to) order by number for update;
  v_tab := private.comanda_open_tab(p_organization_id, p_card_number, false);
  if v_tab.id is not null then
    if p_transfer_to is null or p_transfer_to = p_card_number then
      raise exception 'Informe a comanda que vai receber o consumo.' using errcode='22023';
    end if;
    v_target := private.comanda_open_tab(p_organization_id, p_transfer_to, false);
    if v_target.id is not null then raise exception 'A comanda de destino está em uso.' using errcode='22023'; end if;
    select id into v_card from public.comanda_cards where organization_id=p_organization_id and number=p_transfer_to;
    update public.comanda_tabs set card_id=v_card where id=v_tab.id;
  end if;
  update public.comanda_cards set blocked_at=now(), blocked_by=auth.uid() where organization_id=p_organization_id and number=p_card_number;
end $$;

create function public.comanda_unblock_card_v1(p_organization_id uuid, p_card_number integer)
returns void language plpgsql security definer set search_path to '' as $$
begin
  perform private.comanda_require(p_organization_id, 'comandas.manage');
  update public.comanda_cards set blocked_at=null, blocked_by=null
   where organization_id=p_organization_id and number=p_card_number and blocked_at is not null;
  if not found then raise exception 'Comanda bloqueada não encontrada.' using errcode='P0002'; end if;
end $$;

do $grants$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
            where n.nspname='public' and p.proname like 'comanda\_%'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to %s', f,
      case when f::text like '%comanda_confirm_pix_v1%' then 'service_role' else 'authenticated' end);
  end loop;
end $grants$;

create trigger universal_audit_row_changes after insert or update or delete on public.comanda_settings
  for each row execute function private.audit_log_row_change();
create trigger universal_audit_row_changes after insert or update or delete on public.comanda_products
  for each row execute function private.audit_log_row_change();
create trigger universal_audit_row_changes after insert or update or delete on public.comanda_payments
  for each row execute function private.audit_log_row_change();
-- Cartões: só alterações (bloqueio e desbloqueio); a criação em lote não precisa de uma linha por cartão.
create trigger universal_audit_row_changes after update or delete on public.comanda_cards
  for each row execute function private.audit_log_row_change();

-- Única alteração em tabela existente: aceitar a nova origem de movimento (a lista só cresce).
-- Fica por último para a trava em inventory_movements durar o mínimo.
alter table public.inventory_movements
  drop constraint inventory_movements_origin_check,
  add constraint inventory_movements_origin_check check (movement_origin = any (array['purchase'::text,'manual'::text,
    'initial_balance'::text,'service_order'::text,'return'::text,'pdv_sale'::text,'sales_order'::text,'legacy'::text,'comanda_sale'::text]));

commit;

-- Reversão, só antes de haver uso real (depois disso, basta desligar o módulo das empresas). Nesta ordem:
--   delete from public.organization_modules where module_key='comandas';
--   drop function (todas) public.comanda_*; private.comanda_replay, comanda_totals, comanda_open_tab;
--   drop table public.comanda_payments, comanda_items, comanda_tabs, comanda_products, comanda_tables, comanda_cards, comanda_settings;
--   drop function private.comanda_require, private.comanda_can;
--   delete from public.role_permissions where permission_id in (select id from public.permissions where key like 'comandas.%');
--   delete from public.permissions where key like 'comandas.%';
--   delete from public.system_modules where key='comandas';
--   A origem 'comanda_sale' pode permanecer na restrição.
