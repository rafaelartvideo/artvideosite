-- Banco descartável: só o mínimo que a migration customer_whatsapp_validation usa.
create role anon;
create role authenticated;
create role service_role;
create schema private;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;

create table public.organizations (id uuid primary key, name text);
create table public.customers (id uuid primary key, organization_id uuid not null references public.organizations(id), whatsapp text);
create table public.entities (id uuid primary key, organization_id uuid not null, legacy_customer_id uuid);
create table public.organization_company_settings (organization_id uuid primary key, name text);
create table public.organization_modules (organization_id uuid, module_key text, is_enabled boolean);
create table public.whatsapp_channel_connections (id uuid primary key, organization_id uuid, provider text, purpose text,
  state text, webhook_ready boolean, phone text);
create table public.test_permissions (organization_id uuid, user_id uuid, permission_key text);
create function public.my_organization_permissions(p_organization_id uuid) returns table (permission_key text)
  language sql stable security definer set search_path to '' as $$
  select permission_key from public.test_permissions where organization_id = p_organization_id and user_id = auth.uid() $$;
create function private.can_read_company_settings(p_organization_id uuid) returns boolean language sql stable as $$ select false $$;
-- Cópia da normalização de produção.
create function public.customer_whatsapp_canonical_v1(p_number text) returns text language sql immutable set search_path to '' as $$
  with digits as (select regexp_replace(coalesce(p_number,''),'[^0-9]','','g') as n)
  select case when n ~ '^55[1-9][0-9]{9,10}$' then n when n ~ '^[1-9][0-9]{9,10}$' then '55'||n else null end from digits $$;

create table public.service_orders(id uuid primary key, organization_id uuid not null references public.organizations(id), customer_id uuid references public.customers(id));
