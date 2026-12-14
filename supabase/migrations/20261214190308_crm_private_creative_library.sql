begin;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('crm-campaign-creatives','crm-campaign-creatives',false,26214400,array['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','application/pdf'])
on conflict(id) do nothing;
create table public.crm_creatives (
 id uuid primary key default gen_random_uuid(),organization_id uuid not null references public.organizations(id),
 title text not null check(char_length(btrim(title)) between 2 and 160),
 description text not null default '' check(char_length(description)<=2000),
 storage_path text not null unique,
 mime_type text not null check(mime_type in ('image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','application/pdf')),
 byte_size bigint not null check(byte_size between 1 and 26214400),
 archived boolean not null default false,
 created_by uuid not null default auth.uid(),created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(organization_id,id),
 check(storage_path ~ ('^'||organization_id::text||'/[0-9a-f-]{36}[.](jpg|png|webp|gif|mp4|webm|pdf)$'))
);
create index crm_creatives_org_idx on public.crm_creatives(organization_id,archived,created_at desc,id);
alter table public.crm_creatives enable row level security;
revoke all on public.crm_creatives from public,anon,authenticated;
grant select on public.crm_creatives to authenticated;
grant insert(organization_id,title,description,storage_path,mime_type,byte_size),update(title,description,archived) on public.crm_creatives to authenticated;
create policy crm_creative_read on public.crm_creatives for select to authenticated using(private.crm_pipeline_permission(organization_id,false));
create policy crm_creative_insert on public.crm_creatives for insert to authenticated with check(created_by=auth.uid() and private.crm_pipeline_permission(organization_id,true) and exists(select 1 from storage.objects o where o.bucket_id='crm-campaign-creatives' and o.name=crm_creatives.storage_path and o.owner_id=auth.uid()::text));
create policy crm_creative_update on public.crm_creatives for update to authenticated using(private.crm_pipeline_permission(organization_id,true)) with check(private.crm_pipeline_permission(organization_id,true));
create trigger crm_creative_touch before update on public.crm_creatives for each row execute function private.crm_relationship_touch();
create policy crm_creatives_storage_read on storage.objects for select to authenticated using(bucket_id='crm-campaign-creatives' and exists(select 1 from public.organizations o where o.id::text=(storage.foldername(objects.name))[1] and private.crm_pipeline_permission(o.id,false)));
create policy crm_creatives_storage_insert on storage.objects for insert to authenticated with check(bucket_id='crm-campaign-creatives' and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|png|webp|gif|mp4|webm|pdf)$' and exists(select 1 from public.organizations o where o.id::text=(storage.foldername(objects.name))[1] and private.crm_pipeline_permission(o.id,true)));
create policy crm_creatives_storage_cleanup on storage.objects for delete to authenticated using(bucket_id='crm-campaign-creatives' and owner_id=auth.uid()::text and exists(select 1 from public.organizations o where o.id::text=(storage.foldername(objects.name))[1] and private.crm_pipeline_permission(o.id,true)) and not exists(select 1 from public.crm_creatives c where c.storage_path=objects.name));
create table public.crm_campaign_creative_links (
 organization_id uuid not null, campaign_id uuid not null,creative_id uuid not null,
 created_by uuid not null default auth.uid(),created_at timestamptz not null default now(),
 primary key(campaign_id,creative_id),
 foreign key(organization_id,campaign_id) references public.crm_campaign_drafts(organization_id,id) on delete restrict,
 foreign key(organization_id,creative_id) references public.crm_creatives(organization_id,id) on delete restrict
);
create index crm_campaign_creatives_asset_idx on public.crm_campaign_creative_links(organization_id,creative_id);
alter table public.crm_campaign_creative_links enable row level security;
revoke all on public.crm_campaign_creative_links from public,anon,authenticated;
grant select,delete on public.crm_campaign_creative_links to authenticated;
grant insert(organization_id,campaign_id,creative_id) on public.crm_campaign_creative_links to authenticated;
create policy crm_creative_links_read on public.crm_campaign_creative_links for select to authenticated using(private.crm_pipeline_permission(organization_id,false) and exists(select 1 from public.crm_campaign_drafts d where d.organization_id=crm_campaign_creative_links.organization_id and d.id=campaign_id));
create policy crm_creative_links_insert on public.crm_campaign_creative_links for insert to authenticated with check(created_by=auth.uid() and private.crm_pipeline_permission(organization_id,true) and exists(select 1 from public.crm_campaign_drafts d where d.organization_id=crm_campaign_creative_links.organization_id and d.id=campaign_id and not d.archived) and exists(select 1 from public.crm_creatives c where c.organization_id=crm_campaign_creative_links.organization_id and c.id=creative_id and not c.archived));
create policy crm_creative_links_delete on public.crm_campaign_creative_links for delete to authenticated using(private.crm_pipeline_permission(organization_id,true) and exists(select 1 from public.crm_campaign_drafts d where d.organization_id=crm_campaign_creative_links.organization_id and d.id=campaign_id and not d.archived));
commit;