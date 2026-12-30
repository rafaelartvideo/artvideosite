-- Versões assinadas do PABX e atualização da VPS pedida pelo CRM.
-- Não destrutiva: tabelas, funções e bucket novos e uma coluna em pbx_vps_hosts. Nada é atualizado sozinho:
-- a atualização automática nasce desligada em todas as VPS.
--
-- O banco não é a fonte de confiança do pacote: a VPS confere a assinatura Ed25519 com a chave que ela já tem.
-- Aqui só existem duas operações (instalar uma versão publicada ou reverter), sem comando, caminho ou script.
--
-- Reversão: revogar as funções novas; tabelas, coluna auto_update, bucket e política podem permanecer.

create table public.pbx_releases (
  id uuid primary key default gen_random_uuid(),
  sequence bigint not null unique check (sequence > 0),
  version text not null check (version ~ '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$'),
  manifest text not null check (octet_length(manifest) between 2 and 32768),
  signature text not null check (signature ~ '^[A-Za-z0-9+/]{86}==$'),
  package_sha256 text not null check (package_sha256 ~ '^[a-f0-9]{64}$'),
  package_size integer not null check (package_size between 1 and 4194304),
  key_id text not null check (char_length(key_id) between 1 and 40),
  commit_sha text check (commit_sha is null or char_length(commit_sha) <= 64),
  notes jsonb not null default '[]'::jsonb check (jsonb_typeof(notes) = 'array' and pg_column_size(notes) <= 8192),
  published_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  withdrawn_by uuid
);

create table public.pbx_vps_updates (
  id uuid primary key default gen_random_uuid(),
  vps_id uuid not null references public.pbx_vps_hosts(id) on delete cascade,
  release_id uuid references public.pbx_releases(id),
  action text not null check (action in ('install','rollback')),
  state text not null default 'pending' check (state in ('pending','waiting_window','downloading','verifying','checking',
    'backing_up','migrating','installing','validating','done','failed','rolling_back','rolled_back','cancelled')),
  detail text check (detail is null or char_length(detail) <= 200),
  automatic boolean not null default false,
  scheduled_for timestamptz not null default now(),
  claimed_at timestamptz,
  deliveries smallint not null default 0,
  cancel_requested boolean not null default false,
  requested_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  check ((action = 'install') = (release_id is not null))
);
-- Uma operação por VPS de cada vez.
create unique index pbx_vps_updates_active_idx on public.pbx_vps_updates (vps_id) where finished_at is null;
create index pbx_vps_updates_history_idx on public.pbx_vps_updates (vps_id, created_at desc);

alter table public.pbx_vps_hosts add column auto_update boolean not null default false;

alter table public.pbx_releases enable row level security;
alter table public.pbx_vps_updates enable row level security;
revoke all on table public.pbx_releases, public.pbx_vps_updates from public, anon, authenticated, service_role;

insert into storage.buckets (id, name, public, file_size_limit) values ('pbx-releases', 'pbx-releases', false, 4194304)
on conflict (id) do nothing;
-- Só as pontes (service_role) leem e gravam pacotes; o navegador nunca.
create policy pbx_releases_objects_private on storage.objects as restrictive for all to anon, authenticated
  using (bucket_id <> 'pbx-releases') with check (bucket_id <> 'pbx-releases');

create function private.pbx_version_key(p_version text) returns integer[]
language sql immutable set search_path = '' as $$
  select case when p_version ~ '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$' then string_to_array(p_version, '.')::integer[] else array[0,0,0] end;
$$;

