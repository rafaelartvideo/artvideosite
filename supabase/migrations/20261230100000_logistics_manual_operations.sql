-- Reversão: docs/logistics/rollback-20261230.sql
-- Operações manuais de logística (sem OS): coleta, entrega ou outro serviço, na mesma fila e nas mesmas jornadas.
-- Aditiva: colunas novas com valor padrão que mantém o comportamento atual. A única restrição substituída
-- (logistics_preorder_fields) fica mais ampla; nenhuma linha existente deixa de ser válida.
-- "Outro serviço" usa o fluxo de entrega (kind='delivery'), então o aplicativo 1.9.6 continua funcionando.
begin;
set local lock_timeout = '10s';

alter table public.logistics_jobs
  add column if not exists is_manual boolean not null default false,
  add column if not exists is_service boolean not null default false,
  add column if not exists requires_evidence boolean not null default true,
  add column if not exists generates_pay boolean not null default true,
  add column if not exists priority smallint not null default 0;

alter table public.logistics_jobs drop constraint if exists logistics_preorder_fields;
alter table public.logistics_jobs
  add constraint logistics_preorder_fields check (
    order_id is not null
    or (kind = 'pickup' and pickup_contact is not null and pickup_phone is not null and pickup_equipment is not null)
    or (is_manual and pickup_contact is not null and pickup_equipment is not null)
  ),
  add constraint logistics_jobs_service_check check (not is_service or (is_manual and kind = 'delivery' and order_id is null)),
  add constraint logistics_jobs_manual_options_check check (is_manual or (requires_evidence and generates_pay)),
  add constraint logistics_jobs_priority_check check (priority between 0 and 2);

-- O motorista tem permissão de atualizar a própria parada (etapas). Estas opções definem pagamento e
-- evidência, por isso não mudam depois de criadas.
create or replace function private.guard_logistics_job_options()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.is_manual, new.is_service, new.requires_evidence, new.generates_pay, new.priority)
     is distinct from (old.is_manual, old.is_service, old.requires_evidence, old.generates_pay, old.priority) then
    raise exception 'As opções da operação não podem ser alteradas. Cancele e crie outra.' using errcode = '23514';
  end if;
  -- "Sem OS" vale do começo ao fim: operação manual não é pré-OS e não recebe vínculo.
  if old.is_manual and new.order_id is distinct from old.order_id then
    raise exception 'Operação manual não recebe vínculo de OS.' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function private.guard_logistics_job_options() from public, anon, authenticated, service_role;
drop trigger if exists a0_logistics_job_options on public.logistics_jobs;
create trigger a0_logistics_job_options before update on public.logistics_jobs
  for each row execute function private.guard_logistics_job_options();

create or replace function public.create_manual_logistics_job_v1(p_org uuid, p_job jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := coalesce(nullif(p_job->>'id', '')::uuid, gen_random_uuid());
  v_operation text := p_job->>'operation';
  v_contact text := nullif(btrim(coalesce(p_job->>'contact', '')), '');
  v_phone text := nullif(btrim(coalesce(p_job->>'phone', '')), '');
  v_description text := nullif(btrim(coalesce(p_job->>'description', '')), '');
  v_address text := btrim(coalesce(p_job->>'address', ''));
  v_start timestamptz := nullif(p_job->>'window_start', '')::timestamptz;
  v_end timestamptz := nullif(p_job->>'window_end', '')::timestamptz;
  v_existing public.logistics_jobs%rowtype;
begin
  if auth.uid() is null or not private.can_access_field_tracking(p_org, 'field_tracking.view')
     or not private.can_access_field_tracking(p_org, 'field_tracking.manage') then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  if v_operation is null or v_operation not in ('pickup', 'delivery', 'service') then
    raise exception 'Informe se é coleta, entrega ou outro serviço.' using errcode = '22023';
  end if;
  if v_contact is null or length(v_contact) not between 2 and 200 then raise exception 'Informe o contato.' using errcode = '22023'; end if;
  if v_description is null or length(v_description) not between 2 and 500 then raise exception 'Descreva o que será feito.' using errcode = '22023'; end if;
  if length(v_address) not between 5 and 1000 then raise exception 'Informe o endereço.' using errcode = '22023'; end if;
  if v_phone is not null and length(v_phone) not between 8 and 30 then raise exception 'Confira o telefone.' using errcode = '22023'; end if;
  if v_start is null or v_end is null or v_end <= v_start or v_end <= now() then
    raise exception 'Informe uma janela futura válida.' using errcode = '22023';
  end if;

  -- Repetir o envio com o mesmo identificador não cria outra operação.
  select * into v_existing from public.logistics_jobs where id = v_id;
  if found then
    if v_existing.organization_id <> p_org or not v_existing.is_manual then
      raise exception 'Identificador indisponível.' using errcode = '23505';
    end if;
    return v_id;
  end if;

  insert into public.logistics_jobs(id, organization_id, kind, address, window_start, window_end, notes,
    pickup_contact, pickup_phone, pickup_equipment, is_manual, is_service, requires_evidence, generates_pay, priority)
  values (v_id, p_org, case when v_operation = 'pickup' then 'pickup' else 'delivery' end, v_address, v_start, v_end,
    nullif(left(btrim(coalesce(p_job->>'notes', '')), 1000), ''), v_contact, v_phone, v_description, true,
    v_operation = 'service', coalesce((p_job->>'requires_evidence')::boolean, true),
    coalesce((p_job->>'generates_pay')::boolean, true), least(greatest(coalesce((p_job->>'priority')::int, 0), 0), 2));
  return v_id;
end $$;
revoke all on function public.create_manual_logistics_job_v1(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.create_manual_logistics_job_v1(uuid, jsonb) to authenticated;

-- Mesma regra de 20261224190000; só passa a dispensar a foto em operação manual marcada sem evidência.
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
  if old.requires_evidence and new.status in ('collected','delivered') and private.logistics_driver_photo(old.organization_id,old.id,old.shift_id,old.arrived_at,null) is null then
   raise exception 'Registre uma foto de evidência da operação antes de confirmar.' using errcode='23514';
  end if;
  if new.status='delivered' and old.collect_payment and not exists(
    select 1 from storage.objects x where x.bucket_id='logistics-evidence'
     and x.name like old.organization_id::text||'/'||old.id::text||'/%/payment-%'
     and x.created_at>=coalesce(old.assigned_at,old.created_at)) then
   raise exception 'Anexe a foto do comprovante de pagamento antes de confirmar a entrega.' using errcode='23514';
  end if;
 end if;
 if old.requires_evidence and new.status='received' and old.status='collected' and auth.uid() is not null and not exists(
   select 1 from storage.objects x where x.bucket_id='logistics-evidence'
    and x.name like old.organization_id::text||'/'||old.id::text||'/'||auth.uid()::text||'/photo-%'
    and x.created_at>coalesce((select max((e->>'synced_at')::timestamptz) from jsonb_array_elements(old.events) e where e->>'status'='collected'),old.collected_at,old.created_at)) then
  raise exception 'Anexe a foto do recebimento na assistência antes de confirmar.' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function private.require_driver_operation_photo() from public,anon,authenticated;

-- Mesma função de 20261229020000, com os campos da operação manual acrescentados (o app antigo os ignora).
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
   j.is_manual,j.is_service,j.requires_evidence,j.priority,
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

-- Histórico do motorista: mesma função de 20261229020000, informando operação manual e serviço.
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
    'model', coalesce(nullif(ce.equipment_model_name, ''), em.name, o.model)),
    'is_manual', j.is_manual, 'is_service', j.is_service)), '[]'::jsonb) into jobs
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
