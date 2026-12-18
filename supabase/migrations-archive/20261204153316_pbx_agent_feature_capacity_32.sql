CREATE OR REPLACE FUNCTION private.pbx_admit_universal_telephony_poll(p_agent_id uuid, p_sequence bigint, p_features jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.pbx_agents%rowtype; allow boolean;
begin
 select * into a from public.pbx_agents where id=p_agent_id for update;
 if not found or not private.pbx_agent_runtime_ready(a.id) or a.last_sequence is distinct from p_sequence or p_sequence is null or p_sequence<=0
 or a.capability_seen_at is null or a.capability_seen_at<now()-interval '5 seconds'
 or not ((private.is_platform_organization(a.organization_id) and a.protocol_version=2 and a.profile_id is null and a.profile_context is null)
 or (not private.is_platform_organization(a.organization_id) and a.protocol_version=3 and a.profile_id=a.organization_id and a.profile_context='uwi-'||replace(a.organization_id::text,'-','')))
 or exists(select 1 from private.pbx_universal_capabilities where agent_id=a.id and poll_sequence>=p_sequence) then return false; end if;
 allow=coalesce(jsonb_typeof(p_features)='array' and jsonb_array_length(p_features)<=32 and p_features ? 'universal_telephony_v1',false);
 insert into private.pbx_universal_capabilities(agent_id,organization_id,poll_sequence,seen_at,enabled) values(a.id,a.organization_id,p_sequence,now(),allow)
 -- Retain the previous delivery proof until its original expiry, so a report
 -- embedded in the next admitted poll cannot refresh its own delivery lease.
 on conflict(agent_id) do update set poll_sequence=excluded.poll_sequence,seen_at=excluded.seen_at,enabled=excluded.enabled;
 update private.pbx_universal_capabilities set hot_groups=allow and p_features ? 'universal_hot_groups_v1' where agent_id=a.id;
 update private.pbx_universal_capabilities set hot_capacity=allow and p_features ? 'universal_hot_capacity_v1' where agent_id=a.id;
 update private.pbx_universal_capabilities set optional_inbound=allow and p_features ? 'universal_optional_inbound_v1' where agent_id=a.id;
 update private.pbx_universal_capabilities set hot_inbound=allow and p_features ? 'universal_hot_inbound_v1' where agent_id=a.id;
 return allow;
end;$function$;