-- Chamada pela função de publicação depois de conferir assinatura e pacote.
create function public.pbx_release_publish(p_release jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_sequence bigint := (p_release->>'sequence')::bigint;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pbx-release-publish', 0));
  -- Sequência sempre crescente: uma publicação antiga não pode ser reaplicada.
  if v_sequence is null or v_sequence <= coalesce((select max(sequence) from public.pbx_releases), 0) then
    raise exception 'Sequência de versão já utilizada.' using errcode = '23505'; end if;
  insert into public.pbx_releases (sequence, version, manifest, signature, package_sha256, package_size, key_id, commit_sha, notes)
  values (v_sequence, p_release->>'version', p_release->>'manifest', p_release->>'signature', p_release->>'package_sha256',
    (p_release->>'package_size')::integer, p_release->>'key_id', left(p_release->>'commit', 64), coalesce(p_release->'notes', '[]'::jsonb))
  returning id into v_id;
  perform private.pbx_audit('system', null, null, null, null, 'release.publish',
    jsonb_build_object('version', p_release->>'version', 'sequence', v_sequence, 'key_id', p_release->>'key_id'));
  return v_id;
end $$;

-- Operação iniciada e sem retorno há 12 horas não pode segurar a fila da VPS.
create function private.pbx_expire_updates(p_vps_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.pbx_vps_updates set state = 'failed', detail = 'Sem retorno da VPS. Confira o serviço do atualizador.',
    updated_at = now(), finished_at = now()
  where vps_id = p_vps_id and finished_at is null and state <> 'pending' and updated_at < now() - interval '12 hours';
$$;

-- A cada consulta da VPS: conclui o que foi confirmado, expira o que ficou sem retorno e entrega o que está na hora.
create function public.pbx_vps_next_update(p_vps_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare h public.pbx_vps_hosts%rowtype; u public.pbx_vps_updates%rowtype; r public.pbx_releases%rowtype; v_installed text;
begin
  select * into h from public.pbx_vps_hosts where id = p_vps_id and enabled and revoked_at is null for update;
  if not found then raise exception 'VPS nao autorizada.' using errcode = '42501'; end if;
  v_installed := h.release->>'version';
  select * into u from public.pbx_vps_updates where vps_id = h.id and finished_at is null for update;

  if found then
    select * into r from public.pbx_releases where id = u.release_id;
    -- Concluída só quando a própria VPS informa a versão instalada, sem divergências, já com o serviço de volta.
    if u.state = 'validating' and u.action = 'install' and v_installed = r.version and coalesce(h.release->'drift', '[]'::jsonb) = '[]'::jsonb then
      update public.pbx_vps_updates set state = 'done', detail = 'Versão ' || r.version || ' confirmada na VPS.',
        updated_at = now(), finished_at = now() where id = u.id;
      return null;
    end if;
    perform private.pbx_expire_updates(h.id);
  elsif h.auto_update and v_installed is not null then
    -- Automática: só a versão mais nova, uma tentativa por versão (falha ou reversão não se repete sozinha).
    select * into r from public.pbx_releases where withdrawn_at is null order by sequence desc limit 1;
    if not found or private.pbx_version_key(r.version) <= private.pbx_version_key(v_installed)
       or exists (select 1 from public.pbx_vps_updates where vps_id = h.id and release_id = r.id) then return null; end if;
    insert into public.pbx_vps_updates (vps_id, release_id, action, automatic) values (h.id, r.id, 'install', true) returning * into u;
  else
    return null;
  end if;

  -- Cancelamento pedido depois da entrega: não é entregue de novo e, sem resposta do atualizador, é encerrado.
  if u.state = 'pending' and u.cancel_requested then
    if u.claimed_at is null or u.claimed_at <= now() - interval '10 minutes' then
      update public.pbx_vps_updates set state = 'cancelled', detail = 'Cancelada; o atualizador não respondeu.',
        updated_at = now(), finished_at = now() where id = u.id;
    end if;
    return null;
  end if;

  -- Entregue uma vez; se o atualizador nunca respondeu, volta a ser entregue depois de 10 minutos.
  if u.state <> 'pending' or u.scheduled_for > now() or u.claimed_at > now() - interval '10 minutes' then return null; end if;
  if u.deliveries >= 6 then
    update public.pbx_vps_updates set state = 'failed', detail = 'O atualizador não respondeu. Confira o serviço na VPS.',
      updated_at = now(), finished_at = now() where id = u.id;
    return null;
  end if;
  -- O instalador para o provisionador: não começa no meio da operação de uma empresa.
  if exists (select 1 from public.pbx_provisioning_jobs where vps_id = h.id and status = 'running' and lease_expires_at > now()) then
    return null;
  end if;
  update public.pbx_vps_updates set claimed_at = now(), updated_at = now(), deliveries = deliveries + 1 where id = u.id;
  if u.action = 'rollback' then return jsonb_build_object('id', u.id, 'action', 'rollback'); end if;
  return jsonb_build_object('id', u.id, 'action', 'install', 'manifest', r.manifest, 'signature', r.signature, 'sequence', r.sequence);
end $$;

create function public.pbx_vps_report_update(p_vps_id uuid, p_update_id uuid, p_state text, p_detail text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.pbx_vps_updates%rowtype; v_final boolean := p_state in ('failed','rolled_back','cancelled');
begin
  select * into u from public.pbx_vps_updates where id = p_update_id and vps_id = p_vps_id for update;
  if not found then raise exception 'Atualização inexistente.' using errcode = '42501'; end if;
  -- Encerrada não é reaberta por um relato atrasado, e o atualizador que ainda não instalou deve parar.
  if u.finished_at is not null then return jsonb_build_object('cancel', true); end if;
  if p_state is null or p_state in ('pending','done') then raise exception 'Estado inválido.' using errcode = '23514'; end if;
  update public.pbx_vps_updates set state = p_state, detail = left(p_detail, 200), updated_at = now(),
    finished_at = case when v_final then now() end where id = u.id;
  return jsonb_build_object('cancel', u.cancel_requested);
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- Administração da Union
-- ---------------------------------------------------------------------------------------------------------
create function private.pbx_require_platform_admin() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.pbx_is_platform_admin() then raise exception 'Somente a administração da Union.' using errcode = '42501'; end if;
end $$;

create function public.pbx_release_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.pbx_require_platform_admin();
  return jsonb_build_object(
    'releases', coalesce((select jsonb_agg(x) from (select id, sequence, version, notes, commit_sha, published_at,
      withdrawn_at is not null as withdrawn from public.pbx_releases order by sequence desc limit 20) x), '[]'::jsonb),
    'hosts', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'name', h.name, 'auto_update', h.auto_update,
        'last_seen_at', h.last_seen_at, 'installed_version', h.release->>'version', 'drift', coalesce(h.release->'drift', '[]'::jsonb),
        'active', (select to_jsonb(a) from (select u.id, u.action, u.state, u.detail, u.scheduled_for, u.automatic,
          u.cancel_requested, u.updated_at, r.version from public.pbx_vps_updates u
          left join public.pbx_releases r on r.id = u.release_id where u.vps_id = h.id and u.finished_at is null) a)) order by h.name)
      from public.pbx_vps_hosts h where h.revoked_at is null), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(x) from (select u.id, h.name, u.action, u.state, u.detail, u.automatic, u.created_at,
      u.finished_at, r.version from public.pbx_vps_updates u join public.pbx_vps_hosts h on h.id = u.vps_id
      left join public.pbx_releases r on r.id = u.release_id order by u.created_at desc limit 30) x), '[]'::jsonb));
