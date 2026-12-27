create or replace function private.internal_chat_recipient_active(p_org uuid,p_user uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select private.internal_chat_allowed(p_org,'internal_chat.use')
 and private.internal_chat_member_permission(p_org,p_user,'internal_chat.use')
 and exists (
  select 1 from public.entities e
  join public.entity_roles er on er.entity_id=e.id and er.role='employee' and er.is_active
  left join public.entity_employee_details ed on ed.entity_id=e.id
  left join public.employees legacy on legacy.id=e.legacy_employee_id and legacy.organization_id=e.organization_id
  where e.organization_id=p_org and e.is_active
   and (ed.profile_id=p_user or legacy.profile_id=p_user)
   and (legacy.id is null or legacy.is_active)
 );
$$;
