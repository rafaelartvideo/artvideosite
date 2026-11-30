-- Universal SIP accounts: exact names in the agent's applied document.
create or replace function private.pbx_universal_history_accounts(p_agent uuid)
returns table(endpoint text,connection_id uuid)
language sql stable security definer set search_path='' as $$
 select 'uwu-'||replace(c.organization_id::text,'-','')||'-'||replace(x->>'id','-','')||'-ep',(x->>'id')::uuid
 from private.pbx_universal_configs c join public.pbx_agents a on a.id=c.agent_id and a.organization_id=c.organization_id
 cross join lateral jsonb_array_elements(c.applied_document->'connections') x
 where c.agent_id=p_agent and c.applied_revision>0 and a.enabled and private.pbx_agent_runtime_ready(a.id)
 and x->>'id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
$$;
revoke all on function private.pbx_universal_history_accounts(uuid) from public,anon,authenticated,service_role;
alter table public.pbx_call_logs add column universal_connection_id uuid;
alter table public.pbx_call_logs add constraint pbx_call_logs_universal_leg_check check (
 universal_connection_id is null or (trunk_id is null and managed_trunk_id is null and
 ((direction='outbound' and source_extension_id is not null and destination_extension_id is null) or (direction='inbound' and source_extension_id is null))));
alter table public.pbx_call_logs drop constraint pbx_call_logs_check4;
alter table public.pbx_call_logs add constraint pbx_call_logs_has_owned_leg check (
 source_extension_id is not null or destination_extension_id is not null or trunk_id is not null or universal_connection_id is not null);
do $migration$
declare body text:=pg_get_functiondef('public.pbx_poll_bootstrap_v1(uuid,integer)'::regprocedure);
anchor text:=$old$ IF jsonb_array_length(v_endpoints)>1200 THEN v_endpoints='[]'::jsonb; END IF;$old$;
begin
 if strpos(body,anchor)=0 then raise exception 'Unexpected history bootstrap';end if;
 execute replace(body,anchor,$new$ SELECT coalesce(jsonb_agg(distinct endpoint),'[]'::jsonb) into v_endpoints
 FROM (select jsonb_array_elements_text(v_endpoints) endpoint union all select h.endpoint from private.pbx_universal_history_accounts(p_agent_id) h) x;
 IF jsonb_array_length(v_endpoints)>1200 THEN v_endpoints='[]'::jsonb; END IF;$new$);
end $migration$;
do $migration$
declare body text:=pg_get_functiondef('private.pbx_ingest_call_records(uuid,jsonb)'::regprocedure);
anchor text;
anchors text[]:=array['ext_ids uuid[];','managed_ids=array[null::uuid,null::uuid];','if (ext_id is null and trunk is null and managed is null)','and (trunk is not null or (managed is null and (endpoint','ext_ids[side]=ext_id; trunk_ids[side]=trunk; managed_ids[side]=managed;','if coalesce(ext_ids[1],ext_ids[2],trunk_ids[1],trunk_ids[2],managed_ids[2]) is null','trunk_id,managed_trunk_id,direction,disposition,duration_seconds,billable_seconds)','managed_ids[2],'];
begin
 foreach anchor in array anchors loop
  if strpos(body,anchor)=0 then raise exception 'Unexpected history ingestion anchor: %',anchor;end if;
 end loop;
 body:=replace(body,'ext_ids uuid[];','ext_ids uuid[]; universal_ids uuid[]; universal_id uuid; v_history_endpoint text;');
 body:=replace(body,'managed_ids=array[null::uuid,null::uuid];','managed_ids=array[null::uuid,null::uuid]; universal_ids=array[null::uuid,null::uuid];');
 body:=replace(body,'if (ext_id is null and trunk is null and managed is null)',$new$
     v_history_endpoint:=endpoint;
     select h.connection_id into universal_id from private.pbx_universal_history_accounts(p_agent_id) h where h.endpoint=v_history_endpoint;
     if universal_id is not null and (ext_id is not null or trunk is not null or managed is not null) then
       raise exception 'Endpoint universal ambiguo' using errcode='23514';
     end if;
     if (ext_id is null and trunk is null and managed is null and universal_id is null)$new$);
 body:=replace(body,'and (trunk is not null or (managed is null and (endpoint','and (trunk is not null or (managed is null and universal_id is null and (endpoint');
 body:=replace(body,'ext_ids[side]=ext_id; trunk_ids[side]=trunk; managed_ids[side]=managed;','ext_ids[side]=ext_id; trunk_ids[side]=trunk; managed_ids[side]=managed; universal_ids[side]=universal_id;');
 body:=replace(body,'if coalesce(ext_ids[1],ext_ids[2],trunk_ids[1],trunk_ids[2],managed_ids[2]) is null',$new$
   if universal_ids[1] is not null or universal_ids[2] is not null then
     if coalesce(trunk_ids[1],trunk_ids[2],managed_ids[1],managed_ids[2]) is not null
        or (universal_ids[1] is not null and universal_ids[2] is not null)
        or (universal_ids[2] is not null and ext_ids[1] is null) then
       raise exception 'Pernas universais invalidas' using errcode='23514';
     end if;
     kind=case when universal_ids[1] is not null then 'inbound' else 'outbound' end;
   end if;
   if coalesce(ext_ids[1],ext_ids[2],trunk_ids[1],trunk_ids[2],managed_ids[2],universal_ids[1],universal_ids[2]) is null$new$);
 body:=replace(body,'trunk_id,managed_trunk_id,direction,disposition,duration_seconds,billable_seconds)','trunk_id,managed_trunk_id,universal_connection_id,direction,disposition,duration_seconds,billable_seconds)');
 body:=replace(body,'managed_ids[2],
     kind,','managed_ids[2],coalesce(universal_ids[1],universal_ids[2]),
     kind,');
 if strpos(body,'managed_ids[2],coalesce(universal_ids[1],universal_ids[2])')=0 then raise exception 'Unexpected history values';end if;
 execute body;
end $migration$;