end $$;

create function public.pbx_request_vps_update(p_vps uuid, p_release uuid, p_scheduled_for timestamptz) returns uuid
language plpgsql security definer set search_path = '' as $$
declare h public.pbx_vps_hosts%rowtype; r public.pbx_releases%rowtype; v_id uuid;
begin
  perform private.pbx_require_platform_admin();
  select * into h from public.pbx_vps_hosts where id = p_vps and revoked_at is null for update;
  if not found then raise exception 'VPS inexistente.' using errcode = '23514'; end if;
  select * into r from public.pbx_releases where id = p_release and withdrawn_at is null;
  if not found then raise exception 'Versão indisponível.' using errcode = '23514'; end if;
  if h.release->>'version' is not null and private.pbx_version_key(r.version) < private.pbx_version_key(h.release->>'version') then
    raise exception 'A VPS já está numa versão mais nova.' using errcode = '23514'; end if;
  if p_scheduled_for > now() + interval '30 days' then raise exception 'Agende para os próximos 30 dias.' using errcode = '23514'; end if;
  perform private.pbx_expire_updates(h.id);
  if exists (select 1 from public.pbx_vps_updates where vps_id = h.id and finished_at is null) then
    raise exception 'Já existe uma atualização em andamento nesta VPS.' using errcode = '23514'; end if;
  insert into public.pbx_vps_updates (vps_id, release_id, action, scheduled_for, requested_by)
  values (h.id, r.id, 'install', coalesce(p_scheduled_for, now()), (select auth.uid())) returning id into v_id;
  perform private.pbx_audit('user', (select auth.uid()), h.id, null, null, 'release.update_request',
    jsonb_build_object('version', r.version, 'scheduled_for', coalesce(p_scheduled_for, now())));
  return v_id;
end $$;

