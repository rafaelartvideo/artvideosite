-- Union World Comandas: estoque próprio. As comandas deixam de usar o Estoque do CRM.
-- Aditiva: cria comanda_stock_items e comanda_stock_movements e uma coluna em comanda_items, troca o corpo
-- de rotinas das comandas e tira o acesso às três que liam o Estoque. Nada é apagado: comanda_products e
-- comanda_items.inventory_item_id ficam sem uso.
-- A quantidade baixa no lançamento e volta no cancelamento (só as comandas consomem este estoque).
-- Reversão: ver o bloco no fim do arquivo.
begin;
set local lock_timeout = '5s';

create table public.comanda_stock_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  name text not null check (length(name) between 1 and 80),
  category text not null default 'other' check (category in ('drink','beer','dessert','snack','other')),
  price_cents integer not null check (price_cents > 0),
  quantity integer not null default 0 check (quantity >= 0),
  min_quantity integer not null default 0 check (min_quantity >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);
create unique index comanda_stock_items_name_key on public.comanda_stock_items(organization_id, lower(name));

create table public.comanda_stock_movements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  product_id uuid not null,
  kind text not null check (kind in ('in','adjust','sale','cancel')),
  delta integer not null,
  resulting integer not null check (resulting >= 0),
  note text,
  request_id uuid,
  seq bigint generated always as identity,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (organization_id, request_id),
  foreign key (organization_id, product_id) references public.comanda_stock_items(organization_id, id)
);
create index comanda_stock_movements_recent_idx on public.comanda_stock_movements(organization_id, seq desc);
create index comanda_stock_movements_product_idx on public.comanda_stock_movements(organization_id, product_id);

alter table public.comanda_items add column product_id uuid;
alter table public.comanda_items add constraint comanda_items_product_fkey
  foreign key (organization_id, product_id) references public.comanda_stock_items(organization_id, id);
create index comanda_items_product_idx on public.comanda_items(organization_id, product_id) where product_id is not null;

-- Item do Estoque do CRM numa comanda aberta deixaria de ser baixado na saída: nesse caso nada é aplicado.
do $guard$ begin
  if exists (select 1 from public.comanda_items i join public.comanda_tabs t on t.id=i.tab_id
              where t.status='open' and i.inventory_item_id is not null and i.cancelled_at is null) then
    raise exception 'Há comandas abertas com itens do Estoque: feche ou cancele antes de migrar.';
  end if;
end $guard$;

alter table public.comanda_stock_items enable row level security;
revoke all on public.comanda_stock_items from anon, authenticated;
grant select on public.comanda_stock_items to authenticated;
create policy comanda_stock_items_tenant_select on public.comanda_stock_items
  for select to authenticated using (private.comanda_can(organization_id, 'comandas.view'));

alter table public.comanda_stock_movements enable row level security;
revoke all on public.comanda_stock_movements from anon, authenticated;
grant select on public.comanda_stock_movements to authenticated;
create policy comanda_stock_movements_tenant_select on public.comanda_stock_movements
  for select to authenticated using (private.comanda_can(organization_id, 'comandas.manage'));

-- Mesma assinatura; o quarto argumento agora é o produto das comandas (nulo nos pratos).
create or replace function private.comanda_replay(p_organization_id uuid, p_request_id uuid, p_card_number integer, p_kind text,
  p_inventory_item_id uuid, p_quantity integer, p_grams integer)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_item public.comanda_items%rowtype;
begin
  perform 1 from public.comanda_cards where organization_id=p_organization_id and number=p_card_number for update;
  select * into v_item from public.comanda_items where organization_id=p_organization_id and request_id=p_request_id;
  if not found then return null; end if;
  if v_item.request_card_number<>p_card_number or v_item.kind<>p_kind or v_item.quantity<>p_quantity
     or v_item.product_id is distinct from p_inventory_item_id or v_item.request_grams is distinct from p_grams then
    raise exception 'Identificador já usado em outro lançamento.' using errcode='22023';
  end if;
  return jsonb_build_object('item_id', v_item.id, 'total_cents', v_item.total_cents, 'tab_id', v_item.tab_id);
end $$;

-- Cadastro do produto. A quantidade só entra na criação; depois muda por entrada, contagem ou venda.
create function public.comanda_save_stock_item_v1(p_organization_id uuid, p_product_id uuid, p_name text, p_category text,
  p_price_cents integer, p_min_quantity integer, p_is_active boolean, p_initial_quantity integer default 0)
