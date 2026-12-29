-- Rollback de 20261230100000 e 20261230110000. NÃO é uma migration: executar só em emergência, à mão,
-- depois de voltar o site e o aplicativo, e com backup.
-- Parte 1 desliga o comportamento novo sem apagar nada e resolve quase todo problema.
-- Parte 2 APAGA dados (regras, valores apurados, custos, preços e simulações) e exige decisão explícita.

-- Parte 1: nada é apagado ---------------------------------------------------------------------------
begin;
set local lock_timeout = '10s';
drop trigger if exists zzy_logistics_shift_costs on public.logistics_shifts;
drop trigger if exists a0_logistics_job_options on public.logistics_jobs;
revoke execute on function public.create_manual_logistics_job_v1(uuid, jsonb) from authenticated;

-- Regra de evidência, leitura do aplicativo e histórico voltam às versões anteriores.
-- As colunas novas de logistics_jobs e a restrição ampliada permanecem: operações manuais já criadas
-- continuam válidas, e o sistema anterior as ignora.
create or replace function private.require_driver_operation_photo()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status is not distinct from old.status then return new;end if;
 if new.status in ('arrived','collected','delivered') then
  if not private.owns_logistics_shift(old.organization_id,old.shift_id) then
   if auth.uid() is null or not (
    private.can_access_field_tracking(old.organization_id,'field_tracking.view')
    and private.can_access_field_tracking(old.organization_id,'field_tracking.manage')
   ) then raise exception 'Sem permissão para confirmar a operação logística.' using errcode='42501';end if;
   if length(btrim(coalesce(new.notes,'')))=0 then
    raise exception 'Informe o motivo da confirmação administrativa.' using errcode='23514';
   end if;
  end if;
  if new.status in ('collected','delivered') and private.logistics_driver_photo(old.organization_id,old.id,old.shift_id,old.arrived_at,null) is null then
   raise exception 'Registre uma foto de evidência da operação antes de confirmar.' using errcode='23514';
  end if;
  if new.status='delivered' and old.collect_payment and not exists(
    select 1 from storage.objects x where x.bucket_id='logistics-evidence'
     and x.name like old.organization_id::text||'/'||old.id::text||'/%/payment-%'
     and x.created_at>=coalesce(old.assigned_at,old.created_at)) then
   raise exception 'Anexe a foto do comprovante de pagamento antes de confirmar a entrega.' using errcode='23514';
  end if;
 end if;
 if new.status='received' and old.status='collected' and auth.uid() is not null and not exists(
   select 1 from storage.objects x where x.bucket_id='logistics-evidence'
    and x.name like old.organization_id::text||'/'||old.id::text||'/'||auth.uid()::text||'/photo-%'
    and x.created_at>coalesce((select max((e->>'synced_at')::timestamptz) from jsonb_array_elements(old.events) e where e->>'status'='collected'),old.collected_at,old.created_at)) then
  raise exception 'Anexe a foto do recebimento na assistência antes de confirmar.' using errcode='23514';
 end if;
 return new;
end $$;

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
   coalesce(nullif(btrim(j.pickup_contact),''),nullif(c.full_name,''),nullif(c.trade_name,''),c.legal_name) as customer_name,
   case when j.status in ('assigned','loaded','arrived') then coalesce(j.pickup_phone,nullif(c.whatsapp,''),c.phone) end as customer_phone,
   jsonb_build_object(
    'type',coalesce(nullif(ce.equipment_type_name,''),et.name,split_part(j.pickup_equipment,' · ',1)),
    'brand',coalesce(nullif(ce.equipment_brand_name,''),eb.name,nullif(split_part(j.pickup_equipment,' · ',2),'')),
    'model',coalesce(nullif(ce.equipment_model_name,''),em.name,o.model),
    'serial_number',ce.serial_number) as equipment,
   case when j.status<>'cancelled' and j.order_id is not null then (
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

create or replace function public.driver_history_extras_v1(p_org uuid, p_shift uuid)
 returns jsonb language plpgsql stable security definer set search_path to ''
as $function$
declare uid uuid := (select auth.uid()); jobs jsonb; media jsonb; receipts jsonb;
begin
 if uid is null or not private.driver_owns_shift(p_org, p_shift, true) then
  raise exception 'Jornada encerrada indisponível.' using errcode = '42501';
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('id', j.id,
    'customer_name', coalesce(nullif(btrim(j.pickup_contact), ''), nullif(c.full_name, ''), nullif(c.trade_name, ''), c.legal_name), 'equipment', jsonb_build_object(
    'type', coalesce(nullif(ce.equipment_type_name, ''), et.name, split_part(j.pickup_equipment, ' · ', 1)),
    'brand', coalesce(nullif(ce.equipment_brand_name, ''), eb.name, nullif(split_part(j.pickup_equipment, ' · ', 2), '')),
    'model', coalesce(nullif(ce.equipment_model_name, ''), em.name, o.model)))), '[]'::jsonb) into jobs
  from public.logistics_jobs j
  left join public.service_orders o on o.organization_id = j.organization_id and o.id = j.order_id
  left join public.customers c on c.organization_id = j.organization_id and c.id = o.customer_id
  left join public.customer_equipments ce on ce.id = o.customer_equipment_id and ce.organization_id = j.organization_id
  left join public.equipment_types et on et.id = coalesce(o.equipment_type_id, j.pickup_equipment_type_id) and et.organization_id = j.organization_id
  left join public.equipment_brands eb on eb.id = o.equipment_brand_id and eb.organization_id = j.organization_id
  left join public.equipment_models em on em.id = o.equipment_model_id and em.organization_id = j.organization_id
  where j.organization_id = p_org and j.shift_id = p_shift;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at, x.path), '[]'::jsonb) into media from (
  select j.id as job_id, o.bucket_id as bucket, o.name as path, coalesce(o.metadata->>'mimetype', '') as mime_type, o.created_at,
   case
    when split_part(o.name, '/', 4) like 'payment-%' then 'payment_proof'
    when split_part(o.name, '/', 4) like 'label-%' then 'label'
    when j.kind = 'pickup' then 'pickup_evidence'
    else 'delivery_evidence' end as kind
  from public.logistics_jobs j
  join storage.objects o on o.bucket_id = 'logistics-evidence'
   and o.name like p_org::text || '/' || j.id::text || '/' || uid::text || '/%'
  where j.organization_id = p_org and j.shift_id = p_shift
   and split_part(o.name, '/', 4) ~ '^(photo|payment|label)-'
  order by o.created_at limit 500) x;
 select coalesce(jsonb_agg(jsonb_build_object('expense_id', e.id, 'path', e.receipt_path)), '[]'::jsonb) into receipts
  from public.logistics_expenses e
  where e.organization_id = p_org and e.shift_id = p_shift and e.receipt_path is not null
   and split_part(e.receipt_path, '/', 3) = uid::text;
 return jsonb_build_object('jobs', jobs, 'media', media, 'receipts', receipts);