create function public.pbx_request_vps_rollback(p_vps uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform private.pbx_require_platform_admin();
  perform 1 from public.pbx_vps_hosts where id = p_vps and revoked_at is null for update;
  if not found then raise exception 'VPS inexistente.' using errcode = '23514'; end if;
  perform private.pbx_expire_updates(p_vps);
  if exists (select 1 from public.pbx_vps_updates where vps_id = p_vps and finished_at is null) then
    raise exception 'Já existe uma atualização em andamento nesta VPS.' using errcode = '23514'; end if;
  if not exists (select 1 from public.pbx_vps_updates where vps_id = p_vps and action = 'install' and state = 'done') then
    raise exception 'Não há atualização feita pelo CRM para reverter nesta VPS.' using errcode = '23514'; end if;
  insert into public.pbx_vps_updates (vps_id, action, requested_by) values (p_vps, 'rollback', (select auth.uid())) returning id into v_id;
  perform private.pbx_audit('user', (select auth.uid()), p_vps, null, null, 'release.rollback_request');
  return v_id;
end $$;

create function public.pbx_cancel_vps_update(p_update uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare u public.pbx_vps_updates%rowtype;
begin
  perform private.pbx_require_platform_admin();
  select * into u from public.pbx_vps_updates where id = p_update and finished_at is null for update;
  if not found then raise exception 'Atualização já encerrada.' using errcode = '23514'; end if;
  if u.state not in ('pending','waiting_window','downloading','verifying') then
    raise exception 'A instalação já começou e não pode ser cancelada.' using errcode = '23514';
  end if;
  -- Sem atualizador a caminho, ou mudo há 15 minutos (a espera relata a cada minuto): encerra na hora.
  if (u.state = 'pending' and u.claimed_at is null) or u.updated_at < now() - interval '15 minutes' then
    update public.pbx_vps_updates set state = 'cancelled', detail = 'Cancelada antes de instalar.', updated_at = now(), finished_at = now() where id = u.id;
  else
    update public.pbx_vps_updates set cancel_requested = true where id = u.id;
  end if;
  perform private.pbx_audit('user', (select auth.uid()), u.vps_id, null, null, 'release.cancel');
end $$;

create function public.pbx_set_vps_auto_update(p_vps uuid, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.pbx_require_platform_admin();
  update public.pbx_vps_hosts set auto_update = coalesce(p_enabled, false) where id = p_vps and revoked_at is null;
  if not found then raise exception 'VPS inexistente.' using errcode = '23514'; end if;
  perform private.pbx_audit('user', (select auth.uid()), p_vps, null, null, 'release.auto_update',
    jsonb_build_object('enabled', coalesce(p_enabled, false)));
end $$;

-- Retira uma versão com problema: deixa de ser oferecida e cancela o que ainda não começou.
create function public.pbx_withdraw_release(p_release uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.pbx_require_platform_admin();
  update public.pbx_releases set withdrawn_at = now(), withdrawn_by = (select auth.uid()) where id = p_release and withdrawn_at is null;
  if not found then raise exception 'Versão já retirada ou inexistente.' using errcode = '23514'; end if;
  perform private.pbx_audit('user', (select auth.uid()), null, null, null, 'release.withdraw', jsonb_build_object('release', p_release));
  update public.pbx_vps_updates set state = 'cancelled', detail = 'Versão retirada.', updated_at = now(), finished_at = now()
  where release_id = p_release and finished_at is null and state = 'pending' and claimed_at is null;
  update public.pbx_vps_updates set cancel_requested = true, updated_at = now()
  where release_id = p_release and finished_at is null and state in ('pending','waiting_window','downloading','verifying');
end $$;

revoke all on function private.pbx_version_key(text), private.pbx_require_platform_admin(), private.pbx_expire_updates(uuid) from public, anon, authenticated, service_role;
revoke all on function public.pbx_release_publish(jsonb), public.pbx_vps_next_update(uuid), public.pbx_vps_report_update(uuid, uuid, text, text),
  public.pbx_release_overview(), public.pbx_request_vps_update(uuid, uuid, timestamptz), public.pbx_request_vps_rollback(uuid),
  public.pbx_cancel_vps_update(uuid), public.pbx_set_vps_auto_update(uuid, boolean), public.pbx_withdraw_release(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.pbx_release_publish(jsonb), public.pbx_vps_next_update(uuid),
  public.pbx_vps_report_update(uuid, uuid, text, text) to service_role;
grant execute on function public.pbx_release_overview(), public.pbx_request_vps_update(uuid, uuid, timestamptz),
  public.pbx_request_vps_rollback(uuid), public.pbx_cancel_vps_update(uuid), public.pbx_set_vps_auto_update(uuid, boolean),
  public.pbx_withdraw_release(uuid) to authenticated;
