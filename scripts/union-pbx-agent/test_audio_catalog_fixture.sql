-- Fixture mínima e descartável do catálogo de áudios. Só o que a migration referencia.
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create schema private;
create schema storage;
grant usage on schema public, auth, private, storage to anon, authenticated, service_role;
-- Mesmos privilégios padrão do Supabase, para a migration provar que os revoga.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function auth.uid() returns uuid language sql stable as
$$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant execute on function auth.uid() to anon, authenticated, service_role;

create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, created_at timestamptz default now(), updated_at timestamptz default now());
alter table storage.objects enable row level security;
grant all on storage.objects to anon, authenticated, service_role;
-- Política ampla de propósito: as restritivas da migration precisam segurar o bucket mesmo assim.
create policy fixture_open on storage.objects for all to anon, authenticated using (true) with check (true);

create table public.organizations (id uuid primary key, name text not null, status text not null default 'active', settings jsonb not null default '{}');
create table public.profiles (id uuid primary key, full_name text);
create table public.organization_members (organization_id uuid not null, user_id uuid not null, status text not null default 'active', permissions text[] not null);
create table public.pbx_agents (organization_id uuid not null, enabled boolean not null default true, last_seen_at timestamptz);
create table public.pbx_vps_hosts (id uuid primary key default gen_random_uuid(), name text, revoked_at timestamptz);
create table public.pbx_queues (id uuid primary key, organization_id uuid not null, name text not null default 'Fila', provisioning_status text not null default 'applied',
  last_error text, updated_at timestamptz not null default now());
create table public.pbx_call_flows (id uuid primary key, organization_id uuid not null, name text not null default 'Atendimento', enabled boolean not null default true,
  config jsonb not null default '{}', provisioning_status text not null default 'applied', last_error text, updated_at timestamptz not null default now());

-- Como em produção: nova versão do fluxo ativo revalida o destino, que precisa estar aplicado.
create function private.fixture_guard_flow() returns trigger language plpgsql set search_path = '' as $$
begin
  if (to_jsonb(new) - array['provisioning_status','last_error']) = (to_jsonb(old) - array['provisioning_status','last_error']) then return new; end if;
  if new.enabled and exists (select 1 from public.pbx_queues q where q.id = (new.config ->> 'queue')::uuid and q.provisioning_status <> 'applied') then
    raise exception 'Destino indisponivel ou de outra empresa.' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger fixture_guard_flow before update on public.pbx_call_flows for each row execute function private.fixture_guard_flow();

-- Regras de autorização com a mesma forma das de produção.
create function private.is_platform_organization(p uuid) returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.organizations o where o.id = p and o.status = 'active' and coalesce(o.settings ->> 'is_platform_operator', 'false') = 'true') $$;
create function private.has_organization_permission(p uuid, p_key text) returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.organization_members m where m.organization_id = p and m.user_id = auth.uid() and m.status = 'active' and p_key = any(m.permissions)) $$;
create function private.pbx_org_enabled(p uuid) returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.organizations o where o.id = p and o.status = 'active'
  and (private.is_platform_organization(o.id) or coalesce(o.settings ->> 'pbx', 'false') = 'true')) $$;
create function private.pbx_has_permission(p uuid, p_key text) returns boolean language sql stable security definer set search_path = '' as
$$ select auth.uid() is not null and p_key in ('pbx.view','pbx.manage') and private.pbx_org_enabled(p) and private.has_organization_permission(p, p_key) $$;
create function private.pbx_is_platform_admin() returns boolean language sql stable security definer set search_path = '' as
$$ select auth.uid() is not null and exists (select 1 from public.organization_members m where m.user_id = auth.uid() and m.status = 'active'
  and private.is_platform_organization(m.organization_id) and private.has_organization_permission(m.organization_id, 'platform.management.manage')) $$;
grant execute on function private.pbx_has_permission(uuid, text) to authenticated;

insert into public.organizations (id, name, settings) values
  ('10000000-0000-4000-8000-000000000001', 'Union', '{"is_platform_operator":"true"}'),
  ('10000000-0000-4000-8000-000000000002', 'Empresa A', '{"pbx":"true"}'),
  ('10000000-0000-4000-8000-000000000003', 'Empresa B', '{"pbx":"true"}');
insert into public.organization_members (organization_id, user_id, permissions) values
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '{platform.management.manage,pbx.view,pbx.manage}'),
  ('10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', '{pbx.view,pbx.manage}'),
  ('10000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000003', '{pbx.view,pbx.manage}');
insert into public.pbx_agents (organization_id) select id from public.organizations;
insert into public.pbx_queues (id, organization_id) values
  ('30000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002'),
  ('30000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000003');
insert into public.pbx_call_flows (id, organization_id, config) values
  ('40000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000003', '{"queue":"30000000-0000-4000-8000-000000000003"}');
-- Prévia já publicada antes da migration: precisa continuar sendo o áudio próprio da empresa.
insert into storage.objects (bucket_id, name) values ('pbx-queue-previews', '10000000-0000-4000-8000-000000000003/periodic_feminino.wav');
