set local lock_timeout='3s';
create table public.logistics_displacements (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null,
 shift_id uuid not null, job_id uuid not null, started_at timestamptz not null default now(),
 started_by uuid not null default auth.uid() references public.profiles(id),
 unique(organization_id,job_id),
 foreign key(organization_id,shift_id) references public.logistics_shifts(organization_id,id) on delete restrict,
 foreign key(organization_id,job_id) references public.logistics_jobs(organization_id,id) on delete restrict
);
alter table public.logistics_displacements enable row level security;
revoke all on public.logistics_displacements from public,anon,authenticated;
grant select on public.logistics_displacements to authenticated;
create policy logistics_displacement_read on public.logistics_displacements for select to authenticated using (
 private.owns_logistics_shift(organization_id,shift_id) or
 (private.can_access_field_tracking(organization_id,'field_tracking.view') and private.can_access_field_tracking(organization_id,'field_tracking.manage'))
);
create function private.driver_portal_context(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare s public.logistics_shifts%rowtype; v public.logistics_vehicles%rowtype; result jsonb;
begin
 if auth.uid() is null or not private.can_access_field_tracking(p_org,'field_tracking.share') then return null;end if;
 select sh.* into s from public.logistics_shifts sh join public.logistics_drivers d on d.organization_id=sh.organization_id and d.id=sh.driver_id
 join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id
 where sh.organization_id=p_org and sh.ended_at is null and d.is_active and e.is_active and e.profile_id=auth.uid() limit 1;
 if not found or not private.owns_logistics_shift(p_org,s.id) then return null;end if;
 select * into v from public.logistics_vehicles where organization_id=p_org and id=s.vehicle_id;
 select jsonb_build_object('shift',jsonb_build_object('id',s.id,'driver_id',s.driver_id,'vehicle_id',s.vehicle_id,'tracker_id',s.tracker_id,'started_at',s.started_at,'initial_odometer_km',s.initial_odometer_km,'departure_checklist',s.departure_checklist),
 'vehicle',jsonb_build_object('name',v.name,'plate',v.plate,'brand',v.brand,'model',v.model,'vehicle_type',v.vehicle_type,'color_hex',v.color_hex,'urban_kml',v.urban_kml,'tank_liters',v.tank_liters,'maintenance_due',v.maintenance_due),
 'tracker',(select jsonb_build_object('is_active',t.is_active,'is_sharing',t.is_sharing,'last_seen_at',t.last_seen_at,'last_recorded_at',t.last_recorded_at,'speed_mps',t.speed_mps) from public.field_tracking_units t where t.organization_id=p_org and t.id=s.tracker_id),
 'contacts',coalesce((select jsonb_agg(row_to_json(x)) from (select j.id,coalesce(j.pickup_contact,nullif(c.full_name,''),c.trade_name,c.legal_name) as name,coalesce(j.pickup_phone,nullif(c.whatsapp,''),c.phone) as phone,coalesce(j.pickup_equipment,o.model) as equipment from public.logistics_jobs j left join public.service_orders o on o.organization_id=j.organization_id and o.id=j.order_id left join public.customers c on c.organization_id=j.organization_id and c.id=o.customer_id where j.organization_id=p_org and j.shift_id=s.id and j.status in ('assigned','loaded','arrived') order by j.window_start limit 200) x),'[]'::jsonb),
 'displacements',coalesce((select jsonb_agg(jsonb_build_object('job_id',d.job_id,'started_at',d.started_at)) from public.logistics_displacements d where d.organization_id=p_org and d.shift_id=s.id),'[]'::jsonb)) into result;
 return result;
end $$;
create function private.driver_portal_trip(p_org uuid,p_shift uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if auth.uid() is null or not private.owns_logistics_shift(p_org,p_shift) then raise exception 'Jornada indisponível.' using errcode='42501';end if;
 select coalesce(jsonb_agg(row_to_json(p) order by p.recorded_at,p.id),'[]'::jsonb) into result from (
 select t.id,t.latitude,t.longitude,t.accuracy_m,t.recorded_at from public.field_tracking_points t join public.logistics_shifts s on s.organization_id=t.organization_id and s.tracker_id=t.unit_id
 where s.organization_id=p_org and s.id=p_shift and s.ended_at is null and t.recorded_at>=s.started_at and t.recorded_at<=now() order by t.recorded_at desc,t.id desc limit 1001
 ) p;
 return result;
end $$;
create function private.driver_start_displacement(p_org uuid,p_job uuid) returns timestamptz
language plpgsql security definer set search_path='' as $$
declare j public.logistics_jobs%rowtype; at timestamptz;
begin
 if auth.uid() is null then raise exception 'Sessão indisponível.' using errcode='42501';end if;
 select * into j from public.logistics_jobs where organization_id=p_org and id=p_job for update;
 if not found or not private.owns_logistics_shift(p_org,j.shift_id) or not ((j.kind='pickup' and j.status='assigned') or (j.kind='delivery' and j.status='loaded')) then raise exception 'Deslocamento indisponível nesta operação.' using errcode='42501';end if;
 insert into public.logistics_displacements(organization_id,shift_id,job_id) values(p_org,j.shift_id,j.id) on conflict(organization_id,job_id) do nothing;
 select started_at into at from public.logistics_displacements where organization_id=p_org and job_id=j.id;
 return at;
end $$;
create function private.driver_finish_own_shift(p_org uuid,p_shift uuid,p_final numeric,p_cargo boolean,p_notes text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not private.owns_logistics_shift(p_org,p_shift) then raise exception 'Jornada indisponível.' using errcode='42501';end if;
 if p_final is null or p_final<0 or p_final>999999999 or p_cargo is distinct from true or length(coalesce(p_notes,''))>1000 then raise exception 'Confira o hodômetro e a carga.';end if;
 update public.logistics_shifts set final_odometer_km=p_final,return_checklist=jsonb_build_object('cargo',p_cargo,'damage_notes',coalesce(p_notes,'')) where organization_id=p_org and id=p_shift and ended_at is null;
 if not found then raise exception 'Jornada já encerrada.';end if;
end $$;
revoke all on function private.driver_portal_context(uuid),private.driver_portal_trip(uuid,uuid),private.driver_start_displacement(uuid,uuid),private.driver_finish_own_shift(uuid,uuid,numeric,boolean,text) from public,anon,authenticated;
grant execute on function private.driver_portal_context(uuid),private.driver_portal_trip(uuid,uuid),private.driver_start_displacement(uuid,uuid),private.driver_finish_own_shift(uuid,uuid,numeric,boolean,text) to authenticated;
create function public.driver_portal_context(p_org uuid) returns jsonb language sql stable security invoker set search_path='' as $$select private.driver_portal_context(p_org)$$;
create function public.driver_portal_trip(p_org uuid,p_shift uuid) returns jsonb language sql stable security invoker set search_path='' as $$select private.driver_portal_trip(p_org,p_shift)$$;
create function public.driver_start_displacement(p_org uuid,p_job uuid) returns timestamptz language sql security invoker set search_path='' as $$select private.driver_start_displacement(p_org,p_job)$$;
create function public.driver_finish_own_shift(p_org uuid,p_shift uuid,p_final numeric,p_cargo boolean,p_notes text) returns void language sql security invoker set search_path='' as $$select private.driver_finish_own_shift(p_org,p_shift,p_final,p_cargo,p_notes)$$;
revoke all on function public.driver_portal_context(uuid),public.driver_portal_trip(uuid,uuid),public.driver_start_displacement(uuid,uuid),public.driver_finish_own_shift(uuid,uuid,numeric,boolean,text) from public,anon,authenticated;
grant execute on function public.driver_portal_context(uuid),public.driver_portal_trip(uuid,uuid),public.driver_start_displacement(uuid,uuid),public.driver_finish_own_shift(uuid,uuid,numeric,boolean,text) to authenticated;
