create schema auth;
create schema private;
do $$ begin
 if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin;end if;
 if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin;end if;
 if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin;end if;
end $$;
grant usage on schema auth,private to authenticated,service_role;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table public.organizations(id uuid primary key,status text,organization_type text,settings jsonb not null default '{}'::jsonb);
create table public.roles(id uuid primary key,organization_id uuid,name text,is_active boolean);
create table public.profiles(id uuid primary key,username text unique,full_name text,email text,phone text,role_id uuid,is_active boolean);
create table public.organization_members(organization_id uuid,user_id uuid,role_id uuid,status text,is_owner boolean,joined_at timestamptz,created_by uuid,primary key(organization_id,user_id));
create table public.organization_modules(organization_id uuid,module_key text,is_enabled boolean);
create table public.permissions(id uuid primary key,key text);
create table public.role_permissions(role_id uuid,permission_id uuid);
create table public.employees(id uuid primary key,organization_id uuid,profile_id uuid,full_name text,cpf text not null,phone text,function_name text,role_id uuid,is_active boolean);
create table public.entities(id uuid primary key,organization_id uuid,person_type text,name text,document text,phone text,whatsapp text,is_active boolean,legacy_employee_id uuid,legacy_customer_id uuid,registration_source text not null default 'crm',created_by uuid,constraint entities_registration_source_check check(registration_source in ('crm','site','import')));
create table public.entity_roles(entity_id uuid,role text,is_active boolean);
create table public.entity_employee_details(entity_id uuid,job_title text,profile_id uuid,role_id uuid);
create function private.has_organization_permission(p_org uuid,p_key text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.organization_members m join public.role_permissions rp on rp.role_id=m.role_id join public.permissions p on p.id=rp.permission_id where m.organization_id=p_org and m.user_id=auth.uid() and m.status='active' and p.key=p_key)
$$;
grant select,insert,update,delete on all tables in schema public to service_role;

create function public.platform_operator_organization_id() returns uuid language sql stable as $$ select id from public.organizations where settings->>'is_platform_operator'='true' and status='active' limit 1 $$;
