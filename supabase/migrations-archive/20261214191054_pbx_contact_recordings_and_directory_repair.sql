begin;
-- Use the same Brazilian phone identity for incoming/outgoing calls and the address book.
create or replace function private.pbx_phone_key_v3(p_phone text) returns text language sql immutable set search_path='' as $$
 select public.customer_whatsapp_canonical_v1(regexp_replace(regexp_replace(coalesce(p_phone,''),'[^0-9]','','g'),'^0(?=(55[1-9][0-9]{9,10}|[1-9][0-9]{9,10})$)',''));
$$;
create or replace function private.pbx_is_own_number_v3(p_org uuid,p_phone text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from private.pbx_universal_configs c cross join lateral jsonb_array_elements(c.document->'dids') d
 where c.organization_id=p_org and private.pbx_phone_key_v3(d->>'number')=private.pbx_phone_key_v3(p_phone))
 or exists(select 1 from private.pbx_operator_line_aliases a where a.organization_id=p_org and private.pbx_phone_key_v3(p_phone) in(private.pbx_phone_key_v3(a.configured_number),private.pbx_phone_key_v3(a.public_number)))
 or (private.is_platform_organization(p_org) and private.pbx_phone_key_v3(p_phone)='551142901575');
$$;
revoke all on function private.pbx_phone_key_v3(text),private.pbx_is_own_number_v3(uuid,text) from public,anon,authenticated;
-- Persist external parties from call events, never overwrite a manually saved name or notes.
create or replace function private.pbx_remember_call_contact_v3() returns trigger language plpgsql security definer set search_path='' as $$
declare k text;
begin
 if new.direction not in ('inbound','outbound') then return new; end if;
 k:=private.pbx_phone_key_v3(case when new.direction='inbound' then new.source else new.destination end);
 if k is not null and not private.pbx_is_own_number_v3(new.organization_id,k) then
  insert into public.pbx_contacts(organization_id,phone,display_name)
  values(new.organization_id,k,k) on conflict(organization_id,phone_key) do nothing;
 end if;
 return new;
end $$;
revoke all on function private.pbx_remember_call_contact_v3() from public,anon,authenticated;
create or replace trigger pbx_remember_call_contact_v3 after insert or update of source,destination,direction on public.pbx_call_logs
 for each row execute function private.pbx_remember_call_contact_v3();
-- Recover historical calls once, including unanswered calls. Existing contacts stay intact.
insert into public.pbx_contacts(organization_id,phone,display_name)
select distinct organization_id,k,k from (
 select organization_id,private.pbx_phone_key_v3(case when direction='inbound' then source else destination end) k
 from public.pbx_call_logs where direction in('inbound','outbound')
) numbers where k is not null and not private.pbx_is_own_number_v3(organization_id,k)
on conflict(organization_id,phone_key) do nothing;

-- Authoritative, paged directory; deduplicate before search/pagination.
create or replace function public.pbx_directory_page_v3(p_organization_id uuid,p_search text default '',p_page integer default 1,p_page_size integer default 25)
returns jsonb language sql stable security definer set search_path='' as $$
 with entries as (
 select private.pbx_phone_key_v3(v.phone) number,c.full_name name,'crm' source,1 priority,c.updated_at
 from public.customers c cross join lateral(values(c.phone),(c.whatsapp)) v(phone) where c.organization_id=p_organization_id
 union all
 select c.phone_key,c.display_name,'pbx',case when c.display_name=c.phone_key then 4 else 2 end,c.updated_at
 from public.pbx_contacts c where c.organization_id=p_organization_id
 union all
 select private.pbx_phone_key_v3(c.contact_phone),coalesce(nullif(btrim(c.display_name),''),nullif(btrim(c.device_name),''),nullif(btrim(c.imported_name),''),nullif(btrim(c.profile_name),'')),'whatsapp',3,c.updated_at
 from public.union_whatsapp_contacts c where c.organization_id=p_organization_id
 ), unique_contacts as (
 select distinct on(number) number,coalesce(nullif(btrim(name),''),number) name,source from entries
 where number is not null and not private.pbx_is_own_number_v3(p_organization_id,number)
 order by number,priority,updated_at desc nulls last,name
 ), matched as (
 select * from unique_contacts where coalesce(p_search,'')='' or name ilike '%'||left(p_search,45)||'%' or number like '%'||left(p_search,45)||'%'
 ), paged as (
 select * from matched order by lower(name),number limit greatest(1,least(coalesce(p_page_size,25),50))
 offset (greatest(coalesce(p_page,1),1)::bigint-1)*greatest(1,least(coalesce(p_page_size,25),50))
 )
 select jsonb_build_object('contacts',coalesce((select jsonb_agg(to_jsonb(p) order by lower(p.name),p.number) from paged p),'[]'::jsonb),
 'total',(select count(*) from unique_contacts),'matched',(select count(*) from matched));
$$;
revoke all on function public.pbx_directory_page_v3(uuid,text,integer,integer) from public,anon,authenticated;
grant execute on function public.pbx_directory_page_v3(uuid,text,integer,integer) to service_role;
grant execute on function private.pbx_phone_key_v3(text),private.pbx_is_own_number_v3(uuid,text) to service_role;

