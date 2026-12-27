begin;
alter table public.crm_customer_relationships add column owner_employee_id uuid references public.employees(id) on delete set null;
alter table public.crm_customer_relationships add column preferred_channel text not null default 'unspecified' check(preferred_channel in ('unspecified','whatsapp','phone','email','none'));
grant insert(owner_employee_id,preferred_channel),update(owner_employee_id,preferred_channel) on public.crm_customer_relationships to authenticated;
create index crm_relationship_owner_idx on public.crm_customer_relationships(organization_id,owner_employee_id);
create function private.crm_validate_owner() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if new.owner_employee_id is not null and (tg_op='INSERT' or new.owner_employee_id is distinct from old.owner_employee_id) then
  if not exists(select 1 from public.employees e where e.id=new.owner_employee_id and e.organization_id=new.organization_id and e.is_active and not e.is_test) then
   raise exception 'Responsável indisponível nesta empresa.' using errcode='23514';
  end if;
 end if;
 return new;
end $$;
revoke all on function private.crm_validate_owner() from public,anon,authenticated;
create trigger crm_relationship_owner_guard before insert or update on public.crm_customer_relationships for each row execute function private.crm_validate_owner();
create table public.crm_deals (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 entity_id uuid not null references public.entities(id) on delete restrict,
 owner_employee_id uuid references public.employees(id) on delete set null,
 title text not null check(char_length(btrim(title)) between 2 and 160),
 stage text not null default 'qualified' check(stage in ('qualified','proposal','negotiation','won','lost')),
 estimated_value numeric(14,2) not null default 0 check(estimated_value>=0),
 expected_close date,
 loss_reason text not null default '' check(char_length(loss_reason)<=500),
 created_by uuid not null default auth.uid(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 closed_at timestamptz,
 check(stage<>'lost' or char_length(btrim(loss_reason))>=2)
);
create index crm_deals_entity_idx on public.crm_deals(organization_id,entity_id,created_at desc);
create index crm_deals_stage_idx on public.crm_deals(organization_id,stage,updated_at desc,id);
alter table public.crm_deals enable row level security;
revoke all on public.crm_deals from public,anon,authenticated;
grant select on public.crm_deals to authenticated;
grant insert(organization_id,entity_id,owner_employee_id,title,estimated_value,expected_close),update(owner_employee_id,title,stage,estimated_value,expected_close,loss_reason) on public.crm_deals to authenticated;
create policy crm_deals_read on public.crm_deals for select to authenticated using(private.crm_customer_relationship_allowed(organization_id,entity_id,false));
create policy crm_deals_insert on public.crm_deals for insert to authenticated with check(private.crm_customer_relationship_allowed(organization_id,entity_id,true) and created_by=auth.uid() and stage='qualified');
create policy crm_deals_update on public.crm_deals for update to authenticated using(private.crm_customer_relationship_allowed(organization_id,entity_id,true)) with check(private.crm_customer_relationship_allowed(organization_id,entity_id,true));
create trigger crm_deals_owner_guard before insert or update on public.crm_deals for each row execute function private.crm_validate_owner();
create trigger crm_deals_touch before update on public.crm_deals for each row execute function private.crm_relationship_touch();
create table public.crm_deal_stage_events (
 id uuid primary key default gen_random_uuid(),deal_id uuid not null references public.crm_deals(id) on delete cascade,
 organization_id uuid not null,entity_id uuid not null,stage text not null,previous_stage text,actor_id uuid not null,created_at timestamptz not null default now()
);
create index crm_deal_events_entity_idx on public.crm_deal_stage_events(organization_id,entity_id,created_at desc);
alter table public.crm_deal_stage_events enable row level security;
revoke all on public.crm_deal_stage_events from public,anon,authenticated;
grant select on public.crm_deal_stage_events to authenticated;
create policy crm_deal_events_read on public.crm_deal_stage_events for select to authenticated using(private.crm_customer_relationship_allowed(organization_id,entity_id,false));
create function private.crm_deal_record_stage() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'Authenticated actor required'; end if;
 if not private.crm_customer_relationship_allowed(new.organization_id,new.entity_id,true) then raise exception 'Unauthorized'; end if;
 if tg_op='INSERT' or new.stage is distinct from old.stage then
  new.closed_at=case when new.stage in ('won','lost') then now() else null end;
  insert into public.crm_deal_stage_events(deal_id,organization_id,entity_id,stage,previous_stage,actor_id)
  values(new.id,new.organization_id,new.entity_id,new.stage,case when tg_op='UPDATE' then old.stage else null end,auth.uid());
 end if;
 return new;
end $$;
revoke all on function private.crm_deal_record_stage() from public,anon,authenticated;
-- AFTER insert is necessary for the event foreign key; closure timestamp is managed separately.
create function private.crm_deal_close_date() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if tg_op='INSERT' or new.stage is distinct from old.stage then new.closed_at=case when new.stage in ('won','lost') then now() else null end; end if;
 return new;
end $$;
revoke all on function private.crm_deal_close_date() from public,anon,authenticated;
create trigger crm_deal_close_date before insert or update on public.crm_deals for each row execute function private.crm_deal_close_date();
create trigger crm_deal_record_stage after insert or update of stage on public.crm_deals for each row execute function private.crm_deal_record_stage();
create view public.crm_customer_portfolio with (security_invoker=true) as
 select e.id,e.organization_id,e.name,e.phone,e.whatsapp,e.is_active,
 coalesce(r.lifecycle,'unclassified') lifecycle,coalesce(r.origin,'unknown') origin,
 r.owner_employee_id,emp.full_name owner_name,coalesce(r.preferred_channel,'unspecified') preferred_channel
 from public.entities e left join public.crm_customer_relationships r on r.entity_id=e.id and r.organization_id=e.organization_id
 left join public.employees emp on emp.id=r.owner_employee_id and emp.organization_id=e.organization_id
 where exists(select 1 from public.entity_roles er where er.entity_id=e.id and er.role='customer' and er.is_active)
 and private.has_effective_organization_permission(e.organization_id,'customers.view');
revoke all on public.crm_customer_portfolio from public,anon,authenticated;
grant select on public.crm_customer_portfolio to authenticated;
create function public.crm_deal_summary(p_organization_id uuid)
returns table(stage text,quantity bigint,total numeric) language sql stable security invoker set search_path='' as $$
select d.stage,count(*),coalesce(sum(d.estimated_value),0) from public.crm_deals d
where d.organization_id=p_organization_id group by d.stage;
$$;
revoke all on function public.crm_deal_summary(uuid) from public,anon;
grant execute on function public.crm_deal_summary(uuid) to authenticated;
commit;