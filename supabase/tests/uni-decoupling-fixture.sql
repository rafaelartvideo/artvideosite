-- Disposable database only. Confere o acesso individual do Uni e a separação da leitura de documentos:
-- quem tinha continua tendo, quem não tinha continua sem, e nenhuma empresa nova é habilitada.
\set ON_ERROR_STOP on
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema private;
create table public.organizations(id uuid primary key,slug text,status text,settings jsonb default '{}');
create table public.system_modules(key text primary key,name text,description text,category text,sort_order integer,is_active boolean);
create table public.organization_modules(organization_id uuid references public.organizations(id),module_key text references public.system_modules(key),is_enabled boolean,settings jsonb not null default '{}',enabled_by uuid,enabled_at timestamptz,updated_at timestamptz default now(),primary key(organization_id,module_key));
create table public.organization_members(organization_id uuid,user_id uuid,role_id uuid,status text,is_owner boolean default false);
create table public.permissions(id uuid primary key default gen_random_uuid(),key text unique,label text,description text,module_name text,sort_order integer);
create table public.roles(id uuid primary key,organization_id uuid,name text,is_active boolean default true);
create table public.role_permissions(role_id uuid,permission_id uuid,primary key(role_id,permission_id));
create table public.user_permission_overrides(organization_id uuid,user_id uuid,permission_id uuid,is_allowed boolean,unique(organization_id,user_id,permission_id));
create table public.union_ai_usage(id uuid primary key default gen_random_uuid(),organization_id uuid,user_id uuid,service_order_id uuid,field_key text,action_key text,model text,status text default 'reserved',reservation_usd numeric default 0,cost_usd numeric default 0,created_at timestamptz default now());
-- Réplica do provisionamento de produção: todo módulo da permissão precisa estar ligado.
create function private.permission_belongs_to_organization(p_org uuid,p_key text) returns boolean language sql as
 $$select exists(select 1 from public.organization_modules where organization_id=p_org and is_enabled and module_key=split_part(p_key,'.',1))$$;
create function private.provision_gestor_role_permissions(p_organization_id uuid default null,p_permission_id uuid default null) returns void language sql as $$select$$;
create function private.fixture_module_grant() returns trigger language plpgsql as $$begin
 if new.is_enabled then perform private.provision_gestor_role_permissions(new.organization_id,null); end if; return new; end$$;
create trigger grant_permissions_to_gestors_on_module_activation after insert or update of is_enabled,module_key on public.organization_modules for each row execute function private.fixture_module_grant();
create function private.fixture_permission_grant() returns trigger language plpgsql as $$begin
 perform private.provision_gestor_role_permissions(null,new.id); return new; end$$;
create trigger grant_new_permissions_to_gestors after insert on public.permissions for each row execute function private.fixture_permission_grant();

-- A: tinha Union IA. B: não tinha. O cargo de A sem ai.view é um Gestor, o caso que os gatilhos ampliariam.
insert into public.organizations values ('00000000-0000-4000-8000-00000000000a','a','active','{}'),('00000000-0000-4000-8000-00000000000b','b','active','{}');
insert into public.system_modules(key,category,sort_order,is_active) values ('ai','operation',330,true),('finance','operation',100,true),('uni','operation',335,true);
insert into public.permissions(key) values ('ai.view'),('finance.payables.create'),('uni.use');
insert into public.roles(id,organization_id,name) values
 ('00000000-0000-4000-8000-000000000a01','00000000-0000-4000-8000-00000000000a','Gestor'),
 ('00000000-0000-4000-8000-000000000a02','00000000-0000-4000-8000-00000000000a','Caixa'),
 ('00000000-0000-4000-8000-000000000b01','00000000-0000-4000-8000-00000000000b','Caixa');