create or replace function private.pbx_contact_recordings(p_organization_id uuid,p_phone text,p_page integer,p_page_size integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; lim integer:=greatest(1,least(coalesce(p_page_size,20),50)); offst bigint:=(greatest(coalesce(p_page,1),1)::bigint-1)*lim;
begin
 if auth.uid() is null or not private.pbx_recording_permission(p_organization_id,'pbx.recordings.view') or not private.pbx_has_permission(p_organization_id,'pbx.view') then raise exception 'Forbidden' using errcode='42501'; end if;
 with numbers as (
 select private.pbx_phone_key_v3(p_phone) as phone where private.pbx_phone_key_v3(p_phone) is not null and not private.pbx_is_own_number_v3(p_organization_id,p_phone)
 ), matched as (
 select r.id,r.call_log_id,r.event_id,r.scope,r.status,r.size_bytes,r.duration_seconds,r.expires_at,c.started_at,c.source,c.destination,
 case when r.scope='inbound' then c.source else c.destination end contact_number,
 ext.display_name extension_name,ext.number extension_number,emp.full_name employee_name
 from public.pbx_call_recordings r join public.pbx_call_logs c on c.id=r.call_log_id and c.organization_id=r.organization_id and c.agent_id=r.agent_id
 left join public.pbx_extensions ext on ext.organization_id=r.organization_id and ext.id=case when r.scope='inbound' then c.destination_extension_id else c.source_extension_id end
 left join public.employees emp on emp.organization_id=r.organization_id and emp.id=ext.employee_id
 where r.organization_id=p_organization_id and r.scope in ('inbound','outbound') and r.status='ready' and r.expires_at>now()
 and private.pbx_phone_key_v3(case when r.scope='inbound' then c.source else c.destination end) in(select phone from numbers)
 ), paged as(select * from matched order by started_at desc,id limit lim offset offst)
 select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(p) order by p.started_at desc,p.id) from paged p),'[]'::jsonb),'total',(select count(*) from matched)) into result;
 return result;
end $$;
revoke all on function private.pbx_contact_recordings(uuid,text,integer,integer) from public,anon;
grant execute on function private.pbx_contact_recordings(uuid,text,integer,integer) to authenticated;
create or replace function public.pbx_contact_recordings(p_organization_id uuid,p_phone text,p_page integer default 1,p_page_size integer default 20)
returns jsonb language sql stable security invoker set search_path='' as $$select private.pbx_contact_recordings(p_organization_id,p_phone,p_page,p_page_size);$$;
revoke all on function public.pbx_contact_recordings(uuid,text,integer,integer) from public,anon;
grant execute on function public.pbx_contact_recordings(uuid,text,integer,integer) to authenticated;

CREATE OR REPLACE FUNCTION public.pbx_resolve_cached_contacts_v2(p_organization_id uuid, p_numbers text[])
 RETURNS TABLE(number text, display_name text, source text, avatar_path text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
with input as (
 select distinct left(btrim(raw),32) as number,
  public.customer_whatsapp_canonical_v1(raw) as canonical
 from unnest(p_numbers) as raw
 where cardinality(p_numbers) between 1 and 12
  and char_length(raw) between 10 and 32
  and public.customer_whatsapp_canonical_v1(raw) is not null
)
select input.number,
  coalesce(nullif(btrim(customer.full_name),''),
           nullif(nullif(btrim(pbx.display_name),''),input.canonical),
           nullif(btrim(whatsapp.display_name),''),
           nullif(btrim(whatsapp.device_name),''),
           nullif(btrim(whatsapp.imported_name),''),
           nullif(btrim(whatsapp.profile_name),''),nullif(btrim(pbx.display_name),'')) as display_name,
  case when customer.id is not null then 'crm'
       when pbx.id is not null and pbx.display_name<>input.canonical then 'pbx'
       when whatsapp.id is not null then 'whatsapp' when pbx.id is not null then 'pbx' else null end as source,
  avatar.storage_path
from input
left join lateral (
 select c.id,c.full_name from public.customers c
 where c.organization_id=p_organization_id
  and (public.customer_whatsapp_canonical_v1(c.whatsapp)=input.canonical
       or public.customer_whatsapp_canonical_v1(c.phone)=input.canonical)
 order by c.updated_at desc nulls last limit 1
) customer on true
left join lateral (
 select c.id,c.display_name from public.pbx_contacts c
 where c.organization_id=p_organization_id and c.phone_key=input.canonical
 limit 1
) pbx on true
left join lateral (
 select c.id,c.channel_id,c.account_phone,c.chat_jid,
  c.display_name,c.device_name,c.imported_name,c.profile_name
 from public.union_whatsapp_contacts c
 where c.organization_id=p_organization_id
  and public.customer_whatsapp_canonical_v1(c.contact_phone)=input.canonical
 order by c.updated_at desc limit 1
) whatsapp on true
left join public.crm_saved_avatar_paths_v1(p_organization_id,p_numbers) avatar on avatar.number=input.canonical;
$function$;
commit;
