begin;
create table public.fiscal_document_changes (
 organization_id uuid primary key references public.organizations(id) on delete cascade,
 revision bigint not null default 1,
 updated_at timestamptz not null default now()
);
alter table public.fiscal_document_changes enable row level security;
revoke all on public.fiscal_document_changes from public,anon,authenticated;
grant select on public.fiscal_document_changes to authenticated;
grant select,insert,update on public.fiscal_document_changes to service_role;
create policy fiscal_document_changes_read on public.fiscal_document_changes for select to authenticated using (
 exists(select 1 from public.organization_members m where m.organization_id=fiscal_document_changes.organization_id and m.user_id=(select auth.uid()) and m.status='active')
 and exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.is_active=true)
 and exists(select 1 from public.organization_modules m where m.organization_id=fiscal_document_changes.organization_id and m.module_key='fiscal' and m.is_enabled=true)
 and exists(select 1 from public.my_organization_permissions(fiscal_document_changes.organization_id) p where p.permission_key='fiscal.documents.view')
);
create function private.signal_fiscal_document_changes() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 insert into public.fiscal_document_changes(organization_id)
 select distinct organization_id from inserted
 on conflict(organization_id) do update set revision=public.fiscal_document_changes.revision+1,updated_at=clock_timestamp();
 return null;
end;$$;
revoke all on function private.signal_fiscal_document_changes() from public,anon,authenticated;
create trigger fiscal_document_changes_insert after insert on public.fiscal_captured_documents referencing new table as inserted for each statement execute function private.signal_fiscal_document_changes();
create trigger fiscal_document_changes_update after update on public.fiscal_captured_documents referencing new table as inserted for each statement execute function private.signal_fiscal_document_changes();
alter publication supabase_realtime add table public.fiscal_document_changes;
commit;
