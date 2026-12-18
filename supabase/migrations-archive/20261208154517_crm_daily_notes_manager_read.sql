begin;
-- Gestão segue o perfil ativo do atendimento e a permissão de visão geral.
create function private.can_view_crm_team_daily_notes(p_org uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and private.is_organization_member(p_org)
 and private.has_tenant_module_permission(p_org,'whatsapp','whatsapp.inbox.view')
 and private.union_whatsapp_staff_role(p_org) in ('manager','both')
 and coalesce((select r.enabled from public.union_whatsapp_role_permissions r
 where r.organization_id=p_org and r.staff_role=private.union_whatsapp_staff_role(p_org)
 and r.capability='view_all'),true)
$$;
revoke all on function private.can_view_crm_team_daily_notes(uuid) from public,anon;
grant execute on function private.can_view_crm_team_daily_notes(uuid) to authenticated;
create policy daily_notes_manager_read on public.crm_daily_notes for select to authenticated using(
 private.can_view_crm_team_daily_notes(organization_id)
 and (entity_record_id is null or exists(select 1 from public.entity_records r where r.id=entity_record_id and r.organization_id=crm_daily_notes.organization_id))
 and (order_history_note_id is null or exists(select 1 from public.service_order_history_notes n where n.id=order_history_note_id and n.organization_id=crm_daily_notes.organization_id))
);
create function public.can_view_team_daily_notes_v1(p_organization_id uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce(private.can_view_crm_team_daily_notes(p_organization_id),false)
$$;
revoke all on function public.can_view_team_daily_notes_v1(uuid) from public,anon;
grant execute on function public.can_view_team_daily_notes_v1(uuid) to authenticated;

-- Somente nomes dos autores que o gestor está autorizado a consultar.
create function public.list_crm_daily_note_authors_v1(p_organization_id uuid)
returns table(id uuid,name text) language sql stable security invoker set search_path='' as $$
 select a.owner_id,coalesce(nullif(p.full_name,''),nullif(p.username,''),'Operador')
 from (select distinct n.owner_id from public.crm_daily_notes n where n.organization_id=p_organization_id
 and private.can_view_crm_team_daily_notes(p_organization_id)) a
 left join public.profiles p on p.id=a.owner_id
 order by 2,1
$$;
revoke all on function public.list_crm_daily_note_authors_v1(uuid) from public,anon;
grant execute on function public.list_crm_daily_note_authors_v1(uuid) to authenticated;
notify pgrst,'reload schema';
commit;