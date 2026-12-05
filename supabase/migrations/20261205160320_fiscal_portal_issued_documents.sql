-- Cache only verified provider-issued documents, never grants an issuance/event operation.
create table if not exists public.fiscal_portal_issued_documents(
 id uuid primary key default gen_random_uuid(),
 binding_id uuid not null references public.fiscal_organization_bindings(id),
 organization_id uuid not null references public.organizations(id),
 account_id uuid not null references public.fiscal_provider_accounts(id),
 cnpj text not null check(cnpj ~ '^[0-9]{14}$'),
 external_company_id bigint not null check(external_company_id>0),
 session_revision integer not null check(session_revision>=0),
 remote_id uuid not null,
 document_type text not null check(document_type='nfse'),
 official_number text not null check(official_number ~ '^[0-9]{1,30}$'),
 fiscal_key text check(fiscal_key is null or fiscal_key ~ '^[0-9]{50}$'),
 xml_sha256 text not null check(xml_sha256 ~ '^[a-f0-9]{64}$'),
 state text not null check(state in ('authorized','cancelled')),
 remote_revision integer not null check(remote_revision>=0),
 issuer_name text,
 recipient_name text,
 document_total numeric(17,2),
 issued_date_key text check(issued_date_key is null or issued_date_key ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
 checked_at timestamptz not null default now(),
 created_at timestamptz not null default now(),
 unique(binding_id,remote_id,session_revision)
);
alter table public.fiscal_portal_issued_documents enable row level security;
revoke all on table public.fiscal_portal_issued_documents from public,anon,authenticated;
grant select,insert,update on table public.fiscal_portal_issued_documents to service_role;
create index if not exists fiscal_portal_issued_scope_idx on public.fiscal_portal_issued_documents(binding_id,session_revision,checked_at);
