begin;
create table public.union_label_templates (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 name text not null check (char_length(btrim(name)) between 1 and 100),
 design jsonb not null check (jsonb_typeof(design)='object' and octet_length(design::text)<=512000),
 archived boolean not null default false,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index union_label_templates_org_idx on public.union_label_templates(organization_id, archived, name, id);
create table public.union_printer_profiles (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 name text not null check (char_length(btrim(name)) between 1 and 100),
 paper jsonb not null check (jsonb_typeof(paper)='object' and octet_length(paper::text)<=2048),
 archived boolean not null default false,
 created_at timestamptz not null default now()
);
create index union_printer_profiles_org_idx on public.union_printer_profiles(organization_id, archived, name, id);
create table public.union_print_jobs (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 user_id uuid not null default auth.uid(),
 created_at timestamptz not null default now(),
 name text not null check (char_length(btrim(name)) between 1 and 100),
 printer_name text not null check (char_length(printer_name)<=100),
 quantity integer not null check (quantity between 1 and 500),
 start_position integer not null check (start_position between 1 and 6),
 design jsonb not null check (jsonb_typeof(design)='object' and octet_length(design::text)<=512000),
 variables jsonb not null default '{}' check (jsonb_typeof(variables)='object' and octet_length(variables::text)<=16000),
 batch jsonb not null default '[]' check (jsonb_typeof(batch)='array' and jsonb_array_length(batch)<=500 and octet_length(batch::text)<=250000)
);
create index union_print_jobs_org_idx on public.union_print_jobs(organization_id,created_at desc,id);
create index union_print_jobs_user_idx on public.union_print_jobs(organization_id,user_id,created_at desc,id);
alter table public.union_label_templates enable row level security;
alter table public.union_printer_profiles enable row level security;
alter table public.union_print_jobs enable row level security;
revoke all on public.union_label_templates,public.union_printer_profiles,public.union_print_jobs from public,anon,authenticated;
grant select,insert,update on public.union_label_templates,public.union_printer_profiles to authenticated;
grant select,insert on public.union_print_jobs to authenticated;
create policy union_label_templates_read on public.union_label_templates for select to authenticated using (
 private.can_manage_own_operation_config(organization_id,'documents','documents.print') or private.can_manage_own_operation_config(organization_id,'documents','documents.view'));
create policy union_label_templates_create on public.union_label_templates for insert to authenticated with check (
 private.can_manage_own_operation_config(organization_id,'documents','documents.create'));
create policy union_label_templates_update on public.union_label_templates for update to authenticated using (
 private.can_manage_own_operation_config(organization_id,'documents','documents.edit')) with check (
 private.can_manage_own_operation_config(organization_id,'documents','documents.edit'));
create trigger union_label_templates_org_immutable before update of organization_id on public.union_label_templates for each row execute function private.prevent_organization_id_change();
create policy union_printer_profiles_read on public.union_printer_profiles for select to authenticated using (
 private.can_manage_own_operation_config(organization_id,'documents','documents.print') or private.can_manage_own_operation_config(organization_id,'documents','documents.view'));
create policy union_printer_profiles_create on public.union_printer_profiles for insert to authenticated with check (
 private.can_manage_own_operation_config(organization_id,'documents','documents.create'));
create policy union_printer_profiles_update on public.union_printer_profiles for update to authenticated using (
 private.can_manage_own_operation_config(organization_id,'documents','documents.edit')) with check (
 private.can_manage_own_operation_config(organization_id,'documents','documents.edit'));
create trigger union_printer_profiles_org_immutable before update of organization_id on public.union_printer_profiles for each row execute function private.prevent_organization_id_change();
create policy union_print_jobs_read on public.union_print_jobs for select to authenticated using (
 private.can_manage_own_operation_config(organization_id,'documents','documents.view') or
 (user_id=(select auth.uid()) and private.can_manage_own_operation_config(organization_id,'documents','documents.print')));
create policy union_print_jobs_create on public.union_print_jobs for insert to authenticated with check (
 user_id=(select auth.uid()) and private.can_manage_own_operation_config(organization_id,'documents','documents.print'));
comment on table public.union_print_jobs is 'Solicitações de impressão; o navegador não confirma impressão física nem cancelamento no spooler.';
commit;
