-- Add the bounded pending-flow read to the same PostgREST request as the signed bootstrap.
-- Existing callers and the original bootstrap stay intact during rollout and rollback.
create function public.pbx_poll_bootstrap_v2(p_agent_id uuid, p_protocol_version integer)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  snapshot jsonb;
  organization uuid;
  candidates jsonb;
begin
  snapshot := public.pbx_poll_bootstrap_v1(p_agent_id, p_protocol_version);
  if snapshot is null then return null; end if;

  begin
    select a.organization_id into strict organization
    from public.pbx_agents a
    where a.id = p_agent_id and a.enabled;

    select coalesce(jsonb_agg(to_jsonb(f) order by f.updated_at), '[]'::jsonb)
    into candidates
    from (
      select id, organization_id, name, test_extension, enabled, updated_at, config
      from public.pbx_call_flows
      where organization_id = organization and provisioning_status = 'pending'
      order by updated_at
      limit 2
    ) f;
  exception when others then
    -- Keep the signed bootstrap usable. Missing candidates trigger the existing scoped lookup.
    return snapshot;
  end;

  return snapshot || jsonb_build_object('flow_candidates', candidates);
end;
$function$;

revoke all on function public.pbx_poll_bootstrap_v2(uuid, integer) from public, anon, authenticated;
grant execute on function public.pbx_poll_bootstrap_v2(uuid, integer) to service_role;
