begin;
set local lock_timeout='5s';
set local statement_timeout='90s';
-- Ignore placeholders, never use a number as a named contact.
create or replace function private.pbx_identity_name_v4(p_name text,p_phone text)
returns text language sql immutable set search_path='' as $$
 select case when nullif(btrim(p_name),'') is null or lower(btrim(p_name)) in ('contato whatsapp','número não identificado','numero nao identificado','desconhecido') or (btrim(p_name) ~ '^[+0-9 ().-]+$' and private.pbx_phone_key_v3(p_name)=p_phone) then null else left(btrim(p_name),160) end
$$;
-- One tenant-scoped name resolver for the phonebook and every paged call lookup.
-- No external network, no changes to contact names, no invented CRM links.
create or replace function private.pbx_saved_identities_v4(p_org uuid,p_numbers text[] default null)
returns table(number text,display_name text,source text)
language sql stable set search_path='' as $$
 with crm_raw as (
  select public.customer_whatsapp_canonical_v1(c.phone) phone,c.id,coalesce(nullif(btrim(c.full_name),''),nullif(btrim(c.trade_name),''),nullif(btrim(c.legal_name),'')) name,c.updated_at from public.customers c where c.organization_id=p_org and c.phone is not null and (p_numbers is null or public.customer_whatsapp_canonical_v1(c.phone)=any(p_numbers))
  union all
  select public.customer_whatsapp_canonical_v1(c.whatsapp),c.id,coalesce(nullif(btrim(c.full_name),''),nullif(btrim(c.trade_name),''),nullif(btrim(c.legal_name),'')),c.updated_at from public.customers c where c.organization_id=p_org and c.whatsapp is not null and (p_numbers is null or public.customer_whatsapp_canonical_v1(c.whatsapp)=any(p_numbers))
 ), crm as (
  select phone,min(name) name,max(updated_at) updated_at,count(distinct id) matches from crm_raw where phone is not null group by phone
 ), pbx as (
  select c.phone_key phone,private.pbx_identity_name_v4(c.display_name,c.phone_key) name,c.updated_at from public.pbx_contacts c where c.organization_id=p_org and (p_numbers is null or c.phone_key=any(p_numbers))
 ), wa as (
  select public.customer_whatsapp_canonical_v1(c.contact_phone) phone,c.display_name,c.device_name,c.imported_name,c.profile_name,c.wuzapi_verified_saved,c.updated_at from public.union_whatsapp_contacts c where c.organization_id=p_org and c.contact_phone is not null and (p_numbers is null or public.customer_whatsapp_canonical_v1(c.contact_phone)=any(p_numbers))
 ), conversations as (
  select public.customer_whatsapp_canonical_v1(c.contact_phone) phone,c.contact_name,r.name resolved_name,r.source resolved_source,coalesce(r.updated_at,c.updated_at) updated_at
  from public.union_whatsapp_conversations c left join public.union_whatsapp_resolved_names r on r.conversation_id=c.id and r.audience='inbox'
  where c.organization_id=p_org and c.contact_phone is not null and (p_numbers is null or public.customer_whatsapp_canonical_v1(c.contact_phone)=any(p_numbers))
 ), candidates as (
  select c.phone,case when c.matches=1 then private.pbx_identity_name_v4(c.name,c.phone) end name,'crm'::text source,1 priority,c.updated_at from crm c
  union all select c.phone,c.name,'pbx',2,c.updated_at from pbx c
  union all select c.phone,private.pbx_identity_name_v4(c.display_name,c.phone),'whatsapp',3,c.updated_at from wa c
  union all select c.phone,coalesce(private.pbx_identity_name_v4(c.device_name,c.phone),case when c.wuzapi_verified_saved then private.pbx_identity_name_v4(c.imported_name,c.phone) end,private.pbx_identity_name_v4(c.profile_name,c.phone)),'whatsapp',4,c.updated_at from wa c
  union all select c.phone,private.pbx_identity_name_v4(c.resolved_name,c.phone),'whatsapp',case when c.resolved_source='manual' then 3 when c.resolved_source in ('device','imported','profile') then 4 else 5 end,c.updated_at from conversations c where c.resolved_source is distinct from 'phone'
  union all select c.phone,private.pbx_identity_name_v4(c.contact_name,c.phone),'whatsapp',5,c.updated_at from conversations c
 ), known as (
  select distinct c.phone from candidates c where c.phone is not null
  union select n from unnest(p_numbers) n where n is not null
 ), legacy as (
  select k.phone,private.pbx_identity_name_v4(s.name,k.phone) name,'whatsapp'::text source,6 priority,s.updated_at from known k join public.sac_digital_contacts s on s.organization_id=p_org and s.phone in (k.phone,substring(k.phone from 3),'+'||k.phone)
 ), all_names as (
  select * from candidates union all select * from legacy
 ), chosen as (
  select distinct on (n.phone) n.phone,n.name,n.source from all_names n where n.phone is not null and n.name is not null order by n.phone,n.priority,n.updated_at desc nulls last,n.name
 )
 select k.phone,coalesce(n.name,k.phone),coalesce(n.source,case when exists(select 1 from crm c where c.phone=k.phone and c.matches=1) then 'crm' when exists(select 1 from pbx p where p.phone=k.phone) then 'pbx' when exists(select 1 from wa w where w.phone=k.phone) or exists(select 1 from conversations c where c.phone=k.phone) then 'whatsapp' else null end) from known k left join chosen n on n.phone=k.phone;
