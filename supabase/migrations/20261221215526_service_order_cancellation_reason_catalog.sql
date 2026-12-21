-- Motivos de cancelamento de OS: catálogo independente do Financeiro e isolado por empresa.
create table if not exists public.service_order_cancellation_reasons (
 organization_id uuid not null references public.organizations(id) on delete cascade,
 reason text not null check (reason = btrim(reason) and char_length(reason) between 3 and 200),
 created_by uuid not null default auth.uid(),
 created_at timestamptz not null default now(),
 primary key (organization_id, reason)
);
create unique index if not exists service_order_cancellation_reasons_normalized_idx
 on public.service_order_cancellation_reasons (organization_id, lower(reason));
alter table public.service_order_cancellation_reasons enable row level security;
revoke all on public.service_order_cancellation_reasons from anon, authenticated;
grant select on public.service_order_cancellation_reasons to authenticated;
grant insert (organization_id, reason) on public.service_order_cancellation_reasons to authenticated;
drop policy if exists service_order_cancellation_reasons_select on public.service_order_cancellation_reasons;
create policy service_order_cancellation_reasons_select on public.service_order_cancellation_reasons for select to authenticated
 using ((select auth.uid()) is not null and private.is_organization_module_enabled(organization_id,'orders')
 and private.can_access_shared_organization_resource(organization_id,'orders','manage')
 and private.has_effective_organization_permission(organization_id,'orders.cancel'));
drop policy if exists service_order_cancellation_reasons_insert on public.service_order_cancellation_reasons;
create policy service_order_cancellation_reasons_insert on public.service_order_cancellation_reasons for insert to authenticated
 with check (created_by=(select auth.uid()) and private.is_organization_module_enabled(organization_id,'orders')
 and private.can_access_shared_organization_resource(organization_id,'orders','manage')
 and private.has_effective_organization_permission(organization_id,'orders.cancel'));
