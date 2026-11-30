set local lock_timeout='3s';
set local statement_timeout='60s';
alter table public.logistics_jobs alter column order_id drop not null;
alter table public.logistics_jobs add column pickup_contact text check(length(btrim(pickup_contact)) between 2 and 200), add column pickup_phone text check(length(btrim(pickup_phone)) between 8 and 30), add column pickup_equipment text check(length(btrim(pickup_equipment)) between 2 and 500);
alter table public.logistics_jobs add constraint logistics_preorder_fields check(order_id is not null or (kind='pickup' and pickup_contact is not null and pickup_phone is not null and pickup_equipment is not null));
grant insert(pickup_contact,pickup_phone,pickup_equipment) on public.logistics_jobs to authenticated;
grant update(order_id) on public.logistics_jobs to authenticated;
drop policy logistics_jobs_insert on public.logistics_jobs;
create policy logistics_jobs_insert on public.logistics_jobs for insert to authenticated with check (
 private.can_access_field_tracking(organization_id,'field_tracking.view') and private.can_access_field_tracking(organization_id,'field_tracking.manage')
 and ((order_id is null and kind='pickup') or exists(select 1 from public.service_orders o where o.organization_id=logistics_jobs.organization_id and o.id=logistics_jobs.order_id and o.cancelled_at is null))
);
create or replace function private.validate_logistics_job() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='INSERT' then
    if new.order_id is not null then
      select o.os_number into new.order_number from public.service_orders o where o.organization_id=new.organization_id and o.id=new.order_id and o.cancelled_at is null;
      if not found then raise exception 'OS não disponível nesta empresa.'; end if;
    end if;
    new.events := jsonb_build_array(jsonb_build_object('status','requested','at',now(),'actor',auth.uid()));
    return new;
  end if;
  if new.order_id is distinct from old.order_id then
    if not (private.can_access_field_tracking(old.organization_id,'field_tracking.view') and private.can_access_field_tracking(old.organization_id,'field_tracking.manage')) or old.order_id is not null or new.order_id is null or old.kind<>'pickup' or old.status<>'received' or new.status is distinct from old.status or new.shift_id is distinct from old.shift_id or new.window_start is distinct from old.window_start or new.window_end is distinct from old.window_end or new.recipient is distinct from old.recipient or new.notes is distinct from old.notes then raise exception 'Vínculo de OS não permitido.'; end if;
    select o.os_number into new.order_number from public.service_orders o where o.organization_id=new.organization_id and o.id=new.order_id and o.cancelled_at is null;
    if not found then raise exception 'OS não disponível nesta empresa.'; end if;
    new.last_actor:=auth.uid();
    new.events:=old.events||jsonb_build_array(jsonb_build_object('action','order_linked','status',old.status,'at',now(),'actor',auth.uid(),'order_id',new.order_id,'order_number',new.order_number));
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


-- Finance links: immutable record, no automatic settlement and no duplicate export.
alter table public.logistics_expenses add column financial_entry_id uuid;
alter table public.logistics_expenses add constraint logistics_expenses_finance_fk foreign key(organization_id,financial_entry_id) references public.financial_entries(organization_id,id) on delete restrict;
create unique index logistics_expenses_finance_unique on public.logistics_expenses(financial_entry_id) where financial_entry_id is not null;
create function private.export_logistics_expense(p_org uuid,p_expense uuid,p_category uuid,p_due date,p_counterpart text)
returns uuid language plpgsql security definer set search_path='' as $$
declare e public.logistics_expenses%rowtype; entry uuid; issue date;
begin
 if auth.uid() is null or not private.can_access_field_tracking(p_org,'field_tracking.view') or not private.can_access_field_tracking(p_org,'field_tracking.manage') or not private.can_access_finance(p_org,'finance.payables.create') then raise exception 'Sem permissão para exportar despesa.' using errcode='42501'; end if;
 select * into e from public.logistics_expenses where organization_id=p_org and id=p_expense for update;
 if not found then raise exception 'Despesa não encontrada.';end if;
 if e.financial_entry_id is not null then return e.financial_entry_id;end if;
 if p_due is null or p_category is null or length(btrim(coalesce(p_counterpart,''))) not between 1 and 200 then raise exception 'Informe categoria, vencimento e favorecido.';end if;
 issue:=(e.created_at at time zone 'America/Maceio')::date;
 entry:=public.save_financial_entry(p_org,jsonb_build_object('entry_type','payable','description','Logística: '||e.description,'issue_date',issue,'competence_date',issue,'original_amount',e.amount,'counterpart_name',btrim(p_counterpart),'notes','Despesa logística '||e.id::text,'installments',jsonb_build_array(jsonb_build_object('installment_number',1,'due_date',p_due,'amount',e.amount)),'allocations',jsonb_build_array(jsonb_build_object('category_id',p_category,'mode','amount','amount',e.amount))),null);
 update public.logistics_expenses set financial_entry_id=entry where organization_id=p_org and id=e.id;
 return entry;
end $$;
revoke all on function private.export_logistics_expense(uuid,uuid,uuid,date,text) from public,anon,authenticated;
grant execute on function private.export_logistics_expense(uuid,uuid,uuid,date,text) to authenticated;
create function public.export_logistics_expense(p_org uuid,p_expense uuid,p_category uuid,p_due date,p_counterpart text)
returns uuid language sql security invoker set search_path='' as $$ select private.export_logistics_expense(p_org,p_expense,p_category,p_due,p_counterpart) $$;
revoke all on function public.export_logistics_expense(uuid,uuid,uuid,date,text) from public,anon,authenticated;
grant execute on function public.export_logistics_expense(uuid,uuid,uuid,date,text) to authenticated;
