-- Configurable invoice age (calendar days) for the warranty lookup warning.
-- Keep the legacy month column and all existing fiscal records unchanged.
alter table public.organization_company_settings
  add column if not exists warranty_invoice_max_age_days integer not null default 365;

do $migration$
begin
  if not exists (select 1 from pg_constraint
    where conrelid='public.organization_company_settings'::regclass
      and conname='organization_company_settings_invoice_age_days_check') then
    alter table public.organization_company_settings
      add constraint organization_company_settings_invoice_age_days_check
      check (warranty_invoice_max_age_days between 1 and 3650);
  end if;
end;
$migration$;
