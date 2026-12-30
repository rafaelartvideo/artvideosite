-- Union World Comandas: caixa junto da balança (dinheiro, débito e crédito) e saída que libera na leitura.
-- Aditiva: amplia as formas aceitas em comanda_payments, troca o corpo de comanda_register_payment_v1 (mesma
-- assinatura), cria comanda_exit_v1, inclui as conferências da saída em comanda_report_v1 e renomeia rótulos de permissão. comanda_exit_status_v1 e
-- comanda_release_v1 ficam: o site publicado ainda as usa até o deploy.
-- Reversão: apagar comanda_exit_v1, recriar comanda_register_payment_v1 e comanda_report_v1 como em
-- 20261231000000 e voltar a restrição de method para ('pix','pix_key','manual') enquanto não houver pagamento
-- nas formas novas.
begin;
set local lock_timeout = '5s';

alter table public.comanda_payments drop constraint comanda_payments_method_check;
alter table public.comanda_payments add constraint comanda_payments_method_check
  check (method in ('pix','pix_key','manual','cash','debit','credit'));

update public.permissions set label='Caixa: pesar', description='Abrir o Caixa e lançar o prato pesado na comanda.'
 where key='comandas.scale';
update public.permissions set label='Caixa: receber',
  description='Confirmar recebimento por Pix. Junto de "Caixa: pesar" ou "Gerenciar", receber em dinheiro, débito ou crédito.'
 where key='comandas.receive';
update public.permissions set description='Ler a comanda na saída; comanda paga fica livre na hora.'
 where key='comandas.exit';

create or replace function public.comanda_register_payment_v1(p_organization_id uuid, p_card_numbers integer[], p_method text, p_expected_cents integer)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_number integer; v_tab public.comanda_tabs; v_totals record; v_amount integer; v_sum integer := 0;
begin
  if p_method = 'pix_key' then
    perform private.comanda_require(p_organization_id, 'comandas.receive');
    if not exists (select 1 from public.comanda_settings where organization_id=p_organization_id and pix_key <> '') then
      raise exception 'Cadastre a chave Pix do restaurante.' using errcode='22023';
    end if;
  elsif p_method in ('cash','debit','credit') then
    -- Dinheiro e cartão só no caixa: o garçom cobra por Pix.
    perform private.comanda_require(p_organization_id, 'comandas.receive');
    if not coalesce(private.comanda_can(p_organization_id, 'comandas.scale'), false) then
      perform private.comanda_require(p_organization_id, 'comandas.manage');
    end if;
  elsif p_method = 'manual' then
    perform private.comanda_require(p_organization_id, 'comandas.manage');
    if not exists (select 1 from public.comanda_settings where organization_id=p_organization_id and manual_receipt_enabled) then
      raise exception 'Recebimento por fora está desativado.' using errcode='22023';
    end if;
  else
    raise exception 'Forma de recebimento inválida.' using errcode='22023';
  end if;
  if coalesce(array_length(p_card_numbers,1),0) not between 1 and 50 then
    raise exception 'Informe de 1 a 50 comandas.' using errcode='22023';
  end if;
  -- Ordem fixa das travas evita impasse entre dois recebimentos em grupo.
  for v_number in select distinct n from unnest(p_card_numbers) n order by n loop
    v_tab := private.comanda_open_tab(p_organization_id, v_number, false);
    if v_tab.id is null then raise exception 'Comanda % sem consumo.', v_number using errcode='22023'; end if;
    select * into v_totals from private.comanda_totals(v_tab.id);
    v_amount := v_totals.total_cents - v_totals.paid_cents;
    if v_amount <= 0 then raise exception 'Nada a receber na comanda %.', v_number using errcode='22023'; end if;
    update public.comanda_payments set status='cancelled' where tab_id=v_tab.id and method='pix' and status='pending';
    insert into public.comanda_payments(organization_id, tab_id, method, amount_cents, status, created_by, confirmed_at)
    values (p_organization_id, v_tab.id, p_method, v_amount, 'confirmed', auth.uid(), now());
    v_sum := v_sum + v_amount;
  end loop;
  if p_expected_cents is distinct from v_sum then
    raise exception 'O consumo mudou. Confira o novo valor antes de confirmar.' using errcode='40001';
  end if;
  return jsonb_build_object('received_cents', v_sum);
end $$;

-- Saída: uma leitura confere e, se não falta nada, já fecha o atendimento e libera o cartão. Ler duas vezes
-- seguidas (leitor repetindo, resposta perdida) mostra o mesmo "pago" em vez de "nada lançado".
create function public.comanda_exit_v1(p_organization_id uuid, p_card_number integer)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_card public.comanda_cards%rowtype; v_tab public.comanda_tabs%rowtype; v_totals record;
  v_status text; v_table integer; v_repeated boolean := false;
