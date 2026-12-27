-- Presence events use signed, scoped agent reports. Reconcile once every 10 minutes.
-- A minimal revision signal allows authorized dashboards to refresh on a transition.
create table public.pbx_presence_revision (
 organization_id uuid primary key references public.organizations(id) on delete cascade,
 updated_at timestamptz not null default now()
);
alter table public.pbx_presence_revision enable row level security;
revoke all on public.pbx_presence_revision from public,anon,authenticated;
grant select on public.pbx_presence_revision to authenticated;
create policy pbx_presence_revision_read on public.pbx_presence_revision for select to authenticated using (
 private.is_organization_member(organization_id) and (
 public.pbx_contact_access_v1(organization_id) or
 private.has_effective_organization_permission(organization_id,'employees.view') or
 private.has_effective_organization_permission(organization_id,'roles.view')
 ));
alter publication supabase_realtime add table public.pbx_presence_revision;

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
 return jsonb_build_object('allowed',p_action in ('report','report_login','report_queue','report_calls','report_availability','report_sip_trunks','report_flow','report_extension_presence')
  and private.pbx_agent_runtime_ready(a.id),'is_platform',platform);
end;
$function$;

create or replace function public.pbx_record_extension_presence_v1(p_agent_id uuid,p_sequence bigint,p_presence jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare
 a record; v record; s record; observed_at timestamptz; accepted integer:=0;
begin
 if jsonb_typeof(p_presence) is distinct from 'array' or jsonb_array_length(p_presence)>120 then
   raise exception 'Telemetria inválida' using errcode='22023';
 end if;
 if exists(select 1 from jsonb_array_elements(p_presence) j where jsonb_typeof(j) <> 'object'
   or coalesce(j->>'endpoint_name','') !~ '^(uw-[a-f0-9]{32}|union-301)$'
   or coalesce(j->>'state','') not in ('online','offline','unknown'))
   or (select count(*) from jsonb_array_elements(p_presence)) <>
      (select count(distinct j->>'endpoint_name') from jsonb_array_elements(p_presence) j) then
   raise exception 'Telemetria inválida' using errcode='22023';
 end if;
 select id,organization_id into a from public.pbx_agents
 where id=p_agent_id and enabled and last_sequence=p_sequence for share;
 if not found then raise exception 'Agente não autorizado' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(a.organization_id::text,0));
 
 for v in
   select e.id,e.employee_id,e.number,e.desired_enabled,
     case when not e.desired_enabled then 'offline' else j->>'state' end as state,
     j->>'observed_at' as at_text
   from jsonb_array_elements(p_presence) j
   join public.pbx_extensions e on e.endpoint_name=j->>'endpoint_name' and e.organization_id=a.organization_id
 loop
   observed_at:=coalesce(v.at_text::timestamptz,clock_timestamp());
   if observed_at<clock_timestamp()-interval '1 day' or observed_at>clock_timestamp()+interval '120 seconds' then continue; end if;
   observed_at:=least(observed_at,clock_timestamp());
   if exists(select 1 from private.pbx_extension_presence p where p.extension_id=v.id
     and p.organization_id=a.organization_id and p.sampled_at>=observed_at) then continue; end if;
   select * into s from private.pbx_extension_connection_sessions
    where extension_id=v.id and organization_id=a.organization_id and ended_at is null for update;
   if found then
     if s.employee_id is distinct from v.employee_id or s.number<>v.number then
       update private.pbx_extension_connection_sessions set ended_at=s.last_confirmed_at,end_reason='reassigned' where id=s.id;
     elsif s.last_confirmed_at < observed_at-interval '720 seconds' then
       update private.pbx_extension_connection_sessions set ended_at=s.last_confirmed_at,end_reason='gap' where id=s.id;
     elsif v.state='online' then
       update private.pbx_extension_connection_sessions set last_confirmed_at=observed_at where id=s.id;
     elsif v.state='offline' then
       update private.pbx_extension_connection_sessions set ended_at=observed_at,end_reason='offline' where id=s.id;
     else
       update private.pbx_extension_connection_sessions set ended_at=s.last_confirmed_at,end_reason='unknown' where id=s.id;
     end if;
   end if;
   if v.state='online' and not exists(select 1 from private.pbx_extension_connection_sessions where extension_id=v.id and ended_at is null) then
     insert into private.pbx_extension_connection_sessions(organization_id,extension_id,employee_id,number,connected_at,last_confirmed_at)
       values(a.organization_id,v.id,v.employee_id,v.number,observed_at,observed_at);
   end if;
   insert into private.pbx_extension_presence(extension_id,organization_id,employee_id,number,state,sampled_at)
     values(v.id,a.organization_id,v.employee_id,v.number,v.state,observed_at)
     on conflict(extension_id) do update set employee_id=excluded.employee_id,number=excluded.number,state=excluded.state,sampled_at=excluded.sampled_at
     where private.pbx_extension_presence.organization_id=excluded.organization_id;
   accepted:=accepted+1;
 end loop;
 if accepted>0 then
   insert into public.pbx_presence_revision(organization_id,updated_at) values(a.organization_id,clock_timestamp())
    on conflict(organization_id) do update set updated_at=excluded.updated_at;
 end if;
 return accepted;
