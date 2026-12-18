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
 min(started_at) over(partition by organization_id,agent_id,linked_id) as call_start,
 max(ended_at) over(partition by organization_id,agent_id,linked_id) as call_end
 from public.pbx_call_logs l
)
select r.id,r.organization_id,r.agent_id,r.linked_id,r.call_start as started_at,r.answered_at,
 r.call_end as ended_at,r.source,r.destination,r.direction,r.disposition,
 greatest(0,ceil(extract(epoch from r.call_end-r.call_start)))::integer as duration_seconds,
 r.billable_seconds,r.source_extension_id,r.destination_extension_id,
 case when s.id is not null then jsonb_build_object('number',s.number,'display_name',s.display_name) end as source_extension,
 case when d.id is not null then jsonb_build_object('number',d.number,'display_name',d.display_name) end as destination_extension
from ranked r
left join public.pbx_extensions s on s.id=r.source_extension_id and s.organization_id=r.organization_id
left join public.pbx_extensions d on d.id=r.destination_extension_id and d.organization_id=r.organization_id
where r.rank=1;
revoke all on public.pbx_call_conversations from public,anon,authenticated;
grant select on public.pbx_call_conversations to authenticated;
create index if not exists pbx_call_logs_org_agent_linked_idx on public.pbx_call_logs(organization_id,agent_id,linked_id);
