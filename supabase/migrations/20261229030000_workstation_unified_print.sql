begin;
alter table public.union_print_servers add column if not exists workstation_id uuid references public.workstations(id) on delete set null;
create unique index if not exists union_print_servers_workstation_uidx on public.union_print_servers(workstation_id) where workstation_id is not null;
grant select(workstation_id) on public.union_print_servers to authenticated;

-- A workstation's JWT is the only credential used by the unified worker. Neither
-- legacy pairing tokens nor user credentials are minted or returned.
create function public.workstation_print_poll_v1(p_printers jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare w public.workstations%rowtype; s public.union_print_servers%rowtype; j private.union_print_dispatch%rowtype;
begin
 select x.* into w from public.workstations x
 join public.workstation_agents a on a.workstation_id=x.id and a.agent_key='print' and a.enabled
 join public.organizations o on o.id=x.organization_id and o.status='active'
 where x.device_user_id=auth.uid() and x.status='active' for share of x,a,o;
 if not found then return jsonb_build_object('status','disabled'); end if;
 if jsonb_typeof(p_printers) is distinct from 'array' or jsonb_array_length(p_printers)>30
 or octet_length(p_printers::text)>12000 or exists(select 1 from jsonb_array_elements(p_printers) x where jsonb_typeof(x)<>'string' or char_length(x#>>'{}') not between 1 and 160)
 then raise exception 'Invalid printers' using errcode='22023'; end if;
 insert into public.union_print_servers(organization_id,name,token_hash,workstation_id)
 select w.organization_id,w.name,encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex'),w.id
 where not exists(select 1 from public.union_print_servers existing where existing.workstation_id=w.id)
 on conflict(workstation_id) where workstation_id is not null do nothing;
 select * into s from public.union_print_servers x where x.workstation_id=w.id and x.organization_id=w.organization_id for update;
 if not found or not s.enabled or s.archived then return jsonb_build_object('status','disabled'); end if;
 update public.union_print_servers x set printers=p_printers,name=w.name,last_seen_at=clock_timestamp()
 where x.id=s.id and (x.printers is distinct from p_printers or x.name is distinct from w.name or x.last_seen_at is null or x.last_seen_at<clock_timestamp()-interval '1 minute');
 update private.union_print_dispatch d set status='uncertain',pages='[]',completed_at=clock_timestamp()
 where d.server_id=s.id and d.status='processing' and d.claimed_at<clock_timestamp()-interval '5 minutes';
 update private.union_print_dispatch d set status='expired',pages='[]',completed_at=clock_timestamp()
 where d.server_id=s.id and d.status='pending' and d.created_at<clock_timestamp()-interval '15 minutes';
 select * into j from private.union_print_dispatch d where d.server_id=s.id and d.organization_id=w.organization_id
 and d.status='pending' and p_printers ? d.printer order by d.created_at,d.id limit 1 for update skip locked;
 if found then
  update private.union_print_dispatch d set status='processing',claimed_at=clock_timestamp() where d.id=j.id;
  return jsonb_build_object('status','ready','server_id',s.id,'job',jsonb_build_object('job_id',j.id,'printer',j.printer,'width_mm',j.width_mm,'height_mm',j.height_mm,'pages',j.pages));
 end if;
 return jsonb_build_object('status','ready','server_id',s.id);
end; $$;

create function public.workstation_print_complete_v1(p_job_id uuid,p_success boolean)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 update private.union_print_dispatch d set status=case when p_success is true then 'submitted' else 'uncertain' end,pages='[]',completed_at=clock_timestamp()
 from public.union_print_servers s join public.workstations w on w.id=s.workstation_id and w.organization_id=s.organization_id
 where d.id=p_job_id and d.server_id=s.id and d.organization_id=w.organization_id and d.status='processing' and w.device_user_id=auth.uid();
 return found;
end; $$;
revoke all on function public.workstation_print_poll_v1(jsonb),public.workstation_print_complete_v1(uuid,boolean) from public,anon,authenticated;
grant execute on function public.workstation_print_poll_v1(jsonb),public.workstation_print_complete_v1(uuid,boolean) to workstation_device;

-- Use the already authorized workstation control channel for a payload-free wake.
-- A bounded reconciliation interval handles lost notifications.
create function private.workstation_print_wake_v1() returns trigger language plpgsql security definer set search_path='' as $$
declare ws uuid;
begin
 select workstation_id into ws from public.union_print_servers where id=new.server_id and organization_id=new.organization_id;
 if ws is not null then
  begin perform realtime.send('{}'::jsonb,'print_wake','wsdev:'||ws::text,true);
  exception when others then raise warning 'Workstation print wake unavailable; job retained'; end;
 end if;
 return new;
end; $$;
revoke all on function private.workstation_print_wake_v1() from public,anon,authenticated;
create trigger workstation_print_wake after insert on private.union_print_dispatch for each row execute function private.workstation_print_wake_v1();

-- Invalidate routing immediately when the workstation or print permission is revoked.
create function private.workstation_print_invalidate_v1() returns trigger language plpgsql security definer set search_path='' as $$
declare ws uuid;
begin
 if tg_table_name='workstations' then
  if new.status='active' then return new; end if;
  ws:=new.id;
 else
  if new.agent_key<>'print' or new.enabled then return new; end if;
  ws:=new.workstation_id;
 end if;
 update public.union_print_servers set last_seen_at=null where workstation_id=ws;
 update private.union_print_dispatch d set status=case when d.status='processing' then 'uncertain' else 'expired' end,pages='[]',completed_at=clock_timestamp()
 where d.server_id in (select id from public.union_print_servers where workstation_id=ws) and d.status in ('processing','pending');
 return new;
end; $$;
revoke all on function private.workstation_print_invalidate_v1() from public,anon,authenticated;
create trigger workstation_print_revoked after update of status on public.workstations for each row execute function private.workstation_print_invalidate_v1();
create trigger workstation_print_disabled after update of enabled on public.workstation_agents for each row execute function private.workstation_print_invalidate_v1();

-- Managed stations must never be rotated via the legacy pairing code.
create function private.protect_workstation_print_binding_v1() returns trigger language plpgsql set search_path='' as $$
begin
 if old.workstation_id is not null and new.token_hash is distinct from old.token_hash then
  raise exception 'Use Estações de trabalho para gerenciar este agente';
 end if;
 return new;
end; $$;
create trigger protect_workstation_print_binding before update of token_hash on public.union_print_servers for each row execute function private.protect_workstation_print_binding_v1();
notify pgrst,'reload schema';
commit;
