begin;
-- A permanent equipment identity may have only one active service order.
-- The index also prevents simultaneous submissions, including direct REST/RPC writes.
create unique index if not exists service_orders_one_active_equipment
 on public.service_orders(organization_id,customer_equipment_id)
 where customer_equipment_id is not null and completed_at is null and cancelled_at is null;

-- Run after the canonical equipment-linking trigger. Do not disclose the
-- other order's details to callers who cannot read it.
create or replace function private.guard_active_equipment_order()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.customer_equipment_id is null or new.completed_at is not null or new.cancelled_at is not null then return new;end if;
 if exists(select 1 from public.service_orders o where o.organization_id=new.organization_id
   and o.customer_equipment_id=new.customer_equipment_id and o.id<>new.id
   and o.completed_at is null and o.cancelled_at is null) then
  raise exception 'Este equipamento já possui uma OS aberta. Acesse o atendimento existente.' using errcode='23505';
 end if;
 return new;
end $$;
revoke all on function private.guard_active_equipment_order() from public,anon,authenticated,service_role;
create trigger zz_guard_active_equipment_order before insert or update on public.service_orders
for each row execute function private.guard_active_equipment_order();

-- A user creating or editing an order may look up an active order for the
-- selected customer, subject to the existing service_orders read policies.
create or replace function public.find_active_equipment_order_v1(p_organization_id uuid,p_customer_id uuid,p_serial_number text)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_serial text:=upper(btrim(coalesce(p_serial_number,''))); v_match jsonb;
begin
 if auth.uid() is null or not private.is_organization_member(p_organization_id)
 or not (private.has_effective_organization_permission(p_organization_id,'orders.create')
 or private.has_effective_organization_permission(p_organization_id,'orders.edit')) then
  raise exception 'Sem permissão para consultar o equipamento.' using errcode='42501';
 end if;
 if p_customer_id is null or length(v_serial)<2 or length(v_serial)>200
 or v_serial in ('NÃO INFORMADO','NAO INFORMADO','SEM SÉRIE','SEM SERIE','N/A','N/D','-','0') then return null;end if;
 select jsonb_build_object('id',o.id,'os_number',o.os_number) into v_match
 from public.service_orders o
 where o.organization_id=p_organization_id and o.customer_id=p_customer_id
 and o.completed_at is null and o.cancelled_at is null
 and (upper(btrim(o.serial_number))=v_serial or exists(
 select 1 from public.customer_equipments e where e.id=o.customer_equipment_id
 and e.organization_id=p_organization_id and e.customer_id=p_customer_id
 and upper(btrim(e.serial_number))=v_serial))
 order by o.created_at desc,o.id limit 1;
 return v_match;
end $$;
revoke all on function public.find_active_equipment_order_v1(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.find_active_equipment_order_v1(uuid,uuid,text) to authenticated;

-- Preserve the actual authenticated actor in the pre-existing logistics audit.
-- An authorized manager may confirm a real field event, but may never invent
-- a displacement or substitute a manager's photograph for the driver's evidence.
create or replace function private.require_driver_operation_photo()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status is distinct from old.status and new.status in ('arrived','collected','delivered') then
  if not private.owns_logistics_shift(old.organization_id,old.shift_id) then
   if auth.uid() is null or not (
    private.can_access_field_tracking(old.organization_id,'field_tracking.view')
    and private.can_access_field_tracking(old.organization_id,'field_tracking.manage')
   ) then raise exception 'Sem permissão para confirmar a operação logística.' using errcode='42501';end if;
   if length(btrim(coalesce(new.notes,'')))=0 then
    raise exception 'Informe o motivo da confirmação administrativa.' using errcode='23514';
   end if;
  end if;
  if not exists(select 1 from public.logistics_displacements where organization_id=old.organization_id and job_id=old.id and shift_id=old.shift_id) then
   raise exception 'Inicie o deslocamento antes de confirmar a operação.' using errcode='23514';
  end if;
  if new.status in ('collected','delivered') and private.logistics_driver_photo(old.organization_id,old.id,old.shift_id,old.arrived_at,null) is null then
   raise exception 'Registre uma foto de evidência da operação antes de confirmar.' using errcode='23514';
  end if;
 end if;
 return new;
end $$;
revoke all on function private.require_driver_operation_photo() from public,anon,authenticated,service_role;
commit;
