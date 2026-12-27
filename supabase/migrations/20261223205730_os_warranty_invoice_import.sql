-- Importação de nota fiscal na abertura da OS de garantia (Meu DANFE).
-- Aditiva e não destrutiva: colunas novas com padrão seguro, tabelas, funções, permissão e bucket novos.
-- Nenhum dado de negócio existente é alterado. O CHECK de device_capture_sessions é apenas ampliado (aceita 'invoice').
-- Reversão (nesta ordem): funções public.*_order_invoice_*; usos (order_invoice_usages); notas (order_invoice_imports);
-- objetos do bucket order-invoice-imports e o bucket; política restritiva order_invoice_bucket_no_direct_client_access;
-- role_permissions e a permissão orders.warranty_invoice.override; colunas warranty_invoice_*; por fim, apagar/ajustar as linhas
-- de device_capture_sessions com capture_context = 'invoice' e recriar o CHECK sem 'invoice'.
--
-- Princípios:
--   * A chave da API do Meu DANFE vive somente nos Secrets da Edge Function (MEUDANFE_API_KEY). Nada aqui a armazena.
--   * Tabelas e bucket sem acesso direto do navegador: toda leitura/escrita passa pela Edge Function (service role)
--     ou por RPC SECURITY DEFINER que valida usuário, empresa e permissão.
--   * Uma nota consultada fica em cache por empresa (chave única): reabrir a mesma nota não gera nova cobrança.
begin;

-- 1) Configuração por empresa ------------------------------------------------------------------
alter table public.organization_company_settings
  add column if not exists warranty_invoice_lookup_enabled boolean not null default false,
  add column if not exists warranty_invoice_requirement text not null default 'optional',
  add column if not exists warranty_invoice_default_months integer not null default 12;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'organization_company_settings_warranty_invoice_requirement_check') then
    alter table public.organization_company_settings
      add constraint organization_company_settings_warranty_invoice_requirement_check
      check (warranty_invoice_requirement in ('optional', 'required'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'organization_company_settings_warranty_invoice_default_months_check') then
    alter table public.organization_company_settings
      add constraint organization_company_settings_warranty_invoice_default_months_check
      check (warranty_invoice_default_months between 1 and 120);
  end if;
end $$;

-- 2) Permissão de exceção (nota já utilizada em outra OS) ---------------------------------------
insert into public.permissions (key, label, description, module_name, sort_order) values
 ('orders.warranty_invoice.override', 'Autorizar nota fiscal já utilizada',
  'Permite usar, com justificativa registrada, uma nota fiscal que já foi utilizada em outra OS de garantia.',
  'Ordens de Serviço — Nota fiscal de garantia', 9100)
on conflict (key) do update set
  label = excluded.label, description = excluded.description,
  module_name = excluded.module_name, sort_order = excluded.sort_order;

insert into public.role_permissions (role_id, permission_id)
select distinct rp.role_id, target.id
from public.role_permissions rp
join public.permissions existing on existing.id = rp.permission_id and existing.key = 'settings.update'
join public.roles r on r.id = rp.role_id
join public.permissions target on target.key = 'orders.warranty_invoice.override'
where private.permission_belongs_to_organization(r.organization_id, target.key)
on conflict do nothing;

-- 3) Notas recuperadas (cache por empresa) ------------------------------------------------------
create table if not exists public.order_invoice_imports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  access_key text not null check (access_key ~ '^[0-9]{6}[0-9A-Z]{12}[0-9]{26}$'),
  model text not null check (model in ('55', '65')),
  provider text not null default 'meudanfe' check (provider in ('meudanfe', 'xml_upload')),
  source text not null default 'typed' check (source in ('typed', 'pasted', 'usb_scanner', 'camera', 'phone', 'xml_upload')),
  uf text,
  invoice_number text,
  invoice_series text,
  emitter_cnpj text,
  emitter_name text,
  issue_date date,
  total_value numeric(14,2),
  summary jsonb not null default '{}'::jsonb,
  xml_path text,
  pdf_path text,
  imported_by uuid not null references auth.users(id),
  imported_at timestamptz not null default now(),
  last_used_at timestamptz,
  unique (organization_id, access_key)
);
create index if not exists order_invoice_imports_org_imported_idx on public.order_invoice_imports (organization_id, imported_at desc);
alter table public.order_invoice_imports enable row level security;
revoke all on public.order_invoice_imports from public, anon, authenticated;