returns uuid language plpgsql security definer set search_path to '' as $$
declare v_id uuid := p_product_id; v_name text := btrim(coalesce(p_name,'')); v_initial integer := coalesce(p_initial_quantity,0);
begin
  perform private.comanda_require(p_organization_id, 'comandas.manage');
  if length(v_name) not between 1 and 80 then raise exception 'Informe o nome do produto.' using errcode='22023'; end if;
  if p_price_cents is null or p_price_cents not between 1 and 10000000 then raise exception 'Informe o preço.' using errcode='22023'; end if;
  if coalesce(p_min_quantity,0) not between 0 and 100000 or v_initial not between 0 and 100000 then
    raise exception 'Quantidade inválida.' using errcode='22023';
  end if;
  if exists (select 1 from public.comanda_stock_items where organization_id=p_organization_id and lower(name)=lower(v_name) and id is distinct from v_id) then
    raise exception 'Já existe um produto com este nome.' using errcode='22023';
  end if;
  if v_id is null then
    insert into public.comanda_stock_items(organization_id, name, category, price_cents, quantity, min_quantity, is_active)
    values (p_organization_id, v_name, p_category, p_price_cents, v_initial, coalesce(p_min_quantity,0), coalesce(p_is_active,true))
    returning id into v_id;
    if v_initial > 0 then
      insert into public.comanda_stock_movements(organization_id, product_id, kind, delta, resulting, note, created_by)
      values (p_organization_id, v_id, 'in', v_initial, v_initial, 'Estoque inicial', auth.uid());
    end if;
  else
    update public.comanda_stock_items set name=v_name, category=p_category, price_cents=p_price_cents,
      min_quantity=coalesce(p_min_quantity,0), is_active=coalesce(p_is_active,true), updated_at=now()
     where organization_id=p_organization_id and id=v_id;
    if not found then raise exception 'Produto não encontrado.' using errcode='P0002'; end if;
  end if;
  return v_id;
end $$;

-- 'in' soma a quantidade que chegou; 'adjust' grava a quantidade contada. O identificador evita somar duas vezes.
create function public.comanda_stock_move_v1(p_organization_id uuid, p_product_id uuid, p_kind text, p_quantity integer,
  p_request_id uuid, p_note text default null, p_expected_quantity integer default null)
returns integer language plpgsql security definer set search_path to '' as $$
declare v_before integer; v_after integer; v_done public.comanda_stock_movements%rowtype;
begin
  perform private.comanda_require(p_organization_id, 'comandas.manage');
  if p_request_id is null then raise exception 'Identificador do lançamento não informado.' using errcode='22023'; end if;
  if p_kind is null or p_kind not in ('in','adjust') then raise exception 'Tipo de movimento inválido.' using errcode='22023'; end if;
  if p_quantity is null or p_quantity > 100000 or p_quantity < (case when p_kind='in' then 1 else 0 end) then
    raise exception 'Quantidade inválida.' using errcode='22023';
  end if;
  select quantity into v_before from public.comanda_stock_items where organization_id=p_organization_id and id=p_product_id for update;
  if not found then raise exception 'Produto não encontrado.' using errcode='P0002'; end if;
  select * into v_done from public.comanda_stock_movements where organization_id=p_organization_id and request_id=p_request_id;
  if found then
    if v_done.product_id<>p_product_id or v_done.kind<>p_kind
       or (case when p_kind='in' then v_done.delta else v_done.resulting end)<>p_quantity then
      raise exception 'Este lançamento já foi gravado. Feche e confira o saldo.' using errcode='22023';
    end if;
    return v_done.resulting;
  end if;
  -- A contagem vale para o saldo que a tela mostrava; venda no meio do caminho pede recontagem.
  if p_kind='adjust' and p_expected_quantity is not null and p_expected_quantity<>v_before then
    raise exception 'O saldo mudou enquanto você contava. Feche, confira e conte de novo.' using errcode='40001';
  end if;
  v_after := case when p_kind='in' then v_before + p_quantity else p_quantity end;
  update public.comanda_stock_items set quantity=v_after, updated_at=now() where id=p_product_id;
  insert into public.comanda_stock_movements(organization_id, product_id, kind, delta, resulting, note, request_id, created_by)
  values (p_organization_id, p_product_id, p_kind, v_after-v_before, v_after, nullif(left(btrim(coalesce(p_note,'')),200),''), p_request_id, auth.uid());
  return v_after;
end $$;

