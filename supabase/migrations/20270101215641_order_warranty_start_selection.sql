-- Date selection for a new warranty certificate, independent of OS completion time.
-- No existing certificate is changed. Preserve the original period of covered/courtesy returns.
begin;
create table private.order_warranty_start_selection (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id),
  service_order_id uuid not null references public.service_orders(id) on delete cascade,
  starts_on date not null,
  selected_by uuid not null,
  selected_at timestamptz not null default now()
);
create index order_warranty_start_selection_order_idx on private.order_warranty_start_selection(organization_id,service_order_id,id desc);
alter table private.order_warranty_start_selection enable row level security;
revoke all on private.order_warranty_start_selection from public,anon,authenticated;

create function public.order_warranty_start_v1(p_organization_id uuid,p_service_order_id uuid,p_starts_on date default null)
returns jsonb language plpgsql security definer set search_path to ''
as $$
declare
  v_os public.service_orders%rowtype;
  v_day date;
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_min date;
  v_covered boolean;
begin
  if auth.uid() is null or not coalesce(private.has_effective_organization_permission(p_organization_id,'orders.complete'),false)
     or not coalesce(private.can_view_service_order(p_service_order_id),false) then
    raise exception 'Sem permissão para definir a garantia.' using errcode='42501';
  end if;
  select * into v_os from public.service_orders
    where id=p_service_order_id and organization_id=p_organization_id for update;
  if not found or v_os.cancelled_at is not null then raise exception 'OS indisponível.' using errcode='22023'; end if;
  if not exists(select 1 from public.service_types st where st.id=v_os.service_type_id and st.organization_id=p_organization_id
    and st.quote_workflow_enabled and st.generates_warranty) then
    raise exception 'Esta OS não emite garantia.' using errcode='22023';
  end if;
  v_min := (v_os.created_at at time zone 'America/Sao_Paulo')::date;
  v_covered := v_os.return_root_id is not null and coalesce(v_os.return_classification,'') in ('covered','courtesy');
  if v_covered then
    if p_starts_on is not null then raise exception 'O retorno mantém a garantia original.' using errcode='22023'; end if;
    select starts_at into v_day from public.service_order_warranty_certificates
      where organization_id=p_organization_id and service_order_id=v_os.return_root_id;
    if v_day is null then raise exception 'Certificado original não encontrado.' using errcode='22023'; end if;
    return jsonb_build_object('starts_on',v_day,'locked',true,'min_date',v_day,'max_date',v_today);
  end if;
  if v_os.completed_at is not null then raise exception 'A OS já foi concluída.' using errcode='22023'; end if;
  if p_starts_on is not null then
    if p_starts_on<v_min or p_starts_on>v_today then raise exception 'A data deve estar entre a abertura da OS e hoje.' using errcode='22023'; end if;
    select starts_on into v_day from private.order_warranty_start_selection
      where organization_id=p_organization_id and service_order_id=p_service_order_id order by id desc limit 1;
    if v_day is distinct from p_starts_on then
      insert into private.order_warranty_start_selection(organization_id,service_order_id,starts_on,selected_by)
        values(p_organization_id,p_service_order_id,p_starts_on,auth.uid());
    end if;
    v_day:=p_starts_on;
  else
    select starts_on into v_day from private.order_warranty_start_selection
      where organization_id=p_organization_id and service_order_id=p_service_order_id order by id desc limit 1;
    if v_day is null then
      select (j.finished_at at time zone 'America/Sao_Paulo')::date into v_day
        from public.logistics_jobs j where j.organization_id=p_organization_id and j.order_id=p_service_order_id
         and j.kind='delivery' and j.status='delivered' and j.finished_at is not null
        order by j.finished_at desc limit 1;
    end if;
    v_day:=greatest(v_min,least(coalesce(v_day,v_today),v_today));
  end if;
  return jsonb_build_object('starts_on',v_day,'locked',false,'min_date',v_min,'max_date',v_today);
end $$;
revoke all on function public.order_warranty_start_v1(uuid,uuid,date) from public,anon,authenticated;
grant execute on function public.order_warranty_start_v1(uuid,uuid,date) to authenticated;

create function private.apply_order_warranty_start_v1() returns trigger
language plpgsql security definer set search_path to ''
as $$
declare v_selection private.order_warranty_start_selection%rowtype;
begin
  -- The existing keep_covered_return_warranty_period trigger remains authoritative.
  if exists(select 1 from public.service_orders o where o.id=new.service_order_id and o.organization_id=new.organization_id
      and o.return_root_id is not null and o.return_classification in ('covered','courtesy')) then return new; end if;
  select * into v_selection from private.order_warranty_start_selection
    where organization_id=new.organization_id and service_order_id=new.service_order_id order by id desc limit 1;
  if found then
    new.starts_at := v_selection.starts_on;
    new.expires_at := new.starts_at + new.warranty_days;
    new.snapshot := coalesce(new.snapshot,'{}'::jsonb)||jsonb_build_object(
      'warranty_start_selected_by',v_selection.selected_by,'warranty_start_selected_at',v_selection.selected_at);
  end if;
  return new;
end $$;
revoke all on function private.apply_order_warranty_start_v1() from public,anon,authenticated;
create trigger apply_order_warranty_start before insert on public.service_order_warranty_certificates
  for each row execute function private.apply_order_warranty_start_v1();
commit;
