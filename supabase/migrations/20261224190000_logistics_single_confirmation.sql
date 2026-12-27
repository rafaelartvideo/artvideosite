begin;
-- Logística simplificada: solicitar e atribuir na gestão; o motorista confirma uma única vez com foto.
-- Só a coleta ainda pede o recebimento na assistência, também com foto. Entrega cancelada não trava a OS.
-- Aditiva: recibos de retirada antigos, etapas 'loaded'/'arrived' e versões anteriores do app continuam válidos.
-- Reversão: recriar as funções a partir das migrations anteriores (baseline, 20261220153924, 20261222154518,
-- 20261223140000, 20261223141000 e 20261223150906), mantendo a coluna collect_payment.

alter table public.logistics_jobs add column if not exists collect_payment boolean not null default false;
comment on column public.logistics_jobs.collect_payment is 'Entrega com pagamento no ato: o motorista precisa anexar o comprovante.';
-- Só na criação da solicitação: o motorista não pode desmarcar.
grant insert (collect_payment) on table public.logistics_jobs to authenticated;

create or replace function private.order_logistics_completion_error(p_org uuid,p_order uuid)
returns text language plpgsql stable security definer set search_path='' as $$
begin
 if exists(select 1 from public.logistics_jobs where organization_id=p_org and order_id=p_order and status not in ('received','delivered','cancelled')) then
  return 'Confirme o recebimento ou a entrega na logística antes de concluir a OS.';
 end if;
 return null;
end $$;
revoke all on function private.order_logistics_completion_error(uuid,uuid) from public,anon,authenticated;


CREATE OR REPLACE FUNCTION private.validate_logistics_job()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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

create or replace function private.logistics_driver_photo(p_org uuid, p_job uuid, p_shift uuid, p_arrived timestamptz, p_finished timestamptz)
returns text language sql stable security definer set search_path='' as $$
 select x.name from storage.objects x
 join public.logistics_shifts s on s.id=p_shift and s.organization_id=p_org
 join public.logistics_drivers d on d.id=s.driver_id and d.organization_id=p_org
 join public.employees e on e.id=d.employee_id and e.organization_id=p_org
 where x.bucket_id='logistics-evidence' and x.name like p_org::text||'/'||p_job::text||'/'||e.profile_id::text||'/photo-%'
 -- Sem chegada nem deslocamento, vale a foto enviada depois da atribuição a esta jornada.
 and x.created_at>=coalesce(p_arrived,
  (select max(disp.started_at) from public.logistics_displacements disp where disp.organization_id=p_org and disp.job_id=p_job and disp.shift_id=p_shift),
  (select greatest(coalesce(job.assigned_at,job.created_at),s.started_at) from public.logistics_jobs job where job.organization_id=p_org and job.id=p_job))
 and x.created_at<=case when p_finished is null then statement_timestamp() else greatest(p_finished,coalesce((select max((event->>'synced_at')::timestamptz) from public.logistics_jobs j cross join lateral jsonb_array_elements(j.events) event where j.organization_id=p_org and j.id=p_job and j.shift_id=p_shift and event->>'status' in ('collected','delivered') and event ? 'synced_at'),p_finished)) end
 order by x.created_at desc,x.name limit 1
$$;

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
revoke all on function private.require_driver_operation_photo() from public,anon,authenticated;

