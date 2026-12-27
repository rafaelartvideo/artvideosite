-- Run on a disposable PostgreSQL 17 database without the application schema.
\set ON_ERROR_STOP on
begin;
create role anon;
create role authenticated;
create role service_role;
create table public.pbx_agents(id uuid primary key, organization_id uuid not null, enabled boolean not null);
create table public.pbx_call_flows(
  id integer primary key, organization_id uuid not null, name text, test_extension integer,
  enabled boolean, updated_at timestamptz, config jsonb, provisioning_status text
);
grant select on public.pbx_agents, public.pbx_call_flows to service_role;
create function public.pbx_poll_bootstrap_v1(p_agent_id uuid, p_protocol_version integer)
returns jsonb language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.pbx_agents where id = p_agent_id and enabled)
  then raise insufficient_privilege; end if;
  return jsonb_build_object('jobs','[]'::jsonb,'protocol',p_protocol_version);
end;
$$;
\ir ../../supabase/migrations-archive/20261208212505_pbx_bootstrap_pending_flows.sql

insert into public.pbx_agents values
 ('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001',true),
 ('00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000002',true),
 ('00000000-0000-4000-8000-000000000013','00000000-0000-4000-8000-000000000001',false);
insert into public.pbx_call_flows(id,organization_id,updated_at,provisioning_status) values
 (1,'00000000-0000-4000-8000-000000000001','2026-12-07','applied'),
 (2,'00000000-0000-4000-8000-000000000001','2026-12-08','pending'),
 (3,'00000000-0000-4000-8000-000000000001','2026-12-09','pending'),
 (4,'00000000-0000-4000-8000-000000000001','2026-12-10','pending'),
 (5,'00000000-0000-4000-8000-000000000002','2026-12-06','applied');
do $$
begin
  if has_function_privilege('anon','public.pbx_poll_bootstrap_v2(uuid,integer)','execute')
     or has_function_privilege('authenticated','public.pbx_poll_bootstrap_v2(uuid,integer)','execute')
  then raise exception 'bootstrap scope expanded'; end if;
end;
$$;

set local role service_role;
do $$
declare result jsonb;
begin
  result := public.pbx_poll_bootstrap_v2('00000000-0000-4000-8000-000000000011',3);
  if result -> 'protocol' is distinct from '3'::jsonb
     or jsonb_path_query_array(result, '$.flow_candidates[*].id') is distinct from '[2,3]'::jsonb
  then raise exception 'pending flows changed the bootstrap contract'; end if;

  result := public.pbx_poll_bootstrap_v2('00000000-0000-4000-8000-000000000012',2);
  if result -> 'flow_candidates' is distinct from '[]'::jsonb
  then raise exception 'expected an authoritative empty result for another company'; end if;

  begin
    perform public.pbx_poll_bootstrap_v2('00000000-0000-4000-8000-000000000013',2);
    raise exception 'disabled agent was accepted';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;
revoke select on public.pbx_call_flows from service_role;
set local role service_role;
do $$
declare result jsonb;
begin
  result := public.pbx_poll_bootstrap_v2('00000000-0000-4000-8000-000000000011',3);
  if result ? 'flow_candidates' or result -> 'protocol' is distinct from '3'::jsonb
  then raise exception 'failed flow lookup should preserve the original bootstrap'; end if;
end;
$$;
rollback;
