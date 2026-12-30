-- Minimal workstation schema needed by the integration; the real migration owns it.
alter table public.organizations add column status text not null default 'active';
create role workstation_device nologin noinherit;
grant usage on schema public to workstation_device;
create table public.workstations(
 id uuid primary key, organization_id uuid not null references public.organizations(id),
 name text not null, status text not null default 'active', device_user_id uuid not null unique references auth.users(id)
);
create table public.workstation_agents(
 workstation_id uuid not null references public.workstations(id),agent_key text not null,enabled boolean not null default true,
 primary key(workstation_id,agent_key)
);
insert into auth.users(id) values ('20000000-0000-0000-0000-000000000081'),('20000000-0000-0000-0000-000000000082');
insert into public.workstations values
 ('50000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','Recepção','active','20000000-0000-0000-0000-000000000081'),
 ('50000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002','Outra empresa','active','20000000-0000-0000-0000-000000000082');
insert into public.workstation_agents select id,'print',true from public.workstations;
