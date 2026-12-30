-- Disposable database only. Confere que os scripts de ativação não ampliam permissões dos gestores.
\set ON_ERROR_STOP on
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create table auth.users(id uuid primary key,email text);
create table public.organizations(id uuid primary key,slug text,status text,settings jsonb default '{}');
create table public.system_modules(key text primary key,name text,description text,category text,sort_order integer,is_active boolean);
create table public.organization_modules(organization_id uuid references public.organizations(id),module_key text references public.system_modules(key),is_enabled boolean,enabled_at timestamptz,updated_at timestamptz default now(),primary key(organization_id,module_key));
create table public.organization_members(organization_id uuid,user_id uuid,status text,is_owner boolean default false);
create table public.permissions(id uuid primary key default gen_random_uuid(),key text unique,label text,description text,module_name text,sort_order integer);
create table public.roles(id uuid primary key,organization_id uuid,name text);
create table public.role_permissions(role_id uuid,permission_id uuid,primary key(role_id,permission_id));
create table public.user_permission_overrides(organization_id uuid,user_id uuid,permission_id uuid,is_allowed boolean,unique(organization_id,user_id,permission_id));
create table public.service_orders(id uuid primary key,organization_id uuid not null references public.organizations(id));
-- Réplica do efeito de produção: ligar um módulo dá ao Gestor tudo o que falta.
create function public.fixture_gestor_grant() returns trigger language plpgsql as $$begin
 if new.is_enabled then insert into public.role_permissions select r.id,p.id from public.roles r cross join public.permissions p where r.organization_id=new.organization_id on conflict do nothing; end if;
 return new;
end$$;
create trigger grant_permissions_to_gestors_on_module_activation after insert or update of is_enabled,module_key on public.organization_modules for each row execute function public.fixture_gestor_grant();
create function public.fixture_permission_grant() returns trigger language plpgsql as $$begin
 insert into public.role_permissions select r.id,new.id from public.roles r where lower(btrim(r.name)) in ('gestor','gestor do sistema') on conflict do nothing;
 return new;
end$$;
create trigger grant_new_permissions_to_gestors after insert on public.permissions for each row execute function public.fixture_permission_grant();
\ir ../migrations/20261227230000_uni_agent_foundation.sql
\ir ../migrations/20261227230100_uni_conversations_knowledge.sql
insert into public.organizations values ('00000000-0000-4000-8000-000000000001','artvideo','active','{"is_artvideo_tenant":true}'),('00000000-0000-4000-8000-000000000002','parceira','active','{}');
insert into auth.users values ('00000000-0000-4000-8000-000000000011','piloto@exemplo.invalid'),('00000000-0000-4000-8000-000000000022','outro@exemplo.invalid');
insert into public.organization_members values ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011','active',true),('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000022','active',true);
-- A permissão nasce antes do cargo: o gestor começa sem ela.
insert into public.permissions(key) values ('finance.payables.view');
insert into public.roles values ('00000000-0000-4000-8000-000000000031','00000000-0000-4000-8000-000000000001','Gestor');

\ir ../scripts/uni/10_enable_artvideo.sql
\ir ../scripts/uni/10_enable_artvideo.sql
do $$begin
 if exists(select 1 from public.role_permissions) then raise exception 'activation widened role permissions'; end if;
 if (select tgenabled from pg_trigger where tgname='grant_permissions_to_gestors_on_module_activation')='D' then raise exception 'trigger left disabled'; end if;
 if (select count(*) from public.organization_modules where is_enabled)<>1 then raise exception 'wrong organizations enabled'; end if;
 if (select monthly_budget_usd from public.uni_agent_entitlements)<>5 then raise exception 'wrong budget'; end if;
 if exists(select 1 from public.uni_agent_entitlements where allow_advanced or allow_web_search) then raise exception 'extras enabled'; end if;
end$$;
\ir ../scripts/uni/80_pause.sql
do $$begin
 if exists(select 1 from public.organization_modules where is_enabled) then raise exception 'pause failed'; end if;
end$$;
\ir ../scripts/uni/10_enable_artvideo.sql
do $$begin
 if exists(select 1 from public.role_permissions) then raise exception 'reactivation widened role permissions'; end if;
end$$;
select 'Uni activation fixture passed' as result;