create or replace function private.logistics_evidence_access(p_name text, p_write boolean)
returns boolean language sql stable set search_path='' as $$
 select (select auth.uid()) is not null
 and p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/(photo-[0-9a-f-]{36}[.](jpg|png|webp|mp4|mov|webm)|(label|payment)-[0-9a-f-]{36}[.](jpg|png|webp)|signature-[0-9a-f-]{36}[.]png)$'
 and ((not p_write and private.can_read_linked_logistics_evidence(p_name)) or exists(select 1 from public.logistics_jobs j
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
$$;

create or replace function public.list_logistics_evidence(p_org uuid, p_job uuid)
returns table(path text, created_at timestamptz, actor_id text, kind text)
language sql stable set search_path='' as $$
 select o.name,o.created_at,split_part(o.name,'/',3),
 case when split_part(o.name,'/',4) like 'signature-%' then 'signature' when split_part(o.name,'/',4) like 'label-%' then 'label' when split_part(o.name,'/',4) like 'payment-%' then 'payment' else 'photo' end
 from storage.objects o where o.bucket_id='logistics-evidence' and o.name like p_org::text||'/'||p_job::text||'/%'
 and private.logistics_evidence_access(o.name,false) order by o.created_at desc,o.name limit 51
$$;

CREATE OR REPLACE FUNCTION public.driver_advance_job_v1(p_org uuid, p_job uuid, p_target text, p_op uuid, p_lat double precision DEFAULT NULL::double precision, p_lon double precision DEFAULT NULL::double precision, p_accuracy numeric DEFAULT NULL::numeric, p_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_recipient text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 uid uuid:=(select auth.uid());
 j public.logistics_jobs%rowtype;
 s public.logistics_shifts%rowtype;
 prior public.logistics_driver_operations%rowtype;
 at timestamptz; floor_at timestamptz; res jsonb; done boolean:=false; dis timestamptz;
 rank_now integer; rank_target integer;
begin
 if uid is null then raise exception 'Sessão indisponível.' using errcode='42501'; end if;
 if p_op is null or p_target is null or p_target not in ('displacement','arrived','collected','delivered') then
  raise exception 'Operação inválida.' using errcode='22023';
 end if;
 select * into j from public.logistics_jobs where organization_id=p_org and id=p_job for update;
 if not found or j.shift_id is null or not private.owns_logistics_shift(p_org,j.shift_id) then
  raise exception 'Operação indisponível para este motorista.' using errcode='42501';
 end if;
 select * into prior from public.logistics_driver_operations where op_id=p_op;
 if found then
  if prior.actor_id<>uid or prior.job_id<>p_job or prior.organization_id<>p_org then
   raise exception 'Operação indisponível para este motorista.' using errcode='42501';
  end if;
  return prior.result || jsonb_build_object('duplicate',true);
 end if;
 select * into s from public.logistics_shifts where organization_id=p_org and id=j.shift_id and ended_at is null;
 if not found then raise exception 'Jornada encerrada.' using errcode='23514'; end if;
 if s.start_pending then raise exception 'Aguarde o motorista iniciar a jornada.' using errcode='23514'; end if;
 if j.status='cancelled' then raise exception 'Operação cancelada pela gestão.' using errcode='23514'; end if;
 if (p_target='collected' and j.kind<>'pickup') or (p_target='delivered' and j.kind<>'delivery') then
  raise exception 'Etapa incompatível com o tipo da operação.' using errcode='22023';
 end if;
 if p_target<>'displacement' and (p_lat is null or p_lon is null or not(p_lat between -90 and 90 and p_lon between -180 and 180)) then
  raise exception 'Localização obrigatória para confirmar a etapa.' using errcode='22023';
 end if;
 if p_accuracy is not null and p_accuracy<0 then raise exception 'Precisão inválida.' using errcode='22023'; end if;
 if p_target in ('collected','delivered') and length(btrim(coalesce(p_recipient,'')))<2 then
  raise exception 'Informe quem entregou ou recebeu o aparelho.' using errcode='22023';
 end if;
 floor_at:=greatest(s.started_at,coalesce((select max(x.device_at) from public.logistics_driver_operations x where x.organization_id=p_org and x.job_id=p_job),s.started_at));
 at:=coalesce(p_at,now());
 if at>now() then at:=now(); end if;
 if at<floor_at then at:=floor_at; end if;

 rank_now:=case j.status when 'assigned' then 0 when 'loaded' then 1 when 'arrived' then 2 when 'collected' then 3 when 'delivered' then 3 when 'received' then 4 else -1 end;
 rank_target:=case p_target when 'displacement' then 1 when 'arrived' then 2 else 3 end;
 if p_target='displacement' and j.kind='pickup' then rank_target:=0; end if;

 if p_target='displacement' then
  select d.started_at into dis from public.logistics_displacements d where d.organization_id=p_org and d.job_id=p_job;
  if dis is not null or j.status not in ('assigned','loaded') then
   done:=true;
  else
   perform private.driver_start_displacement(p_org,p_job);
  end if;
 elsif rank_now>=rank_target then
  done:=true;
 else
  if p_target='arrived' and not ((j.kind='pickup' and j.status='assigned') or (j.kind='delivery' and j.status='loaded')) then
   raise exception 'Inicie o deslocamento antes de confirmar a chegada.' using errcode='23514';
  end if;
  if (p_target='collected' and j.status not in ('assigned','arrived')) or (p_target='delivered' and j.status not in ('assigned','loaded','arrived')) then
   raise exception 'Operação indisponível nesta etapa.' using errcode='23514';
  end if;
  perform set_config('app.driver_op',jsonb_build_object('job',p_job,'at',at,'op',p_op,'lat',p_lat,'lon',p_lon,'accuracy',p_accuracy)::text,true);
  update public.logistics_jobs set status=p_target,
   recipient=case when p_target in ('collected','delivered') then left(btrim(p_recipient),200) else recipient end,
   notes=case when nullif(btrim(coalesce(p_notes,'')),'') is not null then left(btrim(p_notes),1000) else notes end
  where organization_id=p_org and id=p_job and status=j.status;
  perform set_config('app.driver_op','',true);
 end if;

 select * into j from public.logistics_jobs where organization_id=p_org and id=p_job;
 res:=jsonb_build_object('job_id',j.id,'status',j.status,'applied',not done,'arrived_at',j.arrived_at,'collected_at',j.collected_at,'finished_at',j.finished_at,'loaded_at',j.loaded_at);
 insert into public.logistics_driver_operations(op_id,organization_id,job_id,shift_id,actor_id,target,device_at,latitude,longitude,accuracy_m,result)
 values(p_op,p_org,p_job,j.shift_id,uid,p_target,at,p_lat,p_lon,p_accuracy,res);
 return res || jsonb_build_object('duplicate',false);
end $function$;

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
    'model',coalesce(nullif(ce.equipment_model_name,''),em.name,o.model)) as equipment,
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

create or replace function private.link_confirmed_logistics_evidence()
returns trigger language plpgsql security definer set search_path='' as $$
declare item record; mid uuid; tid uuid; obj storage.objects; photo text; receipt text; payment text;
begin
 if new.order_id is null or new.status is not distinct from old.status then return new;end if;
 if new.kind='delivery' and new.status='delivered' then
  photo:=private.logistics_driver_photo(new.organization_id,new.id,new.shift_id,new.arrived_at,greatest(new.finished_at,coalesce((new.events->-1->>'synced_at')::timestamptz,new.finished_at)));
  if photo is null then raise exception 'Evidência válida do motorista não encontrada.' using errcode='23514';end if;
  if new.collect_payment then
   select x.name into payment from storage.objects x where x.bucket_id='logistics-evidence'
    and x.name like new.organization_id::text||'/'||new.id::text||'/%/payment-%'
    and x.created_at>=coalesce(new.assigned_at,new.created_at) order by x.created_at desc,x.name limit 1;
  end if;
 elsif new.kind='pickup' and new.status='received' and auth.uid() is not null then
  select x.name into receipt from storage.objects x where x.bucket_id='logistics-evidence'
   and x.name like new.organization_id::text||'/'||new.id::text||'/'||auth.uid()::text||'/photo-%'
   and x.created_at>coalesce((select max((e->>'synced_at')::timestamptz) from jsonb_array_elements(new.events) e where e->>'status'='collected'),new.collected_at,new.created_at) order by x.created_at desc,x.name limit 1;
 else return new;
 end if;
 for item in select * from (values
   (photo,case when private.active_order_exit_kind(new.organization_id,new.order_id)='unrepaired' then 'Evidência de devolução' else 'Evidência de entrega' end),
   (payment,'Comprovante de pagamento'),
   (receipt,'Evidência de recebimento na assistência')
  ) as v(path,type_name) where v.path is not null loop
  select * into obj from storage.objects where bucket_id='logistics-evidence' and name=item.path;
  insert into public.attachment_types(organization_id,name,is_active) values(new.organization_id,item.type_name,true)
  on conflict(organization_id,lower(btrim(name))) do update set is_active=true returning id into tid;
  insert into public.media(organization_id,bucket_id,storage_path,file_name,mime_type,file_size,uploaded_by,created_at)
  values(new.organization_id,'logistics-evidence',item.path,item.type_name||'.'||split_part(item.path,'.',2),
   obj.metadata->>'mimetype',nullif(obj.metadata->>'size','')::bigint,split_part(item.path,'/',3)::uuid,obj.created_at)
  on conflict(bucket_id,storage_path) do nothing returning id into mid;
  if mid is null then select id into mid from public.media where organization_id=new.organization_id and bucket_id='logistics-evidence' and storage_path=item.path;end if;
  if not exists(select 1 from public.service_order_situation_media where organization_id=new.organization_id and service_order_id=new.order_id and media_id=mid and attachment_type_id=tid) then
   insert into public.service_order_situation_media(organization_id,service_order_id,media_id,attachment_type_id,uploaded_by,created_at)
   values(new.organization_id,new.order_id,mid,tid,split_part(item.path,'/',3)::uuid,obj.created_at);
  end if;
  mid:=null;
 end loop;
 return new;
end $$;
revoke all on function private.link_confirmed_logistics_evidence() from public,anon,authenticated;

CREATE OR REPLACE FUNCTION private.require_order_payment_proof_before_completion_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_payment_enabled boolean := true; v_delivery_enabled boolean := false;
        v_payment_required boolean := false; v_delivery_required boolean := false;
        v_covered_free boolean;
        v_logistics boolean;
        v_delivery_waived boolean;
BEGIN
  if current_setting('app.special_order_exit',true)='true'
    and new.closure_outcome in ('disposal_confirmed','returned_unrepaired')
    then return new; end if;

  if exists(select 1 from public.service_types st where st.id=new.service_type_id and st.organization_id=new.organization_id and st.is_disposal) then return new; end if;

  SELECT EXISTS(select 1 from public.logistics_jobs j where j.organization_id=new.organization_id and j.order_id=new.id and j.kind='delivery' and j.status<>'cancelled') INTO v_logistics;
  SELECT EXISTS (SELECT 1 FROM public.logistics_jobs j WHERE j.organization_id=new.organization_id AND j.order_id=new.id AND j.kind='delivery' AND j.status='delivered' AND j.events @> '[{"status":"delivered","action":"administrative_correction","source":"system","actor":null,"evidence_photo":false}]'::jsonb) INTO v_delivery_waived;
  -- Sem pagamento na devolução; evidência de entrega obrigatória mesmo se o tipo a desabilitar.
  IF new.closure_outcome='rejected_quote_return' THEN
    IF NOT v_delivery_waived AND NOT EXISTS (
      SELECT 1 FROM public.service_order_situation_media a
      JOIN public.attachment_types t ON t.id=a.attachment_type_id
        AND t.organization_id=new.organization_id
      JOIN public.media m ON m.id=a.media_id AND m.organization_id=new.organization_id
      WHERE a.organization_id=new.organization_id AND a.service_order_id=new.id
        AND a.situation_id IS NULL
        AND lower(btrim(t.name)) IN ('evidência de entrega','evidencia de entrega')
        AND m.bucket_id in ('service-images','logistics-evidence') AND nullif(m.storage_path,'') IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'Anexe a evidência de entrega antes de finalizar a devolução.' USING errcode='23514';
    END IF;
    RETURN new;
  END IF;
  SELECT COALESCE(t.enable_payment_proof_on_completion,true),
         COALESCE(t.enable_delivery_evidence_on_completion,false)
  INTO v_payment_enabled,v_delivery_enabled
  FROM public.service_types t WHERE t.id=new.service_type_id AND t.organization_id=new.organization_id;
  v_payment_enabled := COALESCE(v_payment_enabled,true);
  v_delivery_enabled := COALESCE(v_delivery_enabled,false);
  SELECT COALESCE(c.require_payment_proof_on_completion,false),
         COALESCE(c.require_delivery_evidence_on_completion,false)
  INTO v_payment_required,v_delivery_required
  FROM public.organization_company_settings c WHERE c.organization_id=new.organization_id;
  IF v_logistics THEN v_delivery_enabled:=true; v_delivery_required:=true; END IF;
  v_covered_free := new.return_root_id IS NOT NULL
       AND new.return_classification IN ('covered','courtesy')
       AND COALESCE(new.final_total,0)=0;

  IF v_payment_enabled AND COALESCE(v_payment_required,false) AND NOT v_covered_free
     AND NOT EXISTS (
       SELECT 1 FROM public.service_order_situation_media attachment
       JOIN public.attachment_types classification ON classification.id=attachment.attachment_type_id
         AND classification.organization_id=new.organization_id
       JOIN public.media media_file ON media_file.id=attachment.media_id
         AND media_file.organization_id=new.organization_id
       WHERE attachment.service_order_id=new.id
         AND attachment.organization_id=new.organization_id
         AND attachment.situation_id IS NULL
         AND lower(btrim(classification.name))='comprovante de pagamento'
         AND media_file.bucket_id in ('service-images','logistics-evidence')
         AND nullif(media_file.storage_path,'') IS NOT NULL
     ) THEN
    RAISE EXCEPTION 'Anexe o comprovante de pagamento antes de concluir a OS.' USING errcode='23514';
  END IF;

  IF v_delivery_enabled AND COALESCE(v_delivery_required,false) AND NOT v_delivery_waived
     AND NOT EXISTS (
       SELECT 1 FROM public.service_order_situation_media attachment
       JOIN public.attachment_types classification ON classification.id=attachment.attachment_type_id
         AND classification.organization_id=new.organization_id
       JOIN public.media media_file ON media_file.id=attachment.media_id
         AND media_file.organization_id=new.organization_id
       WHERE attachment.service_order_id=new.id
         AND attachment.organization_id=new.organization_id
         AND attachment.situation_id IS NULL
         AND lower(btrim(classification.name)) IN ('evidência de entrega','evidencia de entrega')
         AND media_file.bucket_id in ('service-images','logistics-evidence')
         AND nullif(media_file.storage_path,'') IS NOT NULL
     ) THEN
    RAISE EXCEPTION 'Anexe a evidência de entrega antes de concluir a OS.' USING errcode='23514';
  END IF;
  RETURN new;
END; $function$;

-- Comprovante anexado pelo motorista também chega ao lançamento a receber.
CREATE OR REPLACE FUNCTION private.sync_order_payment_proofs_to_finance_v1(p_organization_id uuid, p_service_order_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF p_organization_id IS NULL OR p_service_order_id IS NULL THEN RETURN; END IF;
  INSERT INTO public.financial_attachments (
    organization_id,financial_entry_id,financial_settlement_id,
    attachment_type,file_name,storage_path,mime_type,size_bytes,
    created_by,created_at,storage_bucket,source_media_id,source_document_kind
  )
  SELECT entry.organization_id,entry.id,NULL,
    'proof',media_file.file_name,media_file.storage_path,media_file.mime_type,media_file.file_size,
    source_doc.uploaded_by,source_doc.created_at,media_file.bucket_id,media_file.id,'payment_proof'
  FROM public.financial_entries entry
  JOIN public.service_order_situation_media source_doc
    ON source_doc.service_order_id::text=entry.origin_reference
   AND source_doc.organization_id=entry.organization_id
  JOIN public.attachment_types type_of_doc
    ON type_of_doc.id=source_doc.attachment_type_id
   AND type_of_doc.organization_id=entry.organization_id
  JOIN public.media media_file
    ON media_file.id=source_doc.media_id
   AND media_file.organization_id=entry.organization_id
  WHERE entry.organization_id=p_organization_id
    AND entry.entry_type='receivable'
    AND entry.origin_type='service_order'
    AND entry.origin_reference=p_service_order_id::text
    AND source_doc.situation_id IS NULL
    AND lower(btrim(type_of_doc.name))='comprovante de pagamento'
    AND media_file.bucket_id in ('service-images','logistics-evidence')
    AND btrim(media_file.storage_path)<>''
  ON CONFLICT (storage_path) DO NOTHING;
END;
$function$;

commit;
