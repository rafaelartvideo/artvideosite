-- Documentos de NFC-e (65) e CT-e (57) emitidos pelo CRM.
-- Somente aditiva: não altera dados nem tabelas existentes.
-- Acesso exclusivo pelo backend (service_role); o navegador nunca lê a tabela.

create table public.fiscal_direct_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  binding_id uuid not null,
  account_id uuid not null,
  cnpj text not null,
  external_company_id bigint not null,
  session_revision bigint not null,
  environment integer not null check (environment in (1, 2)),
  model text not null check (model in ('65', '57')),
  -- Venda que originou a NFC-e, quando houver.
  source_type text check (source_type in ('pdv', 'sale')),
  source_id uuid,
  series text not null check (series ~ '^[0-9]{1,3}$'),
  commercial jsonb not null,
  pending_commercial jsonb,
  total_cents bigint not null check (total_cents > 0),
  profile_id jsonb not null,
  profile_version jsonb not null,
  request_key text not null check (request_key ~ '^[0-9a-f]{64}$'),
  state text not null check (state in (
    'creating', 'create_uncertain', 'create_rejected', 'draft', 'editing', 'edit_uncertain',
    'validating', 'validated', 'validation_rejected', 'validation_unknown',
    'issuing', 'issue_uncertain', 'queued', 'processing', 'authorized', 'rejected', 'cancelled', 'discarded')),
  error_code text,
  provider_message text,
  remote_id uuid,
  remote_revision integer,
  official_number text,
  access_key text,
  protocol text,
  issue_key uuid not null default gen_random_uuid(),
  issue_requested_at timestamptz,
  authorized_at timestamptz,
  event_kind text check (event_kind in ('cancel', 'correct')),
  event_key uuid,
  event_payload jsonb,
  event_state text check (event_state in ('sending', 'queued', 'uncertain', 'authorized', 'rejected')),
  created_by uuid not null,
  updated_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fiscal_direct_documents_issuer_fkey
    foreign key (binding_id, organization_id, account_id, cnpj, external_company_id)
    references public.fiscal_homologation_issuers (binding_id, organization_id, account_id, cnpj, external_company_id)
    on delete restrict,
  constraint fiscal_direct_documents_source_check check ((source_type is null) = (source_id is null)),
  -- Autorizada ou cancelada só com a prova oficial.
  constraint fiscal_direct_documents_proof_check check (
    state not in ('authorized', 'cancelled')
    or (remote_id is not null and access_key ~ '^[0-9]{44}$' and protocol is not null))
);

create unique index fiscal_direct_documents_remote_key
  on public.fiscal_direct_documents (account_id, external_company_id, environment, remote_id)
  where remote_id is not null;
-- Impede o mesmo pedido de criação duas vezes (clique duplo ou concorrência).
create unique index fiscal_direct_documents_request_key
  on public.fiscal_direct_documents (binding_id, environment, request_key)
  where state <> 'discarded';
-- Uma venda tem no máximo uma NFC-e ativa por ambiente.
create unique index fiscal_direct_documents_source_key
  on public.fiscal_direct_documents (binding_id, environment, source_type, source_id)
  where source_id is not null and state not in ('discarded', 'cancelled', 'rejected');
create index fiscal_direct_documents_list_idx
  on public.fiscal_direct_documents (organization_id, binding_id, model, environment, created_at desc);

alter table public.fiscal_direct_documents enable row level security;
revoke all on table public.fiscal_direct_documents from public, anon, authenticated;
grant select, insert, update on table public.fiscal_direct_documents to service_role;

comment on table public.fiscal_direct_documents is
  'NFC-e e CT-e emitidos pelo CRM. Escrita e leitura apenas pelas funções fiscais.';
