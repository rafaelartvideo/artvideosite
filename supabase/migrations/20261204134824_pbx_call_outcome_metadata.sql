alter table public.pbx_call_logs add column if not exists call_stage text check (call_stage in ('after_hours','holiday','ivr','queue','connected'));
do $migration$
declare body text:=pg_get_functiondef('private.pbx_ingest_call_records(uuid,jsonb)'::regprocedure);
begin
 if strpos(body,'universal_connection_id,direction,disposition,duration_seconds,billable_seconds)')=0 then raise exception 'Unexpected ingestion schema';end if;
 body:=replace(body,'universal_connection_id,direction,disposition,duration_seconds,billable_seconds)','universal_connection_id,direction,disposition,duration_seconds,billable_seconds,call_stage)');
 body:=replace(body,'(item->>''billable_seconds'')::integer)','(item->>''billable_seconds'')::integer,case when item->>''call_stage'' in (''after_hours'',''holiday'',''ivr'',''queue'',''connected'') then item->>''call_stage'' end)');
 if strpos(body,'billable_seconds,call_stage)')=0 or strpos(body,'then item->>''call_stage'' end')=0 then raise exception 'Unexpected ingestion values';end if;
 execute body;
end $migration$;
-- User-facing history groups technical CDR legs of the same signed agent and linked call.
-- Raw CDRs and detailed audit/export remain intact. Different linked IDs are never guessed together.
create or replace view public.pbx_call_conversations with (security_invoker=true) as
with ranked as (
 select l.*,
 row_number() over(partition by organization_id,agent_id,linked_id order by
 case when direction='outbound' and source_extension_id is not null then 0
      when direction='inbound' then 1 else 2 end,
 case when disposition='ANSWERED' then 0 else 1 end,
 case when source_extension_id is not null or destination_extension_id is not null then 0 else 1 end,
 billable_seconds desc,duration_seconds desc,started_at,id) as rank,
 bool_or(call_stage='connected' or (disposition='ANSWERED' and destination_extension_id is not null)) over(partition by organization_id,agent_id,linked_id) as has_extension_answer,
 bool_or(call_stage='holiday') over(partition by organization_id,agent_id,linked_id) as has_holiday,
 bool_or(call_stage='after_hours') over(partition by organization_id,agent_id,linked_id) as has_closed,
 bool_or(call_stage='queue') over(partition by organization_id,agent_id,linked_id) as has_queue,
 bool_or(call_stage='ivr') over(partition by organization_id,agent_id,linked_id) as has_ivr,
 min(started_at) over(partition by organization_id,agent_id,linked_id) as call_start,
 max(ended_at) over(partition by organization_id,agent_id,linked_id) as call_end
 from public.pbx_call_logs l
)
select r.id,r.organization_id,r.agent_id,r.linked_id,r.call_start as started_at,r.answered_at,
 r.call_end as ended_at,r.source,r.destination,r.direction,r.disposition,
 greatest(0,ceil(extract(epoch from r.call_end-r.call_start)))::integer as duration_seconds,
 r.billable_seconds,r.source_extension_id,r.destination_extension_id,
 case when s.id is not null then jsonb_build_object('number',s.number,'display_name',s.display_name) end as source_extension,
 case when d.id is not null then jsonb_build_object('number',d.number,'display_name',d.display_name) end as destination_extension,
 case when r.has_extension_answer then 'answered'
      when r.has_holiday then 'holiday'
      when r.has_closed then 'after_hours'
      when r.has_queue then 'queue_unanswered'
      when r.has_ivr then 'ivr'
      when r.disposition='ANSWERED' and r.direction='inbound' then 'unconfirmed'
      when r.disposition='ANSWERED' then 'answered'
      when r.disposition='BUSY' then 'busy'
      when r.disposition='NO ANSWER' then 'unanswered'
      else 'failed' end as call_outcome
from ranked r
left join public.pbx_extensions s on s.id=r.source_extension_id and s.organization_id=r.organization_id
left join public.pbx_extensions d on d.id=r.destination_extension_id and d.organization_id=r.organization_id
where r.rank=1;
revoke all on public.pbx_call_conversations from public,anon,authenticated;
grant select on public.pbx_call_conversations to authenticated;
create index if not exists pbx_call_logs_org_agent_linked_idx on public.pbx_call_logs(organization_id,agent_id,linked_id);