$$;
revoke all on function private.pbx_identity_name_v4(text,text),private.pbx_saved_identities_v4(uuid,text[]) from public,anon,authenticated;
grant execute on function private.pbx_identity_name_v4(text,text),private.pbx_saved_identities_v4(uuid,text[]) to service_role;
create or replace function public.pbx_resolve_cached_contacts_v2(p_organization_id uuid,p_numbers text[])
returns table(number text,display_name text,source text,avatar_path text) language sql stable set search_path='' as $$
 with wanted as (
  select distinct left(btrim(n),32) number,private.pbx_phone_key_v3(n) phone from unnest(p_numbers) n
  where cardinality(p_numbers) between 1 and 12 and char_length(n) between 10 and 32 and private.pbx_phone_key_v3(n) is not null
 ), resolved as (
  select * from private.pbx_saved_identities_v4(p_organization_id,coalesce((select array_agg(distinct w.phone) from wanted w),'{}'::text[]))
 ), avatars as (
  select * from public.crm_saved_avatar_paths_v1(p_organization_id,coalesce((select array_agg(distinct w.phone) from wanted w),'{}'::text[]))
 )
 select w.number,r.display_name,r.source,a.storage_path from wanted w left join resolved r on r.number=w.phone left join avatars a on a.number=w.phone;
$$;
revoke all on function public.pbx_resolve_cached_contacts_v2(uuid,text[]) from public,anon,authenticated;
grant execute on function public.pbx_resolve_cached_contacts_v2(uuid,text[]) to service_role;
create or replace function public.pbx_directory_page_v3(p_organization_id uuid,p_search text default '',p_page integer default 1,p_page_size integer default 25)
returns jsonb language sql stable security invoker set search_path='' as $$
 with unique_contacts as materialized (
  select r.number,r.display_name name,coalesce(r.source,'pbx') source from private.pbx_saved_identities_v4(p_organization_id,null) r
  where not private.pbx_is_own_number_v3(p_organization_id,r.number)
 ), matched as (
  select * from unique_contacts where coalesce(p_search,'')='' or name ilike '%'||left(p_search,45)||'%' or number like '%'||left(p_search,45)||'%'
 ), paged as (
  select * from matched order by lower(name),number limit greatest(1,least(coalesce(p_page_size,25),50))
  offset (greatest(coalesce(p_page,1),1)::bigint-1)*greatest(1,least(coalesce(p_page_size,25),50))
 )
 select jsonb_build_object('contacts',coalesce((select jsonb_agg(to_jsonb(p) order by lower(p.name),p.number) from paged p),'[]'::jsonb),'total',(select count(*) from unique_contacts),'matched',(select count(*) from matched));
