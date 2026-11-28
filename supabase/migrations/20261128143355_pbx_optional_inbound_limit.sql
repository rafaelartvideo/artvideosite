-- An empty independent inbound limit means no Union-imposed inbound ceiling.
-- Existing agents must explicitly advertise this semantic before it can be used.
alter table private.pbx_universal_capabilities add column if not exists optional_inbound boolean not null default false;
create or replace function private.pbx_optional_inbound_ready(p_org uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from private.pbx_universal_capabilities a where a.organization_id=p_org and a.optional_inbound and private.pbx_universal_ready(a.agent_id));
$$;
create or replace function private.pbx_needs_optional_inbound(d jsonb) returns boolean
language sql immutable set search_path='' as $$
 select exists(select 1 from jsonb_array_elements(d->'connections') c
 where c->'enabled'='true' and c->'inbound_enabled'='true'
 and exists(select 1 from jsonb_array_elements(d->'capacity_pools') p
 where p->>'mode'='independent' and p->'inbound_limit'='null'::jsonb
 and (p->>'scope'='organization' or (p->>'scope'='provider' and p->>'scope_id'=c->>'provider_id')
 or (p->>'scope'='contract' and p->>'scope_id'=c->>'contract_id')
 or (p->>'scope'='connection' and p->>'scope_id'=c->>'id')
 or (p->>'scope'='trunk' and exists(select 1 from jsonb_array_elements(d->'trunks') t where t->>'id'=p->>'scope_id' and t->'enabled'='true' and t->'connection_ids' ? (c->>'id'))))));
$$;
revoke all on function private.pbx_optional_inbound_ready(uuid),private.pbx_needs_optional_inbound(jsonb) from public,anon,authenticated,service_role;

do $migration$
declare body text:=pg_get_functiondef('private.pbx_universal_capacity_ready(jsonb)'::regprocedure);
a text:=$old$((c->'inbound_enabled'='true' and p->'inbound_limit'='null') or (c->'outbound_enabled'='true' and p->'outbound_limit'='null'))$old$;
b text:=$old$ or (p->'inbound_limit'='null' and exists(select 1 from jsonb_array_elements(d->'connections') ac where t->'connection_ids' ? (ac->>'id') and ac->'enabled'='true' and ac->'inbound_enabled'='true'))$old$;
begin
 body:=replace(body,chr(13),'');
 if strpos(body,a)=0 or strpos(body,b)=0 then raise exception 'Unexpected capacity validator';end if;
 execute replace(replace(body,a,$new$(c->'outbound_enabled'='true' and p->'outbound_limit'='null')$new$),b,'');
end
$migration$;

do $migration$
declare body text:=pg_get_functiondef('private.pbx_admit_universal_telephony_poll(uuid,bigint,jsonb)'::regprocedure);
begin
 if strpos(body,'return allow;')=0 then raise exception 'Unexpected capability admission';end if;
 execute replace(body,'return allow;',$new$update private.pbx_universal_capabilities set optional_inbound=allow and p_features ? 'universal_optional_inbound_v1' where agent_id=a.id;
 return allow;$new$);
end
$migration$;

do $migration$
declare body text:=pg_get_functiondef('private.pbx_universal_can_activate(uuid,jsonb)'::regprocedure);
anchor text:='or not private.pbx_universal_capacity_ready(d)';
begin
 if strpos(body,anchor)=0 then raise exception 'Unexpected activation gate';end if;
 execute replace(body,anchor,anchor||' or (private.pbx_needs_optional_inbound(d) and not private.pbx_optional_inbound_ready(p_org))');
end
$migration$;

do $migration$
declare body text:=pg_get_functiondef('private.pbx_save_operational_capacity(uuid,bigint,jsonb)'::regprocedure);
anchor text:='perform private.pbx_validate_universal(p_org,d);';
begin
 if strpos(body,anchor)=0 then raise exception 'Unexpected capacity save';end if;
 execute replace(body,anchor,anchor||$new$
 if private.pbx_needs_optional_inbound(d) and not private.pbx_optional_inbound_ready(p_org) then
  raise exception 'Update PBX agent before changing active capacity' using errcode='23514';
 end if;$new$);
end
$migration$;

do $migration$
declare body text:=pg_get_functiondef('private.pbx_list_universal_telephony(uuid)'::regprocedure);
anchor text:=$old$'hot_capacity_ready',private.pbx_hot_capacity_ready(p_organization_id)$old$;
begin
 if strpos(body,anchor)=0 then raise exception 'Unexpected universal list';end if;
 execute replace(body,anchor,anchor||$new$,'optional_inbound_ready',private.pbx_optional_inbound_ready(p_organization_id)$new$);
end
$migration$;

do $migration$
declare body text:=pg_get_functiondef('private.pbx_poll_universal_telephony(uuid,bigint,text)'::regprocedure);
anchor text:='perform private.pbx_validate_universal(cfg.organization_id,cfg.document);';
begin
 if strpos(body,anchor)=0 then raise exception 'Unexpected universal poll';end if;
 execute replace(body,anchor,anchor||$new$
 if cfg.document->'routing_enabled'='true' and private.pbx_needs_optional_inbound(cfg.document) and not cap.optional_inbound then return null; end if;$new$);
end
$migration$;
