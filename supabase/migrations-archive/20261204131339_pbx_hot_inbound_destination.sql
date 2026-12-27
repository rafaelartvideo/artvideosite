
-- Hot inbound routing: no change to connections, credentials or channel limits.
alter table private.pbx_universal_capabilities add column if not exists hot_inbound boolean not null default false;
create or replace function private.pbx_hot_inbound_ready(p_org uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from private.pbx_universal_configs c join private.pbx_universal_capabilities a on a.agent_id=c.agent_id
 where c.organization_id=p_org and a.organization_id=p_org and a.hot_inbound and private.pbx_universal_ready(a.agent_id)
 and c.observed_at between now()-interval '90 seconds' and now()+interval '5 seconds'
 and c.observed->'ready'='true'::jsonb and c.observed->'legacy_coverage'='true'::jsonb);
$$;
create or replace function private.pbx_inbound_operational_shape(dids jsonb) returns jsonb
language sql immutable set search_path='' as $$
 select coalesce(jsonb_agg(d-'destination_kind'-'destination_id' order by d->>'id'),'[]'::jsonb)
 from jsonb_array_elements(dids) d;
$$;
create or replace function private.pbx_save_inbound_destination(p_org uuid,p_revision bigint,p_number text,p_kind text,p_target uuid) returns bigint
language plpgsql security definer set search_path='' as $$
declare c private.pbx_universal_configs%rowtype; d jsonb; entries jsonb; q jsonb;
begin
 if not private.pbx_has_permission(p_org,'pbx.manage') then raise exception 'Permission denied' using errcode='42501'; end if;
 if p_number is null or p_number !~ '^\+?[0-9]{3,15}$' or p_kind is null or p_kind not in ('flow','queue','extension') or p_target is null then
  raise exception 'Invalid inbound destination' using errcode='23514';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_org::text,786251));
 select * into c from private.pbx_universal_configs where organization_id=p_org for update;
 if not found or c.revision is distinct from p_revision or c.status<>'applied' or c.applied_revision is distinct from c.revision then
  raise exception 'Configuration changed; refresh before saving' using errcode='40001';end if;
 if c.document->'routing_enabled' is distinct from 'true'::jsonb or not private.pbx_hot_inbound_ready(p_org) then
  raise exception 'Update PBX agent before changing active inbound destinations' using errcode='23514';end if;
 if p_kind='flow' then
  if not exists(select 1 from public.pbx_call_flows f where f.organization_id=p_org and f.id=p_target and f.enabled and f.provisioning_status='applied') then
   raise exception 'Flow must be enabled and applied' using errcode='23514';end if;
 elsif not private.pbx_flow_target_valid(p_org,jsonb_build_object('kind',p_kind,'id',p_target),true) then
  raise exception 'Invalid inbound destination' using errcode='23514';end if;
 if not exists(select 1 from jsonb_array_elements(c.document->'dids') x join jsonb_array_elements(c.document->'connections') con on con->>'id'=x->>'connection_id' where x->>'number'=p_number and x->'enabled'='true' and con->'enabled'='true' and con->'inbound_enabled'='true') then
  raise exception 'Unknown inbound number' using errcode='23514';end if;
 select jsonb_agg(case when x->>'number'=p_number and x->'enabled'='true' then x||jsonb_build_object('destination_kind',p_kind,'destination_id',p_target) else x end order by ord)
 into entries from jsonb_array_elements(c.document->'dids') with ordinality t(x,ord);
 d:=jsonb_set(c.document,'{dids}',entries);
 perform private.pbx_validate_universal(p_org,d);
 if d=c.document then return c.revision;end if;
 update private.pbx_universal_configs set document=d,revision=revision+1,status='pending',last_error=null,updated_at=now()
 where organization_id=p_org returning revision into c.revision;
 insert into private.pbx_universal_audit(organization_id,revision,actor_id,action) values(p_org,c.revision,auth.uid(),'save');
 return c.revision;
end;$$;
create or replace function public.pbx_save_inbound_destination(p_org uuid,p_revision bigint,p_number text,p_kind text,p_target uuid) returns bigint
language sql security invoker set search_path='' as $$select private.pbx_save_inbound_destination(p_org,p_revision,p_number,p_kind,p_target);$$;
revoke all on function private.pbx_hot_inbound_ready(uuid),private.pbx_inbound_operational_shape(jsonb),private.pbx_save_inbound_destination(uuid,bigint,text,text,uuid),public.pbx_save_inbound_destination(uuid,bigint,text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function private.pbx_save_inbound_destination(uuid,bigint,text,text,uuid),public.pbx_save_inbound_destination(uuid,bigint,text,text,uuid) to authenticated;

do $migration$
declare body text:=pg_get_functiondef('private.pbx_admit_universal_telephony_poll(uuid,bigint,jsonb)'::regprocedure);
begin
 if strpos(body,'return allow;')=0 then raise exception 'Unexpected agent capability function';end if;
 execute replace(body,'return allow;', $new$update private.pbx_universal_capabilities set hot_inbound=allow and p_features ? 'universal_hot_inbound_v1' where agent_id=a.id;
 return allow;$new$);
end $migration$;
do $migration$
declare body text:=pg_get_functiondef('private.pbx_list_universal_telephony(uuid)'::regprocedure);
anchor text:=$old$'hot_capacity_ready',private.pbx_hot_capacity_ready(p_organization_id)$old$;
begin
 if strpos(body,anchor)=0 then raise exception 'Unexpected universal list function';end if;
 execute replace(body,anchor,anchor||$new$,'hot_inbound_ready',private.pbx_hot_inbound_ready(p_organization_id)$new$);
end $migration$;
-- While the new destination awaits confirmation, keep the previous destination protected.
do $migration$
declare body text:=pg_get_functiondef('private.pbx_universal_protect_target()'::regprocedure);
anchor text:=$old$or exists(select 1 from jsonb_array_elements(c.document->'dids') d where d->>'destination_kind'=kind and d->>'destination_id'=old.id::text))) then$old$;
begin
 if strpos(body,anchor)=0 then raise exception 'Unexpected target guard';end if;
 execute replace(body,anchor,$new$or exists(select 1 from jsonb_array_elements(c.document->'dids') d where d->>'destination_kind'=kind and d->>'destination_id'=old.id::text)
   or (c.applied_revision is distinct from c.revision and exists(select 1 from jsonb_array_elements(coalesce(c.applied_document->'dids','[]'::jsonb)) d where d->>'destination_kind'=kind and d->>'destination_id'=old.id::text)))) then$new$);
end $migration$;
-- Outbound permission is unchanged by a destination-only revision.
do $migration$
declare body text:=pg_get_functiondef('private.pbx_can_dial_external(uuid,text)'::regprocedure);
anchor text:=$old$private.pbx_capacity_operational_shape(cfg.applied_document->'capacity_pools')))$old$;
begin
 if strpos(body,anchor)=0 then raise exception 'Unexpected dialer authorization';end if;
 execute replace(body,anchor,$new$private.pbx_capacity_operational_shape(cfg.applied_document->'capacity_pools'))
    or (cfg.status='pending' and cfg.applied_revision<cfg.revision and private.pbx_hot_inbound_ready(cfg.organization_id)
     and cfg.applied_document->'routing_enabled'='true'::jsonb
     and (cfg.document-'dids')=(cfg.applied_document-'dids')
     and private.pbx_inbound_operational_shape(cfg.document->'dids')=private.pbx_inbound_operational_shape(cfg.applied_document->'dids')))$new$);
end $migration$;
