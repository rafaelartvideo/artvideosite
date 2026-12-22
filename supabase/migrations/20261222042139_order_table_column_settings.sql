create table public.order_table_column_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  visible_columns text[] not null default array['os','external_os','customer','service_type','equipment','created_at','scheduled_at','situation','actions']::text[],
  constraint order_table_column_settings_valid check (
    cardinality(visible_columns) between 1 and 9
    and array_position(visible_columns, null) is null
    and visible_columns <@ array['os','external_os','customer','service_type','equipment','created_at','scheduled_at','situation','actions']::text[]
  )
);
alter table public.order_table_column_settings enable row level security;
revoke all on public.order_table_column_settings from public, anon, authenticated;
grant select, insert, update on public.order_table_column_settings to authenticated;
create policy order_table_columns_read on public.order_table_column_settings for select to authenticated
using (
  private.is_organization_member(organization_id)
  and (private.has_effective_organization_permission(organization_id, 'orders.table.view')
       or private.has_effective_organization_permission(organization_id, 'settings.view')
       or private.can_manage_company_settings(organization_id))
);
create policy order_table_columns_insert on public.order_table_column_settings for insert to authenticated
with check (private.can_manage_company_settings(organization_id));
create policy order_table_columns_update on public.order_table_column_settings for update to authenticated
using (private.can_manage_company_settings(organization_id))
with check (private.can_manage_company_settings(organization_id));

