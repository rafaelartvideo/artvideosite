-- Restore the signed flow outcome action lost when SIP trunk admission was added.
-- Preserve signature/replay verification, tenant scope and runtime readiness.
CREATE OR REPLACE FUNCTION private.pbx_admit_agent_request(p_agent_id uuid, p_sequence bigint, p_action text, p_protocol_version integer, p_profile_id text, p_profile_context text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.pbx_agents%rowtype; platform boolean; valid boolean;
begin
 select * into a from public.pbx_agents where id=p_agent_id for update;
 if not found or not a.enabled or p_sequence is null or p_sequence<=0 or a.last_sequence is distinct from p_sequence then
  return jsonb_build_object('allowed',false);
 end if;
 platform=private.is_platform_organization(a.organization_id);
 if p_action='poll' then
  valid=private.pbx_org_enabled(a.organization_id) and (
   (platform and p_protocol_version=2 and p_profile_id is null and p_profile_context is null)
   or (not platform and p_protocol_version=3 and p_profile_id=a.organization_id::text
    and p_profile_context='uwi-'||replace(a.organization_id::text,'-','')));
  update public.pbx_agents set
   protocol_version=case when p_protocol_version in (1,2,3) then p_protocol_version else 1 end,
   profile_id=case when coalesce(valid,false) and not platform then a.organization_id else null end,
   profile_context=case when coalesce(valid,false) and not platform then p_profile_context else null end,
   capability_seen_at=case when coalesce(valid,false) then now() else null end
  where id=a.id;
  return jsonb_build_object('allowed',coalesce(valid,false),'is_platform',platform);
 end if;
 if (p_protocol_version is not null and p_protocol_version<>a.protocol_version)
  or (p_profile_id is not null and p_profile_id is distinct from a.profile_id::text)
  or (p_profile_context is not null and p_profile_context is distinct from a.profile_context) then
  return jsonb_build_object('allowed',false,'is_platform',platform);
 end if;
 return jsonb_build_object('allowed',p_action in ('report','report_login','report_queue','report_calls','report_availability','report_sip_trunks','report_flow')
  and private.pbx_agent_runtime_ready(a.id),'is_platform',platform);
end;
$function$;
