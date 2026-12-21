begin;
create or replace function public.pbx_dashboard_calls_v2(p_org uuid,p_from timestamptz,p_to timestamptz)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
 if not public.pbx_contact_access_v1(p_org) then raise exception 'Acesso negado.' using errcode='42501'; end if;
 if p_from is null or p_to is null or p_to<=p_from or p_to-p_from>interval '94 days' then raise exception 'Período inválido.' using errcode='22023'; end if;
 return (
 with calls as materialized (
  select c.*, (c.started_at at time zone 'America/Maceio')::date as stat_day,
   case when c.direction='inbound' then c.destination_extension_id when c.direction='outbound' then c.source_extension_id end as operator_id,
   case when c.direction in ('inbound','outbound') then public.customer_whatsapp_canonical_v1(regexp_replace(regexp_replace(coalesce(case when c.direction='outbound' then c.destination else c.source end,''),'[^0-9]','','g'),'^0(?=(55[1-9][0-9]{9,10}|[1-9][0-9]{9,10})$)','')) end as number_key,
   case when c.call_outcome='answered' and c.answered_at is not null and c.ended_at>=c.answered_at then c.billable_seconds end as talk
  from public.pbx_call_conversations c
  where c.organization_id=p_org and c.started_at>=p_from and c.started_at<p_to
 ), missed as materialized (
  select c.id,c.number_key,c.ended_at,c.started_at from calls c
  where c.direction='inbound' and c.call_outcome in ('unanswered','queue_unanswered') and c.number_key is not null
 ), identities as materialized (
  select i.number from private.pbx_operator_filter_identities_v1(p_org,coalesce((select array_agg(distinct number_key) from missed),'{}'::text[])) i where not i.own_line
 ), callback_events as (
  select m.id,m.number_key,coalesce(m.ended_at,m.started_at) event_at,false outbound from missed m join identities i on i.number=m.number_key
  union all
  select c.id,c.number_key,c.started_at,true from calls c join identities i on i.number=c.number_key
  where c.direction='outbound' and c.call_outcome='answered' and c.disposition='ANSWERED' and c.source_extension_id is not null and c.talk is not null
 ), numbered as materialized (
  select e.*,row_number() over(partition by number_key order by event_at,outbound,id) seq from callback_events e
 ), matched as (
  select n.*,min(seq) filter(where outbound) over(partition by number_key order by seq rows between 1 following and unbounded following) next_return
  from numbered n
 ), returns as materialized (
  select distinct r.id from matched m join numbered r on r.number_key=m.number_key and r.seq=m.next_return where not m.outbound
 ), pending as (
  select count(distinct number_key) as count from matched where not outbound and next_return is null
 ), enriched as materialized (
  select c.*,r.id is not null as is_return from calls c left join returns r on r.id=c.id
 ), totals as (
  select jsonb_build_object('total',count(*),'inbound',count(*) filter(where direction='inbound'),'outbound',count(*) filter(where direction='outbound'),'internal',count(*) filter(where direction='internal'),'answered',count(*) filter(where call_outcome='answered'),'missed',count(*) filter(where call_outcome in ('unanswered','queue_unanswered')),'failed',count(*) filter(where call_outcome in ('busy','failed')),'after_hours',count(*) filter(where call_outcome='after_hours'),'holiday',count(*) filter(where call_outcome='holiday'),'ivr',count(*) filter(where call_outcome='ivr'),'unconfirmed',count(*) filter(where call_outcome='unconfirmed'),'talk_seconds',coalesce(sum(billable_seconds) filter(where call_outcome='answered'),0),
  'inbound_answered',count(*) filter(where direction='inbound' and call_outcome='answered'),
  'outbound_answered',count(*) filter(where direction='outbound' and call_outcome='answered'),
  'inbound_avg_seconds',round(avg(talk) filter(where direction='inbound')),
  'outbound_avg_seconds',round(avg(talk) filter(where direction='outbound')),
  'returned',count(*) filter(where is_return),'pending_returns',(select count from pending)) as value from enriched
 ), daily as (
  select stat_day,count(*) filter(where direction='inbound') inbound,count(*) filter(where direction='inbound' and call_outcome='answered') inbound_answered,count(*) filter(where direction='outbound') outbound,count(*) filter(where direction='outbound' and call_outcome='answered') outbound_answered,count(*) filter(where is_return) returned
  from enriched group by stat_day
 ), dates as (
  select d::date as stat_day from generate_series((p_from at time zone 'America/Maceio')::date,((p_to-interval '1 microsecond') at time zone 'America/Maceio')::date,interval '1 day') d
 ), operators as (
  select coalesce(e.employee_id,c.operator_id) as id,
  coalesce(max(emp.full_name),max(e.display_name),max(case when c.direction='inbound' then c.destination_extension->>'display_name' else c.source_extension->>'display_name' end),'Sem operadora identificada') as name,
  string_agg(distinct coalesce(e.number::text,case when c.direction='inbound' then c.destination_extension->>'number' else c.source_extension->>'number' end),', ') as extensions,
  count(*) filter(where c.direction='inbound' and c.call_outcome='answered') inbound_answered,
  count(*) filter(where c.direction='outbound') outbound,
  count(*) filter(where c.direction='outbound' and c.call_outcome='answered') outbound_answered,
  round(avg(c.talk) filter(where c.direction='inbound')) inbound_avg_seconds,
  round(avg(c.talk) filter(where c.direction='outbound')) outbound_avg_seconds,
  count(*) filter(where c.is_return) returned
  from enriched c left join public.pbx_extensions e on e.id=c.operator_id and e.organization_id=p_org
  left join public.employees emp on emp.id=e.employee_id and emp.organization_id=p_org
  where (c.direction='inbound' and c.call_outcome='answered') or c.direction='outbound'
  group by coalesce(e.employee_id,c.operator_id)
 )
 select totals.value||jsonb_build_object(
 'daily',coalesce((select jsonb_agg(jsonb_build_object('day',d.stat_day,'inbound',coalesce(a.inbound,0),'inbound_answered',coalesce(a.inbound_answered,0),'outbound',coalesce(a.outbound,0),'outbound_answered',coalesce(a.outbound_answered,0),'returned',coalesce(a.returned,0)) order by d.stat_day) from dates d left join daily a using(stat_day)),'[]'::jsonb),
 'operators',coalesce((select jsonb_agg(to_jsonb(o) order by inbound_answered desc,outbound desc,name) from operators o),'[]'::jsonb))
 from totals
 );
end $$;
revoke all on function public.pbx_dashboard_calls_v2(uuid,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.pbx_dashboard_calls_v2(uuid,timestamptz,timestamptz) to authenticated;
commit;
