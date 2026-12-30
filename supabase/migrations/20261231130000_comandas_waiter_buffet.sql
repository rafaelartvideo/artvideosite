-- Union World Comandas: o garçom registra o buffet livre; a balança só pesa. Lugares por mesa.
-- Aditiva: troca o corpo de comanda_launch_plate_v1 (mesma assinatura) e cria comanda_set_seats_v1.
-- Reversão: recriar comanda_launch_plate_v1 como está em 20261231000000 e apagar comanda_set_seats_v1.
begin;
set local lock_timeout = '5s';

create or replace function public.comanda_launch_plate_v1(p_organization_id uuid, p_card_number integer, p_mode text, p_grams integer, p_request_id uuid,
  p_expected_tab uuid default null, p_age_seconds integer default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_tab public.comanda_tabs; v_item public.comanda_items%rowtype; v_cfg public.comanda_settings%rowtype;
  v_totals record; v_price integer; v_value integer; v_net integer; v_cap integer; v_name text; v_replay jsonb;
  v_request_grams integer := case when p_mode='weight' then p_grams end;
begin
  -- Preço fixo é do garçom (ou da balança); peso só da balança.
  if p_mode in ('buffet','child') and coalesce(private.comanda_can(p_organization_id, 'comandas.serve'), false) then
    perform private.comanda_require(p_organization_id, 'comandas.serve');
  else
    perform private.comanda_require(p_organization_id, 'comandas.scale');
  end if;
  if p_request_id is null then raise exception 'Identificador do lançamento não informado.' using errcode='22023'; end if;
  v_replay := private.comanda_replay(p_organization_id, p_request_id, p_card_number, 'plate_'||p_mode, null, 1, v_request_grams);
  if v_replay is not null then return v_replay; end if;
  perform private.comanda_check_resend(p_organization_id, p_card_number, p_expected_tab, p_age_seconds);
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
    -- Quem já passou na balança não pode ser cobrado de novo como buffet.
    if v_totals.has_plate then raise exception 'Esta comanda já tem prato pesado.' using errcode='22023'; end if;
    v_price := case when p_mode='buffet' then v_cfg.buffet_price_cents else v_cfg.child_price_cents end;
    if v_price <= 0 then raise exception 'Preço fixo não configurado.' using errcode='22023'; end if;
    v_value := v_price;
    v_name := case when p_mode='buffet' then 'Buffet livre' else 'Buffet livre infantil' end;
  else
    raise exception 'Modo de cobrança inválido.' using errcode='22023';
  end if;

  insert into public.comanda_items(organization_id, tab_id, kind, description, net_grams, unit_price_cents, total_cents,
    request_id, request_card_number, request_grams, cap_cents, created_by)
  values (p_organization_id, v_tab.id, 'plate_'||p_mode, v_name, v_net, v_price, v_value,
    p_request_id, p_card_number, v_request_grams, v_cap, auth.uid())
  returning * into v_item;
  return jsonb_build_object('item_id', v_item.id, 'total_cents', v_item.total_cents, 'tab_id', v_item.tab_id);
end $$;

create function public.comanda_set_seats_v1(p_organization_id uuid, p_table_number integer, p_seats integer)
returns void language plpgsql security definer set search_path to '' as $$
begin
  perform private.comanda_require(p_organization_id, 'comandas.manage');
  if p_seats is null or p_seats not between 1 and 50 then raise exception 'Informe de 1 a 50 lugares.' using errcode='22023'; end if;
  update public.comanda_tables set seats=p_seats where organization_id=p_organization_id and number=p_table_number;
  if not found then raise exception 'Mesa não encontrada.' using errcode='P0002'; end if;
end $$;
revoke all on function public.comanda_set_seats_v1(uuid, integer, integer) from public, anon;
grant execute on function public.comanda_set_seats_v1(uuid, integer, integer) to authenticated;

commit;
