-- Desfaz supabase/migrations/20261228230000_delivery_payment_terms.sql. Só rodar se for preciso reverter.
-- Voltar antes o site do CRM e o portal: eles consultam as colunas e funções novas.
-- Antes, confirmar que os aparelhos sincronizaram: recebimento pendente na fila passa a ser recusado.
-- As colunas ficam (dados de recebimento não são apagados). Depois de rodar, marcar a versão como revertida
-- no histórico (supabase migration repair --status reverted 20261228230000).
begin;
set local lock_timeout = '5s';

drop trigger if exists ac_require_delivery_payment_record on public.logistics_jobs;
drop trigger if exists c_validate_delivery_payment_terms on public.logistics_jobs;
revoke insert (payment_amount, payment_cash_amount, payment_max_installments) on table public.logistics_jobs from authenticated;
-- A regra sai para não travar edições e para a migration poder ser aplicada de novo. Nenhum dado é apagado.
alter table public.logistics_jobs drop constraint if exists logistics_jobs_payment_terms_check;

create or replace function private.guard_logistics_driver_transition()
returns trigger language plpgsql set search_path to '' as $function$
begin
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

create or replace function private.guard_logistics_order_lifecycle()
returns trigger language plpgsql security definer set search_path to '' as $function$
declare o public.service_orders; v_exit text; v_changed boolean;
begin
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
 ))))
$function$;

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
  select j.id,j.order_id,j.order_number,j.kind,j.status,j.address,j.window_start,j.window_end,j.notes,j.recipient,j.collect_payment,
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
 return ctx || jsonb_build_object('jobs',jobs,'plan',coalesce(plan,'{}'::jsonb),'server_time',now());
end $$;

drop function if exists public.order_delivery_payment_v1(uuid, uuid), private.order_delivery_payment(uuid, uuid),
  public.driver_record_delivery_payment_v1(uuid, uuid, uuid, numeric, uuid, integer, text, numeric, numeric, integer, timestamptz),
  private.driver_record_delivery_payment(uuid, uuid, uuid, numeric, uuid, integer, text, numeric, numeric, integer, timestamptz),
  public.driver_payment_methods_v1(uuid), private.driver_payment_methods(uuid),
  public.logistics_set_payment_terms_v1(uuid, uuid, numeric, numeric, integer), private.set_delivery_payment_terms(uuid, uuid, numeric, numeric, integer),
  public.logistics_payment_options_v1(uuid, uuid), private.logistics_payment_options(uuid, uuid),
  private.validate_delivery_payment_terms(), private.require_delivery_payment_record(),
  private.delivery_payment_base(uuid, uuid), private.delivery_payment_installments(uuid),
  private.driver_late_payment_upload(text, text), private.driver_was_on_delivery(uuid, uuid),
  private.delivery_payment_effective(uuid, uuid), private.delivery_payment_balance(uuid, uuid, uuid),
  private.delivery_payment_paid(uuid, uuid, uuid);

-- O aplicativo 1.9.5 em diante chama a v2: ela continua existindo e devolve o mesmo que a v1 restaurada.
create or replace function public.driver_app_snapshot_v2(p_org uuid)
returns jsonb language sql stable set search_path to '' as
$$ select public.driver_app_snapshot_v1(p_org) $$;

notify pgrst, 'reload schema';
commit;
