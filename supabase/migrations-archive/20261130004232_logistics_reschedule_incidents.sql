set local lock_timeout='3s';
set local statement_timeout='60s';
grant update(window_start,window_end) on public.logistics_jobs to authenticated;
create or replace function private.validate_logistics_job() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='INSERT' then
    select o.os_number into new.order_number from public.service_orders o where o.organization_id=new.organization_id and o.id=new.order_id;
    if not found then raise exception 'OS não disponível nesta empresa.'; end if;
    new.events := jsonb_build_array(jsonb_build_object('status','requested','at',now(),'actor',auth.uid()));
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
end $$;

create unique index logistics_jobs_org_id_uidx on public.logistics_jobs(organization_id,id);
create table public.logistics_incidents (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null,
 job_id uuid not null,
 category text not null check(category in ('absent','address','vehicle','damage','delay','other')),
 description text not null check(length(btrim(description)) between 1 and 1000),
 created_by uuid not null default auth.uid() references public.profiles(id) on delete restrict,
 created_at timestamptz not null default now(),
 resolved_at timestamptz,
 resolved_by uuid references public.profiles(id) on delete restrict,
 resolution text check(length(btrim(resolution)) between 1 and 1000),
 foreign key(organization_id,job_id) references public.logistics_jobs(organization_id,id) on delete restrict,
 check((resolved_at is null and resolved_by is null and resolution is null) or (resolved_at is not null and resolved_by is not null and resolution is not null))
);
create index logistics_incidents_job_idx on public.logistics_incidents(organization_id,job_id,created_at desc);
alter table public.logistics_incidents enable row level security;
revoke all on public.logistics_incidents from public,anon,authenticated;
grant select on public.logistics_incidents to authenticated;
grant insert(organization_id,job_id,category,description) on public.logistics_incidents to authenticated;
grant update(resolution) on public.logistics_incidents to authenticated;
create policy logistics_incident_read on public.logistics_incidents for select to authenticated using (
 exists(select 1 from public.logistics_jobs j where j.organization_id=logistics_incidents.organization_id and j.id=logistics_incidents.job_id)
);
create policy logistics_incident_insert on public.logistics_incidents for insert to authenticated with check (
 exists(select 1 from public.logistics_jobs j where j.organization_id=logistics_incidents.organization_id and j.id=logistics_incidents.job_id and j.status not in ('received','delivered','cancelled'))
);
create policy logistics_incident_resolve on public.logistics_incidents for update to authenticated using (
 private.can_access_field_tracking(organization_id,'field_tracking.view') and private.can_access_field_tracking(organization_id,'field_tracking.manage')
) with check (
 private.can_access_field_tracking(organization_id,'field_tracking.view') and private.can_access_field_tracking(organization_id,'field_tracking.manage')
);
create function private.resolve_logistics_incident() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if old.resolved_at is not null then raise exception 'Ocorrência já resolvida.'; end if;
 if length(btrim(coalesce(new.resolution,'')))=0 then raise exception 'Informe a resolução.';end if;
 new.resolved_at:=now();new.resolved_by:=auth.uid();return new;
end $$;
create trigger logistics_incident_resolve before update on public.logistics_incidents for each row execute function private.resolve_logistics_incident();
revoke all on function private.resolve_logistics_incident() from public,anon,authenticated;
