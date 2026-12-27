alter table public.fiscal_tax_groups add constraint fiscal_tax_groups_member_scope_unique unique(id,binding_id,organization_id,environment,model);
alter table public.fiscal_catalog_links add column tax_group_id uuid;
alter table public.fiscal_catalog_links add constraint fiscal_catalog_links_group_scope_fk foreign key(tax_group_id,binding_id,organization_id,environment,model) references public.fiscal_tax_groups(id,binding_id,organization_id,environment,model) on delete restrict;
create index fiscal_catalog_links_group_scope_idx on public.fiscal_catalog_links(tax_group_id,target_id) where tax_group_id is not null;
