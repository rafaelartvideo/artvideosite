set local lock_timeout='3s';
alter table public.logistics_vehicles
 add column vehicle_type text not null default 'car' check(vehicle_type in ('car','motorcycle','van','pickup','truck','utility')),
 add column brand text check(length(brand)<=100),
 add column model text check(length(model)<=120),
 add column model_year integer check(model_year between 1900 and 2100),
 add column color_hex text not null default '#94a3b8' check(color_hex ~ '^#[0-9a-fA-F]{6}$'),
 add column fuel_type text check(fuel_type in ('gasoline','ethanol','diesel','flex','hybrid','electric','other')),
 add column tank_liters numeric(8,2) check(tank_liters>0 and tank_liters<=2000),
 add column urban_kml numeric(8,2) check(urban_kml>0 and urban_kml<=200),
 add column highway_kml numeric(8,2) check(highway_kml>0 and highway_kml<=200),
 add column baseline_odometer_km numeric(12,1) check(baseline_odometer_km>=0),
 add column availability text not null default 'available' check(availability in ('available','maintenance','unavailable')),
 add column licensing_due date, add column insurance_due date, add column maintenance_due date,
 add column maintenance_due_km numeric(12,1) check(maintenance_due_km>=0),
 add column notes text check(length(notes)<=2000),
 add column renavam text check(length(renavam)<=20),add column chassis text check(length(chassis)<=30);
grant insert(vehicle_type,brand,model,model_year,color_hex,fuel_type,tank_liters,urban_kml,highway_kml,baseline_odometer_km,availability,licensing_due,insurance_due,maintenance_due,maintenance_due_km,notes,renavam,chassis,is_active) on public.logistics_vehicles to authenticated;
grant update(plate,vehicle_type,brand,model,model_year,color_hex,fuel_type,tank_liters,urban_kml,highway_kml,baseline_odometer_km,availability,licensing_due,insurance_due,maintenance_due,maintenance_due_km,notes,renavam,chassis) on public.logistics_vehicles to authenticated;
create or replace function private.validate_logistics_vehicle() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if (not new.is_active or new.availability<>'available') and exists(select 1 from public.logistics_shifts s where s.organization_id=new.organization_id and s.vehicle_id=new.id and s.ended_at is null) then raise exception 'Veículo possui jornada aberta.';end if;
 return new;
end $$;
create function private.check_fleet_shift_availability() returns trigger language plpgsql security invoker set search_path='' as $$
declare v public.logistics_vehicles%rowtype;
begin
 select * into v from public.logistics_vehicles where organization_id=new.organization_id and id=new.vehicle_id for share;
 if not found or v.availability<>'available' or not v.is_active then raise exception 'Veículo indisponível.';end if;
 if new.initial_odometer_km<coalesce(v.baseline_odometer_km,0) then raise exception 'Hodômetro inferior ao cadastro.';end if;
 return new;
end $$;
create trigger a_fleet_shift_availability before insert on public.logistics_shifts for each row execute function private.check_fleet_shift_availability();
revoke all on function private.check_fleet_shift_availability() from public,anon,authenticated;
create table public.logistics_vehicle_records(
 id uuid primary key default gen_random_uuid(),organization_id uuid not null,vehicle_id uuid not null,
 kind text not null check(kind in ('fuel','preventive','corrective','other')),
 occurred_at timestamptz not null,odometer_km numeric(12,1) not null check(odometer_km>=0),
 amount numeric(12,2) not null check(amount>=0 and amount<=1000000),
 liters numeric(9,3) check(liters>0 and liters<=2000),full_tank boolean not null default false,
 description text not null check(length(btrim(description)) between 1 and 500),
 supplier text check(length(supplier)<=200),
 created_at timestamptz not null default now(),created_by uuid not null default auth.uid() references public.profiles(id),
 foreign key(organization_id,vehicle_id) references public.logistics_vehicles(organization_id,id) on delete restrict,
 check((kind='fuel' and liters is not null and amount>0) or (kind<>'fuel' and liters is null and not full_tank))
);
create index logistics_vehicle_records_recent on public.logistics_vehicle_records(organization_id,vehicle_id,occurred_at desc,id);
alter table public.logistics_vehicle_records enable row level security;
revoke all on public.logistics_vehicle_records from public,anon,authenticated;
grant select on public.logistics_vehicle_records to authenticated;
grant insert(organization_id,vehicle_id,kind,occurred_at,odometer_km,amount,liters,full_tank,description,supplier) on public.logistics_vehicle_records to authenticated;
create policy vehicle_records_read on public.logistics_vehicle_records for select to authenticated using (private.can_access_field_tracking(organization_id,'field_tracking.view') and private.can_access_field_tracking(organization_id,'field_tracking.manage'));
create policy vehicle_records_insert on public.logistics_vehicle_records for insert to authenticated with check (private.can_access_field_tracking(organization_id,'field_tracking.view') and private.can_access_field_tracking(organization_id,'field_tracking.manage') and occurred_at<=now()+interval '5 minutes');
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('logistics-vehicle-files','logistics-vehicle-files',false,5242880,array['image/jpeg','image/png','image/webp','application/pdf']);
create function private.vehicle_file_access(p_name text,p_write boolean) returns boolean language sql stable security invoker set search_path='' as $$
 select (select auth.uid()) is not null and p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/(front|rear|left|right|interior|cargo|odometer|damage|document|receipt)-[0-9a-f-]{36}[.](jpg|png|webp|pdf)$'
 and exists(select 1 from public.logistics_vehicles v where v.organization_id::text=split_part(p_name,'/',1) and v.id::text=split_part(p_name,'/',2))
 and (not p_write or split_part(p_name,'/',3)=(select auth.uid())::text)
$$;
revoke all on function private.vehicle_file_access(text,boolean) from public,anon,authenticated;
grant execute on function private.vehicle_file_access(text,boolean) to authenticated;
create policy fleet_files_read on storage.objects for select to authenticated using(bucket_id='logistics-vehicle-files' and private.vehicle_file_access(name,false));
create policy fleet_files_write on storage.objects for insert to authenticated with check(bucket_id='logistics-vehicle-files' and private.vehicle_file_access(name,true));
create policy fleet_files_read_guard on storage.objects as restrictive for select to authenticated using(bucket_id<>'logistics-vehicle-files' or private.vehicle_file_access(name,false));
create policy fleet_files_write_guard on storage.objects as restrictive for insert to authenticated with check(bucket_id<>'logistics-vehicle-files' or private.vehicle_file_access(name,true));
create policy fleet_files_no_anon on storage.objects as restrictive for all to anon using(bucket_id<>'logistics-vehicle-files') with check(bucket_id<>'logistics-vehicle-files');
create policy fleet_files_no_update on storage.objects as restrictive for update to authenticated using(bucket_id<>'logistics-vehicle-files') with check(bucket_id<>'logistics-vehicle-files');
create policy fleet_files_no_delete on storage.objects as restrictive for delete to authenticated using(bucket_id<>'logistics-vehicle-files');
create function public.list_vehicle_files(p_org uuid,p_vehicle uuid) returns table(path text,created_at timestamptz) language sql stable security invoker set search_path='' as $$
 select o.name,o.created_at from storage.objects o where o.bucket_id='logistics-vehicle-files' and o.name like p_org::text||'/'||p_vehicle::text||'/%' and private.vehicle_file_access(o.name,false) order by o.created_at desc,o.name limit 101
$$;
revoke all on function public.list_vehicle_files(uuid,uuid) from public,anon,authenticated;
grant execute on function public.list_vehicle_files(uuid,uuid) to authenticated;