begin
  perform private.comanda_require(p_organization_id, 'comandas.exit');
  select * into v_card from public.comanda_cards where organization_id=p_organization_id and number=p_card_number for update;
  if not found then raise exception 'Comanda não encontrada.' using errcode='P0002'; end if;
  if v_card.blocked_at is not null then return jsonb_build_object('status','blocked'); end if;
  select * into v_tab from public.comanda_tabs where organization_id=p_organization_id and card_id=v_card.id and status='open' for update;
  if not found then
    select * into v_tab from public.comanda_tabs where organization_id=p_organization_id and card_id=v_card.id
       and status='closed' and closed_at > now() - interval '2 minutes' order by closed_at desc limit 1;
    if not found then return jsonb_build_object('status','empty'); end if;
    v_repeated := true;
  end if;
  select * into v_totals from private.comanda_totals(v_tab.id);
  select number into v_table from public.comanda_tables where organization_id=p_organization_id and id=v_tab.table_id;
  v_status := case when v_totals.total_cents > v_totals.paid_cents then 'owes'
                   when v_totals.paid_cents > v_totals.total_cents then 'refund'
                   when v_totals.total_cents = 0 then 'empty'
                   when not v_totals.has_plate then 'check' else 'ok' end;
  -- Só quem deve continua aberto: atendimento sem consumo também fecha, para o próximo não herdar mesa nem hora.
  if not v_repeated and v_status <> 'owes' then
    update public.comanda_payments set status='cancelled' where tab_id=v_tab.id and method='pix' and status='pending';
    update public.comanda_tabs set status='closed', closed_at=now(), closed_by=auth.uid(),
      close_note=case v_status when 'refund' then 'Saída: pago a mais, conferir devolução' when 'check' then 'Saída: sem prato lançado'
        when 'empty' then 'Saída: nada lançado' end
     where id=v_tab.id
    returning * into v_tab;
  end if;
  return jsonb_build_object('status', v_status, 'total_cents', v_totals.total_cents, 'paid_cents', v_totals.paid_cents,
    'table', v_table, 'opened_at', v_tab.opened_at, 'closed_at', v_tab.closed_at, 'repeated', v_repeated);
end $$;
revoke all on function public.comanda_exit_v1(uuid, integer) from public, anon;
grant execute on function public.comanda_exit_v1(uuid, integer) to authenticated;

create or replace function public.comanda_report_v1(p_organization_id uuid, p_day date)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_from timestamptz; v_to timestamptz;
begin
  perform private.comanda_require(p_organization_id, 'comandas.manage');
  v_from := p_day::timestamp at time zone 'America/Sao_Paulo';
  v_to := (p_day + 1)::timestamp at time zone 'America/Sao_Paulo';
  return jsonb_build_object(
    'received', coalesce((select jsonb_agg(x) from (select method, count(*) as count, sum(amount_cents) as cents
        from public.comanda_payments where organization_id=p_organization_id and status='confirmed'
         and confirmed_at>=v_from and confirmed_at<v_to group by method order by method) x), '[]'::jsonb),
    'closed_tabs', (select count(*) from public.comanda_tabs where organization_id=p_organization_id and status='closed' and closed_at>=v_from and closed_at<v_to),
    'needs_review', coalesce((select jsonb_agg(x) from (select c.number as card, p.amount_cents as cents, p.confirmed_at
        from public.comanda_payments p join public.comanda_tabs t on t.id=p.tab_id join public.comanda_cards c on c.id=t.card_id
       where p.organization_id=p_organization_id and p.needs_review order by p.confirmed_at desc limit 50) x), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(x) from (select case when i.kind='product' then i.description when i.kind='plate_weight' then 'Prato por quilo'
          when i.kind='plate_buffet' then 'Buffet livre' else 'Buffet livre infantil' end as name,
          sum(i.quantity) as quantity, sum(i.total_cents) as cents, sum(i.net_grams) as grams
        from public.comanda_items i where i.organization_id=p_organization_id and i.cancelled_at is null
         and i.created_at>=v_from and i.created_at<v_to group by 1 order by 3 desc) x), '[]'::jsonb),
    'staff', coalesce((select jsonb_agg(x) from (select coalesce(a.full_name, a.username, 'Funcionário') as name, count(*) as launches, sum(i.total_cents) as cents
        from public.comanda_items i left join public.profiles a on a.id=i.created_by
       where i.organization_id=p_organization_id and i.cancelled_at is null and i.created_at>=v_from and i.created_at<v_to group by 1 order by 3 desc) x), '[]'::jsonb),
    'cancelled', coalesce((select jsonb_agg(x) from (select i.description, i.total_cents as cents, i.cancel_reason as reason,
          coalesce(a.full_name, a.username, 'Funcionário') as by, i.cancelled_at
        from public.comanda_items i left join public.profiles a on a.id=i.cancelled_by
       where i.organization_id=p_organization_id and i.cancelled_at>=v_from and i.cancelled_at<v_to order by i.cancelled_at desc limit 100) x), '[]'::jsonb),
    -- A saída fecha sozinha: o que precisa de conferência fica aqui para o gerente.
    'exit_alerts', coalesce((select jsonb_agg(x) from (select c.number as card, t.close_note as note, t.closed_at,
          s.total_cents as total, s.paid_cents as paid
        from public.comanda_tabs t join public.comanda_cards c on c.id=t.card_id cross join lateral private.comanda_totals(t.id) s
       where t.organization_id=p_organization_id and t.close_note is not null and t.closed_at>=v_from and t.closed_at<v_to
       order by t.closed_at desc limit 100) x), '[]'::jsonb),
    'stock_shortfalls', (select coalesce(sum(stock_shortfall),0) from public.comanda_tabs where organization_id=p_organization_id and closed_at>=v_from and closed_at<v_to)
  );
end $$;

commit;
