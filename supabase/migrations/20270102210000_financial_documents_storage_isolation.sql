-- Documentos financeiros: o isolamento passa a usar o caminho do arquivo (<empresa>/<lançamento>/<arquivo>).
-- As políticas anteriores comparavam a pasta com o.name, o NOME da empresa: negavam o anexo legítimo e
-- abririam o bucket inteiro para uma empresa cujo nome começasse com o próprio ID seguido de "/".
-- Reversão segura: remover as 3 políticas (o bucket fica fechado). Não restaurar as do baseline.

create or replace function private.financial_document_access_v1(p_name text, p_mode text)
returns boolean language plpgsql stable security definer set search_path to '' as $$
declare
  v_folders text[] := storage.foldername(p_name);
  v_org uuid;
  v_entry uuid;
  v_manage boolean;
begin
  if (select auth.uid()) is null or cardinality(v_folders) is distinct from 2 then return false; end if;
  v_org := private.try_uuid(v_folders[1]);
  v_entry := private.try_uuid(v_folders[2]);
  -- O registro do anexo compara com o texto canônico do UUID; outra grafia criaria arquivo sem dono.
  if v_org is null or v_entry is null or v_org::text <> v_folders[1] or v_entry::text <> v_folders[2] then return false; end if;
  if not private.can_view_financial_entry(v_org, v_entry) then return false; end if;
  v_manage := private.can_access_finance(v_org, 'finance.documents.manage');
  if p_mode = 'read' then
    return v_manage or private.can_access_finance(v_org, 'finance.documents.view');
  elsif p_mode = 'insert' then
    return v_manage;
  elsif p_mode = 'delete' then
    -- Somente arquivo sem registro. A checagem não depende da RLS de quem chama.
    return v_manage and not exists (
      select 1 from public.financial_attachments a
      where a.storage_bucket = 'financial-documents' and a.storage_path = p_name);
  end if;
  return false;
end $$;
revoke all on function private.financial_document_access_v1(text, text) from public, anon, authenticated, service_role;
grant execute on function private.financial_document_access_v1(text, text) to authenticated;

drop policy if exists financial_documents_select on storage.objects;
create policy financial_documents_select on storage.objects as permissive for select to authenticated
  using (bucket_id = 'financial-documents' and private.financial_document_access_v1(name, 'read'));
drop policy if exists financial_documents_insert on storage.objects;
create policy financial_documents_insert on storage.objects as permissive for insert to authenticated
  with check (bucket_id = 'financial-documents' and private.financial_document_access_v1(name, 'insert'));
drop policy if exists financial_documents_delete_orphan on storage.objects;
create policy financial_documents_delete_orphan on storage.objects as permissive for delete to authenticated
  using (bucket_id = 'financial-documents' and private.financial_document_access_v1(name, 'delete'));
