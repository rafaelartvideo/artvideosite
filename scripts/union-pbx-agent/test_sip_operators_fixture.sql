-- Completa, somente no cluster descartável, o que o encadeamento arquivado ainda não tem em relação à produção.
\set ON_ERROR_STOP on
create or replace function private.pbx_is_platform_admin() returns boolean language sql stable set search_path='' as
$$select coalesce(current_setting('test.platform_admin', true), '') = 'on'$$;
alter table private.pbx_universal_capabilities
  add column if not exists hot_groups boolean not null default false,
  add column if not exists hot_capacity boolean not null default false,
  add column if not exists optional_inbound boolean not null default false,
  add column if not exists hot_inbound boolean not null default false;
alter table public.pbx_call_logs
  add column if not exists universal_connection_id uuid;
