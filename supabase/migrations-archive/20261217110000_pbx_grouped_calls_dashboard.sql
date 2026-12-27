begin;
create or replace function public.pbx_operator_filtered_calls_v1(p_org uuid,p_from timestamptz,p_to timestamptz,p_filter text,p_number text,p_page integer)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;
begin
 if not public.pbx_contact_access_v1(p_org) then raise exception 'Acesso negado.' using errcode='42501'; end if;
 if p_from is null or p_to is null or p_to<=p_from or p_to-p_from>interval '32 days' or p_filter is null or p_filter not in ('unregistered','unreturned') or p_page is null or p_page not between 1 and 100000 or coalesce(p_number,'') !~ '^[+0-9#]{0,32}$' then raise exception 'Filtros inválidos.' using errcode='22023'; end if;
 with calls as materialized (
  select c.id,c.linked_id,c.started_at,c.answered_at,c.ended_at,c.source,c.destination,c.direction,c.disposition,c.duration_seconds,c.billable_seconds,c.call_outcome,c.source_extension,c.destination_extension,c.source_extension_id,
   public.customer_whatsapp_canonical_v1(regexp_replace(regexp_replace(coalesce(case when c.direction='outbound' then c.destination else c.source end,''),'[^0-9]','','g'),'^0(?=(55[1-9][0-9]{9,10}|[1-9][0-9]{9,10})$)','')) number_key
  from public.pbx_call_conversations c where c.organization_id=p_org and c.started_at>=p_from and c.started_at<p_to and c.direction in ('inbound','outbound')
  and (p_filter='unregistered' or (c.direction='inbound' and c.call_outcome in ('unanswered','queue_unanswered')) or (c.direction='outbound' and c.call_outcome='answered' and c.disposition='ANSWERED' and c.source_extension_id is not null and c.answered_at is not null and c.ended_at>=c.answered_at))
 ), returned as (
  select number_key,max(started_at) returned_at from calls where direction='outbound' and call_outcome='answered' and number_key is not null group by number_key
 ), candidates as materialized (
  select c.* from calls c left join returned r on r.number_key=c.number_key
  where c.number_key is not null and (p_filter='unregistered' or (c.direction='inbound' and (r.returned_at is null or c.ended_at is null or c.ended_at>r.returned_at or c.started_at>=r.returned_at)))
  and (coalesce(p_number,'')='' or c.source ilike '%'||p_number||'%' or c.destination ilike '%'||p_number||'%' or c.number_key like '%'||regexp_replace(p_number,'[^0-9]','','g')||'%')
 ), identities as materialized (
  select i.* from private.pbx_operator_filter_identities_v1(p_org,coalesce((select array_agg(distinct c.number_key) from candidates c),'{}'::text[])) i
 ), filtered as (
  select c.*,i.display_name contact_name,i.source contact_source,
   count(*) over(partition by c.number_key,case when p_filter='unregistered' then c.direction end,case when p_filter='unregistered' then c.call_outcome end,case when p_filter='unregistered' then (c.started_at at time zone 'America/Maceio')::date end) attempts,
   row_number() over(partition by c.number_key,case when p_filter='unregistered' then c.direction end,case when p_filter='unregistered' then c.call_outcome end,case when p_filter='unregistered' then (c.started_at at time zone 'America/Maceio')::date end order by c.started_at desc,c.id desc) rn
  from candidates c join identities i on i.number=c.number_key
  where not i.own_line and (p_filter='unreturned' or not i.registered)
 ), grouped as (
  select * from filtered where rn=1
 ), paged as (
  select * from grouped order by started_at desc,id desc offset (p_page::bigint-1)*25 limit 25
 )
 select jsonb_build_object('total',(select count(*) from grouped),'rows',coalesce((select jsonb_agg(to_jsonb(p)-'rn'-'source_extension_id'-'number_key' order by started_at desc,id desc) from paged p),'[]'::jsonb)) into result;
 return result;
end $$;
revoke all on function public.pbx_operator_filtered_calls_v1(uuid,timestamptz,timestamptz,text,text,integer) from public,anon,authenticated;
grant execute on function public.pbx_operator_filtered_calls_v1(uuid,timestamptz,timestamptz,text,text,integer) to authenticated;

