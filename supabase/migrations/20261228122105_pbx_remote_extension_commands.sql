-- One-shot administrative connection commands; no SIP credentials are stored here.
create table public.pbx_remote_extension_commands (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  queue_id uuid not null,
  extension_id uuid not null,
  target_user_id uuid not null,
  requested_by uuid not null,
  action text not null check(action in ('connect','disconnect')),
  status text not null default 'pending' check(status in ('pending','claimed','completed','failed')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now()+interval '30 seconds',
  claimed_at timestamptz,
  completed_at timestamptz,
  claim_token uuid,
  result text check(result in ('connected','disconnected','busy','failed','unsupported'))
);
create index pbx_remote_commands_target_idx on public.pbx_remote_extension_commands(target_user_id,organization_id,created_at desc);
create index pbx_remote_commands_extension_idx on public.pbx_remote_extension_commands(organization_id,extension_id,created_at desc);
alter table public.pbx_remote_extension_commands enable row level security;
revoke all on public.pbx_remote_extension_commands from public,anon,authenticated;
grant select on public.pbx_remote_extension_commands to authenticated;

create function private.pbx_remote_command_target(p_org uuid,p_queue uuid,p_extension uuid,p_user uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select p_user is not null and private.pbx_org_enabled(p_org) and exists(
  select 1 from public.pbx_extensions x
  join public.employees e on e.id=x.employee_id and e.organization_id=x.organization_id
  join public.pbx_queue_members m on m.extension_id=x.id
  join public.pbx_queues q on q.id=m.queue_id and q.organization_id=x.organization_id
  where x.id=p_extension and x.organization_id=p_org and q.id=p_queue
  and q.enabled and q.provisioning_status='applied' and x.is_managed and x.desired_enabled
  and x.provisioning_status='applied' and e.is_active and e.profile_id=p_user);
$$;
revoke all on function private.pbx_remote_command_target(uuid,uuid,uuid,uuid) from public,anon,authenticated;
-- Policy facade uses the current authenticated identity, not a caller-supplied target.
create function private.pbx_remote_command_is_mine(p_org uuid,p_queue uuid,p_extension uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and private.pbx_has_permission(p_org,'pbx.view')
 and private.pbx_remote_command_target(p_org,p_queue,p_extension,auth.uid());
$$;
revoke all on function private.pbx_remote_command_is_mine(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.pbx_remote_command_is_mine(uuid,uuid,uuid) to authenticated;
create policy pbx_remote_commands_read on public.pbx_remote_extension_commands
 for select to authenticated using (
  auth.uid() is not null and (
   private.pbx_has_permission(organization_id,'pbx.manage')
   or (target_user_id=auth.uid() and private.pbx_remote_command_is_mine(organization_id,queue_id,extension_id))
  )
 );
alter publication supabase_realtime add table public.pbx_remote_extension_commands;

create function private.pbx_request_remote_extension_command(p_org uuid,p_queue uuid,p_extension uuid,p_action text)
returns uuid language plpgsql security definer set search_path='' as $$
declare target uuid; command_id uuid;
begin
 if auth.uid() is null or private.pbx_has_permission(p_org,'pbx.manage') is not true
    or private.pbx_queue_controls_ready(p_org) is not true then
  raise exception 'Sem permissão ou central indisponível.' using errcode='42501';
 end if;
 if p_action is null or p_action not in ('connect','disconnect') then
  raise exception 'Comando inválido.' using errcode='23514';
 end if;
 select e.profile_id into target from public.pbx_extensions x
 join public.employees e on e.id=x.employee_id and e.organization_id=x.organization_id
 where x.id=p_extension and x.organization_id=p_org;
 if private.pbx_remote_command_target(p_org,p_queue,p_extension,target) is not true then
  raise exception 'Ramal gerenciado ou funcionário indisponível.' using errcode='23514';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_extension::text,0));
 if exists(select 1 from public.pbx_remote_extension_commands c where c.extension_id=p_extension
   and c.organization_id=p_org and c.status in ('pending','claimed') and c.expires_at>now()) then
  raise exception 'Já existe um comando em andamento para este ramal.' using errcode='23514';
 end if;
 if exists(select 1 from public.pbx_remote_extension_commands c where c.extension_id=p_extension
   and c.organization_id=p_org and c.created_at>now()-interval '5 seconds') then
  raise exception 'Aguarde antes de solicitar outro comando.' using errcode='23514';
 end if;
 insert into public.pbx_remote_extension_commands(organization_id,queue_id,extension_id,target_user_id,requested_by,action)
 values(p_org,p_queue,p_extension,target,auth.uid(),p_action) returning id into command_id;
 return command_id;
end; $$;

create function private.pbx_claim_remote_extension_command(p_id uuid,p_org uuid,p_endpoint text,p_token uuid,p_already_connected boolean)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or p_token is null or private.pbx_has_permission(p_org,'pbx.view') is not true then return false; end if;
 update public.pbx_remote_extension_commands c set status='claimed',claimed_at=now(),claim_token=p_token,
 expires_at=now()+interval '150 seconds'
 where c.id=p_id and c.organization_id=p_org and c.target_user_id=auth.uid()
 and c.status='pending' and c.expires_at>now()
 and (c.action<>'connect' or p_already_connected is true or not exists(
   select 1 from private.pbx_extension_presence p where p.extension_id=c.extension_id and p.organization_id=c.organization_id
   and p.state='online' and p.sampled_at>now()-interval '720 seconds'))
 and private.pbx_remote_command_target(c.organization_id,c.queue_id,c.extension_id,auth.uid())
 and exists(select 1 from public.pbx_extensions x where x.id=c.extension_id and x.organization_id=p_org and x.endpoint_name=p_endpoint);
 return found;
end; $$;

create function private.pbx_finish_remote_extension_command(p_id uuid,p_org uuid,p_token uuid,p_result text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or p_token is null or p_result is null or p_result not in ('connected','disconnected','busy','failed','unsupported')
 or private.pbx_has_permission(p_org,'pbx.view') is not true then return false; end if;
 update public.pbx_remote_extension_commands c
 set status=case when p_result in ('connected','disconnected') then 'completed' else 'failed' end,
 result=p_result,completed_at=now()
 where c.id=p_id and c.organization_id=p_org and c.target_user_id=auth.uid()
 and c.status='claimed' and c.claim_token=p_token and c.expires_at>now()
 and private.pbx_remote_command_target(c.organization_id,c.queue_id,c.extension_id,auth.uid())
 and (p_result not in ('connected','disconnected') or (c.action='connect' and p_result='connected') or (c.action='disconnect' and p_result='disconnected'));
 return found;
end; $$;

create function public.pbx_request_remote_extension_command(p_org uuid,p_queue uuid,p_extension uuid,p_action text)
returns uuid language sql security invoker set search_path='' as $$
 select private.pbx_request_remote_extension_command(p_org,p_queue,p_extension,p_action);
$$;
create function public.pbx_claim_remote_extension_command(p_id uuid,p_org uuid,p_endpoint text,p_token uuid,p_already_connected boolean)
returns boolean language sql security invoker set search_path='' as $$
 select private.pbx_claim_remote_extension_command(p_id,p_org,p_endpoint,p_token,p_already_connected);
$$;
create function public.pbx_finish_remote_extension_command(p_id uuid,p_org uuid,p_token uuid,p_result text)
returns boolean language sql security invoker set search_path='' as $$
 select private.pbx_finish_remote_extension_command(p_id,p_org,p_token,p_result);
$$;
revoke all on function private.pbx_request_remote_extension_command(uuid,uuid,uuid,text), private.pbx_claim_remote_extension_command(uuid,uuid,text,uuid,boolean), private.pbx_finish_remote_extension_command(uuid,uuid,uuid,text),
 public.pbx_request_remote_extension_command(uuid,uuid,uuid,text), public.pbx_claim_remote_extension_command(uuid,uuid,text,uuid,boolean), public.pbx_finish_remote_extension_command(uuid,uuid,uuid,text)
 from public,anon,authenticated;
grant execute on function private.pbx_request_remote_extension_command(uuid,uuid,uuid,text), private.pbx_claim_remote_extension_command(uuid,uuid,text,uuid,boolean), private.pbx_finish_remote_extension_command(uuid,uuid,uuid,text),
 public.pbx_request_remote_extension_command(uuid,uuid,uuid,text), public.pbx_claim_remote_extension_command(uuid,uuid,text,uuid,boolean), public.pbx_finish_remote_extension_command(uuid,uuid,uuid,text)
 to authenticated;
