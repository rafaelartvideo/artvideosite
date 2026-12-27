create or replace function public.crm_saved_avatar_paths_v1(p_organization_id uuid,p_numbers text[])
returns table(number text,storage_path text)
language sql stable security invoker set search_path='' as $$
with wanted as materialized (
 select distinct public.customer_whatsapp_canonical_v1(n) phone from unnest(p_numbers) n
 where cardinality(p_numbers) between 1 and 100 and public.customer_whatsapp_canonical_v1(n) is not null
), verified as materialized (
 select distinct n.organization_id,n.channel_id,n.account_phone,m->>'jid' chat_jid,
 public.customer_whatsapp_canonical_v1(m->>'query') phone
 from public.union_whatsapp_number_check_cache n
 cross join lateral jsonb_array_elements(case when jsonb_typeof(n.provider_result->'matches')='array' then n.provider_result->'matches' else '[]'::jsonb end) m
 where n.organization_id=p_organization_id and n.provider_result->>'status'='verified'
 and m->>'jid' ~ '^[0-9]{5,20}@(lid|s[.]whatsapp[.]net)$'
 and public.customer_whatsapp_canonical_v1(m->>'query') is not null
), verified_unique as materialized (
 select v.* from verified v where not exists(select 1 from verified x where x.organization_id=v.organization_id and x.channel_id=v.channel_id and x.account_phone=v.account_phone and x.phone=v.phone and x.chat_jid<>v.chat_jid)
), directory as materialized (
 select c.organization_id,c.channel_id,c.account_phone,c.chat_jid,public.customer_whatsapp_canonical_v1(c.contact_phone) phone from public.union_whatsapp_contacts c where c.organization_id=p_organization_id
 union
 select c.organization_id,c.channel_id,c.account_phone,c.chat_jid,public.customer_whatsapp_canonical_v1(c.contact_phone) from public.union_whatsapp_conversations c where c.organization_id=p_organization_id
), identities as materialized (
 select d.* from directory d where d.phone in (select phone from wanted)
 union
 select c.organization_id,c.channel_id,c.account_phone,c.chat_jid,public.customer_whatsapp_canonical_v1(c.contact_phone) from public.union_whatsapp_order_contacts c where c.organization_id=p_organization_id and public.customer_whatsapp_canonical_v1(c.contact_phone) in (select phone from wanted)
 union
 select v.* from verified_unique v where v.phone in (select phone from wanted)
), matches as (
 select i.phone,a.storage_path,a.checked_at from identities i
 join public.union_whatsapp_avatar_cache a on a.organization_id=i.organization_id and a.channel_id=i.channel_id and a.account_phone=i.account_phone and a.chat_jid=i.chat_jid
 where a.storage_path is not null and a.storage_path like p_organization_id::text||'/'||a.channel_id::text||'/avatars/%'
 and not exists (
  select 1 from directory d where d.organization_id=i.organization_id and d.channel_id=i.channel_id and d.account_phone=i.account_phone and d.chat_jid=i.chat_jid
  and d.phone is not null and d.phone<>i.phone
  and not exists (
   select 1 from verified_unique x join verified_unique y on y.organization_id=x.organization_id and y.channel_id=x.channel_id and y.account_phone=x.account_phone and y.chat_jid=x.chat_jid
   where x.organization_id=i.organization_id and x.channel_id=i.channel_id and x.account_phone=i.account_phone and x.chat_jid=i.chat_jid and x.phone=i.phone and y.phone=d.phone
  )
 )
 union all
 select w.phone,a.storage_path,a.checked_at from wanted w join public.union_whatsapp_avatar_cache a on a.organization_id=p_organization_id and a.chat_jid in(w.phone||'@s.whatsapp.net',w.phone||'@c.us')
 where a.storage_path is not null and a.storage_path like p_organization_id::text||'/'||a.channel_id::text||'/avatars/%'
)
select distinct on(m.phone) m.phone,m.storage_path from matches m order by m.phone,m.checked_at desc,m.storage_path;
$$;
revoke all on function public.crm_saved_avatar_paths_v1(uuid,text[]) from public,anon,authenticated;
grant execute on function public.crm_saved_avatar_paths_v1(uuid,text[]) to service_role;