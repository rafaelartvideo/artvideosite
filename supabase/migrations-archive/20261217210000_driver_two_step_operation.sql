set local lock_timeout='3s';
CREATE OR REPLACE FUNCTION private.driver_start_displacement(p_org uuid, p_job uuid)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare j public.logistics_jobs%rowtype; at timestamptz; driver_name text;
begin
 if auth.uid() is null then raise exception 'Sessão indisponível.' using errcode='42501';end if;
 select * into j from public.logistics_jobs where organization_id=p_org and id=p_job for update;
 if not found or not private.owns_logistics_shift(p_org,j.shift_id) or not ((j.kind='pickup' and j.status='assigned') or (j.kind='delivery' and j.status in ('assigned','loaded'))) then raise exception 'Deslocamento indisponível nesta operação.' using errcode='42501';end if;
 if not exists(select 1 from public.logistics_shifts s where s.organization_id=p_org and s.id=j.shift_id and not s.start_pending and s.ended_at is null) then raise exception 'Inicie a jornada antes do deslocamento.';end if;
 -- The driver explicitly starts this delivery, acknowledging that the equipment is loaded.
 if j.kind='delivery' and j.status='assigned' then
  select e.full_name into driver_name from public.logistics_shifts s
  join public.logistics_drivers d on d.id=s.driver_id and d.organization_id=s.organization_id
  join public.employees e on e.id=d.employee_id and e.organization_id=s.organization_id
  where s.id=j.shift_id and s.organization_id=p_org and e.profile_id=auth.uid() and e.is_active;
  if nullif(btrim(driver_name),'') is null then raise exception 'Motorista indisponível.';end if;
  update public.logistics_jobs set status='loaded',recipient=left('Motorista: '||btrim(driver_name),200),notes=coalesce(j.notes,'Carregamento registrado ao iniciar deslocamento.') where id=j.id and organization_id=p_org and status='assigned';
 end if;
 insert into public.logistics_displacements(organization_id,shift_id,job_id) values(p_org,j.shift_id,j.id) on conflict(organization_id,job_id) do nothing;
 select started_at into at from public.logistics_displacements where organization_id=p_org and job_id=j.id;
 return at;
end $function$;
