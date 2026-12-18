begin;
create table public.crm_commercial_goals (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id),
 owner_employee_id uuid references public.employees(id) on delete restrict,
 month_start date not null check(extract(day from month_start)=1),
 target_count integer not null default 0 check(target_count between 0 and 1000000),
 target_value numeric(14,2) not null default 0 check(target_value>=0),
 created_by uuid not null default auth.uid(),created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 check(target_count>0 or target_value>0)
);
create unique index crm_goals_team_unique on public.crm_commercial_goals(organization_id,month_start) where owner_employee_id is null;
create unique index crm_goals_owner_unique on public.crm_commercial_goals(organization_id,month_start,owner_employee_id) where owner_employee_id is not null;
alter table public.crm_commercial_goals enable row level security;
revoke all on public.crm_commercial_goals from public,anon,authenticated;
grant select on public.crm_commercial_goals to authenticated;
grant insert(organization_id,owner_employee_id,month_start,target_count,target_value),update(target_count,target_value) on public.crm_commercial_goals to authenticated;
create policy crm_goals_read on public.crm_commercial_goals for select to authenticated using(private.crm_pipeline_permission(organization_id,false));
create policy crm_goals_insert on public.crm_commercial_goals for insert to authenticated with check(created_by=auth.uid() and private.crm_pipeline_permission(organization_id,true));
create policy crm_goals_update on public.crm_commercial_goals for update to authenticated using(private.crm_pipeline_permission(organization_id,true)) with check(private.crm_pipeline_permission(organization_id,true));
create trigger crm_goals_owner_guard before insert or update on public.crm_commercial_goals for each row execute function private.crm_validate_owner();
create trigger crm_goals_touch before update on public.crm_commercial_goals for each row execute function private.crm_relationship_touch();
create index crm_deals_won_month_idx on public.crm_deals(organization_id,closed_at,owner_employee_id) where stage='won';
create function public.crm_goal_progress(p_org uuid,p_month date)
returns table(id uuid,owner_employee_id uuid,owner_name text,target_count integer,target_value numeric,won_count bigint,won_value numeric,updated_at timestamptz)
language sql stable security invoker set search_path='' as $$
select g.id,g.owner_employee_id,e.full_name,g.target_count,g.target_value,coalesce(d.quantity,0),coalesce(d.total,0),g.updated_at
from public.crm_commercial_goals g
left join public.employees e on e.organization_id=g.organization_id and e.id=g.owner_employee_id
left join lateral (
 select count(*) quantity,sum(n.estimated_value) total from public.crm_deals n
 where n.organization_id=g.organization_id and n.stage='won'
 and n.closed_at>=(g.month_start::timestamp at time zone 'America/Maceio')
 and n.closed_at<((g.month_start+interval '1 month') at time zone 'America/Maceio')
 and (g.owner_employee_id is null or n.owner_employee_id=g.owner_employee_id)
) d on true
where g.organization_id=p_org and g.month_start=p_month
order by g.owner_employee_id is not null,e.full_name,g.id;
$$;
revoke all on function public.crm_goal_progress(uuid,date) from public,anon;
grant execute on function public.crm_goal_progress(uuid,date) to authenticated;
commit;