$$;
revoke all on function public.pbx_directory_page_v3(uuid,text,integer,integer) from public,anon,authenticated;
grant execute on function public.pbx_directory_page_v3(uuid,text,integer,integer) to service_role;

-- CRM names are preferred for authorized inbox users, manual names remain the account-scoped fallback.
create or replace function private.wa_refresh_resolved_name(p_id uuid,p_notify boolean default false)
returns void language plpgsql security definer set search_path=pg_catalog,public,private as $$
declare c public.union_whatsapp_conversations%rowtype;
  k public.union_whatsapp_contacts%rowtype;
  crm record; public_name text; public_source text; changed boolean:=false; affected integer;
begin
  select * into c from public.union_whatsapp_conversations where id=p_id;
  if not found then return; end if;
  select * into k from public.union_whatsapp_contacts where organization_id=c.organization_id
    and channel_id=c.channel_id and account_phone=c.account_phone and chat_jid=c.chat_jid;
  if nullif(btrim(k.display_name),'') is not null then public_name:=k.display_name; public_source:='manual';
  elsif nullif(btrim(k.device_name),'') is not null then public_name:=k.device_name; public_source:='device';
  elsif k.wuzapi_verified_saved and nullif(btrim(k.imported_name),'') is not null then public_name:=k.imported_name; public_source:='imported';
  elsif nullif(btrim(k.profile_name),'') is not null then public_name:=k.profile_name; public_source:='profile';
  elsif nullif(btrim(c.contact_name),'') is not null and c.contact_name<>'Contato WhatsApp'
    and (c.contact_name !~ '^[+0-9 ()-]+$' or regexp_replace(c.contact_name,'[^0-9]','','g') is distinct from regexp_replace(coalesce(c.contact_phone,''),'[^0-9]','','g'))
    then public_name:=c.contact_name; public_source:='conversation';
  else public_name:=coalesce(nullif(btrim(c.contact_phone),''),'Contato WhatsApp'); public_source:='phone';
  end if;
  insert into public.union_whatsapp_resolved_names(conversation_id,audience,name,source)
  values(c.id,'inbox',left(btrim(public_name),160),public_source)
  on conflict(conversation_id,audience) do update set name=excluded.name,source=excluded.source,updated_at=now()
    where (union_whatsapp_resolved_names.name,union_whatsapp_resolved_names.source)
      is distinct from (excluded.name,excluded.source);
  get diagnostics affected=row_count; changed:=affected>0;
  select * into crm from private.wa_name_crm(c.organization_id,c.contact_phone) ;
  if crm.customer_id is not null then
    insert into public.union_whatsapp_resolved_names(conversation_id,audience,name,source,customer_id)
    values(c.id,'crm',left(btrim(crm.name),160),'crm',crm.customer_id)
    on conflict(conversation_id,audience) do update set name=excluded.name,customer_id=excluded.customer_id,updated_at=now()
      where (union_whatsapp_resolved_names.name,union_whatsapp_resolved_names.customer_id)
        is distinct from (excluded.name,excluded.customer_id);
  else
    delete from public.union_whatsapp_resolved_names where conversation_id=c.id and audience='crm';
  end if;
  get diagnostics affected=row_count; changed:=changed or affected>0;
  if p_notify and changed then
    update public.union_whatsapp_conversations set updated_at=now() where id=c.id;
  end if;
end $$;
do $$ declare v uuid; begin
 for v in select c.id from public.union_whatsapp_conversations c join public.union_whatsapp_resolved_names r on r.conversation_id=c.id and r.audience='inbox' and r.source='manual' loop
  perform private.wa_refresh_resolved_name(v,true);
 end loop;
end $$;
notify pgrst,'reload schema';
commit;
