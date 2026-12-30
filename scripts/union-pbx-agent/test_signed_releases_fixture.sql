-- Complementa a fixture do catálogo com as colunas reais de pbx_vps_hosts usadas pela atualização.
alter table public.pbx_vps_hosts add column enabled boolean not null default true, add column last_seen_at timestamptz;
-- Fila de provisionamento e auditoria, com as colunas reais usadas pela atualização.
create table public.pbx_provisioning_jobs (vps_id uuid not null, status text not null, lease_expires_at timestamptz);
create table public.pbx_provisioning_audit (actor_kind text not null check (actor_kind in ('user','vps','system')), actor_user_id uuid,
  vps_id uuid, organization_id uuid, job_id uuid, action text not null check (char_length(action) between 3 and 60), detail jsonb not null);
create function private.pbx_audit(p_kind text, p_actor uuid, p_vps uuid, p_org uuid, p_job uuid, p_action text, p_detail jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.pbx_provisioning_audit (actor_kind, actor_user_id, vps_id, organization_id, job_id, action, detail)
  values (p_kind, p_actor, p_vps, p_org, p_job, p_action, coalesce(p_detail, '{}'::jsonb));
$$;