end $$;
revoke all on function public.pbx_record_extension_presence_v1(uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.pbx_record_extension_presence_v1(uuid,bigint,jsonb) to service_role;


create or replace function public.pbx_extension_connection_history_v1(p_org uuid,p_employee uuid default null,
 p_from timestamptz default now()-interval '30 days',p_to timestamptz default now())
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or p_org is null or not private.is_organization_member(p_org) then
   raise exception 'Acesso negado' using errcode='42501';
 end if;
 if p_employee is null then
   if not public.pbx_contact_access_v1(p_org) then raise exception 'Acesso negado' using errcode='42501'; end if;
 else
   if not (private.has_effective_organization_permission(p_org,'employees.view') or
           private.has_effective_organization_permission(p_org,'roles.view'))
      or not exists(select 1 from public.employees where id=p_employee and organization_id=p_org) then
      raise exception 'Acesso negado' using errcode='42501';
   end if;
 end if;
 if p_from is null or p_to is null or p_to<=p_from or p_to-p_from>interval '94 days' then
   raise exception 'Período inválido' using errcode='22023';
 end if;
 return (
 with history as (
   select h.*, coalesce(h.ended_at,case when h.last_confirmed_at>=now()-interval '720 seconds' then now() else h.last_confirmed_at end) as counted_until,
     case when h.ended_at is null and h.last_confirmed_at<now()-interval '720 seconds' then 'gap' else h.end_reason end as display_reason
   from private.pbx_extension_connection_sessions h
   where h.organization_id=p_org and (p_employee is null or h.employee_id=p_employee)
 ), period_history as (
   select *, greatest(0,extract(epoch from least(counted_until,p_to)-greatest(connected_at,p_from)))::bigint as seconds
   from history where connected_at<p_to and counted_until>=p_from
 ), current_ext as (
   select e.id as extension_id,e.employee_id,e.number,
     case when not e.desired_enabled then 'disabled'
          when p.sampled_at>=now()-interval '720 seconds' and p.employee_id is not distinct from e.employee_id and p.number=e.number then p.state
          else 'unknown' end as state,
     case when p.employee_id is not distinct from e.employee_id and p.number=e.number then p.sampled_at end as sampled_at
   from public.pbx_extensions e left join private.pbx_extension_presence p on p.extension_id=e.id and p.organization_id=e.organization_id
   where e.organization_id=p_org and (p_employee is null or e.employee_id=p_employee)
 ), assignments as (
   select extension_id,employee_id,number from current_ext
   union
   select extension_id,employee_id,number from period_history
 ), totals as (
   select a.extension_id,a.employee_id,a.number, coalesce(c.state,'historical') as state,c.sampled_at,emp.full_name as employee_name,
      coalesce((select sum(h.seconds) from period_history h where h.extension_id=a.extension_id and h.employee_id is not distinct from a.employee_id and h.number=a.number),0) as connected_seconds,
      (select max(h.connected_at) from history h where h.extension_id=a.extension_id and h.employee_id is not distinct from a.employee_id and h.number=a.number) as last_connected_at,
      (select max(h.ended_at) from history h where h.extension_id=a.extension_id and h.employee_id is not distinct from a.employee_id and h.number=a.number and h.end_reason='offline') as last_disconnected_at
   from assignments a left join current_ext c on c.extension_id=a.extension_id and c.employee_id is not distinct from a.employee_id and c.number=a.number
   left join public.employees emp on emp.id=a.employee_id and emp.organization_id=p_org
 ), recent as (
   select h.id,h.number,h.employee_id,emp.full_name as employee_name,h.connected_at,h.counted_until,h.last_confirmed_at,
     case when h.end_reason='offline' then h.ended_at end as disconnected_at,
     h.display_reason as end_reason,
     case when p_employee is null then h.seconds else extract(epoch from h.counted_until-h.connected_at)::bigint end as connected_seconds
   from (
     select h.*,greatest(0,extract(epoch from least(h.counted_until,p_to)-greatest(h.connected_at,p_from)))::bigint as seconds
     from history h where p_employee is not null or (h.connected_at<p_to and h.counted_until>=p_from)
     order by h.connected_at desc,h.id desc limit 50
   ) h left join public.employees emp on emp.id=h.employee_id and emp.organization_id=p_org
 )
 select jsonb_build_object(
   'snapshot_at',now(),
   'extensions',coalesce((select jsonb_agg(to_jsonb(t) order by t.number,t.employee_name) from totals t),'[]'::jsonb),
   'sessions',coalesce((select jsonb_agg(to_jsonb(r) order by r.connected_at desc,r.id desc) from recent r),'[]'::jsonb),
   'connected_seconds',coalesce((select sum(seconds) from period_history),0),
   'online_count',(select count(*) from current_ext where state='online'),
   'offline_count',(select count(*) from current_ext where state='offline'),
   'unknown_count',(select count(*) from current_ext where state='unknown')
 ));
end $$;
revoke all on function public.pbx_extension_connection_history_v1(uuid,uuid,timestamptz,timestamptz) from public,anon;
grant execute on function public.pbx_extension_connection_history_v1(uuid,uuid,timestamptz,timestamptz) to authenticated;
