-- Complemento do piloto gratuito; executar após fleet, jobs e routes.
begin;
create function private.owns_logistics_shift(p_org uuid,p_shift uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select (select auth.uid()) is not null
    and private.can_access_field_tracking(p_org,'field_tracking.share')
    and exists(select 1 from public.logistics_shifts s
      join public.logistics_drivers d on d.organization_id=s.organization_id and d.id=s.driver_id
      join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id
      where s.organization_id=p_org and s.id=p_shift and s.ended_at is null and d.is_active and e.is_active and e.profile_id=(select auth.uid()));
$$;
revoke all on function private.owns_logistics_shift(uuid,uuid) from public,anon,authenticated;
grant execute on function private.owns_logistics_shift(uuid,uuid) to authenticated;
create policy logistics_driver_self on public.logistics_drivers for select to authenticated using (
  is_active and private.can_access_field_tracking(organization_id,'field_tracking.share') and
  exists(select 1 from public.employees e where e.id=employee_id and e.organization_id=logistics_drivers.organization_id and e.is_active and e.profile_id=(select auth.uid()))
);
create policy logistics_shift_self on public.logistics_shifts for select to authenticated using (private.owns_logistics_shift(organization_id,id));
create policy logistics_jobs_self on public.logistics_jobs for select to authenticated using (private.owns_logistics_shift(organization_id,shift_id));
create policy logistics_jobs_self_update on public.logistics_jobs for update to authenticated using (private.owns_logistics_shift(organization_id,shift_id)) with check (private.owns_logistics_shift(organization_id,shift_id));
create policy logistics_route_self on public.logistics_route_plans for select to authenticated using (private.owns_logistics_shift(organization_id,shift_id));
-- Motorista não pode assumir outra jornada, cancelar ou confirmar recebimento interno.
create function private.guard_logistics_driver_transition() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if private.can_access_field_tracking(old.organization_id,'field_tracking.view') and private.can_access_field_tracking(old.organization_id,'field_tracking.manage') then return new; end if;
  if not private.owns_logistics_shift(old.organization_id,old.shift_id)
     or new.shift_id is distinct from old.shift_id or new.status not in ('loaded','arrived','collected','delivered') then
    raise exception 'Etapa reservada à gestão logística.';
  end if;
  return new;
end $$;
create trigger a_logistics_driver_transition before update on public.logistics_jobs for each row execute function private.guard_logistics_driver_transition();
revoke all on function private.guard_logistics_driver_transition() from public,anon,authenticated;

create table public.logistics_expenses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  shift_id uuid not null,
  category text not null check(category in ('fuel','toll','parking','maintenance','other')),
  amount numeric(12,2) not null check(amount>0 and amount<=100000),
  description text not null check(length(btrim(description)) between 1 and 500),
  liters numeric(9,3) check(liters>0 and category='fuel'),
  created_at timestamptz not null default now(),
  created_by uuid not null default auth.uid() references public.profiles(id) on delete restrict,
  foreign key(organization_id,shift_id) references public.logistics_shifts(organization_id,id) on delete restrict
);
create index logistics_expenses_org_date on public.logistics_expenses(organization_id,created_at desc);
create index logistics_expenses_shift on public.logistics_expenses(organization_id,shift_id);
alter table public.logistics_expenses enable row level security;
revoke all on public.logistics_expenses from public,anon,authenticated;
grant select on public.logistics_expenses to authenticated;
grant insert(organization_id,shift_id,category,amount,description,liters) on public.logistics_expenses to authenticated;
create policy logistics_expense_read on public.logistics_expenses for select to authenticated using (
  (private.can_access_field_tracking(organization_id,'field_tracking.view') and private.can_access_field_tracking(organization_id,'field_tracking.manage')) or private.owns_logistics_shift(organization_id,shift_id)
);
create policy logistics_expense_insert on public.logistics_expenses for insert to authenticated with check (
  private.owns_logistics_shift(organization_id,shift_id) or
  (private.can_access_field_tracking(organization_id,'field_tracking.view') and private.can_access_field_tracking(organization_id,'field_tracking.manage'))
);
commit;
