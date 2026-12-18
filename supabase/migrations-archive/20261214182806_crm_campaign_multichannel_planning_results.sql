begin;
alter table public.crm_campaign_drafts
 add column channels text[] not null default array['whatsapp']::text[],
 add column marketing_mode text not null default 'direct',
 add column planned_budget numeric(14,2) not null default 0,
 add column starts_on date,
 add column ends_on date,
 add column public_audience text not null default '',
 add column destination_url text not null default '',
 add column execution_status text not null default 'planning';
alter table public.crm_campaign_drafts
 add constraint crm_campaign_channels_valid check(cardinality(channels) between 1 and 12 and array_position(channels,null) is null and channels <@ array['whatsapp','instagram','facebook','google','youtube','tiktok','email','sms','website','linkedin','offline','other']::text[]),
 add constraint crm_campaign_mode_valid check(marketing_mode in ('paid','organic','direct','mixed')),
 add constraint crm_campaign_budget_valid check(planned_budget>=0),
 add constraint crm_campaign_dates_valid check(starts_on is null or ends_on is null or ends_on>=starts_on),
 add constraint crm_campaign_public_audience_valid check(char_length(public_audience)<=1000),
 add constraint crm_campaign_destination_valid check(char_length(destination_url)<=2000 and (destination_url='' or destination_url ~ '^https?://[^[:space:]]+$')),
 add constraint crm_campaign_status_valid check(execution_status in ('planning','scheduled','active','paused','finished'));
grant insert(channels,marketing_mode,planned_budget,starts_on,ends_on,public_audience,destination_url,execution_status),
 update(channels,marketing_mode,planned_budget,starts_on,ends_on,public_audience,destination_url,execution_status) on public.crm_campaign_drafts to authenticated;
create table public.crm_campaign_channel_results (
 organization_id uuid not null references public.organizations(id),
 campaign_id uuid not null references public.crm_campaign_drafts(id) on delete cascade,
 channel text not null check(channel in ('whatsapp','instagram','facebook','google','youtube','tiktok','email','sms','website','linkedin','offline','other')),
 spent numeric(14,2) not null default 0 check(spent>=0),
 impressions bigint not null default 0 check(impressions between 0 and 1000000000000),
 clicks bigint not null default 0 check(clicks between 0 and 1000000000000),
 leads bigint not null default 0 check(leads between 0 and 1000000000000),
 conversions bigint not null default 0 check(conversions between 0 and 1000000000000),
 attributed_revenue numeric(14,2) not null default 0 check(attributed_revenue>=0),
 updated_at timestamptz not null default now(),
 updated_by uuid not null default auth.uid(),
 primary key(campaign_id,channel)
);
alter table public.crm_campaign_channel_results enable row level security;
revoke all on public.crm_campaign_channel_results from public,anon,authenticated;
grant select on public.crm_campaign_channel_results to authenticated;
grant insert(organization_id,campaign_id,channel,spent,impressions,clicks,leads,conversions,attributed_revenue),update(spent,impressions,clicks,leads,conversions,attributed_revenue) on public.crm_campaign_channel_results to authenticated;
create policy crm_campaign_results_read on public.crm_campaign_channel_results for select to authenticated using(
 private.crm_pipeline_permission(organization_id,false) and exists(select 1 from public.crm_campaign_drafts d where d.id=campaign_id and d.organization_id=crm_campaign_channel_results.organization_id)
);
create policy crm_campaign_results_insert on public.crm_campaign_channel_results for insert to authenticated with check(
 updated_by=auth.uid() and private.crm_pipeline_permission(organization_id,true) and exists(select 1 from public.crm_campaign_drafts d where d.id=campaign_id and d.organization_id=crm_campaign_channel_results.organization_id and not d.archived and crm_campaign_channel_results.channel=any(d.channels))
);
create policy crm_campaign_results_update on public.crm_campaign_channel_results for update to authenticated using(
 private.crm_pipeline_permission(organization_id,true) and exists(select 1 from public.crm_campaign_drafts d where d.id=campaign_id and d.organization_id=crm_campaign_channel_results.organization_id and not d.archived and crm_campaign_channel_results.channel=any(d.channels))
) with check(
 private.crm_pipeline_permission(organization_id,true) and exists(select 1 from public.crm_campaign_drafts d where d.id=campaign_id and d.organization_id=crm_campaign_channel_results.organization_id and not d.archived and crm_campaign_channel_results.channel=any(d.channels))
);
create function private.crm_campaign_results_stamp() returns trigger language plpgsql security invoker set search_path='' as $$
begin new.updated_at=clock_timestamp();new.updated_by=auth.uid();return new;end $$;
revoke all on function private.crm_campaign_results_stamp() from public,anon,authenticated;
create trigger crm_campaign_results_stamp before update on public.crm_campaign_channel_results for each row execute function private.crm_campaign_results_stamp();
create function private.crm_campaign_keep_result_channels() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if exists(select 1 from public.crm_campaign_channel_results r where r.organization_id=new.organization_id and r.campaign_id=new.id and not(r.channel=any(new.channels))) then raise exception 'Canal possui resultados registrados.' using errcode='23514';end if;
 return new;
end $$;
revoke all on function private.crm_campaign_keep_result_channels() from public,anon,authenticated;
create trigger crm_campaign_keep_result_channels before update of channels on public.crm_campaign_drafts for each row execute function private.crm_campaign_keep_result_channels();
commit;