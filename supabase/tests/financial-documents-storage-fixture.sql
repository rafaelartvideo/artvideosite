-- Banco descartável: isolamento multiempresa do bucket financial-documents.
-- Uso: pg_virtualenv psql -v ON_ERROR_STOP=1 -f supabase/tests/financial-documents-storage-fixture.sql
create role anon; create role authenticated; create role service_role;
create schema auth; create schema private; create schema storage;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create function storage.foldername(name text) returns text[] language plpgsql immutable as $$
declare p text[] := string_to_array(name, '/'); begin return p[1:array_length(p, 1) - 1]; end $$;
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, unique (bucket_id, name));
alter table storage.objects enable row level security;
create table public.organizations (id uuid primary key, name text);
create table public.financial_entries (id uuid primary key, organization_id uuid, entry_type text);
create table public.financial_attachments (organization_id uuid, financial_entry_id uuid, storage_bucket text default 'financial-documents', storage_path text);
alter table public.financial_attachments enable row level security; -- sem política: o chamador não vê nenhum registro
create table private.grants_test (user_id uuid, organization_id uuid, permission text);
create function private.can_access_finance(p_organization_id uuid, p_permission_key text) returns boolean language sql stable security definer
  as $$ select exists (select 1 from private.grants_test g where g.user_id = auth.uid() and g.organization_id = p_organization_id and g.permission = p_permission_key) $$;
create function private.can_view_financial_entry(p_organization_id uuid, p_entry_id uuid) returns boolean language sql stable security definer
  as $$ select exists (select 1 from public.financial_entries e where e.organization_id = p_organization_id and e.id = p_entry_id
    and private.can_access_finance(e.organization_id, case e.entry_type when 'payable' then 'finance.payables.view' else 'finance.receivables.view' end)) $$;
create function private.try_uuid(p_value text) returns uuid language plpgsql immutable as $$
begin return nullif(btrim(p_value), '')::uuid; exception when invalid_text_representation then return null; end $$;
grant usage on schema auth, private, storage, public to anon, authenticated;
grant select, insert, delete, update on storage.objects to anon, authenticated;
grant select on public.organizations, public.financial_attachments to authenticated;

\ir ../migrations/20270102210000_financial_documents_storage_isolation.sql

-- A = aaaa..., B = bbbb... (nome forjado com o próprio ID e barra, o caso que abria o bucket inteiro)
insert into public.organizations values
 ('aaaaaaaa-0000-4000-8000-000000000001', 'Empresa A'),
 ('bbbbbbbb-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000001/x');
insert into public.financial_entries values
 ('aaaaaaaa-0000-4000-8000-0000000000e1', 'aaaaaaaa-0000-4000-8000-000000000001', 'payable'),
 ('aaaaaaaa-0000-4000-8000-0000000000e2', 'aaaaaaaa-0000-4000-8000-000000000001', 'receivable'),
 ('bbbbbbbb-0000-4000-8000-0000000000e1', 'bbbbbbbb-0000-4000-8000-000000000001', 'payable');
insert into private.grants_test
 select u, o, p from (values
  ('aaaaaaaa-0000-4000-8000-0000000000a1'::uuid, 'aaaaaaaa-0000-4000-8000-000000000001'::uuid, array['finance.documents.manage','finance.payables.view']),
  ('aaaaaaaa-0000-4000-8000-0000000000a2', 'aaaaaaaa-0000-4000-8000-000000000001', array['finance.documents.view','finance.payables.view']),
  ('aaaaaaaa-0000-4000-8000-0000000000a3', 'aaaaaaaa-0000-4000-8000-000000000001', array['finance.payables.view']),
  ('bbbbbbbb-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-4000-8000-000000000001', array['finance.documents.manage','finance.documents.view','finance.payables.view','finance.receivables.view'])
 ) v(u, o, ps), unnest(ps) p;

create function pg_temp.try_insert(p_user uuid, p_name text) returns boolean language plpgsql as $$
begin
  perform set_config('test.uid', coalesce(p_user::text, ''), true);
  insert into storage.objects (bucket_id, name) values ('financial-documents', p_name);
  return true;
exception when insufficient_privilege then return false; end $$;
create function pg_temp.sees(p_user uuid) returns bigint language plpgsql as $$
begin perform set_config('test.uid', coalesce(p_user::text, ''), true); return (select count(*) from storage.objects where bucket_id = 'financial-documents'); end $$;
create function pg_temp.removes(p_user uuid, p_name text) returns integer language plpgsql as $$
declare n integer; begin perform set_config('test.uid', p_user::text, true);
  delete from storage.objects where bucket_id = 'financial-documents' and name = p_name; get diagnostics n = row_count; return n; end $$;

