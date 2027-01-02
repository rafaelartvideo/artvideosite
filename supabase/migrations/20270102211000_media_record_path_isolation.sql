-- Registro em public.media: a empresa do registro precisa ser a empresa do caminho, e só buckets conhecidos
-- são aceitos do navegador. Antes, qualquer membro podia registrar em nome da própria empresa um caminho de
-- outra (ex.: logistics-evidence) e, ao vincular a mídia a uma OS, abrir o arquivo alheio.
-- Comprovante de entrega de venda sai do catálogo público (service-images/<empresa>/) para um bucket privado.

create or replace function private.sales_delivery_proof_access_v1(p_name text, p_mode text)
returns boolean language plpgsql stable security definer set search_path to '' as $$
declare
  v_folders text[] := storage.foldername(p_name);
  v_org uuid;
  v_order uuid;
begin
  if (select auth.uid()) is null or cardinality(v_folders) is distinct from 2 then return false; end if;
  v_org := private.try_uuid(v_folders[1]);
  v_order := private.try_uuid(v_folders[2]);
  if v_org is null or v_order is null or v_org::text <> v_folders[1] or v_order::text <> v_folders[2] then return false; end if;
  if not exists (select 1 from public.sales_orders o where o.id = v_order and o.organization_id = v_org) then return false; end if;
  if private.has_tenant_module_permission(v_org, 'sales', 'sales.delivery.manage') then
    return p_mode in ('read', 'insert') or (p_mode = 'delete' and not exists (
      select 1 from public.media m where m.bucket_id = 'sales-delivery-proofs' and m.storage_path = p_name));
  end if;
  return p_mode = 'read' and private.has_tenant_module_permission(v_org, 'sales', 'sales.view');
end $$;
revoke all on function private.sales_delivery_proof_access_v1(text, text) from public, anon, authenticated, service_role;
grant execute on function private.sales_delivery_proof_access_v1(text, text) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('sales-delivery-proofs', 'sales-delivery-proofs', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
drop policy if exists sales_delivery_proofs_select on storage.objects;
create policy sales_delivery_proofs_select on storage.objects as permissive for select to authenticated
  using (bucket_id = 'sales-delivery-proofs' and private.sales_delivery_proof_access_v1(name, 'read'));
drop policy if exists sales_delivery_proofs_insert on storage.objects;
create policy sales_delivery_proofs_insert on storage.objects as permissive for insert to authenticated
  with check (bucket_id = 'sales-delivery-proofs' and private.sales_delivery_proof_access_v1(name, 'insert'));
drop policy if exists sales_delivery_proofs_delete_orphan on storage.objects;
create policy sales_delivery_proofs_delete_orphan on storage.objects as permissive for delete to authenticated
  using (bucket_id = 'sales-delivery-proofs' and private.sales_delivery_proof_access_v1(name, 'delete'));

create or replace function private.can_insert_media_record(p_organization_id uuid, p_bucket_id text, p_storage_path text, p_uploaded_by uuid)
returns boolean language plpgsql stable security definer set search_path to '' as $$
declare
  v_folders text[] := storage.foldername(p_storage_path);
  v_second uuid;
begin
  if (select auth.uid()) is null or p_organization_id is null or p_storage_path is null
     or p_uploaded_by is distinct from (select auth.uid()) then
    return false;
  end if;

  if p_bucket_id = 'service-images' and p_storage_path like 'orders/%' then
    -- orders/<empresa>/draft|<os>/mobile/... ou orders/<os>/...; "orders/<arquivo>" é o formato antigo.
    if cardinality(v_folders) > 1 then
      v_second := private.try_uuid(v_folders[2]);
      if v_second is null or (v_second <> p_organization_id and not exists (
        select 1 from public.service_orders o where o.id = v_second and o.organization_id = p_organization_id)) then
        return false;
      end if;
    elsif not private.is_organization_member(p_organization_id) then
      return false;
    end if;
    return private.can_upload_service_order_storage_object(p_storage_path);
  end if;

  -- Os demais caminhos começam com o ID da empresa dona do arquivo.
  if coalesce(v_folders[1], '') <> p_organization_id::text then return false; end if;

  if p_bucket_id = 'service-images' then
    return private.can_manage_catalog_storage_object(p_bucket_id, p_storage_path, 'services.create')
      or private.can_manage_catalog_storage_object(p_bucket_id, p_storage_path, 'services.update');
  elsif p_bucket_id = 'public-assets' then
    return private.can_manage_catalog_storage_object(p_bucket_id, p_storage_path, 'settings.update');
  elsif p_bucket_id = 'brand-images' then
    return private.can_manage_catalog_storage_object(p_bucket_id, p_storage_path, 'brands.create')
      or private.can_manage_catalog_storage_object(p_bucket_id, p_storage_path, 'brands.update');
  elsif p_bucket_id = 'product-images' then
    return private.can_manage_catalog_storage_object(p_bucket_id, p_storage_path, 'products.create')
      or private.can_manage_catalog_storage_object(p_bucket_id, p_storage_path, 'products.update');
  elsif p_bucket_id = 'registration-files' then
    return private.is_organization_member(p_organization_id)
      and private.has_effective_organization_permission(p_organization_id, 'registrations.records.create');
  elsif p_bucket_id = 'sales-delivery-proofs' then
    return private.sales_delivery_proof_access_v1(p_storage_path, 'insert');
  elsif p_bucket_id = 'avatars' then
    return private.is_organization_member(p_organization_id);
  end if;

  -- Demais buckets são registrados só pelo servidor.
  return false;
end $$;

-- Segunda barreira: o vínculo só abre o arquivo quando a empresa do registro é a do caminho.
create or replace function private.can_read_linked_logistics_evidence(p_name text)
returns boolean language sql stable security definer set search_path to '' as $$
 select auth.uid() is not null and exists(
  select 1 from public.media m where m.bucket_id='logistics-evidence' and m.storage_path=p_name
   and m.organization_id::text=split_part(p_name,'/',1)
   and (exists(select 1 from public.service_order_situation_media a where a.media_id=m.id and a.organization_id=m.organization_id
      and private.can_view_service_order(a.service_order_id) and private.has_effective_organization_permission(a.organization_id,'orders.section.images'))
    or exists(select 1 from public.financial_attachments f where f.source_media_id=m.id and f.organization_id=m.organization_id
      and (private.can_access_finance(f.organization_id,'finance.documents.view') or private.can_access_finance(f.organization_id,'finance.documents.manage'))
      and private.can_view_financial_entry(f.organization_id,f.financial_entry_id))))
$$;
