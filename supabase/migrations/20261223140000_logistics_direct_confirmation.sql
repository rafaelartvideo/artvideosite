begin;
-- Confirmação operacional única: deslocamento + foto continuam obrigatórios.
-- Não fabrica arrived_at em confirmações diretas; aceita operações antigas em arrived.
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
    (old.kind='delivery' and old.status in ('loaded','arrived') and new.status='delivered')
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

CREATE OR REPLACE FUNCTION private.logistics_evidence_access(p_name text, p_write boolean)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select (select auth.uid()) is not null
 and p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/((photo|label)-[0-9a-f-]{36}[.](jpg|png|webp)|signature-[0-9a-f-]{36}[.]png)$'
 and ((not p_write and private.can_read_linked_logistics_evidence(p_name)) or exists(select 1 from public.logistics_jobs j
 where j.organization_id::text=split_part(p_name,'/',1) and j.id::text=split_part(p_name,'/',2)
 and (not p_write or (
  split_part(p_name,'/',3)=(select auth.uid())::text
  and ((private.can_access_field_tracking(j.organization_id,'field_tracking.view') and private.can_access_field_tracking(j.organization_id,'field_tracking.manage')) or private.owns_logistics_shift(j.organization_id,j.shift_id))
  and (((j.status='arrived' or ((j.kind='pickup' and j.status='assigned') or (j.kind='delivery' and j.status='loaded')) and exists(select 1 from public.logistics_displacements d where d.organization_id=j.organization_id and d.job_id=j.id and d.shift_id=j.shift_id)) and private.owns_logistics_shift(j.organization_id,j.shift_id)) or (split_part(p_name,'/',4) like 'label-%' and j.status in ('requested','assigned','loaded') and private.can_access_field_tracking(j.organization_id,'field_tracking.view') and private.can_access_field_tracking(j.organization_id,'field_tracking.manage')))
 ))))
$function$;

CREATE OR REPLACE FUNCTION private.logistics_driver_photo(p_org uuid, p_job uuid, p_shift uuid, p_arrived timestamp with time zone, p_finished timestamp with time zone)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select x.name from storage.objects x
 join public.logistics_shifts s on s.id=p_shift and s.organization_id=p_org
 join public.logistics_drivers d on d.id=s.driver_id and d.organization_id=p_org
 join public.employees e on e.id=d.employee_id and e.organization_id=p_org
 where x.bucket_id='logistics-evidence' and x.name like p_org::text||'/'||p_job::text||'/'||e.profile_id::text||'/photo-%'
 and x.created_at>=coalesce(p_arrived,(select max(disp.started_at) from public.logistics_displacements disp where disp.organization_id=p_org and disp.job_id=p_job and disp.shift_id=p_shift))
 and x.created_at<=case when p_finished is null then statement_timestamp() else greatest(p_finished,coalesce((select max((event->>'synced_at')::timestamptz) from public.logistics_jobs j cross join lateral jsonb_array_elements(j.events) event where j.organization_id=p_org and j.id=p_job and j.shift_id=p_shift and event->>'status' in ('collected','delivered') and event ? 'synced_at'),p_finished)) end
 order by x.created_at desc,x.name limit 1
$function$;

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
  if (p_target='collected' and j.status not in ('assigned','arrived')) or (p_target='delivered' and j.status not in ('loaded','arrived')) then
   raise exception 'Inicie o deslocamento antes de registrar a operação.' using errcode='23514';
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

CREATE OR REPLACE FUNCTION private.guard_logistics_order_lifecycle()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

CREATE OR REPLACE FUNCTION private.link_confirmed_logistics_evidence()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare photo text; mid uuid; tid uuid; typ text; driver uuid; obj storage.objects;
begin
 if new.kind<>'delivery' or new.status<>'delivered' or old.status='delivered' or new.order_id is null then return new;end if;
 photo:=private.logistics_driver_photo(new.organization_id,new.id,new.shift_id,new.arrived_at,greatest(new.finished_at,coalesce((new.events->-1->>'synced_at')::timestamptz,new.finished_at)));
 if photo is null then raise exception 'Evidência válida do motorista não encontrada.' using errcode='23514';end if;
 select * into obj from storage.objects where bucket_id='logistics-evidence' and name=photo;
 driver:=split_part(photo,'/',3)::uuid;
 typ:=case when private.active_order_exit_kind(new.organization_id,new.order_id)='unrepaired' then 'Evidência de devolução' else 'Evidência de entrega' end;
 insert into public.attachment_types(organization_id,name,is_active) values(new.organization_id,typ,true)
 on conflict(organization_id,lower(btrim(name))) do update set is_active=true returning id into tid;
 insert into public.media(organization_id,bucket_id,storage_path,file_name,mime_type,file_size,uploaded_by,created_at)
 values(new.organization_id,'logistics-evidence',photo,'Evidência de entrega.'||split_part(photo,'.',2),
  obj.metadata->>'mimetype',nullif(obj.metadata->>'size','')::bigint,driver,obj.created_at)
 on conflict(bucket_id,storage_path) do nothing returning id into mid;
 if mid is null then select id into mid from public.media where organization_id=new.organization_id and bucket_id='logistics-evidence' and storage_path=photo;end if;
 if not exists(select 1 from public.service_order_situation_media where organization_id=new.organization_id and service_order_id=new.order_id and media_id=mid and attachment_type_id=tid) then
  insert into public.service_order_situation_media(organization_id,service_order_id,media_id,attachment_type_id,uploaded_by,created_at)
  values(new.organization_id,new.order_id,mid,tid,driver,obj.created_at);
 end if;
 return new;
end $function$;

commit;
