-- Permit a manager to correct the serial of an existing, editable OS.
-- Preserve the pending-equipment exception, tenant boundaries and uniqueness guards.
do $migration$
declare
  d text;
  old_part text := E'       and private.has_effective_organization_permission(old.organization_id,''orders.edit'')) then';
  new_part text := E'       and private.has_effective_organization_permission(old.organization_id,''orders.edit''))\n     and not (\n       (select auth.uid()) is not null\n       and new.serial_number is not null\n       and new.organization_id is not distinct from old.organization_id\n       and new.customer_id is not distinct from old.customer_id\n       and old.return_root_id is null\n       and old.completed_at is null and old.cancelled_at is null and old.is_solved is not true\n       and private.has_effective_organization_permission(old.organization_id,''orders.edit'')\n       and private.has_effective_organization_permission(old.organization_id,''settings.update'')) then';
begin
  select replace(pg_get_functiondef('private.assign_service_order_customer_equipment()'::regprocedure),E'\r\n',E'\n') into d;
  if position(new_part in d)>0 then return; end if;
  if position(old_part in d)=0 then raise exception 'Unexpected service-order serial guard; inspect before migration'; end if;
  execute replace(d,old_part,new_part);
end;
$migration$;
