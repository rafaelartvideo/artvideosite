-- Receiving is a separate stage. Guard all normal commercial write paths at
-- their persisted boundaries; logistics, history, appointments, and cancellation
-- are intentionally not affected.
create or replace function private.guard_pending_order_execution()
returns trigger language plpgsql security definer set search_path='' as $f$
begin
  if cardinality(new.equipment_provisional_fields)=0 or new.equipment_received_at is not null then return new; end if;
  if tg_op='INSERT' then
    if new.general_service_id is not null or new.service_id is not null or new.estimated_price is not null
       or new.diagnosis is not null or new.solution is not null or new.is_solved is true or new.completed_at is not null
       or new.closure_outcome is not null or new.commercial_pricing_enabled is true or new.cannot_be_solved is true
       or coalesce(new.service_price,0)<>0 or coalesce(new.parts_total,0)<>0 or coalesce(new.final_total,0)<>0
    then raise exception 'Registre o recebimento do equipamento antes de executar a OS.' using errcode='22023'; end if;
  elsif new.general_service_id is distinct from old.general_service_id or new.service_id is distinct from old.service_id
    or new.estimated_price is distinct from old.estimated_price or new.diagnosis is distinct from old.diagnosis
    or new.solution is distinct from old.solution or new.is_solved is distinct from old.is_solved
    or new.completed_at is distinct from old.completed_at or new.closure_outcome is distinct from old.closure_outcome
    or new.commercial_pricing_enabled is distinct from old.commercial_pricing_enabled
    or new.cannot_be_solved is distinct from old.cannot_be_solved
    or new.service_price is distinct from old.service_price or new.parts_total is distinct from old.parts_total
    or new.subtotal is distinct from old.subtotal or new.final_total is distinct from old.final_total
    or new.discount_amount is distinct from old.discount_amount or new.discount_percentage is distinct from old.discount_percentage
    or new.discount_type is distinct from old.discount_type then
      raise exception 'Registre o recebimento do equipamento antes de executar a OS.' using errcode='22023';
  end if;
  return new;
end;
$f$;
revoke all on function private.guard_pending_order_execution() from public,anon,authenticated;
drop trigger if exists aac_guard_pending_order_execution on public.service_orders;
create trigger aac_guard_pending_order_execution before insert or update on public.service_orders
for each row execute function private.guard_pending_order_execution();

-- Internal trigger only. Existing tenant guards and permissions remain in place.
create or replace function private.guard_pending_order_related_execution()
returns trigger language plpgsql security definer set search_path='' as $f$
declare
  v_order_id uuid;
  v_org uuid;
  v_row jsonb;
begin
  v_row:=to_jsonb(new);
  v_order_id:=nullif(v_row->>tg_argv[0],'')::uuid;
  v_org:=nullif(v_row->>'organization_id','')::uuid;
  if exists(select 1 from public.service_orders o where o.id=v_order_id and o.organization_id=v_org
     and cardinality(o.equipment_provisional_fields)>0 and o.equipment_received_at is null) then
    raise exception 'Registre o recebimento do equipamento antes de executar a OS.' using errcode='22023';
  end if;
  return new;
end;
$f$;
revoke all on function private.guard_pending_order_related_execution() from public,anon,authenticated;
do $f$
declare t text;
begin
  foreach t in array array[
    'service_order_items','service_order_item_tasks','service_order_part_requests',
    'service_order_quote_proposals','service_order_quote_comments','service_order_quote_photos',
    'service_order_used_items','service_order_solution_attempts','service_order_terminal_closures',
    'service_order_warranty_certificates','fiscal_order_drafts','fiscal_goods_production_operations','fiscal_nfse_production_drafts'
  ] loop
    execute format('drop trigger if exists aac_guard_pending_order_related_execution on public.%I',t);
    execute format('create trigger aac_guard_pending_order_related_execution before insert or update on public.%I for each row execute function private.guard_pending_order_related_execution(%L)',t,'service_order_id');
  end loop;
end;
$f$;
drop trigger if exists aac_guard_pending_order_related_execution on public.fiscal_documents;
create trigger aac_guard_pending_order_related_execution before insert or update on public.fiscal_documents
for each row execute function private.guard_pending_order_related_execution('source_order_id');
