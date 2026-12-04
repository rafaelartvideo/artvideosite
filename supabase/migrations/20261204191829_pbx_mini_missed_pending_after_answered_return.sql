CREATE OR REPLACE FUNCTION public.pbx_mini_missed_groups(p_org uuid, p_from timestamp with time zone, p_to timestamp with time zone, p_page integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SECURITY INVOKER
 SET search_path TO ''
AS $function$
with digits as (
 select c.id,c.source,c.started_at,c.ended_at,c.direction,
 regexp_replace(coalesce(case when c.direction='outbound' then c.destination else c.source end,''),'[^0-9]','','g') as raw
 from public.pbx_call_conversations c
 where c.organization_id=p_org
 and ((c.direction='inbound' and c.call_outcome in ('unanswered','queue_unanswered'))
 or (c.direction='outbound' and c.call_outcome='answered' and c.disposition='ANSWERED'
 and c.source_extension_id is not null and c.answered_at is not null and c.ended_at>=c.answered_at))
 and p_from is not null and p_to>p_from and p_to-p_from<=interval '31 days'
 and p_page between 1 and 100000
 and c.started_at>=p_from and c.started_at<p_to
), cleaned as (
 select *,case when raw ~ '^0(55[1-9][0-9]{9,10}|[1-9][0-9]{9,10})$' then substr(raw,2) else raw end as digits from digits
), normalized as (
 select *,case when digits ~ '^55[1-9][0-9]{9,10}$' then digits
 when digits ~ '^[1-9][0-9]{9,10}$' then '55'||digits
 else null end as number_key from cleaned
), returned as (
 select number_key,max(started_at) as returned_at
 from normalized where direction='outbound' and number_key is not null
 group by number_key
), pending as (
 select n.* from normalized n
 left join returned r on r.number_key=n.number_key
 where n.direction='inbound' and (r.returned_at is null or n.ended_at is null or n.ended_at>r.returned_at or n.started_at>=r.returned_at)
), grouped as (
 select coalesce(number_key,'unknown:'||id::text) as group_key,
 (array_agg(case when number_key is not null then number_key else '' end order by started_at desc,id desc))[1] as source,
 max(started_at) as started_at,count(*) as attempts
 from pending group by coalesce(number_key,'unknown:'||id::text)
), paged as (
 select group_key as id,source,started_at,attempts from grouped
 order by started_at desc,group_key offset (greatest(coalesce(p_page,1),1)::bigint-1)*10 limit 10
)
select jsonb_build_object('count',(select count(*) from grouped),'totalCalls',coalesce((select sum(attempts) from grouped),0),
 'rows',coalesce((select jsonb_agg(to_jsonb(paged) order by started_at desc,id) from paged),'[]'::jsonb));
$function$;
revoke all on function public.pbx_mini_missed_groups(uuid,timestamptz,timestamptz,integer) from public,anon,authenticated;
grant execute on function public.pbx_mini_missed_groups(uuid,timestamptz,timestamptz,integer) to authenticated;
