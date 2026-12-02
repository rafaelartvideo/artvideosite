alter table public.fiscal_captured_documents
 add column issued_date_key text generated always as (
 case when issued_at_raw ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}' then substring(issued_at_raw,7,4)||'-'||substring(issued_at_raw,4,2)||'-'||substring(issued_at_raw,1,2)
 when issued_at_raw ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' then substring(issued_at_raw,1,10) else null end
 ) stored,
 add column issuer_name text check (length(issuer_name)<=240),
 add column document_number text check(length(document_number)<=50),
 add column document_total numeric(18,2) check(document_total>=0),
 add column metadata_checked_at timestamptz;
create index fiscal_captured_issued_date_idx on public.fiscal_captured_documents(organization_id,binding_id,issued_date_key desc,id);
