begin;
create view public.crm_followup_sources with (security_invoker=true) as
select o.organization_id,e.id entity_id,e.name customer_name,'os'::text source_kind,o.id source_id,o.os_number::text reference,o.completed_at operation_at
from public.service_orders o join public.entities e on e.organization_id=o.organization_id and e.legacy_customer_id=o.customer_id
where e.is_active and o.completed_at is not null and o.cancelled_at is null and o.is_solved is true and o.closure_outcome is null and coalesce(o.return_sequence,0)=0
and not exists(select 1 from public.service_orders r where r.organization_id=o.organization_id and r.return_root_id=o.id and r.completed_at is null and r.cancelled_at is null)
and private.crm_customer_relationship_allowed(e.organization_id,e.id,false)
union all
select o.organization_id,e.id,e.name,'sale',o.id,o.order_number::text,o.fulfilled_at
from public.sales_orders o join public.entities e on e.organization_id=o.organization_id and e.legacy_customer_id=o.customer_id
where e.is_active and o.status='confirmed' and o.fulfillment_status='delivered' and o.fulfilled_at is not null and o.cancelled_at is null
and private.crm_customer_relationship_allowed(e.organization_id,e.id,false)
union all
select o.organization_id,e.id,e.name,'pdv',o.id,o.sale_number::text,o.sold_at
from public.pdv_sales o join public.entities e on e.organization_id=o.organization_id and e.legacy_customer_id=o.customer_id
where e.is_active and o.status='completed' and o.cancelled_at is null and o.sold_at is not null
and private.crm_customer_relationship_allowed(e.organization_id,e.id,false);
revoke all on public.crm_followup_sources from public,anon,authenticated;
grant select on public.crm_followup_sources to authenticated;
create table public.crm_followup_feedback (
 organization_id uuid not null references public.organizations(id), entity_id uuid not null references public.entities(id) on delete restrict,
 source_kind text not null check(source_kind in ('os','sale','pdv')), source_id uuid not null,
 status text not null default 'pending' check(status in ('pending','no_response','resolved','issue','skipped')),
 recommendation_score smallint check(recommendation_score between 0 and 10),
 satisfaction_score smallint check(satisfaction_score between 1 and 5),
 notes text not null default '' check(char_length(notes)<=2000),
 next_contact_on date,created_by uuid not null default auth.uid(),created_at timestamptz not null default now(),
 updated_by uuid not null default auth.uid(),updated_at timestamptz not null default now(),
 primary key(organization_id,source_kind,source_id),
 check(status<>'issue' or char_length(btrim(notes))>=2),
 check(status in ('resolved','issue') or (recommendation_score is null and satisfaction_score is null))
);
create index crm_followup_feedback_customer_idx on public.crm_followup_feedback(organization_id,entity_id,updated_at desc);
alter table public.crm_followup_feedback enable row level security;
revoke all on public.crm_followup_feedback from public,anon,authenticated;
grant select on public.crm_followup_feedback to authenticated;
grant insert(organization_id,entity_id,source_kind,source_id,status,recommendation_score,satisfaction_score,notes,next_contact_on),update(status,recommendation_score,satisfaction_score,notes,next_contact_on) on public.crm_followup_feedback to authenticated;
create function private.crm_followup_allowed(p_org uuid,p_entity uuid,p_kind text,p_source uuid,p_write boolean)
returns boolean language sql stable security invoker set search_path='' as $$
select private.crm_customer_relationship_allowed(p_org,p_entity,p_write) and exists(select 1 from public.crm_followup_sources s where s.organization_id=p_org and s.entity_id=p_entity and s.source_kind=p_kind and s.source_id=p_source);
$$;
revoke all on function private.crm_followup_allowed(uuid,uuid,text,uuid,boolean) from public,anon;
grant execute on function private.crm_followup_allowed(uuid,uuid,text,uuid,boolean) to authenticated;
create policy crm_feedback_read on public.crm_followup_feedback for select to authenticated using(private.crm_followup_allowed(organization_id,entity_id,source_kind,source_id,false));
create policy crm_feedback_insert on public.crm_followup_feedback for insert to authenticated with check(created_by=auth.uid() and updated_by=auth.uid() and private.crm_followup_allowed(organization_id,entity_id,source_kind,source_id,true));
create policy crm_feedback_update on public.crm_followup_feedback for update to authenticated using(private.crm_followup_allowed(organization_id,entity_id,source_kind,source_id,true)) with check(private.crm_followup_allowed(organization_id,entity_id,source_kind,source_id,true));
create function private.crm_feedback_stamp() returns trigger language plpgsql security invoker set search_path='' as $$
begin new.updated_at=clock_timestamp();new.updated_by=auth.uid();return new;end $$;
revoke all on function private.crm_feedback_stamp() from public,anon,authenticated;
create trigger crm_feedback_stamp before update on public.crm_followup_feedback for each row execute function private.crm_feedback_stamp();
create view public.crm_followup_queue with (security_invoker=true) as
select s.*,coalesce(f.status,'pending') status,f.recommendation_score,f.satisfaction_score,f.notes,f.updated_at,
 coalesce(f.next_contact_on,(s.operation_at at time zone 'America/Maceio')::date+3) due_on
from public.crm_followup_sources s left join public.crm_followup_feedback f on f.organization_id=s.organization_id and f.entity_id=s.entity_id and f.source_kind=s.source_kind and f.source_id=s.source_id;
revoke all on public.crm_followup_queue from public,anon,authenticated;
grant select on public.crm_followup_queue to authenticated;
create function public.crm_followup_summary(p_org uuid,p_since timestamptz)
returns table(pending bigint,issues bigint,responses bigint,nps_responses bigint,nps numeric,csat_responses bigint,csat numeric)
language sql stable security invoker set search_path='' as $$
select count(*) filter(where q.status in ('pending','no_response') and q.due_on<=(now() at time zone 'America/Maceio')::date),
 count(*) filter(where q.status='issue'),count(*) filter(where q.status in ('resolved','issue')),
 count(q.recommendation_score),
 round(100.0*(count(*) filter(where q.recommendation_score>=9)-count(*) filter(where q.recommendation_score<=6))/nullif(count(q.recommendation_score),0),1),
 count(q.satisfaction_score),round(100.0*count(*) filter(where q.satisfaction_score>=4)/nullif(count(q.satisfaction_score),0),1)
from public.crm_followup_queue q where q.organization_id=p_org and q.operation_at>=p_since
having private.crm_pipeline_permission(p_org,false);
$$;
revoke all on function public.crm_followup_summary(uuid,timestamptz) from public,anon;
grant execute on function public.crm_followup_summary(uuid,timestamptz) to authenticated;
commit;