-- 4) Uso da nota em uma OS ----------------------------------------------------------------------
create table if not exists public.order_invoice_usages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  import_id uuid not null references public.order_invoice_imports(id) on delete cascade,
  order_id uuid not null references public.service_orders(id) on delete cascade,
  used_by uuid not null references auth.users(id),
  used_at timestamptz not null default now(),
  source text,
  product_index integer check (product_index is null or product_index >= 0),
  product_snapshot jsonb not null default '{}'::jsonb,
  purchase_date date,
  warranty_ends_on date,
  exception_reason text,
  documents_attached_at timestamptz,
  unique (order_id, import_id)
);
create index if not exists order_invoice_usages_import_idx on public.order_invoice_usages (organization_id, import_id);
alter table public.order_invoice_usages enable row level security;
revoke all on public.order_invoice_usages from public, anon, authenticated;

-- 5) Bucket privado (somente Edge Function / service role) ---------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('order-invoice-imports', 'order-invoice-imports', false, 8388608, '{application/pdf,application/xml,text/xml}'::text[])
on conflict (id) do update set
  public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists order_invoice_bucket_no_direct_client_access on storage.objects;
create policy order_invoice_bucket_no_direct_client_access on storage.objects
  as restrictive for all to anon, authenticated
  using (bucket_id <> 'order-invoice-imports')
  with check (bucket_id <> 'order-invoice-imports');

-- 6) Tipo de anexo "Nota fiscal" (necessário para vincular PDF/XML aos documentos da OS) ----------
create or replace function public.ensure_order_invoice_attachment_type_v1(p_organization_id uuid)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_id uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'Usuário não autenticado.' using errcode = '28000';
  end if;
  if not (private.has_effective_organization_permission(p_organization_id, 'orders.create')
       or private.has_effective_organization_permission(p_organization_id, 'orders.edit')) then
    raise exception 'Você não possui permissão para anexar documentos nesta empresa.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('order_invoice_attachment_type:' || p_organization_id::text, 0));
  select id into v_id from public.attachment_types
   where organization_id = p_organization_id and lower(btrim(name)) = 'nota fiscal' and is_active = true
   order by created_at limit 1;
  if v_id is not null then return v_id; end if;
  -- Tipo desativado de propósito pelo administrador não é reativado automaticamente.
  if exists (select 1 from public.attachment_types where organization_id = p_organization_id and lower(btrim(name)) = 'nota fiscal') then
    raise exception 'O tipo de anexo "Nota fiscal" está inativo. Reative-o em Configurações para anexar a nota à OS.' using errcode = '22023';
  end if;
  insert into public.attachment_types (id, name, is_active, organization_id, created_at, updated_at)
  values (gen_random_uuid(), 'Nota fiscal', true, p_organization_id, now(), now())
  returning id into v_id;
  return v_id;
end $function$;

