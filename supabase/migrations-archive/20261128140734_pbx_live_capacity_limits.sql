-- Capacity edits preserve every pool identity and every native SIP object.
alter table private.pbx_universal_capabilities add column if not exists hot_capacity boolean not null default false;

create or replace function private.pbx_hot_capacity_ready(p_org uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from private.pbx_universal_configs c join private.pbx_universal_capabilities a on a.agent_id=c.agent_id
 where c.organization_id=p_org and a.organization_id=p_org and a.hot_capacity and private.pbx_universal_ready(a.agent_id)
 and c.observed_at between now()-interval '90 seconds' and now()+interval '5 seconds'
 and c.observed->'ready'='true'::jsonb and c.observed->'legacy_coverage'='true'::jsonb);
$$;

create or replace function private.pbx_capacity_operational_shape(pools jsonb) returns jsonb
language sql immutable set search_path='' as $$
 select coalesce(jsonb_agg(p-'mode'-'shared_limit'-'inbound_limit'-'outbound_limit'-'confidence' order by p->>'id'),'[]'::jsonb)
 from jsonb_array_elements(pools) p;
$$;

create or replace function private.pbx_save_operational_capacity(p_org uuid,p_revision bigint,p_pools jsonb) returns bigint
language plpgsql security definer set search_path='' as $$
declare c private.pbx_universal_configs%rowtype; d jsonb;
begin
 if not private.pbx_has_permission(p_org,'pbx.manage') then raise exception 'Permission denied' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_org::text,786251));
 select * into c from private.pbx_universal_configs where organization_id=p_org for update;
 if not found or c.revision is distinct from p_revision or c.status<>'applied' or c.applied_revision is distinct from c.revision then
  raise exception 'Configuration changed; refresh before saving' using errcode='40001';
 end if;
 if c.document->'routing_enabled' is distinct from 'true'::jsonb or not private.pbx_hot_capacity_ready(p_org) then
  raise exception 'Update PBX agent before changing active capacity' using errcode='23514';
 end if;
 if jsonb_typeof(p_pools) is distinct from 'array' or octet_length(p_pools::text)>524288 then
  raise exception 'Invalid capacity configuration' using errcode='23514';
 end if;
 if private.pbx_capacity_operational_shape(p_pools) is distinct from private.pbx_capacity_operational_shape(c.document->'capacity_pools') then
  raise exception 'Only existing capacity limits may change' using errcode='23514';
 end if;
 d:=jsonb_set(c.document,'{capacity_pools}',p_pools);
 perform private.pbx_validate_universal(p_org,d);
 if not private.pbx_universal_capacity_ready(d) then raise exception 'Invalid capacity configuration' using errcode='23514';end if;
 if d=c.document then return c.revision; end if;
 update private.pbx_universal_configs set document=d,revision=revision+1,status='pending',last_error=null,updated_at=now()
 where organization_id=p_org returning revision into c.revision;
 insert into private.pbx_universal_audit(organization_id,revision,actor_id,action) values(p_org,c.revision,auth.uid(),'save');
 return c.revision;
end;$$;

create or replace function public.pbx_save_operational_capacity(p_org uuid,p_revision bigint,p_pools jsonb) returns bigint
language sql security invoker set search_path='' as $$select private.pbx_save_operational_capacity(p_org,p_revision,p_pools);$$;
revoke all on function private.pbx_hot_capacity_ready(uuid),private.pbx_capacity_operational_shape(jsonb),private.pbx_save_operational_capacity(uuid,bigint,jsonb),public.pbx_save_operational_capacity(uuid,bigint,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.pbx_save_operational_capacity(uuid,bigint,jsonb),public.pbx_save_operational_capacity(uuid,bigint,jsonb) to authenticated;

do $migration$
declare body text:=pg_get_functiondef('private.pbx_admit_universal_telephony_poll(uuid,bigint,jsonb)'::regprocedure);
anchor text:=$old$return allow;$old$;
begin
 if strpos(body,anchor)=0 then raise exception 'Unexpected agent capability function';end if;
 execute replace(body,anchor,$new$update private.pbx_universal_capabilities set hot_capacity=allow and p_features ? 'universal_hot_capacity_v1' where agent_id=a.id;
 return allow;$new$);
end
$migration$;

do $migration$
declare body text:=pg_get_functiondef('private.pbx_list_universal_telephony(uuid)'::regprocedure);
anchor text:=$old$'can_activate',private.pbx_universal_can_activate(p_organization_id,c.document)$old$;
begin
 if strpos(body,anchor)=0 then raise exception 'Unexpected universal list function';end if;
 execute replace(body,anchor,anchor||$new$,'hot_capacity_ready',private.pbx_hot_capacity_ready(p_organization_id)$new$);
end
$migration$;

do $migration$
declare body text:=pg_get_functiondef('private.pbx_can_dial_external(uuid,text)'::regprocedure);
anchor text:=$old$old_group->'extension_ids' ? e.id::text)))$old$;
begin
 if strpos(body,anchor)=0 then raise exception 'Unexpected dialer authorization function';end if;
 execute replace(body,anchor,$new$old_group->'extension_ids' ? e.id::text))
    or (cfg.status='pending' and cfg.applied_revision<cfg.revision and private.pbx_hot_capacity_ready(cfg.organization_id)
     and cfg.applied_document->'routing_enabled'='true'::jsonb
     and (cfg.document-'capacity_pools')=(cfg.applied_document-'capacity_pools')
     and private.pbx_capacity_operational_shape(cfg.document->'capacity_pools')=private.pbx_capacity_operational_shape(cfg.applied_document->'capacity_pools')))$new$);
end
$migration$;
