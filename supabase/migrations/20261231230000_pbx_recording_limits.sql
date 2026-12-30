-- Limites de gravação definidos pela Union, retenção e armazenamento ilimitados, consumo e auditoria da limpeza.
-- Não destrutiva: tabelas e colunas novas, limites antigos ampliados e funções substituídas. Nenhuma política de
-- empresa é alterada, nenhuma gravação é habilitada e nenhuma data de expiração já gravada muda.
--
-- Sem linha em pbx_recording_limits valem os tetos que já existiam (90 dias, 10 GiB, 2 h por gravação).
-- Retenção ilimitada grava expires_at = 'infinity'. A central continua recebendo valores dentro dos tetos
-- antigos: eles limitam só o espaço temporário dela até o envio, e a versão atual dos agentes já os aceita.
--
-- Reversão: recriar as funções como em 20261218150000 e manter tabelas e colunas. Antes, nenhuma política
-- pode estar acima dos tetos antigos. Gravações sem expiração ('infinity') não são apagadas pela rotina antiga:
-- definir um prazo para elas antes (pbx_recording_expire_unlimited) e manter a função de acesso nova.

create table public.pbx_recording_limits (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  recording_allowed boolean not null default true,
  storage_source text not null default 'custom' check (storage_source in ('custom','plan')),
  retention_max_days integer not null default 90 check (retention_max_days between 1 and 36500),
  retention_unlimited boolean not null default false,
  storage_max_bytes bigint not null default 10737418240 check (storage_max_bytes between 67108864 and 1125899906842624),
  storage_unlimited boolean not null default false,
  max_duration_seconds integer not null default 7200 check (max_duration_seconds between 300 and 7200),
  alert_percent integer not null default 80 check (alert_percent between 50 and 99),
  recording_revoked_at timestamptz,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
-- Teto do armazenamento total, aplicado só às empresas sem limite definido pela Union: quem tem cota não é
-- parado pelo consumo das outras.
create table public.pbx_recording_platform_settings (
  singleton boolean primary key default true check (singleton),
  total_bytes_ceiling bigint not null check (total_bytes_ceiling between 1073741824 and 1125899906842624),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into public.pbx_recording_platform_settings (total_bytes_ceiling) values (107374182400);

create table public.pbx_recording_state (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  blocked_at timestamptz,
  blocked_reason text check (blocked_reason is null or blocked_reason in ('company','platform'))
);
create table public.pbx_recording_cleanup (
  singleton boolean primary key default true check (singleton),
  last_run_at timestamptz,
  last_deleted_at timestamptz,
  deleted_total bigint not null default 0,
  last_failure_at timestamptz
);
insert into public.pbx_recording_cleanup default values;

create table public.pbx_recording_audit (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  recording_id uuid,
  actor_id uuid,
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index pbx_recording_audit_org_idx on public.pbx_recording_audit (organization_id, id desc);
create function private.pbx_recording_audit_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Auditoria de gravações é imutável.' using errcode = '23514';
end $$;
create trigger pbx_recording_audit_immutable before update or delete on public.pbx_recording_audit
  for each row execute function private.pbx_recording_audit_immutable();
create trigger pbx_recording_audit_no_truncate before truncate on public.pbx_recording_audit
  for each statement execute function private.pbx_recording_audit_immutable();

alter table public.pbx_recording_policies
  add column retention_unlimited boolean not null default false,
  add column storage_unlimited boolean not null default false;
alter table public.pbx_recording_policies drop constraint pbx_recording_policies_retention_days_check;
alter table public.pbx_recording_policies add constraint pbx_recording_policies_retention_days_check
  check (retention_days between 1 and 36500);
alter table public.pbx_recording_policies drop constraint pbx_recording_policies_quota_bytes_check;
alter table public.pbx_recording_policies add constraint pbx_recording_policies_quota_bytes_check
  check (quota_bytes between 67108864 and 1125899906842624);
alter table public.pbx_call_recordings
  add column deleted_at timestamptz,
  add column keep_forever boolean not null default false;

alter table public.pbx_recording_limits enable row level security;
alter table public.pbx_recording_platform_settings enable row level security;
alter table public.pbx_recording_state enable row level security;
alter table public.pbx_recording_cleanup enable row level security;
alter table public.pbx_recording_audit enable row level security;
revoke all on table public.pbx_recording_limits, public.pbx_recording_platform_settings, public.pbx_recording_state,
  public.pbx_recording_cleanup, public.pbx_recording_audit from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------
-- Limites em vigor. null = ilimitado.
-- ---------------------------------------------------------------------------------------------------------
create function private.pbx_recording_plan_bytes(p_org uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  with s as (
    select id, plan_id from public.platform_subscriptions
    where organization_id = p_org and status in ('trial','active','past_due','suspended')
    order by updated_at desc limit 1
  ), base as (
    select l.limit_value from s join public.platform_billing_plan_limits l
      on l.plan_id = s.plan_id and l.limit_key = 'pbx_recording_storage_bytes'
  ), addon as (
    select sum((d.value)::numeric * sa.quantity) as value from s
    join public.platform_subscription_addons sa on sa.subscription_id = s.id and sa.status = 'active'
    join public.platform_billing_addons a on a.id = sa.addon_id and a.is_active
    cross join lateral jsonb_each_text(a.limit_deltas) d(key, value)
    where d.key = 'pbx_recording_storage_bytes'
  ), override as (
    select o.mode, o.limit_value from s join public.platform_subscription_limit_overrides o
      on o.subscription_id = s.id and o.limit_key = 'pbx_recording_storage_bytes'
  )
  select case
    when (select mode from override) = 'replace' then greatest((select limit_value from override), 0)::bigint
    when not exists (select 1 from base) and (select value from addon) is null and not exists (select 1 from override) then null
    else greatest(coalesce((select limit_value from base), 0) + coalesce((select value from addon), 0)
      + coalesce((select limit_value from override where mode = 'add'), 0), 0)::bigint
  end;
$$;

create function private.pbx_recording_limits_of(p_org uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'allowed', coalesce(l.recording_allowed, true),
    'storage_source', coalesce(l.storage_source, 'custom'),
    'retention_max_days', case when coalesce(l.retention_unlimited, false) then null else coalesce(l.retention_max_days, 90) end,
    -- Plano sem o limite configurado: vale o valor específico da empresa.
    'storage_max_bytes', case
      when l.storage_source = 'plan' and private.pbx_recording_plan_bytes(p_org) is not null then private.pbx_recording_plan_bytes(p_org)
      when coalesce(l.storage_unlimited, false) then null else coalesce(l.storage_max_bytes, 10737418240) end,
    'max_duration_seconds', coalesce(l.max_duration_seconds, 7200),
    'alert_percent', coalesce(l.alert_percent, 80))
  from (select 1) one left join public.pbx_recording_limits l on l.organization_id = p_org;
$$;

-- Menor entre o que a empresa escolheu e o que a Union autoriza (null = ilimitado nos dois).
create function private.pbx_recording_lower(p_choice_unlimited boolean, p_choice bigint, p_limit bigint) returns bigint
language sql immutable set search_path = '' as $$
  select case when coalesce(p_choice_unlimited, false) then p_limit
    when p_limit is null then p_choice else least(p_choice, p_limit) end;
$$;

create function private.pbx_recording_used_bytes(p_org uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(size_bytes), 0)::bigint from public.pbx_call_recordings
  where status <> 'deleted' and (p_org is null or organization_id = p_org);
$$;

-- ---------------------------------------------------------------------------------------------------------
-- Política da empresa: só dentro do autorizado.
-- ---------------------------------------------------------------------------------------------------------
create or replace function private.pbx_save_recording_policy(p_organization_id uuid, p_policy jsonb, p_acknowledged boolean)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare p public.pbx_recording_policies%rowtype; v_limits jsonb; v_max bigint;
begin
  if not private.pbx_recording_permission(p_organization_id,'pbx.recordings.manage') then raise exception 'Forbidden' using errcode='42501'; end if;
  perform 1 from public.organizations where id=p_organization_id for update;
  select * into p from jsonb_populate_record(null::public.pbx_recording_policies, jsonb_build_object('enabled',false,
    'scopes',array['internal','inbound','outbound'],'notice_enabled',true,'purpose','','information_reference','',
    'retention_days',30,'quota_bytes',1073741824,'max_duration_seconds',3600,'retention_unlimited',false,
    'storage_unlimited',false)||p_policy);
  p.organization_id=p_organization_id; p.revision=gen_random_uuid(); p.status='pending'; p.error=null;
  p.updated_at=clock_timestamp(); p.updated_by=auth.uid();
  v_limits := private.pbx_recording_limits_of(p_organization_id);
  if p.enabled and not (v_limits->>'allowed')::boolean then
    raise exception 'A Union não liberou a gravação para esta empresa.' using errcode='23514'; end if;
  v_max := (v_limits->>'retention_max_days')::bigint;
  if p.enabled and v_max is not null and (p.retention_unlimited or p.retention_days > v_max) then
    raise exception 'A retenção autorizada é de até % dias.', v_max using errcode='23514'; end if;
  v_max := (v_limits->>'storage_max_bytes')::bigint;
  if p.enabled and v_max is not null and (p.storage_unlimited or p.quota_bytes > v_max) then
    raise exception 'O armazenamento escolhido está acima do autorizado para a empresa.' using errcode='23514'; end if;
  if p.enabled and p.max_duration_seconds > (v_limits->>'max_duration_seconds')::int then
    raise exception 'A duração máxima autorizada é de % minutos.', (v_limits->>'max_duration_seconds')::int / 60 using errcode='23514'; end if;
  if p.notice_prompt_id is not null and not exists(select 1 from public.pbx_audio_prompts where id=p.notice_prompt_id and organization_id=p_organization_id and status='uploaded') then raise exception 'Invalid notice prompt'; end if;
  if p.enabled and p.notice_enabled and p.notice_prompt_id is null then raise exception 'Recording notice prompt required'; end if;
  if p.enabled and (p_acknowledged is distinct from true or nullif(btrim(p.purpose),'') is null or p.legal_basis is null or nullif(btrim(p.information_reference),'') is null or not exists(select 1 from public.pbx_agents a where a.organization_id=p_organization_id and private.pbx_recording_ready(a.id))) then raise exception 'Recording activation requirements not met'; end if;
  insert into public.pbx_recording_policies select p.* on conflict(organization_id) do update set revision=excluded.revision,
    enabled=excluded.enabled, scopes=excluded.scopes, notice_enabled=excluded.notice_enabled, notice_prompt_id=excluded.notice_prompt_id,
    purpose=excluded.purpose, legal_basis=excluded.legal_basis, information_reference=excluded.information_reference,
    retention_days=excluded.retention_days, quota_bytes=excluded.quota_bytes, max_duration_seconds=excluded.max_duration_seconds,
    retention_unlimited=excluded.retention_unlimited, storage_unlimited=excluded.storage_unlimited,
    status='pending', error=null, updated_at=excluded.updated_at, updated_by=excluded.updated_by;
  insert into private.pbx_recording_policy_versions values(p.revision,p.organization_id,to_jsonb(p),p.updated_at);
  insert into public.pbx_recording_audit (organization_id, actor_id, action, detail)
  values (p.organization_id, auth.uid(), 'policy', jsonb_build_object('enabled', p.enabled, 'retention_days', p.retention_days,
    'retention_unlimited', p.retention_unlimited, 'quota_bytes', p.quota_bytes, 'storage_unlimited', p.storage_unlimited));
  return to_jsonb(p)||jsonb_build_object('runtime_ready',exists(select 1 from public.pbx_agents a where a.organization_id=p_organization_id and private.pbx_recording_ready(a.id)));
end $function$;

-- A central recebe valores dentro dos tetos que ela já aceita; a nuvem aplica os limites reais.
create or replace function private.pbx_poll_recording_policy(p_agent_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $function$
  select (to_jsonb(p) - 'retention_unlimited' - 'storage_unlimited') || jsonb_build_object(
    'enabled', p.enabled and (l.v->>'allowed')::boolean,
    'retention_days', least(coalesce(private.pbx_recording_lower(p.retention_unlimited, p.retention_days,
      (l.v->>'retention_max_days')::bigint), 90), 90),
    'quota_bytes', greatest(least(coalesce(private.pbx_recording_lower(p.storage_unlimited, p.quota_bytes,
      (l.v->>'storage_max_bytes')::bigint), 10737418240), 10737418240), 67108864),
    'max_duration_seconds', least(p.max_duration_seconds, (l.v->>'max_duration_seconds')::int),
    'notice_prompt',(select jsonb_build_object('id',x.id,'storage_path',x.storage_path,'sha256',x.sha256,'size_bytes',x.size_bytes,'duration_seconds',x.duration_seconds) from public.pbx_audio_prompts x where x.id=p.notice_prompt_id and x.organization_id=p.organization_id and x.status='uploaded'))
  from public.pbx_recording_policies p
  join public.pbx_agents a on a.organization_id=p.organization_id
  cross join lateral (select private.pbx_recording_limits_of(p.organization_id) as v) l
  where a.id=p_agent_id and private.pbx_recording_ready(a.id);
$function$;

create or replace function private.pbx_prepare_recording_upload(p_agent_id uuid, p_record jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $function$
declare a public.pbx_agents%rowtype; c public.pbx_call_logs%rowtype; v private.pbx_recording_policy_versions%rowtype;
  r public.pbx_call_recordings%rowtype; old public.pbx_call_recordings%rowtype; cur public.pbx_recording_policies%rowtype;
  v_limits jsonb; v_days bigint; v_quota bigint; v_ceiling bigint; v_reason text;
begin
  select * into a from public.pbx_agents where id=p_agent_id; if not found or not private.pbx_recording_ready(a.id) then raise exception 'Agent not ready'; end if;
  perform 1 from public.organizations where id=a.organization_id for update;
  select * into c from public.pbx_call_logs where ((p_record->>'call_log_id') is null or id=(p_record->>'call_log_id')::uuid) and organization_id=a.organization_id and agent_id=a.id and event_id=p_record->>'event_id'; if not found or c.direction is distinct from p_record->>'scope' or c.answered_at is null or c.disposition<>'ANSWERED' then raise exception 'Invalid exact call attribution'; end if;
  select * into v from private.pbx_recording_policy_versions where revision=(p_record->>'policy_revision')::uuid and organization_id=a.organization_id;
  if not found or (v.policy->>'enabled')::boolean is distinct from true or not (v.policy->'scopes' ? c.direction) or c.started_at<v.created_at or c.ended_at>now()+interval '5 seconds' or exists(select 1 from private.pbx_recording_policy_versions newer where newer.organization_id=v.organization_id and newer.created_at>v.created_at and newer.created_at<=c.started_at) then raise exception 'Invalid recording policy'; end if;
  v_limits := private.pbx_recording_limits_of(a.organization_id);
  -- Chamadas feitas depois que a Union retirou a liberação não são guardadas (folga para a autorização da central).
  if exists (select 1 from public.pbx_recording_limits where organization_id=a.organization_id and not recording_allowed
    and c.started_at > recording_revoked_at + interval '5 minutes') then return jsonb_build_object('blocked','revoked'); end if;
  -- Retenção: a informada na captura, sem passar do que a Union autoriza agora.
  v_days := private.pbx_recording_lower((v.policy->>'retention_unlimited')::boolean, (v.policy->>'retention_days')::bigint,
    (v_limits->>'retention_max_days')::bigint);
  r.id=gen_random_uuid(); r.organization_id=a.organization_id; r.agent_id=a.id; r.call_log_id=c.id; r.event_id=c.event_id; r.policy_revision=v.revision; r.scope=c.direction; r.size_bytes=(p_record->>'size_bytes')::bigint; r.sha256=p_record->>'sha256'; r.duration_seconds=(p_record->>'duration_seconds')::numeric;
  -- Sem expiração só depois que o arquivo chega; até lá há prazo, para um envio perdido não ocupar cota para sempre.
  r.keep_forever=v_days is null;
  r.expires_at=case when v_days is null then greatest(c.ended_at, now())+interval '90 days' else c.ended_at+make_interval(days=>v_days::int) end;
  r.storage_path=a.organization_id::text||'/'||r.id::text||'.wav'; r.status='uploading'; r.created_at=now();
  if r.expires_at<=now() or r.duration_seconds is null or r.duration_seconds<=0 or r.duration_seconds>least((v.policy->>'max_duration_seconds')::int,c.duration_seconds) then raise exception 'Invalid recording duration or expiry'; end if;
  select * into old from public.pbx_call_recordings where agent_id=a.id and event_id=c.event_id and scope=c.direction;
  if found then if old.call_log_id is distinct from r.call_log_id or old.policy_revision is distinct from r.policy_revision or old.size_bytes is distinct from r.size_bytes or old.sha256 is distinct from r.sha256 or old.duration_seconds is distinct from r.duration_seconds or old.status not in ('uploading','ready') then raise exception 'Recording conflict'; end if; return to_jsonb(old); end if;
  -- Capacidade é a de agora: ampliar o limite libera o que ficou aguardando na central.
  select * into cur from public.pbx_recording_policies where organization_id=a.organization_id;
  v_quota := private.pbx_recording_lower(cur.storage_unlimited, coalesce(cur.quota_bytes, (v.policy->>'quota_bytes')::bigint),
    (v_limits->>'storage_max_bytes')::bigint);
  if v_quota is not null and private.pbx_recording_used_bytes(a.organization_id)+r.size_bytes>v_quota then v_reason := 'company';
  elsif v_limits->>'storage_max_bytes' is null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pbx-recording-ceiling', 0));
    select total_bytes_ceiling into v_ceiling from public.pbx_recording_platform_settings;
    if private.pbx_recording_used_bytes(null)+r.size_bytes>v_ceiling then v_reason := 'platform'; end if;
  end if;
  insert into public.pbx_recording_state (organization_id, blocked_at, blocked_reason)
  values (a.organization_id, case when v_reason is null then null else now() end, v_reason)
  on conflict (organization_id) do update set
    blocked_at=case when v_reason is null then null else coalesce(pbx_recording_state.blocked_at, now()) end,
    blocked_reason=v_reason;
  -- Sem espaço não é erro do agente: o arquivo fica na central até o prazo local (máximo de 90 dias) para reenvio.
  if v_reason is not null then return jsonb_build_object('blocked', v_reason); end if;
  insert into public.pbx_call_recordings select r.*; return to_jsonb(r);
end $function$;

-- ---------------------------------------------------------------------------------------------------------
-- Limpeza: registra a execução e audita cada exclusão. O histórico da chamada continua.
-- ---------------------------------------------------------------------------------------------------------
create function private.pbx_recording_note_cleanup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'deleted' and old.status is distinct from 'deleted' then
    new.deleted_at := now();
    insert into public.pbx_recording_audit (organization_id, recording_id, action, detail)
    values (new.organization_id, new.id, 'expired_deleted', jsonb_build_object('expires_at', new.expires_at, 'size_bytes', new.size_bytes));
    update public.pbx_recording_cleanup set last_deleted_at = now(), deleted_total = deleted_total + 1;
  end if;
  return new;
end $$;
create trigger pbx_call_recordings_note_cleanup before update of status on public.pbx_call_recordings
  for each row execute function private.pbx_recording_note_cleanup();

create function private.pbx_recording_keep_forever() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'ready' and old.status = 'uploading' and new.keep_forever then new.expires_at := 'infinity'; end if;
  return new;
end $$;
create trigger pbx_call_recordings_keep_forever before update of status on public.pbx_call_recordings
  for each row execute function private.pbx_recording_keep_forever();

-- Prazo para as gravações sem expiração: ação explícita, com prévia, confirmação e auditoria. Nada é apagado na
-- hora; o que já passou do prazo vence em 24 horas.
create function public.pbx_recording_expire_unlimited(p_organization_id uuid, p_days integer, p_confirm boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_total bigint; v_due bigint;
begin
  if not (private.pbx_recording_permission(p_organization_id,'pbx.recordings.manage') or private.pbx_is_platform_admin()) then
    raise exception 'Forbidden' using errcode='42501'; end if;
  if p_days is null or p_days not between 1 and 36500 then raise exception 'Informe um prazo de 1 a 36.500 dias.' using errcode='23514'; end if;
  perform 1 from public.organizations where id = p_organization_id for update;
  select count(*), count(*) filter (where created_at + make_interval(days => p_days) <= now()) into v_total, v_due
  from public.pbx_call_recordings where organization_id = p_organization_id and keep_forever and status in ('uploading','ready');
  if p_confirm is true and v_total > 0 then
    update public.pbx_call_recordings set keep_forever = false,
      expires_at = greatest(created_at + make_interval(days => p_days), now() + interval '1 day')
    where organization_id = p_organization_id and keep_forever and status in ('uploading','ready');
    insert into public.pbx_recording_audit (organization_id, actor_id, action, detail)
    values (p_organization_id, (select auth.uid()), 'retention_applied', jsonb_build_object('days', p_days, 'affected', v_total, 'due', v_due));
  end if;
  return jsonb_build_object('affected', v_total, 'due', v_due);
end $$;

create function public.pbx_note_recording_cleanup(p_failed integer) returns void
language sql security definer set search_path = '' as $$
  update public.pbx_recording_cleanup set
    last_run_at = now(),
    last_failure_at = case when coalesce(p_failed, 0) > 0 then now() else last_failure_at end
  where p_failed > 0 or last_run_at is null or last_run_at < now() - interval '1 minute';
$$;

-- ---------------------------------------------------------------------------------------------------------
-- Consumo
-- ---------------------------------------------------------------------------------------------------------
create function private.pbx_recording_summary(p_org uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with l as (select private.pbx_recording_limits_of(p_org) as v),
  p as (select * from public.pbx_recording_policies where organization_id = p_org),
  u as (
    select count(*) filter (where status = 'ready') as total,
      coalesce(sum(size_bytes) filter (where status <> 'deleted'), 0)::bigint as used,
      coalesce(sum(duration_seconds) filter (where status = 'ready'), 0) as seconds,
      min(created_at) filter (where status = 'ready') as oldest,
      min(expires_at) filter (where status = 'ready' and expires_at < 'infinity') as next_expiry,
      count(*) filter (where status = 'ready' and keep_forever) as forever
    from public.pbx_call_recordings where organization_id = p_org),
  e as (
    select
      case when (select storage_unlimited from p) is null then ((select v from l)->>'storage_max_bytes')::bigint
        else private.pbx_recording_lower((select storage_unlimited from p), (select quota_bytes from p),
          ((select v from l)->>'storage_max_bytes')::bigint) end as quota,
      case when (select retention_unlimited from p) is null then ((select v from l)->>'retention_max_days')::bigint
        else private.pbx_recording_lower((select retention_unlimited from p), (select retention_days from p),
          ((select v from l)->>'retention_max_days')::bigint) end as days)
  select jsonb_build_object(
    'limits', (select v from l),
    'total', u.total, 'used_bytes', u.used, 'recorded_seconds', u.seconds, 'oldest_at', u.oldest, 'next_expiry_at', u.next_expiry, 'unlimited_count', u.forever,
    'quota_bytes', e.quota, 'retention_days', e.days,
    'available_bytes', case when e.quota is null then null else greatest(e.quota - u.used, 0) end,
    'blocked_at', s.blocked_at, 'blocked_reason', s.blocked_reason)
  from u cross join e left join public.pbx_recording_state s on s.organization_id = p_org;
$$;

create function public.pbx_recording_usage(p_organization_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.pbx_recording_permission(p_organization_id,'pbx.recordings.view') or private.pbx_recording_permission(p_organization_id,'pbx.recordings.manage')) then
    raise exception 'Forbidden' using errcode='42501'; end if;
  return private.pbx_recording_summary(p_organization_id) || jsonb_build_object(
    'last_cleanup_at', (select last_run_at from public.pbx_recording_cleanup),
    'last_cleanup_failure_at', (select last_failure_at from public.pbx_recording_cleanup));
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- Union
-- ---------------------------------------------------------------------------------------------------------
create function public.pbx_recording_admin() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.pbx_is_platform_admin() then raise exception 'Somente a administração da Union.' using errcode='42501'; end if;
  return jsonb_build_object(
    'companies', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name,
        'settings', to_jsonb(l) - 'organization_id' - 'updated_by' - 'updated_at' - 'recording_revoked_at',
        'plan_bytes', private.pbx_recording_plan_bytes(o.id),
        'enabled', coalesce(p.enabled, false), 'usage', private.pbx_recording_summary(o.id)) order by lower(o.name))
      from public.organizations o
      left join public.pbx_recording_limits l on l.organization_id = o.id
      left join public.pbx_recording_policies p on p.organization_id = o.id
      where o.status = 'active' and private.pbx_org_enabled(o.id)), '[]'::jsonb),
    'platform', jsonb_build_object(
      'ceiling_bytes', (select total_bytes_ceiling from public.pbx_recording_platform_settings),
      'used_bytes', private.pbx_recording_used_bytes(null)),
    'cleanup', (select to_jsonb(c) - 'singleton' from public.pbx_recording_cleanup c),
    -- Órfãos e limpezas paradas: nada é apagado aqui, só informado.
    'orphan_objects', (select count(*) from storage.objects s where s.bucket_id = 'pbx-call-recordings'
      and not exists (select 1 from public.pbx_call_recordings r where r.storage_path = s.name and r.status <> 'deleted')),
    'stale_uploads', (select count(*) from public.pbx_call_recordings where status = 'uploading' and created_at < now() - interval '1 day'),
    'stale_purges', (select count(*) from public.pbx_call_recordings where status = 'purging' and expires_at < now() - interval '1 hour'));
end $$;

create function public.pbx_recording_set_limits(p_org uuid, p_limits jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.pbx_recording_limits%rowtype;
begin
  if not private.pbx_is_platform_admin() then raise exception 'Somente a administração da Union.' using errcode='42501'; end if;
  if not exists (select 1 from public.organizations where id = p_org) then raise exception 'Empresa inexistente.' using errcode='23514'; end if;
  select * into v from jsonb_populate_record(null::public.pbx_recording_limits, jsonb_build_object('recording_allowed', true,
    'storage_source', 'custom', 'retention_max_days', 90, 'retention_unlimited', false, 'storage_max_bytes', 10737418240,
    'storage_unlimited', false, 'max_duration_seconds', 7200, 'alert_percent', 80) || coalesce(p_limits, '{}'::jsonb));
  v.organization_id := p_org; v.updated_at := now(); v.updated_by := (select auth.uid());
  v.recording_revoked_at := case when not v.recording_allowed then coalesce((select recording_revoked_at
    from public.pbx_recording_limits where organization_id = p_org and not recording_allowed), now()) end;
  insert into public.pbx_recording_limits select v.* on conflict (organization_id) do update set
    recording_allowed = excluded.recording_allowed, storage_source = excluded.storage_source,
    retention_max_days = excluded.retention_max_days, retention_unlimited = excluded.retention_unlimited,
    storage_max_bytes = excluded.storage_max_bytes, storage_unlimited = excluded.storage_unlimited,
    max_duration_seconds = excluded.max_duration_seconds, alert_percent = excluded.alert_percent,
    recording_revoked_at = excluded.recording_revoked_at,
    updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  insert into public.pbx_recording_audit (organization_id, actor_id, action, detail)
  values (p_org, (select auth.uid()), 'limits', to_jsonb(v) - 'organization_id' - 'updated_by' - 'updated_at');
end $$;

create function public.pbx_recording_set_ceiling(p_bytes bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.pbx_is_platform_admin() then raise exception 'Somente a administração da Union.' using errcode='42501'; end if;
  update public.pbx_recording_platform_settings set total_bytes_ceiling = p_bytes, updated_at = now(), updated_by = (select auth.uid());
end $$;

revoke all on function private.pbx_recording_audit_immutable(), private.pbx_recording_note_cleanup(), private.pbx_recording_keep_forever(),
  private.pbx_recording_plan_bytes(uuid), private.pbx_recording_limits_of(uuid), private.pbx_recording_lower(boolean, bigint, bigint),
  private.pbx_recording_used_bytes(uuid), private.pbx_recording_summary(uuid) from public, anon, authenticated, service_role;
revoke all on function public.pbx_note_recording_cleanup(integer), public.pbx_recording_usage(uuid), public.pbx_recording_admin(),
  public.pbx_recording_set_limits(uuid, jsonb), public.pbx_recording_set_ceiling(bigint),
  public.pbx_recording_expire_unlimited(uuid, integer, boolean) from public, anon, authenticated, service_role;
grant execute on function public.pbx_note_recording_cleanup(integer) to service_role;
grant execute on function public.pbx_recording_usage(uuid), public.pbx_recording_admin(),
  public.pbx_recording_set_limits(uuid, jsonb), public.pbx_recording_set_ceiling(bigint),
  public.pbx_recording_expire_unlimited(uuid, integer, boolean) to authenticated;