-- 7) Registro do uso da nota ao salvar a OS -------------------------------------------------------
-- Idempotente por (OS, nota). Nota já usada em outra OS ativa exige permissão de exceção e justificativa.
create or replace function public.register_order_invoice_usage_v1(
  p_organization_id uuid,
  p_import_id uuid,
  p_order_id uuid,
  p_product_index integer,
  p_product_snapshot jsonb,
  p_purchase_date date,
  p_warranty_ends_on date,
  p_source text,
  p_exception_reason text
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user uuid := (select auth.uid());
  v_import public.order_invoice_imports;
  v_usage public.order_invoice_usages;
  v_other integer;
  v_reason text := nullif(btrim(coalesce(p_exception_reason, '')), '');
begin
  if v_user is null then
    raise exception 'Usuário não autenticado.' using errcode = '28000';
  end if;
  if not (private.has_effective_organization_permission(p_organization_id, 'orders.create')
       or private.has_effective_organization_permission(p_organization_id, 'orders.edit')) then
    raise exception 'Você não possui permissão para vincular a nota fiscal à OS.' using errcode = '42501';
  end if;
  -- Serializa o registro por nota: duas OS simultâneas com a mesma nota não contornam a exceção.
  select * into v_import from public.order_invoice_imports where id = p_import_id and organization_id = p_organization_id for update;
  if not found then
    raise exception 'Nota fiscal não encontrada nesta empresa.' using errcode = '23503';
  end if;
  if not exists (select 1 from public.service_orders o where o.id = p_order_id and o.organization_id = p_organization_id and o.cancelled_at is null)
     or not private.can_view_service_order(p_order_id) then
    raise exception 'OS não encontrada nesta empresa.' using errcode = '23503';
  end if;
  if p_source is null or p_source not in ('typed', 'pasted', 'usb_scanner', 'camera', 'phone', 'xml_upload') then
    raise exception 'Origem da nota fiscal inválida.' using errcode = '22023';
  end if;
  -- Datas e item vêm do navegador: conferidos contra a nota gravada no servidor.
  if p_purchase_date is distinct from v_import.issue_date then
    raise exception 'A data da compra deve ser a data de emissão da nota fiscal.' using errcode = '22023';
  end if;
  if p_warranty_ends_on is not null and (p_purchase_date is null
     or p_warranty_ends_on < p_purchase_date or p_warranty_ends_on > (p_purchase_date + interval '120 months')::date) then
    raise exception 'Data de término da garantia inválida.' using errcode = '22023';
  end if;
  if p_product_index is not null and (p_product_index < 0
     or p_product_index >= coalesce(jsonb_array_length(v_import.summary -> 'products'), 0)) then
    raise exception 'Produto da nota fiscal inválido.' using errcode = '22023';
  end if;
  select * into v_usage from public.order_invoice_usages where order_id = p_order_id and import_id = p_import_id;
  if found then
    return jsonb_build_object('usage_id', v_usage.id, 'already_registered', true);
  end if;
  select count(*) into v_other
    from public.order_invoice_usages u
    join public.service_orders o on o.id = u.order_id
   where u.import_id = p_import_id and u.organization_id = p_organization_id
     and u.order_id <> p_order_id and o.cancelled_at is null;
  if v_other > 0 then
    if not private.has_effective_organization_permission(p_organization_id, 'orders.warranty_invoice.override') then
      raise exception 'Esta nota fiscal já foi utilizada em outra OS e você não pode autorizar a exceção.' using errcode = '42501';
    end if;
    if v_reason is null or char_length(v_reason) < 5 then
      raise exception 'Informe a justificativa para reutilizar uma nota fiscal já utilizada.' using errcode = '22023';
    end if;
  end if;
  insert into public.order_invoice_usages (
    organization_id, import_id, order_id, used_by, source, product_index, product_snapshot,
    purchase_date, warranty_ends_on, exception_reason
  ) values (
    p_organization_id, p_import_id, p_order_id, v_user, p_source, p_product_index,
    coalesce(p_product_snapshot, '{}'::jsonb), p_purchase_date, p_warranty_ends_on,
    case when v_other > 0 then left(v_reason, 500) else null end
  ) on conflict (order_id, import_id) do nothing returning * into v_usage;
  if v_usage.id is null then
    select * into v_usage from public.order_invoice_usages where order_id = p_order_id and import_id = p_import_id;
    return jsonb_build_object('usage_id', v_usage.id, 'already_registered', true);
  end if;
  update public.order_invoice_imports set last_used_at = now() where id = p_import_id;
  return jsonb_build_object('usage_id', v_usage.id, 'already_registered', false, 'exception', v_other > 0);
end $function$;

create or replace function public.confirm_order_invoice_documents_v1(p_organization_id uuid, p_usage_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if (select auth.uid()) is null then
    raise exception 'Usuário não autenticado.' using errcode = '28000';
  end if;
  if not (private.has_effective_organization_permission(p_organization_id, 'orders.create')
       or private.has_effective_organization_permission(p_organization_id, 'orders.edit')) then
    raise exception 'Você não possui permissão para esta ação.' using errcode = '42501';
  end if;
  update public.order_invoice_usages u set documents_attached_at = now()
   where u.id = p_usage_id and u.organization_id = p_organization_id and u.documents_attached_at is null
     and private.can_view_service_order(u.order_id);
end $function$;

-- 8) Lista de usos da OS (nota usada, quem importou e quando) -------------------------------------
create or replace function public.load_order_invoice_usage_v1(p_organization_id uuid, p_order_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
begin
  if (select auth.uid()) is null then
    raise exception 'Usuário não autenticado.' using errcode = '28000';
  end if;
  if not private.can_view_service_order(p_order_id)
     or not private.has_effective_organization_permission(p_organization_id, 'orders.view') then
    raise exception 'Você não possui permissão para consultar esta OS.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'usage_id', u.id, 'access_key', i.access_key, 'model', i.model, 'invoice_number', i.invoice_number,
      'emitter_name', i.emitter_name, 'issue_date', i.issue_date, 'total_value', i.total_value,
      'used_at', u.used_at, 'used_by_name', p.full_name, 'source', u.source,
      'purchase_date', u.purchase_date, 'warranty_ends_on', u.warranty_ends_on,
      'product', u.product_snapshot, 'exception_reason', u.exception_reason,
      'documents_attached_at', u.documents_attached_at
    ) order by u.used_at desc)
    from public.order_invoice_usages u
    join public.order_invoice_imports i on i.id = u.import_id
    left join public.profiles p on p.id = u.used_by
    where u.order_id = p_order_id and u.organization_id = p_organization_id
  ), '[]'::jsonb);
