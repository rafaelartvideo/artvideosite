begin;
alter table public.crm_campaign_drafts add constraint crm_campaign_org_id_unique unique(organization_id,id);
create table public.crm_campaign_content (
 id uuid primary key default gen_random_uuid(),organization_id uuid not null,campaign_id uuid not null,
 channel text not null check(channel in ('whatsapp','instagram','facebook','google','youtube','tiktok','email','sms','website','linkedin','offline','other')),
 title text not null check(char_length(btrim(title)) between 2 and 160),
 content_format text not null default 'post' check(content_format in ('post','story','video','ad','message','article','other')),
 content_text text not null default '' check(char_length(content_text)<=6000),
 planned_on date not null, status text not null default 'draft' check(status in ('draft','ready','published','cancelled')),
 created_by uuid not null default auth.uid(),created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 foreign key(organization_id,campaign_id) references public.crm_campaign_drafts(organization_id,id) on delete restrict
);
create index crm_campaign_content_calendar_idx on public.crm_campaign_content(organization_id,planned_on,id);
create index crm_campaign_content_campaign_idx on public.crm_campaign_content(organization_id,campaign_id);
alter table public.crm_campaign_content enable row level security;
revoke all on public.crm_campaign_content from public,anon,authenticated;
grant select on public.crm_campaign_content to authenticated;
grant insert(organization_id,campaign_id,channel,title,content_format,content_text,planned_on,status),update(title,content_format,content_text,planned_on,status) on public.crm_campaign_content to authenticated;
create policy crm_content_read on public.crm_campaign_content for select to authenticated using(private.crm_pipeline_permission(organization_id,false) and exists(select 1 from public.crm_campaign_drafts d where d.id=campaign_id and d.organization_id=crm_campaign_content.organization_id));
create policy crm_content_insert on public.crm_campaign_content for insert to authenticated with check(created_by=auth.uid() and private.crm_pipeline_permission(organization_id,true) and exists(select 1 from public.crm_campaign_drafts d where d.id=campaign_id and d.organization_id=crm_campaign_content.organization_id and not d.archived and crm_campaign_content.channel=any(d.channels)));
create policy crm_content_update on public.crm_campaign_content for update to authenticated using(private.crm_pipeline_permission(organization_id,true) and exists(select 1 from public.crm_campaign_drafts d where d.id=campaign_id and d.organization_id=crm_campaign_content.organization_id and not d.archived)) with check(private.crm_pipeline_permission(organization_id,true) and exists(select 1 from public.crm_campaign_drafts d where d.id=campaign_id and d.organization_id=crm_campaign_content.organization_id and not d.archived and crm_campaign_content.channel=any(d.channels)));
create trigger crm_content_touch before update on public.crm_campaign_content for each row execute function private.crm_relationship_touch();
alter table public.crm_manual_leads add column campaign_id uuid,add column campaign_channel text;
alter table public.crm_manual_leads add constraint crm_lead_campaign_fk foreign key(organization_id,campaign_id) references public.crm_campaign_drafts(organization_id,id) on delete restrict,
 add constraint crm_lead_campaign_pair check ((campaign_id is null and campaign_channel is null) or (campaign_id is not null and campaign_channel is not null));
grant insert(campaign_id,campaign_channel),update(campaign_id,campaign_channel) on public.crm_manual_leads to authenticated;
create index crm_lead_campaign_idx on public.crm_manual_leads(organization_id,campaign_id,campaign_channel) where campaign_id is not null;
create function private.crm_lead_campaign_guard() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if new.campaign_id is not null and (tg_op='INSERT' or new.campaign_id is distinct from old.campaign_id or new.campaign_channel is distinct from old.campaign_channel) then
 if not exists(select 1 from public.crm_campaign_drafts d where d.organization_id=new.organization_id and d.id=new.campaign_id and not d.archived and new.campaign_channel=any(d.channels)) then raise exception 'Campanha ou canal indisponível.' using errcode='23514';end if;
 end if;
 return new;
end $$;
revoke all on function private.crm_lead_campaign_guard() from public,anon,authenticated;
create trigger crm_lead_campaign_guard before insert or update of campaign_id,campaign_channel on public.crm_manual_leads for each row execute function private.crm_lead_campaign_guard();
create or replace view public.crm_lead_priority with (security_invoker=true) as
select l.id,l.organization_id,l.name,l.phone,l.interest,l.origin,l.stage,l.estimated_value,l.loss_reason,l.created_by,l.created_at,l.updated_at,l.customer_entity_id,l.converted_at,l.converted_by,l.owner_employee_id,l.qualification,l.need_notes,l.next_contact_at,
 case when l.stage in ('won','lost') then 0 else
 (case l.qualification when 'hot' then 50 when 'warm' then 25 when 'cold' then 5 else 0 end)
 +(case when l.next_contact_at<=now() then 30 else 0 end)
 +(case when l.estimated_value>0 then 10 else 0 end)
 +(case when char_length(btrim(l.need_notes))>0 then 10 else 0 end) end as priority_score,
 l.campaign_id,l.campaign_channel
from public.crm_manual_leads l;
create or replace function private.crm_campaign_keep_result_channels() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if exists(select 1 from public.crm_campaign_channel_results r where r.organization_id=new.organization_id and r.campaign_id=new.id and not(r.channel=any(new.channels)))
 or exists(select 1 from public.crm_campaign_content c where c.organization_id=new.organization_id and c.campaign_id=new.id and not(c.channel=any(new.channels)))
 or exists(select 1 from public.crm_manual_leads l where l.organization_id=new.organization_id and l.campaign_id=new.id and not(l.campaign_channel=any(new.channels))) then raise exception 'Canal possui registros vinculados.' using errcode='23514';end if;
 return new;
end $$;
create function public.crm_campaign_crm_summary(p_org uuid,p_campaign uuid)
returns table(channel text,leads bigint,linked_customers bigint,deals bigint,won_deals bigint,won_estimated numeric)
language sql stable security invoker set search_path='' as $$
select l.campaign_channel,count(distinct l.id),count(distinct l.customer_entity_id),count(distinct d.id),count(distinct d.id) filter(where d.stage='won'),coalesce(sum(d.estimated_value) filter(where d.stage='won'),0)
from public.crm_campaign_drafts c join public.crm_manual_leads l on l.organization_id=c.organization_id and l.campaign_id=c.id
left join public.crm_deals d on d.organization_id=l.organization_id and d.origin_lead_id=l.id
where c.organization_id=p_org and c.id=p_campaign group by l.campaign_channel;
$$;
revoke all on function public.crm_campaign_crm_summary(uuid,uuid) from public,anon;
grant execute on function public.crm_campaign_crm_summary(uuid,uuid) to authenticated;
commit;