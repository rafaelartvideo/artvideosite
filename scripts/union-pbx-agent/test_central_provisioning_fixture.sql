-- Disposable PostgreSQL only. Fixture mínima para o teste do provisionamento automático.
-- Em produção estas funções vêm do baseline; aqui apenas a regra de associação é reproduzida.
\set ON_ERROR_STOP on
create function private.is_organization_member(p_organization_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.organization_members m
  where m.organization_id=p_organization_id and m.user_id=(select auth.uid()) and m.status='active');
$$;
create function private.has_effective_organization_permission(p_organization_id uuid, p_permission_key text)
returns boolean language sql stable security definer set search_path='' as $$
 select private.is_organization_member(p_organization_id);
$$;