-- Tela de estoque do gerente.
create function public.comanda_stock_v1(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  perform private.comanda_require(p_organization_id, 'comandas.manage');
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'category', category, 'price_cents', price_cents,
        'quantity', quantity, 'min_quantity', min_quantity, 'is_active', is_active) order by lower(name))
      from public.comanda_stock_items where organization_id=p_organization_id), '[]'::jsonb),
    'movements', coalesce((select jsonb_agg(x) from (select m.id, s.name, m.kind, m.delta, m.resulting, m.note, m.created_at,
          coalesce(a.full_name, a.username, 'Funcionário') as by
        from public.comanda_stock_movements m
        join public.comanda_stock_items s on s.id=m.product_id and s.organization_id=m.organization_id
        left join public.profiles a on a.id=m.created_by
       where m.organization_id=p_organization_id order by m.seq desc limit 40) x), '[]'::jsonb)
  );
end $$;

create function public.comanda_add_item_v1(p_organization_id uuid, p_card_number integer, p_product_id uuid, p_quantity integer, p_request_id uuid,
  p_expected_tab uuid default null, p_age_seconds integer default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_tab public.comanda_tabs; v_item public.comanda_items%rowtype; v_product public.comanda_stock_items%rowtype;
  v_left integer; v_replay jsonb;
begin
  perform private.comanda_require(p_organization_id, 'comandas.serve');
  if p_request_id is null then raise exception 'Identificador do lançamento não informado.' using errcode='22023'; end if;
  if p_quantity is null or p_quantity not between 1 and 99 then raise exception 'Quantidade inválida.' using errcode='22023'; end if;
  if p_product_id is null then raise exception 'Produto não disponível nas comandas.' using errcode='23503'; end if;
  v_replay := private.comanda_replay(p_organization_id, p_request_id, p_card_number, 'product', p_product_id, p_quantity, null);
  if v_replay is not null then return v_replay; end if;
  perform private.comanda_check_resend(p_organization_id, p_card_number, p_expected_tab, p_age_seconds);
  v_tab := private.comanda_open_tab(p_organization_id, p_card_number);
  -- A condição na própria baixa impede dois garçons de venderem a última unidade.
  update public.comanda_stock_items set quantity = quantity - p_quantity, updated_at = now()
   where organization_id=p_organization_id and id=p_product_id and is_active and quantity >= p_quantity
   returning * into v_product;
  if not found then
    select quantity into v_left from public.comanda_stock_items where organization_id=p_organization_id and id=p_product_id and is_active;
    if not found then raise exception 'Produto não disponível nas comandas.' using errcode='23503'; end if;
    raise exception 'Estoque insuficiente: disponível %.', v_left using errcode='22023';
  end if;
  insert into public.comanda_items(organization_id, tab_id, kind, product_id, description, quantity, unit_price_cents, total_cents,
    request_id, request_card_number, created_by)
  values (p_organization_id, v_tab.id, 'product', v_product.id, v_product.name, p_quantity, v_product.price_cents, v_product.price_cents*p_quantity,
    p_request_id, p_card_number, auth.uid())
  returning * into v_item;
  insert into public.comanda_stock_movements(organization_id, product_id, kind, delta, resulting, note, created_by)
  values (p_organization_id, v_product.id, 'sale', -p_quantity, v_product.quantity, 'Comanda ' || p_card_number, auth.uid());
  return jsonb_build_object('item_id', v_item.id, 'total_cents', v_item.total_cents, 'tab_id', v_item.tab_id);
end $$;

create or replace function public.comanda_cancel_item_v1(p_organization_id uuid, p_item_id uuid, p_reason text)
returns void language plpgsql security definer set search_path to '' as $$
declare v_card integer; v_tab public.comanda_tabs; v_plate public.comanda_items%rowtype; v_before integer := 0; v_value integer;
  v_product uuid; v_quantity integer; v_resulting integer;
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
   where organization_id=p_organization_id and id=p_item_id and tab_id=v_tab.id and cancelled_at is null
   returning product_id, quantity into v_product, v_quantity;
  if not found then raise exception 'O atendimento mudou. Leia a comanda novamente.' using errcode='40001'; end if;
  if v_product is not null then
    update public.comanda_stock_items set quantity = quantity + v_quantity, updated_at = now()
     where organization_id=p_organization_id and id=v_product returning quantity into v_resulting;
    insert into public.comanda_stock_movements(organization_id, product_id, kind, delta, resulting, note, created_by)
    values (p_organization_id, v_product, 'cancel', v_quantity, v_resulting, 'Cancelado na comanda ' || v_card, auth.uid());
  end if;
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

-- Saída: só fecha o atendimento (o estoque já saiu no lançamento).
create or replace function public.comanda_release_v1(p_organization_id uuid, p_card_number integer, p_note text default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_tab public.comanda_tabs; v_totals record; v_note text := nullif(btrim(coalesce(p_note,'')),'');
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
  update public.comanda_payments set status='cancelled' where tab_id=v_tab.id and method='pix' and status='pending';
  update public.comanda_tabs set status='closed', closed_at=now(), closed_by=auth.uid(), close_note=v_note where id=v_tab.id;
  return jsonb_build_object('status','released');
end $$;

create or replace function public.comanda_board_v1(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_result jsonb;
begin
  perform private.comanda_require(p_organization_id, 'comandas.view');
  select jsonb_build_object(
    'settings', coalesce((select to_jsonb(s) - 'organization_id' - 'updated_by' from public.comanda_settings s where s.organization_id=p_organization_id), '{}'::jsonb),
    'tables', coalesce((select jsonb_agg(jsonb_build_object('number', m.number, 'seats', m.seats) order by m.number)
        from public.comanda_tables m where m.organization_id=p_organization_id and m.is_active), '[]'::jsonb),
    'cards', coalesce((select jsonb_agg(jsonb_build_object(
          'number', c.number, 'token', c.qr_token, 'blocked', c.blocked_at is not null,
          'tab', case when t.id is null then null else jsonb_build_object(
              'id', t.id, 'table', m.number, 'opened_at', t.opened_at, 'bill_requested_at', t.bill_requested_at,
              'paid_cents', (select coalesce(sum(p.amount_cents),0) from public.comanda_payments p where p.tab_id=t.id and p.status='confirmed'),
              'items', coalesce((select jsonb_agg(jsonb_build_object(
                    'id', i.id, 'kind', i.kind, 'description', i.description, 'quantity', i.quantity, 'total_cents', i.total_cents,
                    'created_at', i.created_at, 'by', coalesce(a.full_name, a.username, 'Funcionário'),
                    'cancelled', i.cancelled_at is not null, 'cancel_reason', i.cancel_reason) order by i.seq)
                  from public.comanda_items i left join public.profiles a on a.id=i.created_by where i.tab_id=t.id), '[]'::jsonb)
            ) end) order by c.number)
        from public.comanda_cards c
        left join public.comanda_tabs t on t.organization_id=c.organization_id and t.card_id=c.id and t.status='open'
        left join public.comanda_tables m on m.id=t.table_id
       where c.organization_id=p_organization_id), '[]'::jsonb),
    'products', coalesce((select jsonb_agg(jsonb_build_object(
          'id', s.id, 'name', s.name, 'price_cents', s.price_cents, 'category', s.category, 'available', s.quantity,
          'min_quantity', s.min_quantity) order by lower(s.name))
        from public.comanda_stock_items s where s.organization_id=p_organization_id and s.is_active), '[]'::jsonb)
  ) into v_result;
  return v_result;
end $$;

-- As rotinas que liam o Estoque do CRM saem de uso.
revoke execute on function public.comanda_save_product_v1(uuid, uuid, integer, text, boolean) from authenticated;
revoke execute on function public.comanda_add_product_v1(uuid, integer, uuid, integer, uuid, uuid, integer) from authenticated;
revoke execute on function public.comanda_inventory_options_v1(uuid, text) from authenticated;

revoke all on function public.comanda_save_stock_item_v1(uuid, uuid, text, text, integer, integer, boolean, integer) from public, anon;
revoke all on function public.comanda_stock_move_v1(uuid, uuid, text, integer, uuid, text, integer) from public, anon;
revoke all on function public.comanda_stock_v1(uuid) from public, anon;
revoke all on function public.comanda_add_item_v1(uuid, integer, uuid, integer, uuid, uuid, integer) from public, anon;
grant execute on function public.comanda_save_stock_item_v1(uuid, uuid, text, text, integer, integer, boolean, integer) to authenticated;
grant execute on function public.comanda_stock_move_v1(uuid, uuid, text, integer, uuid, text, integer) to authenticated;
grant execute on function public.comanda_stock_v1(uuid) to authenticated;
grant execute on function public.comanda_add_item_v1(uuid, integer, uuid, integer, uuid, uuid, integer) to authenticated;

-- Auditoria do cadastro; a quantidade já tem o próprio histórico em comanda_stock_movements.
create trigger universal_audit_row_changes after insert or delete or update of name, category, price_cents, min_quantity, is_active
  on public.comanda_stock_items for each row execute function private.audit_log_row_change();

alter publication supabase_realtime add table public.comanda_stock_items;

commit;

-- Reversão, só antes de haver uso real: recriar comanda_replay, comanda_cancel_item_v1, comanda_release_v1 e
-- comanda_board_v1 como estão em 20261231000000; devolver o execute das três rotinas revogadas; apagar as quatro
-- rotinas novas, comanda_items.product_id e as tabelas comanda_stock_movements e comanda_stock_items.
