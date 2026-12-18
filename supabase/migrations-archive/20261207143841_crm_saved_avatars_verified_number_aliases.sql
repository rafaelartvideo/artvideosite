CREATE OR REPLACE FUNCTION public.crm_saved_avatar_paths_v1(p_organization_id uuid, p_numbers text[])
 RETURNS TABLE(number text, storage_path text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
with wanted as materialized (
 select distinct public.customer_whatsapp_canonical_v1(n) as phone
 from unnest(p_numbers) n where cardinality(p_numbers) between 1 and 100
 and public.customer_whatsapp_canonical_v1(n) is not null
), verified as materialized (
 select n.organization_id,n.channel_id,n.account_phone,m->>'jid' as chat_jid,
 public.customer_whatsapp_canonical_v1(m->>'query') as phone
 from public.union_whatsapp_number_check_cache n
 cross join lateral jsonb_array_elements(case when jsonb_typeof(n.provider_result->'matches')='array' then n.provider_result->'matches' else '[]'::jsonb end) m
 where n.organization_id=p_organization_id and n.provider_result->>'status'='verified'
 and m->>'jid' ~ '^[0-9]{5,20}@(lid|s\.whatsapp\.net)$'
 and public.customer_whatsapp_canonical_v1(m->>'query') in (select phone from wanted)
 and not exists (
 select 1 from jsonb_array_elements(case when jsonb_typeof(n.provider_result->'matches')='array' then n.provider_result->'matches' else '[]'::jsonb end) other
 where other->>'query'=m->>'query' and other->>'jid'<>m->>'jid'
 )
), identities as materialized (
 select c.organization_id,c.channel_id,c.account_phone,c.chat_jid,public.customer_whatsapp_canonical_v1(c.contact_phone) as phone
 from public.union_whatsapp_contacts c where c.organization_id=p_organization_id
 and public.customer_whatsapp_canonical_v1(c.contact_phone) in (select phone from wanted)
 union
 select c.organization_id,c.channel_id,c.account_phone,c.chat_jid,public.customer_whatsapp_canonical_v1(c.contact_phone)
 from public.union_whatsapp_conversations c where c.organization_id=p_organization_id
 and public.customer_whatsapp_canonical_v1(c.contact_phone) in (select phone from wanted)
 union
 select c.organization_id,c.channel_id,c.account_phone,c.chat_jid,public.customer_whatsapp_canonical_v1(c.contact_phone)
 from public.union_whatsapp_order_contacts c where c.organization_id=p_organization_id
 and public.customer_whatsapp_canonical_v1(c.contact_phone) in (select phone from wanted)
 union
 select v.organization_id,v.channel_id,v.account_phone,v.chat_jid,v.phone from verified v
 where not exists(select 1 from verified v2 where v2.organization_id=v.organization_id and v2.channel_id=v.channel_id and v2.account_phone=v.account_phone and v2.phone=v.phone and v2.chat_jid<>v.chat_jid)
), matches as (
 select i.phone,a.storage_path,a.checked_at from identities i
 join public.union_whatsapp_avatar_cache a on a.organization_id=i.organization_id
 and a.channel_id=i.channel_id and a.account_phone=i.account_phone and a.chat_jid=i.chat_jid
 where a.storage_path is not null and a.storage_path like p_organization_id::text||'/'||a.channel_id::text||'/avatars/%'
 and not exists (
 select 1 from public.union_whatsapp_contacts c
 where c.organization_id=i.organization_id and c.channel_id=i.channel_id and c.account_phone=i.account_phone and c.chat_jid=i.chat_jid
 and public.customer_whatsapp_canonical_v1(c.contact_phone) is not null
 and public.customer_whatsapp_canonical_v1(c.contact_phone)<>i.phone
 )
 and not exists (
 select 1 from public.union_whatsapp_conversations c
 where c.organization_id=i.organization_id and c.channel_id=i.channel_id and c.account_phone=i.account_phone and c.chat_jid=i.chat_jid
 and public.customer_whatsapp_canonical_v1(c.contact_phone) is not null
 and public.customer_whatsapp_canonical_v1(c.contact_phone)<>i.phone
 )
 union all
 select w.phone,a.storage_path,a.checked_at from wanted w
 join public.union_whatsapp_avatar_cache a on a.organization_id=p_organization_id
 and a.chat_jid in (w.phone||'@s.whatsapp.net',w.phone||'@c.us')
 where a.storage_path is not null and a.storage_path like p_organization_id::text||'/'||a.channel_id::text||'/avatars/%'
)
select distinct on (m.phone) m.phone,m.storage_path from matches m
order by m.phone,m.checked_at desc,m.storage_path;
$function$;
