begin;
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
    (old.kind='pickup' and old.status='arrived' and new.status='collected') or
    (old.kind='pickup' and old.status='collected' and new.status='received') or
    (old.kind='delivery' and old.status='assigned' and new.status='loaded') or
    (old.kind='delivery' and old.status='loaded' and new.status='arrived') or
    (old.kind='delivery' and old.status='arrived' and new.status='delivered')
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
CREATE OR REPLACE FUNCTION private.order_flow_from_logistics()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.service_orders; k text; region text;
begin
 if new.order_id is null then return new;end if;
 if tg_op='UPDATE' and new.status is not distinct from old.status and new.order_id is not distinct from old.order_id and new.kind is not distinct from old.kind then return new;end if;
 select * into o from public.service_orders where id=new.order_id and organization_id=new.organization_id;
 if not found or o.order_intake_mode is null or o.completed_at is not null or o.cancelled_at is not null or o.return_root_id is not null or o.closure_outcome is not null then return new;end if;
 if tg_op='UPDATE' and new.kind is distinct from old.kind then
  if old.kind='delivery' and o.is_solved is true then perform private.set_order_flow_event(new.organization_id,new.order_id,'solved');
  elsif old.kind='pickup' and o.order_intake_mode='pickup' and o.is_solved is distinct from true and o.order_intake_received_at is null and o.equipment_received_at is null then perform private.set_order_flow_event(new.organization_id,new.order_id,'receipt');end if;
 end if;
 if new.kind='pickup' and o.order_intake_mode='pickup' and o.is_solved is distinct from true and o.order_intake_received_at is null and o.equipment_received_at is null then
  if new.status='received' then
   -- Chegada física não confirma fotos, série ou checklist que ainda faltam.
   perform private.set_order_flow_event(new.organization_id,new.order_id,'assessment',coalesce(new.finished_at,now()));
   if o.equipment_provisional_fields=array['receipt']::text[] and private.has_effective_organization_permission(o.organization_id,'orders.edit') then
    begin
     update public.service_orders set equipment_received_at=now() where id=o.id and organization_id=o.organization_id and equipment_received_at is null;
    exception when sqlstate '22023' or sqlstate '42501' then
     -- Dados reais incompletos: manter bloqueios de recebimento existentes.
     null;
    end;
   end if;
  elsif new.status='collected' then perform private.set_order_flow_event(new.organization_id,new.order_id,'receipt');
  elsif new.status in ('requested','assigned','arrived') then
   region:=private.order_flow_region(o.organization_id,o.service_city,o.service_state);
   if region is not null then perform private.set_order_flow_event(new.organization_id,new.order_id,'pickup_'||region);end if;
  elsif new.status='cancelled' then perform private.set_order_flow_event(new.organization_id,new.order_id,'receipt');end if;
 elsif new.kind='delivery' and o.is_solved is true then
  if new.status='delivered' then perform private.set_order_flow_event(new.organization_id,new.order_id,'delivered');
  elsif new.status='cancelled' then perform private.set_order_flow_event(new.organization_id,new.order_id,'solved');
  elsif new.status in ('requested','assigned','loaded','arrived') then
   region:=private.order_flow_region(o.organization_id,o.service_city,o.service_state);
   if region is not null then perform private.set_order_flow_event(new.organization_id,new.order_id,'delivery_'||region);end if;
  end if;
 end if;
 return new;
end
$function$;
grant update(kind,address) on public.logistics_jobs to authenticated;
drop trigger z_order_flow_logistics on public.logistics_jobs;
create trigger z_order_flow_logistics after insert or update of status,order_id,kind on public.logistics_jobs for each row execute function private.order_flow_from_logistics();
notify pgrst,'reload schema';
commit;
