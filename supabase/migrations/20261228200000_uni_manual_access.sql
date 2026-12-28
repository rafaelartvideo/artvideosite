-- O Uni é concedido pessoa a pessoa (ou por cargo, de propósito, na tela de Funções).
-- Sem isto, ligar qualquer outro módulo ou criar um cargo "Gestor" entregaria uni.* a todos os
-- Gestores da empresa que já tem o Uni. O restante do provisionamento dos Gestores não muda.
begin;

create or replace function private.provision_gestor_role_permissions(p_organization_id uuid default null, p_permission_id uuid default null)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  insert into public.role_permissions (role_id, permission_id)
  select role_row.id, permission_row.id
  from public.roles role_row
  join public.organizations organization
    on organization.id = role_row.organization_id
  cross join public.permissions permission_row
  where (p_organization_id is null or role_row.organization_id = p_organization_id)
    and (p_permission_id is null or permission_row.id = p_permission_id)
    and permission_row.key not like 'uni.%'
    and lower(btrim(role_row.name)) in ('gestor','gestor do sistema')
    and role_row.is_active
    and organization.status = 'active'
    and private.permission_belongs_to_organization(role_row.organization_id, permission_row.key)
  on conflict (role_id, permission_id) do nothing;
end;
$function$;

commit;
