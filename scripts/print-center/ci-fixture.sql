-- Disposable CI database. Models only the existing dependencies needed by the actual migrations.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create schema auth;
create schema private;
create schema realtime;
grant usage on schema auth,private,realtime to authenticated;
create table auth.users(id uuid primary key,raw_app_meta_data jsonb default '{}',raw_user_meta_data jsonb default '{}',email text);
create table public.roles(id uuid primary key,name text,is_active boolean);
create table public.permissions(id uuid primary key default gen_random_uuid(),key text unique,label text,description text,module_name text,sort_order integer);
create table public.role_permissions(role_id uuid references public.roles(id),permission_id uuid references public.permissions(id),primary key(role_id,permission_id));
create table public.profiles(id uuid primary key,full_name text,email text,role_id uuid);
create function public.handle_new_user() returns trigger language plpgsql as $$begin return new;end;$$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select '{"is_anonymous":false}'::jsonb $$;
create table public.organizations(id uuid primary key);
create table private.test_permissions(organization_id uuid,user_id uuid,permission text,primary key(organization_id,user_id,permission));
create function private.can_manage_own_operation_config(p_org uuid,p_module text,p_permission text) returns boolean language sql stable security definer set search_path='' as $$
 select p_module='documents' and exists(select 1 from private.test_permissions p where p.organization_id=p_org and p.user_id=auth.uid() and p.permission=p_permission)
$$;
create function private.prevent_organization_id_change() returns trigger language plpgsql as $$ begin if new.organization_id<>old.organization_id then raise exception 'immutable organization';end if;return new;end $$;
create table realtime.messages(topic text,extension text,payload jsonb,event text,is_private boolean);
alter table realtime.messages enable row level security;
grant select on realtime.messages to authenticated;
create function realtime.topic() returns text language sql stable as $$ select current_setting('test.realtime.topic',true) $$;
create function realtime.send(payload jsonb,event text,topic text,is_private boolean) returns void language sql as $$ insert into realtime.messages values(topic,'broadcast',payload,event,is_private) $$;
insert into public.organizations values('10000000-0000-0000-0000-000000000001'),('10000000-0000-0000-0000-000000000002');
insert into auth.users values('20000000-0000-0000-0000-000000000001'),('20000000-0000-0000-0000-000000000002'),('20000000-0000-0000-0000-000000000003');
insert into private.test_permissions select '10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001',p from unnest(array['documents.print','documents.view','documents.create','documents.edit']) p;
insert into private.test_permissions values('10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000002','documents.print');
