-- Aplicativo 1.9.6: o nome do cliente e a foto da etiqueta continuam visíveis depois que a parada é
-- concluída (antes só em paradas ativas, desde a primeira versão). Só na jornada do próprio motorista;
-- o telefone continua restrito às paradas ativas. O histórico passa a informar o nome do cliente.
-- Não destrutiva: apenas recria duas funções de leitura, com as mesmas permissões.
begin;
set local lock_timeout = '10s';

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
   case when j.status<>'cancelled' then coalesce(j.pickup_contact,nullif(c.full_name,''),c.trade_name,c.legal_name) end as customer_name,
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

revoke all on function public.driver_app_snapshot_v2(uuid) from public, anon, authenticated, service_role;
grant execute on function public.driver_app_snapshot_v2(uuid) to authenticated;

create or replace function public.driver_history_extras_v1(p_org uuid, p_shift uuid)
 returns jsonb language plpgsql stable security definer set search_path to ''
as $function$
declare uid uuid := (select auth.uid()); jobs jsonb; media jsonb; receipts jsonb;
begin
 if uid is null or not private.driver_owns_shift(p_org, p_shift, true) then
  raise exception 'Jornada encerrada indisponível.' using errcode = '42501';
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('id', j.id,
    'customer_name', coalesce(j.pickup_contact, nullif(c.full_name, ''), c.trade_name, c.legal_name), 'equipment', jsonb_build_object(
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

revoke all on function public.driver_history_extras_v1(uuid, uuid) from public, anon;
grant execute on function public.driver_history_extras_v1(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
