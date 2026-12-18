CREATE OR REPLACE FUNCTION public.search_registration_page_v3(p_organization_id uuid, p_page integer DEFAULT 1, p_page_size integer DEFAULT 10, p_name_search text DEFAULT ''::text, p_document_search text DEFAULT ''::text, p_role text DEFAULT ''::text, p_status text DEFAULT 'all'::text, p_sort text DEFAULT ''::text, p_employee_only boolean DEFAULT false, p_created_by uuid DEFAULT NULL::uuid, p_system_only boolean DEFAULT false, p_created_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_created_to timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with access_context as materialized (
    select
      (select auth.uid()) as user_id,
      private.has_effective_organization_permission(
        p_organization_id,
        'customers.view'
      ) as can_view
  ),
  search_values as materialized (
    select
      lower(trim(coalesce(p_name_search, ''))) as name_needle,
      lower(trim(coalesce(p_document_search, ''))) as document_needle,
      regexp_replace(coalesce(p_document_search, ''), '[^0-9]', '', 'g') as document_digits
  ),
  filtered as materialized (
    select
      entity.id,
      entity.organization_id,
      entity.person_type,
      entity.name,
      entity.legal_name,
      entity.trade_name,
      entity.document,
      entity.phone,
      entity.whatsapp,
      entity.is_active,
      entity.legacy_employee_id,
      entity.legacy_customer_id,
      entity.registration_source,
      entity.created_at,
      entity.updated_at
    from public.entities entity
    cross join access_context access
    cross join search_values search
    where access.user_id is not null
      and access.can_view
      and entity.organization_id = p_organization_id
      and (
        not p_employee_only
        or exists (
          select 1
          from public.entity_roles entity_role
          where entity_role.entity_id = entity.id
            and entity_role.role = 'employee'
            and entity_role.is_active
        )
      )
      and (
        coalesce(p_role, '') in ('', 'all')
        or exists (
          select 1
          from public.entity_roles entity_role
          where entity_role.entity_id = entity.id
            and entity_role.role = p_role
            and entity_role.is_active
        )
      )
      and (
        coalesce(p_status, 'all') = 'all'
        or (p_status = 'active' and entity.is_active)
        or (p_status = 'inactive' and not entity.is_active)
      )
      and (p_created_by is null or entity.created_by = p_created_by)
      and (not coalesce(p_system_only, false) or entity.created_by is null)
      and (p_created_from is null or entity.created_at >= p_created_from)
      and (p_created_to is null or entity.created_at < p_created_to)
      and (
        search.name_needle = ''
        or lower(coalesce(entity.name, '')) like '%' || search.name_needle || '%'
        or lower(coalesce(entity.legal_name, '')) like '%' || search.name_needle || '%'
        or lower(coalesce(entity.trade_name, '')) like '%' || search.name_needle || '%'
      )
      and (
        search.document_needle = ''
        or lower(coalesce(entity.document, '')) like '%' || search.document_needle || '%'
        or (
          search.document_digits <> ''
          and regexp_replace(coalesce(entity.document, ''), '[^0-9]', '', 'g')
              like '%' || search.document_digits || '%'
        )
      )
  ),
  paged as materialized (
    select filtered.*
    from filtered
    order by
      case when p_sort = 'name_desc' then filtered.name end desc nulls last,
      case when p_sort = 'newest' then filtered.created_at end desc,
      case when p_sort = 'oldest' then filtered.created_at end asc,
      case when coalesce(p_sort, '') in ('', 'name_asc') then filtered.name end asc nulls last,
      filtered.id
    limit greatest(1, p_page_size)
    offset ((greatest(1, p_page) - 1) * greatest(1, p_page_size))
  )
  select jsonb_build_object(
    'total', (select count(*)::bigint from filtered),
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', entity.id,
          'organization_id', entity.organization_id,
          'person_type', entity.person_type,
          'name', entity.name,
          'legal_name', entity.legal_name,
          'trade_name', entity.trade_name,
          'document', entity.document,
          'phone', entity.phone,
          'whatsapp', entity.whatsapp,
          'is_active', entity.is_active,
          'legacy_employee_id', entity.legacy_employee_id,
          'legacy_customer_id', entity.legacy_customer_id,
          'registration_source', entity.registration_source,
          'created_at', entity.created_at,
          'updated_at', entity.updated_at,
          'roles', coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'role', role.role,
                'is_active', role.is_active
              )
              order by role.role
            )
            from public.entity_roles role
            where role.entity_id = entity.id
          ), '[]'::jsonb),
          'employee_details', coalesce((
            select jsonb_agg(
              jsonb_build_object('profile_id', details.profile_id)
            )
            from public.entity_employee_details details
            where details.entity_id = entity.id
          ), '[]'::jsonb),
          'legacy_employee', case
            when employee.id is null then null
            else jsonb_build_object(
              'id', employee.id,
              'profile_id', employee.profile_id,
              'is_active', employee.is_active,
              'field_tracking_prompt_on_login', employee.field_tracking_prompt_on_login
            )
          end
        )
        order by
          case when p_sort = 'name_desc' then entity.name end desc nulls last,
          case when p_sort = 'newest' then entity.created_at end desc,
          case when p_sort = 'oldest' then entity.created_at end asc,
          case when coalesce(p_sort, '') in ('', 'name_asc') then entity.name end asc nulls last,
          entity.id
      )
      from paged entity
      left join public.employees employee
        on employee.id = entity.legacy_employee_id
       and employee.organization_id = p_organization_id
    ), '[]'::jsonb)
  );
$function$;
create or replace function public.crm_saved_avatar_paths_v1(p_organization_id uuid,p_numbers text[])
returns table(number text,storage_path text)
language sql stable security invoker set search_path='' as $$
with wanted as materialized (
 select distinct public.customer_whatsapp_canonical_v1(n) as phone
 from unnest(p_numbers) n where cardinality(p_numbers) between 1 and 100
 and public.customer_whatsapp_canonical_v1(n) is not null
), identities as materialized (
 select c.organization_id,c.channel_id,c.account_phone,c.chat_jid,public.customer_whatsapp_canonical_v1(c.contact_phone) as phone
 from public.union_whatsapp_contacts c where c.organization_id=p_organization_id
 and public.customer_whatsapp_canonical_v1(c.contact_phone) in (select phone from wanted)
 union
 select c.organization_id,c.channel_id,c.account_phone,c.chat_jid,public.customer_whatsapp_canonical_v1(c.contact_phone)
 from public.union_whatsapp_conversations c where c.organization_id=p_organization_id
 and public.customer_whatsapp_canonical_v1(c.contact_phone) in (select phone from wanted)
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
$$;
revoke all on function public.crm_saved_avatar_paths_v1(uuid,text[]) from public,anon,authenticated;
grant execute on function public.crm_saved_avatar_paths_v1(uuid,text[]) to service_role;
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
           nullif(btrim(pbx.display_name),''),
           nullif(btrim(whatsapp.display_name),''),
           nullif(btrim(whatsapp.device_name),''),
           nullif(btrim(whatsapp.imported_name),''),
           nullif(btrim(whatsapp.profile_name),'')) as display_name,
  case when customer.id is not null then 'crm'
       when pbx.id is not null then 'pbx'
       when whatsapp.id is not null then 'whatsapp' else null end as source,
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
