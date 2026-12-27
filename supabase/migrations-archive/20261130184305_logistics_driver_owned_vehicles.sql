set local lock_timeout='3s';
alter table public.logistics_vehicles add column owner_driver_id uuid;
alter table public.logistics_vehicles add constraint logistics_vehicles_owner_driver_fk foreign key (organization_id,owner_driver_id) references public.logistics_drivers(organization_id,id) on delete restrict;
create index logistics_vehicles_owner_driver_idx on public.logistics_vehicles(organization_id,owner_driver_id) where owner_driver_id is not null;
grant select(owner_driver_id),insert(owner_driver_id),update(owner_driver_id) on public.logistics_vehicles to authenticated;
create or replace function private.check_fleet_shift_availability() returns trigger language plpgsql set search_path='' as $$
declare v public.logistics_vehicles%rowtype;
begin
 select * into v from public.logistics_vehicles where organization_id=new.organization_id and id=new.vehicle_id for share;
 if not found or v.availability<>'available' or not v.is_active then raise exception 'Veículo indisponível.';end if;
 if v.owner_driver_id is not null and v.owner_driver_id<>new.driver_id then raise exception 'Veículo particular pertence a outro motorista.';end if;
 if new.initial_odometer_km<coalesce(v.baseline_odometer_km,0) then raise exception 'Hodômetro inferior ao cadastro.';end if;
 return new;
end $$;
create or replace function private.validate_logistics_vehicle() returns trigger language plpgsql set search_path='' as $$
begin
 if (not new.is_active or new.availability<>'available' or new.owner_driver_id is distinct from old.owner_driver_id) and exists(select 1 from public.logistics_shifts s where s.organization_id=new.organization_id and s.vehicle_id=new.id and s.ended_at is null) then raise exception 'Veículo possui jornada aberta.';end if;
 return new;
end $$;
