-- Administrative repair only: no new grants, and no modification of other shift fields.
DO $migration$
DECLARE fn text; def text; anchor text;
BEGIN
 FOR fn IN SELECT unnest(ARRAY['guard_logistics_shift_close','validate_logistics_shift']) LOOP
  SELECT pg_get_functiondef(p.oid) INTO STRICT def FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='private' AND p.proname=fn AND p.pronargs=0;
  anchor:=CASE WHEN fn='guard_logistics_shift_close' THEN 'begin' ELSE 'else' || chr(10) || '    if old.ended_at is not null' END;
  IF fn='guard_logistics_shift_close' THEN
   IF position('begin' || chr(10) IN def)=0 THEN RAISE EXCEPTION 'unexpected trigger definition'; END IF;
   def:=replace(def,'begin' || chr(10),'begin' || chr(10) || $guard$if current_user = 'postgres' and auth.uid() is null
     and old.ended_at is null and new.tracker_id is distinct from old.tracker_id
     and (to_jsonb(new)-'tracker_id') = (to_jsonb(old)-'tracker_id')
     and exists(select 1 from public.field_tracking_units t
       join public.logistics_drivers d on d.organization_id=old.organization_id and d.id=old.driver_id
       join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id
       where t.organization_id=old.organization_id and t.id=new.tracker_id
       and t.is_active and t.unit_type='device' and t.tracking_provider='traccar_client'
       and t.linked_user_id=e.profile_id and d.is_active and e.is_active)
     and exists(select 1 from public.field_tracking_units t where t.organization_id=old.organization_id and t.id=old.tracker_id and t.tracking_provider='native' and t.unit_type='technician')
     and not exists(select 1 from public.logistics_shifts s where s.organization_id=old.organization_id and s.tracker_id=new.tracker_id and s.ended_at is null)
   then return new; end if;$guard$ || chr(10));
  ELSE
   IF position(anchor IN def)=0 THEN RAISE EXCEPTION 'unexpected trigger definition'; END IF;
   def:=replace(def,anchor,'else' || chr(10) || $guard$if current_user = 'postgres' and auth.uid() is null
     and old.ended_at is null and new.tracker_id is distinct from old.tracker_id
     and (to_jsonb(new)-'tracker_id') = (to_jsonb(old)-'tracker_id')
     and exists(select 1 from public.field_tracking_units t
       join public.logistics_drivers d on d.organization_id=old.organization_id and d.id=old.driver_id
       join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id
       where t.organization_id=old.organization_id and t.id=new.tracker_id
       and t.is_active and t.unit_type='device' and t.tracking_provider='traccar_client'
       and t.linked_user_id=e.profile_id and d.is_active and e.is_active)
     and exists(select 1 from public.field_tracking_units t where t.organization_id=old.organization_id and t.id=old.tracker_id and t.tracking_provider='native' and t.unit_type='technician')
     and not exists(select 1 from public.logistics_shifts s where s.organization_id=old.organization_id and s.tracker_id=new.tracker_id and s.ended_at is null)
   then return new; end if;$guard$ || chr(10) || '    if old.ended_at is not null');
  END IF;
  EXECUTE def;
 END LOOP;
END $migration$;
