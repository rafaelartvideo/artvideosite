begin;
create table public.crm_saved_segments (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 name text not null check(char_length(btrim(name)) between 2 and 100),
 lifecycle text not null default 'all' check(lifecycle in ('all','unclassified','new','active','recurring','at_risk','inactive')),
 origin text not null default 'all' check(origin in ('all','unknown','whatsapp','phone','site','referral','store','other')),
 tag text not null default '' check(char_length(tag)<=80),
 search text not null default '' check(char_length(search)<=100),
 recency text not null default 'all' check(recency in ('all','recent','followup','reactivation')),
 created_by uuid not null default auth.uid(),
 created_at timestamptz not null default now(),
 unique(organization_id,name)
);
alter table public.crm_saved_segments enable row level security;
revoke all on public.crm_saved_segments from public,anon,authenticated;
grant select,delete on public.crm_saved_segments to authenticated;
grant insert(organization_id,name,lifecycle,origin,tag,search,recency) on public.crm_saved_segments to authenticated;
create policy crm_saved_segments_read on public.crm_saved_segments for select to authenticated using(private.crm_pipeline_permission(organization_id,false));
create policy crm_saved_segments_insert on public.crm_saved_segments for insert to authenticated with check(private.crm_pipeline_permission(organization_id,true) and created_by=auth.uid() and (recency='all' or private.can_access_finance(organization_id,'finance.receivables.view')));
create policy crm_saved_segments_delete on public.crm_saved_segments for delete to authenticated using(private.crm_pipeline_permission(organization_id,true));
create view public.crm_segment_customers with (security_invoker=true) as
select p.id as entity_id,p.organization_id,p.name,p.phone,p.whatsapp,p.lifecycle,p.origin,p.preferred_channel,
 coalesce(r.tags,array[]::text[]) tags,p.is_active
from public.crm_customer_portfolio p left join public.crm_customer_relationships r on r.organization_id=p.organization_id and r.entity_id=p.id
where p.is_active and private.crm_customer_relationship_allowed(p.organization_id,p.id,false);
revoke all on public.crm_segment_customers from public,anon,authenticated;
grant select on public.crm_segment_customers to authenticated;
create function public.crm_segment_audience(p_org uuid,p_lifecycle text,p_origin text,p_tag text,p_search text,p_recency text)
returns table(entity_id uuid,name text,phone text,whatsapp text,lifecycle text,origin text,tags text[],preferred_channel text,last_receipt_at timestamptz)
language sql stable security invoker set search_path='' as $$
with candidates as materialized (
 select c.* from public.crm_segment_customers c
 where c.organization_id=p_org and (p_lifecycle='all' or c.lifecycle=p_lifecycle) and (p_origin='all' or c.origin=p_origin)
 and (coalesce(p_tag,'')='' or c.tags @> array[p_tag])
 and (coalesce(p_search,'')='' or strpos(lower(c.name),lower(left(p_search,100)))>0)
 and (p_recency='all' or (p_recency in ('recent','followup','reactivation') and private.can_access_finance(p_org,'finance.receivables.view')))
), receipts as (
 select e.counterpart_entity_id,max(s.occurred_at) last_at from public.financial_entries e
 join public.financial_settlements s on s.organization_id=e.organization_id and s.financial_entry_id=e.id
 join candidates c on c.entity_id=e.counterpart_entity_id
 where p_recency<>'all' and private.can_access_finance(p_org,'finance.receivables.view') and e.organization_id=p_org
 and e.entry_type='receivable' and e.cancelled_at is null and e.reversed_at is null
 and s.entry_type='receivable' and s.settlement_status='posted' and s.reversed_at is null
 group by e.counterpart_entity_id
)
select c.entity_id,c.name,c.phone,c.whatsapp,c.lifecycle,c.origin,c.tags,c.preferred_channel,r.last_at
from candidates c left join receipts r on r.counterpart_entity_id=c.entity_id
where p_recency='all' or (r.last_at is not null and case p_recency
 when 'recent' then (now() at time zone 'America/Maceio')::date-(r.last_at at time zone 'America/Maceio')::date<=90
 when 'followup' then (now() at time zone 'America/Maceio')::date-(r.last_at at time zone 'America/Maceio')::date between 91 and 180
 when 'reactivation' then (now() at time zone 'America/Maceio')::date-(r.last_at at time zone 'America/Maceio')::date>180
 else false end);
$$;
revoke all on function public.crm_segment_audience(uuid,text,text,text,text,text) from public,anon;
grant execute on function public.crm_segment_audience(uuid,text,text,text,text,text) to authenticated;
commit;