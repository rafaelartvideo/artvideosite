-- Logical removal keeps dispatch history and foreign keys intact.
alter table public.union_print_servers add column if not exists archived boolean not null default false;
alter table public.union_print_servers add constraint union_print_servers_archived_disabled check (not archived or not enabled);
grant select (archived), update (archived) on public.union_print_servers to authenticated;
-- Existing organization-scoped update policy restricts removal to print-center managers.
