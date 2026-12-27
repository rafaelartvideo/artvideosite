begin;
create table public.crm_marketing_contact_events (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 entity_id uuid not null references public.entities(id) on delete restrict,
 destination text not null check(destination ~ '^55[1-9][0-9]{9,10}$'),
 decision text not null check(decision in ('granted','revoked')),
 evidence text not null check(char_length(btrim(evidence)) between 5 and 500),
 created_by uuid not null default auth.uid(),
 created_at timestamptz not null default clock_timestamp()
);
create index crm_marketing_contact_events_phone_idx on public.crm_marketing_contact_events(organization_id,destination,created_at desc,id desc);
create index crm_marketing_contact_events_entity_idx on public.crm_marketing_contact_events(organization_id,entity_id,created_at desc,id desc);
alter table public.crm_marketing_contact_events enable row level security;
revoke all on public.crm_marketing_contact_events from public,anon,authenticated;
grant select on public.crm_marketing_contact_events to authenticated;
grant insert(organization_id,entity_id,destination,decision,evidence) on public.crm_marketing_contact_events to authenticated;
create policy crm_marketing_events_read on public.crm_marketing_contact_events for select to authenticated using(private.crm_customer_relationship_allowed(organization_id,entity_id,false));
create policy crm_marketing_events_insert on public.crm_marketing_contact_events for insert to authenticated with check(
 created_by=auth.uid() and private.crm_customer_relationship_allowed(organization_id,entity_id,true)
 and exists(select 1 from public.crm_segment_customers c where c.organization_id=crm_marketing_contact_events.organization_id and c.entity_id=crm_marketing_contact_events.entity_id
 and coalesce(public.customer_whatsapp_canonical_v1(c.whatsapp),public.customer_whatsapp_canonical_v1(c.phone))=crm_marketing_contact_events.destination)
);
create function public.crm_register_marketing_contact(p_org uuid,p_entity uuid,p_decision text,p_evidence text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare dest text; result uuid;
begin
 if not private.crm_customer_relationship_allowed(p_org,p_entity,true) then raise exception 'Forbidden' using errcode='42501';end if;
 select coalesce(public.customer_whatsapp_canonical_v1(c.whatsapp),public.customer_whatsapp_canonical_v1(c.phone)) into dest from public.crm_segment_customers c where c.organization_id=p_org and c.entity_id=p_entity;
 if dest is null then raise exception 'Cliente sem número válido.';end if;
 insert into public.crm_marketing_contact_events(organization_id,entity_id,destination,decision,evidence)
 values(p_org,p_entity,dest,p_decision,btrim(p_evidence)) returning id into result;
 return result;
end $$;
revoke all on function public.crm_register_marketing_contact(uuid,uuid,text,text) from public,anon;
grant execute on function public.crm_register_marketing_contact(uuid,uuid,text,text) to authenticated;
create table public.crm_campaign_drafts (
 id uuid primary key default gen_random_uuid(),organization_id uuid not null references public.organizations(id),
 name text not null check(char_length(btrim(name)) between 2 and 120),
 objective text not null check(objective in ('reactivation','promotion','relationship','other')),
 message text not null default '' check(char_length(message)<=1600),
 segment_name text not null check(char_length(segment_name) between 1 and 100),
 lifecycle text not null check(lifecycle in ('all','unclassified','new','active','recurring','at_risk','inactive')),
 origin text not null check(origin in ('all','unknown','whatsapp','phone','site','referral','store','other')),
 tag text not null default '' check(char_length(tag)<=80), search text not null default '' check(char_length(search)<=100),
 recency text not null default 'all' check(recency in ('all','recent','followup','reactivation')),
 archived boolean not null default false,
 created_by uuid not null default auth.uid(),created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create index crm_campaign_drafts_org_idx on public.crm_campaign_drafts(organization_id,archived,updated_at desc,id);
alter table public.crm_campaign_drafts enable row level security;
revoke all on public.crm_campaign_drafts from public,anon,authenticated;
grant select on public.crm_campaign_drafts to authenticated;
grant insert(organization_id,name,objective,message,segment_name,lifecycle,origin,tag,search,recency),update(name,objective,message,archived) on public.crm_campaign_drafts to authenticated;
create policy crm_campaign_read on public.crm_campaign_drafts for select to authenticated using(private.crm_pipeline_permission(organization_id,false) and (recency='all' or private.can_access_finance(organization_id,'finance.receivables.view')));
create policy crm_campaign_insert on public.crm_campaign_drafts for insert to authenticated with check(created_by=auth.uid() and private.crm_pipeline_permission(organization_id,true) and (recency='all' or private.can_access_finance(organization_id,'finance.receivables.view')));
create policy crm_campaign_update on public.crm_campaign_drafts for update to authenticated using(private.crm_pipeline_permission(organization_id,true) and (recency='all' or private.can_access_finance(organization_id,'finance.receivables.view'))) with check(private.crm_pipeline_permission(organization_id,true) and (recency='all' or private.can_access_finance(organization_id,'finance.receivables.view')));
create trigger crm_campaign_touch before update on public.crm_campaign_drafts for each row execute function private.crm_relationship_touch();
create function public.crm_campaign_preview(p_org uuid,p_campaign uuid)
returns table(total bigint,eligible bigint,without_number bigint,blocked bigint,shared_number bigint,without_permission bigint)
language sql stable security invoker set search_path='' as $$
with draft as materialized (
 select * from public.crm_campaign_drafts d where d.organization_id=p_org and d.id=p_campaign and not d.archived
), audience as materialized (
 select a.*,coalesce(public.customer_whatsapp_canonical_v1(a.whatsapp),public.customer_whatsapp_canonical_v1(a.phone)) dest
 from draft d cross join lateral public.crm_segment_audience(p_org,d.lifecycle,d.origin,d.tag,d.search,d.recency) a
), shared as (
 select coalesce(public.customer_whatsapp_canonical_v1(c.whatsapp),public.customer_whatsapp_canonical_v1(c.phone)) dest
 from public.crm_segment_customers c where c.organization_id=p_org
 group by 1 having count(*)>1
), latest as (
 select distinct on(e.destination) e.destination,e.entity_id,e.decision from public.crm_marketing_contact_events e
 where e.organization_id=p_org and e.destination in(select a.dest from audience a where a.dest is not null)
 order by e.destination,e.created_at desc,e.id desc
), classified as (
 select case when a.dest is null then 'without_number'
 when a.preferred_channel in ('none','phone','email') or l.decision='revoked' then 'blocked'
 when s.dest is not null then 'shared'
 when l.decision='granted' and l.entity_id=a.entity_id then 'eligible'
 else 'without_permission' end reason
 from audience a left join shared s on s.dest=a.dest left join latest l on l.destination=a.dest
)
select count(*),count(*) filter(where reason='eligible'),count(*) filter(where reason='without_number'),
 count(*) filter(where reason='blocked'),count(*) filter(where reason='shared'),count(*) filter(where reason='without_permission')
from classified having exists(select 1 from draft);
$$;
revoke all on function public.crm_campaign_preview(uuid,uuid) from public,anon;
grant execute on function public.crm_campaign_preview(uuid,uuid) to authenticated;
commit;