begin;
create or replace function private.pbx_operator_filter_identities_v1(p_org uuid,p_numbers text[])
returns table(number text,display_name text,source text,registered boolean,own_line boolean)
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not private.pbx_has_permission(p_org,'pbx.view') then
   raise exception 'Acesso negado.' using errcode='42501';
 end if;
 return query
 with wanted as (select distinct n from unnest(p_numbers) n where n is not null),
 registered_numbers as (
  select public.customer_whatsapp_canonical_v1(c.phone) as phone from public.customers c where c.organization_id=p_org and public.customer_whatsapp_canonical_v1(c.phone)=any(p_numbers)
  union select public.customer_whatsapp_canonical_v1(c.whatsapp) from public.customers c where c.organization_id=p_org and public.customer_whatsapp_canonical_v1(c.whatsapp)=any(p_numbers)
  union select c.phone_key from public.pbx_contacts c where c.organization_id=p_org and c.phone_key=any(p_numbers)
 )
 select w.n,r.display_name,r.source,exists(select 1 from registered_numbers a where a.phone=w.n),private.pbx_is_own_number_v3(p_org,w.n)
 from wanted w left join private.pbx_saved_identities_v4(p_org,p_numbers) r on r.number=w.n;
end $$;
revoke all on function private.pbx_operator_filter_identities_v1(uuid,text[]) from public,anon,authenticated;
grant execute on function private.pbx_operator_filter_identities_v1(uuid,text[]) to authenticated;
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
   case when p_filter='unreturned' then count(*) over(partition by c.number_key) else 1 end attempts,
   row_number() over(partition by c.number_key order by c.started_at desc,c.id desc) rn
  from candidates c join identities i on i.number=c.number_key
  where not i.own_line and (p_filter='unreturned' or not i.registered)
 ), grouped as (
  select * from filtered where p_filter='unregistered' or rn=1
 ), paged as (
  select * from grouped order by started_at desc,id desc offset (p_page::bigint-1)*25 limit 25
 )
 select jsonb_build_object('total',(select count(*) from grouped),'rows',coalesce((select jsonb_agg(to_jsonb(p)-'rn'-'source_extension_id'-'number_key' order by started_at desc,id desc) from paged p),'[]'::jsonb)) into result;
 return result;
end $$;
revoke all on function public.pbx_operator_filtered_calls_v1(uuid,timestamptz,timestamptz,text,text,integer) from public,anon,authenticated;
grant execute on function public.pbx_operator_filtered_calls_v1(uuid,timestamptz,timestamptz,text,text,integer) to authenticated;
commit;