end $function$;

notify pgrst, 'reload schema';
commit;

-- Parte 2: APAGA DADOS. Descomentar apenas com autorização. -----------------------------------------
-- As contas a pagar já geradas continuam no Financeiro; perde-se o vínculo com os itens apurados.
-- begin;
-- drop function if exists public.save_route_optimization_v1 cascade;
-- drop function if exists public.logistics_reprocess_shift_costs_v1 cascade;
-- drop function if exists public.logistics_cost_pending_v1 cascade;
-- drop function if exists private.logistics_route_estimate cascade;
-- drop function if exists private.logistics_process_shift_costs cascade;
-- drop function if exists private.logistics_record_cost_failure cascade;
-- drop function if exists public.driver_journey_earnings_v1 cascade;
-- drop function if exists public.driver_earnings_v1 cascade;
-- drop function if exists private.my_logistics_driver cascade;
-- drop function if exists public.logistics_cost_report_v1 cascade;
-- drop function if exists public.save_logistics_journey_plan_v1 cascade;
-- drop function if exists public.logistics_journey_finance_v1 cascade;
-- drop function if exists public.logistics_pay_overview_v1 cascade;
-- drop function if exists public.logistics_create_pay_payable_v1 cascade;
-- drop function if exists public.logistics_add_pay_adjustment_v1 cascade;
-- drop function if exists public.logistics_cancel_pay_item_v1 cascade;
-- drop function if exists public.logistics_approve_pay_items_v1 cascade;
-- drop function if exists public.save_driver_pay_rule_v1 cascade;
-- drop function if exists private.logistics_entry_settled cascade;
-- drop function if exists private.logistics_entry_active cascade;
-- drop function if exists private.logistics_shift_closed_costs cascade;
-- drop function if exists private.logistics_journey_cost cascade;
-- drop function if exists private.logistics_shift_rates cascade;
-- drop function if exists private.logistics_shift_in_org cascade;
-- drop function if exists private.logistics_vehicle_rates cascade;
-- drop function if exists private.logistics_fuel_price_at cascade;
-- drop function if exists private.consolidate_journey_pay cascade;
-- drop function if exists private.logistics_job_label cascade;
-- drop function if exists private.logistics_pay_breakdown cascade;
-- drop function if exists private.logistics_shift_km cascade;
-- drop function if exists private.logistics_billable_minutes cascade;
-- drop function if exists private.logistics_pay_rule_at cascade;
-- drop function if exists private.stamp_logistics_cost_version cascade;
-- drop table if exists public.logistics_route_optimizations;
-- drop table if exists public.logistics_cost_failures;
-- drop table if exists public.logistics_journey_costs;
-- drop table if exists public.logistics_pay_items;
-- drop table if exists public.logistics_journey_pay;
-- drop table if exists public.logistics_driver_pay_rules;
-- drop table if exists public.logistics_cost_simulations;
-- drop table if exists public.logistics_fuel_prices;
-- drop table if exists public.logistics_vehicle_costs;
-- drop function if exists private.logistics_can(uuid, text) cascade;
-- commit;