create or replace function public.pbx_operator_grouped_calls_v1(p_org uuid,p_from timestamptz,p_to timestamptz,p_direction text,p_outcomes text[],p_number text,p_page integer)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;
begin
 if not public.pbx_contact_access_v1(p_org) then raise exception 'Acesso negado.' using errcode='42501'; end if;
 if p_from is null or p_to is null or p_to<=p_from or p_to-p_from>interval '32 days' or (p_direction is not null and p_direction not in ('inbound','outbound','internal')) or p_outcomes is null or not (p_outcomes <@ array['answered','unanswered','queue_unanswered','busy','failed','after_hours','holiday','ivr','unconfirmed']::text[]) or p_page is null or p_page not between 1 and 100000 or coalesce(p_number,'') !~ '^[+0-9#]{0,32}$' then raise exception 'Filtros inválidos.' using errcode='22023'; end if;
 with calls as (
 select c.id,c.linked_id,c.started_at,c.answered_at,c.ended_at,c.source,c.destination,c.direction,c.disposition,c.duration_seconds,c.billable_seconds,c.call_outcome,c.source_extension,c.destination_extension,
 case when c.direction in ('inbound','outbound') then
 public.customer_whatsapp_canonical_v1(regexp_replace(regexp_replace(coalesce(case when c.direction='outbound' then c.destination else c.source end,''),'[^0-9]','','g'),'^0(?=(55[1-9][0-9]{9,10}|[1-9][0-9]{9,10})$)',''))
 end number_key
 from public.pbx_call_conversations c
 where c.organization_id=p_org and c.started_at>=p_from and c.started_at<p_to
 and (p_direction is null or c.direction=p_direction)
 and (cardinality(p_outcomes)=0 or c.call_outcome=any(p_outcomes))
 and (coalesce(p_number,'')='' or c.source ilike '%'||p_number||'%' or c.destination ilike '%'||p_number||'%')
 ), keyed as (
 select c.*,case when direction='internal' and nullif(source,'') is not null and nullif(destination,'') is not null then 'internal:'||source||':'||destination
 when number_key is not null then number_key else id::text end group_key from calls c
 ), ranked as (
 select k.*,count(*) over(partition by group_key,direction,call_outcome,(started_at at time zone 'America/Maceio')::date) attempts,
 row_number() over(partition by group_key,direction,call_outcome,(started_at at time zone 'America/Maceio')::date order by started_at desc,id desc) rn from keyed k
 ), grouped as materialized (select * from ranked where rn=1),
 paged as materialized (select * from grouped order by started_at desc,id desc offset (p_page::bigint-1)*25 limit 25),
 identities as (select i.* from private.pbx_operator_filter_identities_v1(p_org,coalesce((select array_agg(distinct number_key) from paged where number_key is not null),'{}'::text[])) i)
 select jsonb_build_object('total',(select count(*) from grouped),'rows',coalesce((select jsonb_agg((to_jsonb(p)-'rn'-'number_key'-'group_key')||jsonb_build_object('contact_name',case when not i.own_line then i.display_name end,'contact_source',case when not i.own_line then i.source end) order by p.started_at desc,p.id desc) from paged p left join identities i on i.number=p.number_key),'[]'::jsonb)) into result;
 return result;
end $$;
revoke all on function public.pbx_operator_grouped_calls_v1(uuid,timestamptz,timestamptz,text,text[],text,integer) from public,anon,authenticated;
grant execute on function public.pbx_operator_grouped_calls_v1(uuid,timestamptz,timestamptz,text,text[],text,integer) to authenticated;

create or replace function public.pbx_dashboard_calls_v1(p_org uuid,p_from timestamptz,p_to timestamptz)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
 if not public.pbx_contact_access_v1(p_org) then raise exception 'Acesso negado.' using errcode='42501'; end if;
 if p_from is null or p_to is null or p_to<=p_from or p_to-p_from>interval '94 days' then raise exception 'Período inválido.' using errcode='22023'; end if;
 return (select jsonb_build_object('total',count(*),'inbound',count(*) filter(where direction='inbound'),'outbound',count(*) filter(where direction='outbound'),'internal',count(*) filter(where direction='internal'),'answered',count(*) filter(where call_outcome='answered'),'missed',count(*) filter(where call_outcome in ('unanswered','queue_unanswered')),'failed',count(*) filter(where call_outcome in ('busy','failed')),'after_hours',count(*) filter(where call_outcome='after_hours'),'holiday',count(*) filter(where call_outcome='holiday'),'ivr',count(*) filter(where call_outcome='ivr'),'unconfirmed',count(*) filter(where call_outcome='unconfirmed'),'talk_seconds',coalesce(sum(billable_seconds) filter(where call_outcome='answered'),0)) from public.pbx_call_conversations where organization_id=p_org and started_at>=p_from and started_at<p_to);
end $$;
revoke all on function public.pbx_dashboard_calls_v1(uuid,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.pbx_dashboard_calls_v1(uuid,timestamptz,timestamptz) to authenticated;
commit;