end $function$;

-- 9) Permissões efetivas do usuário para a Edge Function (negação explícita, empresa ativa e horário de acesso valem) ---
create or replace function public.check_order_invoice_access_v1(p_organization_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
begin
  if (select auth.uid()) is null then
    raise exception 'Usuário não autenticado.' using errcode = '28000';
  end if;
  return jsonb_build_object(
    'orders_create', private.has_effective_organization_permission(p_organization_id, 'orders.create'),
    'orders_edit', private.has_effective_organization_permission(p_organization_id, 'orders.edit'),
    'customers_view', private.has_effective_organization_permission(p_organization_id, 'customers.view'),
    'override', private.has_effective_organization_permission(p_organization_id, 'orders.warranty_invoice.override')
  );
end $function$;

revoke all on function public.check_order_invoice_access_v1(uuid) from public, anon, authenticated, service_role;
grant execute on function public.check_order_invoice_access_v1(uuid) to authenticated;

revoke all on function public.ensure_order_invoice_attachment_type_v1(uuid) from public, anon, authenticated, service_role;
grant execute on function public.ensure_order_invoice_attachment_type_v1(uuid) to authenticated;
revoke all on function public.register_order_invoice_usage_v1(uuid, uuid, uuid, integer, jsonb, date, date, text, text) from public, anon, authenticated, service_role;
grant execute on function public.register_order_invoice_usage_v1(uuid, uuid, uuid, integer, jsonb, date, date, text, text) to authenticated;
revoke all on function public.confirm_order_invoice_documents_v1(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.confirm_order_invoice_documents_v1(uuid, uuid) to authenticated;
revoke all on function public.load_order_invoice_usage_v1(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.load_order_invoice_usage_v1(uuid, uuid) to authenticated;

-- 9) Captura por celular: nova modalidade 'invoice' (leitura da nota fiscal) ----------------------
alter table public.device_capture_sessions drop constraint if exists device_capture_sessions_capture_context_check;
alter table public.device_capture_sessions add constraint device_capture_sessions_capture_context_check
  check (capture_context = any (array['order'::text, 'product'::text, 'registration'::text, 'quote'::text, 'invoice'::text]));

commit;