set role authenticated;
do $$
declare
  a_mgr uuid := 'aaaaaaaa-0000-4000-8000-0000000000a1'; a_view uuid := 'aaaaaaaa-0000-4000-8000-0000000000a2';
  a_none uuid := 'aaaaaaaa-0000-4000-8000-0000000000a3'; b_mgr uuid := 'bbbbbbbb-0000-4000-8000-0000000000b1';
  a text := 'aaaaaaaa-0000-4000-8000-000000000001/aaaaaaaa-0000-4000-8000-0000000000e1/';
  a_rec text := 'aaaaaaaa-0000-4000-8000-000000000001/aaaaaaaa-0000-4000-8000-0000000000e2/';
  b text := 'bbbbbbbb-0000-4000-8000-000000000001/bbbbbbbb-0000-4000-8000-0000000000e1/';
begin
  assert pg_temp.try_insert(a_mgr, a || 'nota.pdf'), 'gestor anexa no lançamento da própria empresa';
  assert pg_temp.try_insert(a_mgr, a || 'sobra.pdf'), 'segundo anexo';
  assert pg_temp.try_insert(b_mgr, b || 'b.pdf'), 'empresa B anexa no próprio lançamento';
  assert not pg_temp.try_insert(b_mgr, a || 'invasao.pdf'), 'B não grava na pasta de A, mesmo com nome forjado';
  assert not pg_temp.try_insert(a_mgr, b || 'invasao.pdf'), 'A não grava na pasta de B';
  assert not pg_temp.try_insert(b_mgr, 'bbbbbbbb-0000-4000-8000-000000000001/aaaaaaaa-0000-4000-8000-0000000000e1/x.pdf'), 'lançamento de outra empresa';
  assert not pg_temp.try_insert(a_view, a || 'x.pdf'), 'só leitura não grava';
  assert not pg_temp.try_insert(a_mgr, a_rec || 'x.pdf'), 'sem acesso a contas a receber';
  assert not pg_temp.try_insert(a_mgr, 'solto.pdf') and not pg_temp.try_insert(a_mgr, a || 'sub/x.pdf') and not pg_temp.try_insert(a_mgr, 'nao-uuid/outro/x.pdf'), 'caminho fora do padrão';
  assert not pg_temp.try_insert(a_mgr, upper(split_part(a, '/', 1)) || '/' || split_part(a, '/', 2) || '/x.pdf'), 'UUID em grafia não canônica';
  assert not pg_temp.try_insert(null, a || 'x.pdf'), 'sem sessão';
  assert pg_temp.sees(a_mgr) = 2 and pg_temp.sees(a_view) = 2, 'A vê só os 2 arquivos de A';
  assert pg_temp.sees(a_none) = 0, 'sem permissão de documentos não vê';
  assert pg_temp.sees(b_mgr) = 1, 'B vê só o próprio arquivo';
  assert pg_temp.sees(null) = 0, 'sem sessão não vê';
  perform set_config('test.uid', a_mgr::text, true);
  update storage.objects set name = b || 'movido.pdf' where name = a || 'nota.pdf';
  assert not found, 'sem política de UPDATE, renomear para outra empresa não afeta nenhuma linha';
end $$;
reset role;
insert into storage.objects (bucket_id, name) values ('financial-documents', 'aaaaaaaa-0000-4000-8000-000000000001/aaaaaaaa-0000-4000-8000-0000000000e2/receber.pdf');
set role authenticated;
do $$ begin assert pg_temp.sees('aaaaaaaa-0000-4000-8000-0000000000a1') = 2, 'gestor de documentos sem acesso a receber não vê o arquivo de receber'; end $$;
reset role;
insert into public.financial_attachments (organization_id, financial_entry_id, storage_path) values
 ('aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000e1', 'aaaaaaaa-0000-4000-8000-000000000001/aaaaaaaa-0000-4000-8000-0000000000e1/nota.pdf');
set role authenticated;
do $$
declare a_mgr uuid := 'aaaaaaaa-0000-4000-8000-0000000000a1'; b_mgr uuid := 'bbbbbbbb-0000-4000-8000-0000000000b1';
  a text := 'aaaaaaaa-0000-4000-8000-000000000001/aaaaaaaa-0000-4000-8000-0000000000e1/';
begin
  assert pg_temp.removes(b_mgr, a || 'sobra.pdf') = 0, 'B não apaga arquivo de A';
  assert pg_temp.removes(a_mgr, a || 'nota.pdf') = 0, 'arquivo registrado não é órfão, mesmo sem o chamador ver o registro';
  assert pg_temp.removes(a_mgr, a || 'sobra.pdf') = 1, 'gestor limpa o órfão do próprio envio';
end $$;
set role anon;
do $$ begin assert (select count(*) from storage.objects) = 0, 'anon não vê nada'; end $$;
reset role;
select 'financial documents storage isolation ok' as result;
