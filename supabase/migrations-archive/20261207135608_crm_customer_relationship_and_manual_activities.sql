begin;
create table public.crm_customer_relationships (
  entity_id uuid primary key references public.entities(id) on delete cascade,
  organization_id uuid not null references public.organizations(id),
  lifecycle text not null default 'unclassified' check(lifecycle in ('unclassified','new','active','recurring','at_risk','inactive')),
  origin text not null default 'unknown' check(origin in ('unknown','whatsapp','phone','site','referral','store','other')),
  tags text[] not null default '{}' check(cardinality(tags)<=20 and char_length(array_to_string(tags,','))<=800),
  notes text not null default '' check(char_length(notes)<=4000),
  updated_at timestamptz not null default now()
);
create table public.crm_customer_activities (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  entity_id uuid not null references public.entities(id) on delete cascade,
  title text not null check(char_length(btrim(title)) between 1 and 160),
  kind text not null default 'task' check(kind in ('task','call','whatsapp','follow_up','post_sale')),
  due_at timestamptz,
  status text not null default 'pending' check(status in ('pending','completed','cancelled')),
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index crm_customer_activities_entity_idx on public.crm_customer_activities(organization_id,entity_id,created_at desc,id);
create index crm_customer_activities_due_idx on public.crm_customer_activities(organization_id,status,due_at);
alter table public.crm_customer_relationships enable row level security;
alter table public.crm_customer_activities enable row level security;
revoke all on public.crm_customer_relationships,public.crm_customer_activities from public,anon,authenticated;
grant select on public.crm_customer_relationships,public.crm_customer_activities to authenticated;
grant insert(entity_id,organization_id,lifecycle,origin,tags,notes), update(lifecycle,origin,tags,notes) on public.crm_customer_relationships to authenticated;
grant insert(organization_id,entity_id,title,kind,due_at),update(title,kind,due_at,status) on public.crm_customer_activities to authenticated;
create function private.crm_customer_relationship_allowed(p_org uuid,p_entity uuid,p_write boolean)
returns boolean language sql stable security invoker set search_path='' as $$
select auth.uid() is not null
and private.has_effective_organization_permission(p_org,'customers.view')
and (not p_write or private.has_effective_organization_permission(p_org,'customers.edit') or private.has_effective_organization_permission(p_org,'customers.update'))
and exists(select 1 from public.entities e join public.entity_roles r on r.entity_id=e.id
where e.id=p_entity and e.organization_id=p_org and r.role='customer' and r.is_active);
$$;
revoke all on function private.crm_customer_relationship_allowed(uuid,uuid,boolean) from public,anon;
grant execute on function private.crm_customer_relationship_allowed(uuid,uuid,boolean) to authenticated;
create policy crm_relationship_read on public.crm_customer_relationships for select to authenticated using(private.crm_customer_relationship_allowed(organization_id,entity_id,false));
create policy crm_relationship_insert on public.crm_customer_relationships for insert to authenticated with check(private.crm_customer_relationship_allowed(organization_id,entity_id,true));
create policy crm_relationship_update on public.crm_customer_relationships for update to authenticated using(private.crm_customer_relationship_allowed(organization_id,entity_id,true)) with check(private.crm_customer_relationship_allowed(organization_id,entity_id,true));
create policy crm_activity_read on public.crm_customer_activities for select to authenticated using(private.crm_customer_relationship_allowed(organization_id,entity_id,false));
create policy crm_activity_insert on public.crm_customer_activities for insert to authenticated with check(private.crm_customer_relationship_allowed(organization_id,entity_id,true) and created_by=auth.uid() and status='pending');
create policy crm_activity_update on public.crm_customer_activities for update to authenticated using(private.crm_customer_relationship_allowed(organization_id,entity_id,true)) with check(private.crm_customer_relationship_allowed(organization_id,entity_id,true));
create function private.crm_relationship_touch() returns trigger language plpgsql security invoker set search_path='' as $$begin new.updated_at=now();return new;end$$;
revoke all on function private.crm_relationship_touch() from public,anon,authenticated;
create trigger crm_relationship_touch before update on public.crm_customer_relationships for each row execute function private.crm_relationship_touch();
create trigger crm_activity_touch before update on public.crm_customer_activities for each row execute function private.crm_relationship_touch();
commit;