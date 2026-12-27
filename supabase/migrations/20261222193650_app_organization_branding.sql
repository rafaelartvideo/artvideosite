-- Aplicativo Union World: logo de cada empresa do usuário (seletor de empresas e área interna).
-- Só devolve empresas ativas que o usuário autenticado pode acessar e apenas arquivos do bucket
-- público de ativos (public-assets); logos privados nunca são expostos por esta função.
create or replace function public.app_organization_branding_v1()
returns table (organization_id uuid, organization_name text, logo_path text, menu_logo_path text)
language sql
stable
security definer
set search_path = ''
as $$
  select
    o.id,
    o.name,
    case when lm.bucket_id = 'public-assets' then lm.storage_path end,
    case when mm.bucket_id = 'public-assets' then mm.storage_path end
  from public.organizations o
  left join public.organization_company_settings s on s.organization_id = o.id
  left join public.media lm on lm.id = s.logo_media_id
  left join public.media mm on mm.id = s.menu_logo_media_id
  where o.status = 'active'
    and auth.uid() is not null
    and private.can_access_organization(o.id);
$$;

revoke all on function public.app_organization_branding_v1() from public, anon;
grant execute on function public.app_organization_branding_v1() to authenticated;
