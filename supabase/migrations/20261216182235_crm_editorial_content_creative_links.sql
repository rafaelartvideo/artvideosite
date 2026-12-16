begin;
alter table public.crm_campaign_content add constraint crm_content_org_campaign_id_unique unique(organization_id,campaign_id,id);
alter table public.crm_campaign_creative_links add constraint crm_campaign_creative_org_unique unique(organization_id,campaign_id,creative_id);
create table public.crm_content_creative_links (
 organization_id uuid not null,campaign_id uuid not null,content_id uuid not null,creative_id uuid not null,
 created_by uuid not null default auth.uid(),created_at timestamptz not null default now(),
 primary key(content_id,creative_id),
 foreign key(organization_id,campaign_id,content_id) references public.crm_campaign_content(organization_id,campaign_id,id) on delete restrict,
 foreign key(organization_id,campaign_id,creative_id) references public.crm_campaign_creative_links(organization_id,campaign_id,creative_id) on delete restrict,
 foreign key(organization_id,creative_id) references public.crm_creatives(organization_id,id) on delete restrict
);
create index crm_content_creative_campaign_idx on public.crm_content_creative_links(organization_id,campaign_id,creative_id);
create index crm_content_creative_asset_idx on public.crm_content_creative_links(organization_id,creative_id);
alter table public.crm_content_creative_links enable row level security;
revoke all on public.crm_content_creative_links from public,anon,authenticated;
grant select,delete on public.crm_content_creative_links to authenticated;
grant insert(organization_id,campaign_id,content_id,creative_id) on public.crm_content_creative_links to authenticated;
create policy crm_content_creative_read on public.crm_content_creative_links for select to authenticated using(
 private.crm_pipeline_permission(organization_id,false) and exists(select 1 from public.crm_campaign_content c where c.organization_id=crm_content_creative_links.organization_id and c.campaign_id=crm_content_creative_links.campaign_id and c.id=crm_content_creative_links.content_id)
);
create policy crm_content_creative_insert on public.crm_content_creative_links for insert to authenticated with check(
 created_by=auth.uid() and private.crm_pipeline_permission(organization_id,true)
 and exists(select 1 from public.crm_campaign_drafts d where d.organization_id=crm_content_creative_links.organization_id and d.id=crm_content_creative_links.campaign_id and not d.archived)
 and exists(select 1 from public.crm_campaign_content c where c.organization_id=crm_content_creative_links.organization_id and c.campaign_id=crm_content_creative_links.campaign_id and c.id=crm_content_creative_links.content_id and c.status in ('draft','ready'))
 and exists(select 1 from public.crm_creatives a where a.organization_id=crm_content_creative_links.organization_id and a.id=crm_content_creative_links.creative_id and not a.archived)
);
create policy crm_content_creative_delete on public.crm_content_creative_links for delete to authenticated using(
 private.crm_pipeline_permission(organization_id,true)
 and exists(select 1 from public.crm_campaign_drafts d where d.organization_id=crm_content_creative_links.organization_id and d.id=crm_content_creative_links.campaign_id and not d.archived)
 and exists(select 1 from public.crm_campaign_content c where c.organization_id=crm_content_creative_links.organization_id and c.campaign_id=crm_content_creative_links.campaign_id and c.id=crm_content_creative_links.content_id and c.status in ('draft','ready'))
);
commit;