insert into public.organization_modules(organization_id,module_key,is_enabled,settings) values
 ('00000000-0000-4000-8000-00000000000a','ai',true,'{"monthly_budget_usd":2,"daily_request_limit":1,"per_minute_limit":5}'),
 ('00000000-0000-4000-8000-00000000000a','finance',true,'{}'),
 ('00000000-0000-4000-8000-00000000000a','uni',true,'{}'),
 ('00000000-0000-4000-8000-00000000000b','finance',true,'{}');
insert into public.role_permissions
 select r.id,p.id from (values ('00000000-0000-4000-8000-000000000a02'::uuid),('00000000-0000-4000-8000-000000000b01'::uuid)) r(id)
 cross join public.permissions p where p.key in ('ai.view','finance.payables.create');
insert into public.user_permission_overrides select '00000000-0000-4000-8000-00000000000a','00000000-0000-4000-8000-000000000099',id,false from public.permissions where key='ai.view';
insert into public.organization_members values
 ('00000000-0000-4000-8000-00000000000a','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000a02','active',false),
 ('00000000-0000-4000-8000-00000000000a','00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000a01','active',false),
 ('00000000-0000-4000-8000-00000000000b','00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000b01','active',false);

\ir ../migrations/20261228200000_uni_manual_access.sql
create temporary table before_access as select * from public.role_permissions;
\ir ../migrations/20261228200100_document_ai_module.sql

do $$
declare gestor uuid:='00000000-0000-4000-8000-000000000a01'; added integer;
begin
 if (select count(*) from public.organization_modules where module_key='document_ai')<>1 then raise exception 'wrong companies got document_ai'; end if;
 if (select settings->>'daily_request_limit' from public.organization_modules where module_key='document_ai')<>'1' then raise exception 'limits not preserved'; end if;
 select count(*) into added from (select * from public.role_permissions except select * from before_access) x;
 if added<>1 then raise exception 'unexpected new role permissions: %',added; end if;
 if not exists(select 1 from public.role_permissions rp join public.permissions p on p.id=rp.permission_id where p.key='document_ai.use' and rp.role_id='00000000-0000-4000-8000-000000000a02') then raise exception 'existing holder lost access'; end if;
 if not exists(select 1 from public.user_permission_overrides u join public.permissions p on p.id=u.permission_id where p.key='document_ai.use' and not u.is_allowed) then raise exception 'individual block not carried over'; end if;
 if (select count(*) from pg_trigger where tgname like 'grant_%' and tgenabled<>'O')<>0 then raise exception 'trigger left disabled'; end if;

 -- Ligar outro módulo continua provisionando o Gestor, menos o Uni.
 update public.organization_modules set is_enabled=true where organization_id='00000000-0000-4000-8000-00000000000a' and module_key='finance';
 if exists(select 1 from public.role_permissions rp join public.permissions p on p.id=rp.permission_id where p.key like 'uni.%') then raise exception 'uni granted automatically'; end if;
 if not exists(select 1 from public.role_permissions rp join public.permissions p on p.id=rp.permission_id where rp.role_id=gestor and p.key='finance.payables.create') then raise exception 'normal provisioning broke'; end if;
end$$;

grant usage on schema public to service_role;
grant select,insert on all tables in schema public to service_role;
set role service_role;
do $$
declare a uuid:='00000000-0000-4000-8000-00000000000a'; holder uuid:='00000000-0000-4000-8000-000000000011';
begin
 if public.union_ai_reserve_expense(a,holder) is null then raise exception 'holder cannot reserve'; end if;
 begin perform public.union_ai_reserve_expense(a,holder); raise exception 'daily limit ignored';
 exception when raise_exception then if sqlerrm not like 'Limite diário%' then raise; end if; end;
 begin perform public.union_ai_reserve_expense('00000000-0000-4000-8000-00000000000b','00000000-0000-4000-8000-000000000021'); raise exception 'company without module reserved';
 exception when insufficient_privilege then null; end;
 begin perform public.union_ai_reserve_expense(a,'00000000-0000-4000-8000-000000000021'); raise exception 'outsider reserved';
 exception when insufficient_privilege then null; end;
end$$;
reset role;
select 'Uni decoupling fixture passed' as result;
