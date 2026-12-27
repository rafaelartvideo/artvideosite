-- Queue timeout policy. Existing rows are not activated or re-provisioned implicitly.
begin;
-- Capability is reported only by an authenticated signed poll, not the browser.
alter table public.pbx_agents add column queue_timeout_ready_at timestamptz;
create function private.pbx_queue_timeout_ready(p_org uuid) returns boolean language sql stable security definer set search_path='' as $$
 select private.pbx_has_permission(p_org,'pbx.manage') and exists(select 1 from public.pbx_agents a where a.organization_id=p_org and a.enabled and a.queue_timeout_ready_at>now()-interval '180 seconds');
$$;
create function public.pbx_queue_timeout_ready(p_org uuid) returns boolean language sql stable security invoker set search_path='' as $$ select private.pbx_queue_timeout_ready(p_org); $$;
revoke all on function private.pbx_queue_timeout_ready(uuid),public.pbx_queue_timeout_ready(uuid) from public,anon,authenticated;
grant execute on function private.pbx_queue_timeout_ready(uuid),public.pbx_queue_timeout_ready(uuid) to authenticated;
alter table public.pbx_queue_reception add column timeout_action text,
 add column timeout_target_id uuid,
 add constraint pbx_queue_timeout_policy check (
  (timeout_action is null and timeout_target_id is null) or
  (timeout_action is not null and ((timeout_action in ('hangup') and timeout_target_id is null) or
  (timeout_action in ('queue','extension') and timeout_target_id is not null))));
create function private.pbx_save_queue_reception_v2(p_org uuid,p_queue uuid,p_enabled boolean,p_voice text,
 p_welcome uuid,p_interval integer,p_timeout_action text,p_timeout_target uuid,p_periodic boolean,p_sequence text[])
returns void language plpgsql security definer set search_path='' as $$
begin
 if not private.pbx_has_permission(p_org,'pbx.manage') then raise exception 'Sem permissao PABX.' using errcode='42501';end if;
 if p_timeout_action is null or p_timeout_action not in ('hangup','queue','extension')
  or ((p_timeout_action in ('queue','extension')) is distinct from (p_timeout_target is not null))
  or (p_enabled is false and p_timeout_action<>'hangup') then
  raise exception 'Destino apos espera invalido.' using errcode='23514';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pbx-routing:'||p_org::text,0));
 if p_enabled and not private.pbx_queue_timeout_ready(p_org) then raise exception 'Atualize o agente da central antes de configurar o destino apos espera.' using errcode='23514';end if;
 if p_timeout_action='queue' then
  if p_timeout_target=p_queue or not exists(select 1 from public.pbx_queues
   where id=p_timeout_target and organization_id=p_org and enabled and provisioning_status='applied') then
   raise exception 'Selecione outra fila ativa desta empresa.' using errcode='23514';
  end if;
  if exists(with recursive reachable(id) as (
    select p_timeout_target union
    select r.timeout_target_id from public.pbx_queue_reception r join reachable d on r.queue_id=d.id
    where r.organization_id=p_org and r.enabled and r.timeout_action='queue'
   ) select 1 from reachable where id=p_queue) then
   raise exception 'O encaminhamento criaria um ciclo entre filas.' using errcode='23514';
  end if;
 elsif p_timeout_action='extension' then
  if not exists(select 1 from public.pbx_extensions where id=p_timeout_target and organization_id=p_org
    and desired_enabled and is_managed and provisioning_status='applied') then
   raise exception 'Selecione um ramal provisionado desta empresa.' using errcode='23514';
  end if;
 end if;
 perform private.pbx_save_queue_periodic_reception(p_org,p_queue,p_enabled,p_voice,p_welcome,p_interval,p_periodic,p_sequence);
 update public.pbx_queue_reception set timeout_action=case when p_enabled then p_timeout_action else null end,timeout_target_id=case when p_enabled then p_timeout_target else null end
 where organization_id=p_org and queue_id=p_queue;
end;
$$;
create function public.pbx_save_queue_reception_v2(p_org uuid,p_queue uuid,p_enabled boolean,p_voice text,
 p_welcome uuid,p_interval integer,p_timeout_action text,p_timeout_target uuid,p_periodic boolean,p_sequence text[])
returns void language sql security invoker set search_path='' as $$
 select private.pbx_save_queue_reception_v2(p_org,p_queue,p_enabled,p_voice,p_welcome,p_interval,p_timeout_action,p_timeout_target,p_periodic,p_sequence);
$$;
revoke all on function private.pbx_save_queue_reception_v2(uuid,uuid,boolean,text,uuid,integer,text,uuid,boolean,text[]) from public,anon,authenticated;
revoke all on function public.pbx_save_queue_reception_v2(uuid,uuid,boolean,text,uuid,integer,text,uuid,boolean,text[]) from public,anon,authenticated;
grant execute on function private.pbx_save_queue_reception_v2(uuid,uuid,boolean,text,uuid,integer,text,uuid,boolean,text[]) to authenticated;
grant execute on function public.pbx_save_queue_reception_v2(uuid,uuid,boolean,text,uuid,integer,text,uuid,boolean,text[]) to authenticated;
commit;
