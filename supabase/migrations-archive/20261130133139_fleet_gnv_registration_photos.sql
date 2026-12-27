set local lock_timeout='3s';
alter table public.logistics_vehicles drop constraint logistics_vehicles_fuel_type_check, add constraint logistics_vehicles_fuel_type_check check(fuel_type in ('gasoline','ethanol','diesel','flex','hybrid','electric','other','gnv')),
add column color_name text check(length(color_name)<=60),
add column gnv_capacity_m3 numeric(8,2) check(gnv_capacity_m3>0 and gnv_capacity_m3<=2000),
add column gnv_urban_kmm3 numeric(8,2) check(gnv_urban_kmm3>0 and gnv_urban_kmm3<=200),
add column gnv_highway_kmm3 numeric(8,2) check(gnv_highway_kmm3>0 and gnv_highway_kmm3<=200),
add column registration_pending boolean not null default false,
add column registration_photos text[] not null default '{}' check(cardinality(registration_photos)<=6);
grant insert(color_name,gnv_capacity_m3,gnv_urban_kmm3,gnv_highway_kmm3,registration_pending,registration_photos),update(color_name,gnv_capacity_m3,gnv_urban_kmm3,gnv_highway_kmm3,registration_pending,registration_photos,is_active) on public.logistics_vehicles to authenticated;
alter table public.logistics_vehicle_records add column gas_m3 numeric(9,3) check(gas_m3>0 and gas_m3<=2000), drop constraint logistics_vehicle_records_check,
add constraint logistics_vehicle_records_check check((kind='fuel' and (liters is not null)<>(gas_m3 is not null) and amount>0) or (kind<>'fuel' and liters is null and gas_m3 is null and not full_tank));
grant insert(gas_m3) on public.logistics_vehicle_records to authenticated;
create or replace function private.vehicle_file_access(p_name text,p_write boolean) returns boolean language sql stable security invoker set search_path='' as $$
 select (select auth.uid()) is not null and p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/(front|rear|left|right|interior|cargo|odometer|damage|document|receipt|plate|vehicle)-[0-9a-f-]{36}[.](jpg|png|webp|pdf)$'
 and exists(select 1 from public.logistics_vehicles v where v.organization_id::text=split_part(p_name,'/',1) and v.id::text=split_part(p_name,'/',2))
 and (not p_write or split_part(p_name,'/',3)=(select auth.uid())::text)
$$;
create function private.validate_vehicle_registration_photos() returns trigger language plpgsql security invoker set search_path='' as $$
declare p text; plate_count integer:=0; vehicle_count integer:=0;
begin
 if new.registration_pending and new.is_active then raise exception 'Finalize as fotos antes de ativar o veículo.';end if;
 if tg_op='UPDATE' and old.registration_pending and not new.registration_pending and cardinality(new.registration_photos)=0 then raise exception 'Foto da placa obrigatória.';end if;
 if tg_op='UPDATE' and cardinality(old.registration_photos)>0 and cardinality(new.registration_photos)=0 then raise exception 'Foto da placa obrigatória.';end if;
 if cardinality(new.registration_photos)=0 then return new;end if;
 foreach p in array new.registration_photos loop
  if p is null or split_part(p,'/',1)<>new.organization_id::text or split_part(p,'/',2)<>new.id::text or not exists(select 1 from storage.objects o where o.bucket_id='logistics-vehicle-files' and o.name=p) then raise exception 'Foto inválida ou indisponível.';end if;
  if split_part(p,'/',4) ~ '^plate-[0-9a-f-]{36}[.]jpg$' then plate_count:=plate_count+1;
  elsif split_part(p,'/',4) ~ '^vehicle-[0-9a-f-]{36}[.]jpg$' then vehicle_count:=vehicle_count+1;
  else raise exception 'Categoria de foto inválida.';end if;
 end loop;
 if plate_count<>1 or vehicle_count>5 or cardinality(new.registration_photos)<>(select count(distinct x) from unnest(new.registration_photos) x) then raise exception 'Informe uma foto da placa e até cinco fotos do veículo.';end if;
 return new;
end $$;
create trigger validate_vehicle_registration_photos before insert or update on public.logistics_vehicles for each row execute function private.validate_vehicle_registration_photos();
revoke all on function private.validate_vehicle_registration_photos() from public,anon,authenticated;
