-- Catálogo central de áudios do PABX, prévias automáticas e versão instalada na VPS.
-- Não destrutiva: só cria objetos e colunas opcionais. Não altera ramais, filas, fluxos, troncos,
-- credenciais nem os áudios já cadastrados. Nenhum áudio é ativado em nenhuma empresa por esta migration.
--
-- Autorização (sem chaves de permissão novas, para não conceder nada automaticamente a cargos):
--   catálogo global, disponibilidade e infraestrutura = private.pbx_is_platform_admin();
--   ver, ouvir e escolher na empresa = pbx.view / pbx.manage da própria empresa;
--   áudio próprio da empresa = pbx.manage E liberação explícita da Union (desligada por padrão).

create table public.pbx_catalog_audio (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 80),
  category text not null check (category in ('boas_vindas','saudacao_recepcao','musica_espera','aguarde_atendimento',
    'aviso_periodico','encerramento','fora_expediente','feriado','aviso_especial','promocional','outros')),
  description text check (description is null or char_length(description) <= 300),
  voice text check (voice is null or voice in ('feminino','masculino')),
  availability text not null default 'union' check (availability in ('all','selected','union')),
  active boolean not null default true,
  owner_organization_id uuid references public.organizations(id) on delete restrict,
  current_version_id uuid,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  -- Áudio próprio de uma empresa nunca é global.
  constraint pbx_catalog_audio_owner_check check (owner_organization_id is null or availability = 'selected')
);

create table public.pbx_catalog_audio_versions (
  id uuid primary key default gen_random_uuid(),
  audio_id uuid not null references public.pbx_catalog_audio(id) on delete cascade,
  version integer not null check (version > 0),
  -- O objeto privado é nomeado pelo conteúdo (<sha256>.wav): arquivos idênticos existem uma única vez.
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  duration_seconds numeric not null check (duration_seconds > 0 and duration_seconds <= 180),
  size_bytes integer not null check (size_bytes between 46 and 2880044),
  created_at timestamptz not null default now(),
  created_by uuid,
  unique (audio_id, version)
);
create index pbx_catalog_audio_versions_sha_idx on public.pbx_catalog_audio_versions (sha256);
alter table public.pbx_catalog_audio add constraint pbx_catalog_audio_current_version_fkey
  foreign key (current_version_id) references public.pbx_catalog_audio_versions(id) deferrable initially deferred;

create table public.pbx_catalog_audio_companies (
  audio_id uuid not null references public.pbx_catalog_audio(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  granted_at timestamptz not null default now(),
  granted_by uuid,
  primary key (audio_id, organization_id)
);
create index pbx_catalog_audio_companies_org_idx on public.pbx_catalog_audio_companies (organization_id);

create table public.pbx_catalog_company_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  own_uploads boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table public.pbx_catalog_audio_audit (
  id bigint generated always as identity primary key,
  audio_id uuid,
  organization_id uuid,
  actor_id uuid,
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index pbx_catalog_audio_audit_audio_idx on public.pbx_catalog_audio_audit (audio_id, id desc);

create function private.pbx_catalog_audit_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Auditoria do catálogo é imutável.' using errcode = '23514';
end $$;
create trigger pbx_catalog_audio_audit_immutable before update or delete on public.pbx_catalog_audio_audit
  for each row execute function private.pbx_catalog_audit_immutable();
create trigger pbx_catalog_audio_audit_no_truncate before truncate on public.pbx_catalog_audio_audit
  for each statement execute function private.pbx_catalog_audit_immutable();

-- Escolha de um áudio do catálogo em uma fila ou fluxo. A versão fica fixada: quem perde a disponibilidade
-- continua com a versão já aplicada (a fila nunca fica sem áudio) e não recebe versões novas.
create table public.pbx_audio_selections (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  target_kind text not null check (target_kind in ('queue','flow')),
  target_id uuid not null,
  role text not null check (role in ('welcome','periodic','wait','timeout','closed','holiday','music')),
  audio_id uuid not null references public.pbx_catalog_audio(id) on delete restrict,
  version_id uuid not null references public.pbx_catalog_audio_versions(id) on delete restrict,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (target_kind, target_id, role),
  check ((target_kind = 'queue' and role in ('welcome','periodic','wait','timeout','music'))
      or (target_kind = 'flow' and role in ('welcome','closed','holiday')))
);
create index pbx_audio_selections_org_idx on public.pbx_audio_selections (organization_id);
create index pbx_audio_selections_audio_idx on public.pbx_audio_selections (audio_id);

create function private.pbx_drop_audio_selections() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.pbx_audio_selections where target_kind = tg_argv[0] and target_id = old.id;
  return old;
end $$;
create trigger pbx_queues_drop_audio_selections after delete on public.pbx_queues
  for each row execute function private.pbx_drop_audio_selections('queue');
create trigger pbx_call_flows_drop_audio_selections after delete on public.pbx_call_flows
  for each row execute function private.pbx_drop_audio_selections('flow');

-- Prévias publicadas pelos agentes. source='standard': a empresa usa o aviso padrão da Union e não
-- duplica o arquivo. signed_time é a barreira anti-repetição da publicação.
create table public.pbx_preview_publications (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  notice text not null check (notice in ('periodic','wait','standard')),
  voice text not null check (voice in ('feminino','masculino')),
  source text not null check (source in ('custom','standard')),
  sha256 text check (sha256 is null or sha256 ~ '^[a-f0-9]{64}$'),
  signed_time bigint not null default 0,
  published_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (organization_id, notice, voice)
);

-- Prévias já publicadas continuam valendo como o áudio próprio de cada empresa: nunca são substituídas
-- pela amostra padrão. O sha fica vazio até o agente confirmar.
insert into public.pbx_preview_publications (organization_id, notice, voice, source, published_at)
select o.id, m[2], m[3], 'custom', s.created_at
from storage.objects s
cross join lateral regexp_match(s.name, '^([0-9a-f-]{36})/(periodic|wait)_(feminino|masculino)\.wav$') m
join public.organizations o on o.id::text = m[1]
where s.bucket_id = 'pbx-queue-previews' and m is not null
on conflict do nothing;

alter table public.pbx_agents add column audio_catalog_ready_at timestamptz;

alter table public.pbx_vps_hosts add column release jsonb
  check (release is null or (jsonb_typeof(release) = 'object' and pg_column_size(release) <= 8192));
alter table public.pbx_vps_hosts add column release_at timestamptz;

create table public.pbx_release_history (
  id bigint generated always as identity primary key,
  vps_id uuid not null references public.pbx_vps_hosts(id) on delete cascade,
  version text not null check (char_length(version) <= 40),
  digest text not null check (digest ~ '^[a-f0-9]{64}$'),
  drift integer not null default 0 check (drift >= 0),
  seen_at timestamptz not null default now()
);
create index pbx_release_history_vps_idx on public.pbx_release_history (vps_id, id desc);

alter table public.pbx_catalog_audio enable row level security;
alter table public.pbx_catalog_audio_versions enable row level security;
alter table public.pbx_catalog_audio_companies enable row level security;
alter table public.pbx_catalog_company_settings enable row level security;
alter table public.pbx_catalog_audio_audit enable row level security;
alter table public.pbx_audio_selections enable row level security;
alter table public.pbx_preview_publications enable row level security;
alter table public.pbx_release_history enable row level security;
revoke all on table public.pbx_catalog_audio, public.pbx_catalog_audio_versions, public.pbx_catalog_audio_companies,
  public.pbx_catalog_company_settings, public.pbx_catalog_audio_audit, public.pbx_audio_selections,
  public.pbx_preview_publications, public.pbx_release_history from public, anon, authenticated, service_role;
-- O CRM lê e escreve só pelas funções abaixo; as pontes (service_role) acessam direto.
grant select on table public.pbx_catalog_audio, public.pbx_catalog_audio_versions, public.pbx_audio_selections to service_role;
grant select, insert, update on table public.pbx_preview_publications to service_role;
grant select, insert on table public.pbx_release_history to service_role;
grant select on table public.pbx_preview_publications to authenticated;
create policy pbx_preview_publications_read on public.pbx_preview_publications for select to authenticated
  using (private.pbx_has_permission(organization_id, 'pbx.view'));

-- ---------------------------------------------------------------------------------------------------------
-- Regras
-- ---------------------------------------------------------------------------------------------------------
create function private.pbx_catalog_available(p_audio uuid, p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.pbx_catalog_audio a
    where a.id = p_audio and a.active and a.current_version_id is not null and private.pbx_org_enabled(p_org)
      and case
        when a.owner_organization_id is not null then a.owner_organization_id = p_org
        when a.availability = 'all' then true
        when a.availability = 'selected' then exists (
          select 1 from public.pbx_catalog_audio_companies c where c.audio_id = a.id and c.organization_id = p_org)
        else private.is_platform_organization(p_org)
      end);
$$;

create function private.pbx_catalog_role_accepts(p_role text, p_category text) returns boolean
language sql immutable set search_path = '' as $$
  select case p_role
    when 'welcome' then p_category in ('boas_vindas','saudacao_recepcao','aviso_especial','promocional')
    when 'periodic' then p_category in ('aviso_periodico','aguarde_atendimento','aviso_especial','promocional')
    when 'wait' then p_category = 'aguarde_atendimento'
    when 'timeout' then p_category = 'encerramento'
    when 'closed' then p_category in ('fora_expediente','aviso_especial')
    when 'holiday' then p_category in ('feriado','aviso_especial')
    when 'music' then p_category = 'musica_espera'
    else false end;
$$;

create function private.pbx_audio_catalog_ready(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.pbx_agents a where a.organization_id = p_org and a.enabled
    and a.audio_catalog_ready_at > now() - interval '5 minutes');
$$;

-- Marca filas e fluxos para nova aplicação pelo agente (que só aplica sem chamadas em andamento).
create function private.pbx_catalog_requeue(p_kind text, p_target uuid, p_org uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_kind = 'queue' then
    update public.pbx_queues set provisioning_status = 'pending', last_error = null,
      updated_at = greatest(clock_timestamp(), updated_at + interval '1 microsecond')
    where id = p_target and organization_id = p_org;
  else
    update public.pbx_call_flows set provisioning_status = 'pending', last_error = null,
      updated_at = greatest(clock_timestamp(), updated_at + interval '1 microsecond')
    where id = p_target and organization_id = p_org;
  end if;
end $$;

-- Leva a versão vigente a quem ainda tem acesso. Quem perdeu o acesso fica fixado na versão que já usa.
-- Cada destino é tratado isoladamente: o gatilho do fluxo revalida os destinos dele e um fluxo com destino
-- indisponível não pode impedir a publicação para as demais empresas. O que ficar adiado continua na versão
-- anterior (nunca sem áudio) e é tentado de novo na próxima gravação do áudio. Fluxos vêm antes das filas
-- ('flow' < 'queue') para serem revalidados enquanto as filas de destino ainda constam como aplicadas.
create function private.pbx_catalog_propagate(p_audio uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s record; v_current uuid; v_count integer := 0; v_deferred integer := 0;
begin
  select current_version_id into v_current from public.pbx_catalog_audio where id = p_audio;
  for s in select * from public.pbx_audio_selections
    where audio_id = p_audio and version_id is distinct from v_current
      and private.pbx_catalog_available(p_audio, organization_id)
    order by target_kind, organization_id, target_id, role loop
    begin
      update public.pbx_audio_selections set version_id = v_current, updated_at = now()
      where target_kind = s.target_kind and target_id = s.target_id and role = s.role;
      perform private.pbx_catalog_requeue(s.target_kind, s.target_id, s.organization_id);
      v_count := v_count + 1;
    exception when check_violation or unique_violation or lock_not_available then
      v_deferred := v_deferred + 1;
    end;
  end loop;
  return jsonb_build_object('requeued', v_count, 'deferred', v_deferred);
end $$;

create function private.pbx_catalog_object_access(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or p_name !~ '^[a-f0-9]{64}\.wav$' then return false; end if;
  if private.pbx_is_platform_admin() then return true; end if;
  return exists (
    select 1 from public.pbx_catalog_audio_versions v
    join public.pbx_catalog_audio a on a.id = v.audio_id
    join public.organization_members m on m.user_id = (select auth.uid()) and m.status = 'active'
    where v.sha256 = left(p_name, 64)
      and private.pbx_has_permission(m.organization_id, 'pbx.view')
      and ((v.id = a.current_version_id and private.pbx_catalog_available(a.id, m.organization_id))
        or exists (select 1 from public.pbx_audio_selections s
          where s.organization_id = m.organization_id and s.version_id = v.id)));
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- Administração da Union
-- ---------------------------------------------------------------------------------------------------------
create function public.pbx_catalog_admin() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.pbx_is_platform_admin() then raise exception 'Somente a administração da Union.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'audios', coalesce((select jsonb_agg(jsonb_build_object(
        'id', a.id, 'name', a.name, 'category', a.category, 'description', a.description, 'voice', a.voice,
        'availability', a.availability, 'active', a.active, 'owner_organization_id', a.owner_organization_id,
        'created_at', a.created_at, 'updated_at', a.updated_at, 'published_by', (select p.full_name from public.profiles p where p.id = a.updated_by),
        'version', v.version, 'sha256', v.sha256, 'duration_seconds', v.duration_seconds, 'size_bytes', v.size_bytes,
        'companies', coalesce((select jsonb_agg(c.organization_id) from public.pbx_catalog_audio_companies c where c.audio_id = a.id), '[]'::jsonb),
        'versions', (select jsonb_agg(jsonb_build_object('version', h.version, 'sha256', h.sha256, 'duration_seconds', h.duration_seconds,
          'created_at', h.created_at) order by h.version desc) from public.pbx_catalog_audio_versions h where h.audio_id = a.id),
        'usage', coalesce((select jsonb_agg(jsonb_build_object('organization_id', s.organization_id, 'kind', s.target_kind, 'role', s.role,
          'revoked', not private.pbx_catalog_available(a.id, s.organization_id),
          'status', coalesce(q.provisioning_status, f.provisioning_status)))
          from public.pbx_audio_selections s
          left join public.pbx_queues q on s.target_kind = 'queue' and q.id = s.target_id
          left join public.pbx_call_flows f on s.target_kind = 'flow' and f.id = s.target_id
          where s.audio_id = a.id), '[]'::jsonb)
      ) order by a.category, lower(a.name))
      from public.pbx_catalog_audio a
      left join public.pbx_catalog_audio_versions v on v.id = a.current_version_id), '[]'::jsonb),
    'companies', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name,
        'own_uploads', coalesce(cs.own_uploads, false), 'ready', private.pbx_audio_catalog_ready(o.id)) order by lower(o.name))
      from public.organizations o
      left join public.pbx_catalog_company_settings cs on cs.organization_id = o.id
      where o.status = 'active' and private.pbx_org_enabled(o.id)), '[]'::jsonb));
end $$;

create function public.pbx_catalog_save(p_audio uuid, p_name text, p_category text, p_description text, p_voice text,
  p_availability text, p_companies uuid[], p_active boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.pbx_catalog_audio; v_companies uuid[] := coalesce(p_companies, '{}'); v_revoked integer; v_applied jsonb;
begin
  if not private.pbx_is_platform_admin() then raise exception 'Somente a administração da Union.' using errcode = '42501'; end if;
  select * into a from public.pbx_catalog_audio where id = p_audio for update;
  if not found then raise exception 'Áudio inexistente.' using errcode = '23514'; end if;
  if a.owner_organization_id is not null and (p_availability <> 'selected' or v_companies <> array[a.owner_organization_id]) then
    raise exception 'Áudio próprio de uma empresa só pode ficar nela.' using errcode = '23514';
  end if;
  if p_availability = 'selected' and cardinality(v_companies) = 0 then
    raise exception 'Selecione ao menos uma empresa.' using errcode = '23514';
  end if;
  if exists (select 1 from unnest(v_companies) x where not exists (select 1 from public.organizations o where o.id = x)) then
    raise exception 'Empresa inexistente.' using errcode = '23514';
  end if;
  if a.category <> p_category and exists (select 1 from public.pbx_audio_selections s
    where s.audio_id = a.id and not private.pbx_catalog_role_accepts(s.role, p_category)) then
    raise exception 'Este áudio está em uso em uma função incompatível com a nova categoria.' using errcode = '23514';
  end if;
  if p_category <> 'musica_espera' and exists (select 1 from public.pbx_catalog_audio_versions v
    where v.id = a.current_version_id and v.duration_seconds > 60) then
    raise exception 'Avisos têm no máximo 60 segundos.' using errcode = '23514';
  end if;
  update public.pbx_catalog_audio set name = btrim(p_name), category = p_category,
    description = nullif(btrim(coalesce(p_description, '')), ''), voice = p_voice, availability = p_availability,
    active = p_active, updated_at = now(), updated_by = (select auth.uid())
  where id = a.id;
  delete from public.pbx_catalog_audio_companies where audio_id = a.id
    and (p_availability <> 'selected' or not organization_id = any(v_companies));
  if p_availability = 'selected' then
    insert into public.pbx_catalog_audio_companies (audio_id, organization_id, granted_by)
    select a.id, x, (select auth.uid()) from unnest(v_companies) x on conflict do nothing;
  end if;
  select count(distinct s.organization_id) into v_revoked from public.pbx_audio_selections s
  where s.audio_id = a.id and not private.pbx_catalog_available(a.id, s.organization_id);
  v_applied := private.pbx_catalog_propagate(a.id);
  insert into public.pbx_catalog_audio_audit (audio_id, actor_id, action, detail)
  values (a.id, (select auth.uid()), 'update', jsonb_build_object('before', jsonb_build_object('availability', a.availability,
    'active', a.active, 'category', a.category, 'name', a.name), 'availability', p_availability, 'active', p_active,
    'companies', to_jsonb(v_companies), 'companies_in_transition', v_revoked, 'targets_deferred', v_applied->'deferred'));
  return jsonb_build_object('companies_in_transition', v_revoked, 'targets_deferred', v_applied->'deferred');
end $$;

create function public.pbx_catalog_delete(p_audio uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.pbx_catalog_audio;
begin
  if not private.pbx_is_platform_admin() then raise exception 'Somente a administração da Union.' using errcode = '42501'; end if;
  select * into a from public.pbx_catalog_audio where id = p_audio for update;
  if not found then raise exception 'Áudio inexistente.' using errcode = '23514'; end if;
  if exists (select 1 from public.pbx_audio_selections where audio_id = a.id) then
    raise exception 'Áudio em uso. Desative-o em vez de excluir.' using errcode = '23514';
  end if;
  insert into public.pbx_catalog_audio_audit (audio_id, actor_id, action, detail)
  values (a.id, (select auth.uid()), 'delete', jsonb_build_object('name', a.name, 'category', a.category));
  update public.pbx_catalog_audio set current_version_id = null where id = a.id;
  delete from public.pbx_catalog_audio where id = a.id;
end $$;

create function public.pbx_catalog_set_own_uploads(p_org uuid, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.pbx_is_platform_admin() then raise exception 'Somente a administração da Union.' using errcode = '42501'; end if;
  insert into public.pbx_catalog_company_settings (organization_id, own_uploads, updated_by)
  values (p_org, p_enabled, (select auth.uid()))
  on conflict (organization_id) do update set own_uploads = excluded.own_uploads, updated_by = excluded.updated_by, updated_at = now();
  insert into public.pbx_catalog_audio_audit (organization_id, actor_id, action, detail)
  values (p_org, (select auth.uid()), 'own_uploads', jsonb_build_object('enabled', p_enabled));
end $$;

create function public.pbx_catalog_history(p_audio uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.pbx_is_platform_admin() then raise exception 'Somente a administração da Union.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(x) from (
    select h.action, h.created_at, h.detail, (select p.full_name from public.profiles p where p.id = h.actor_id) as actor
    from public.pbx_catalog_audio_audit h where h.audio_id = p_audio order by h.id desc limit 50) x), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- Publicação (chamada só pela Edge Function, depois de validar o WAV)
-- ---------------------------------------------------------------------------------------------------------
create function public.pbx_catalog_authorize_upload(p_audio uuid, p_owner uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare a public.pbx_catalog_audio;
begin
  if p_audio is not null then
    select * into a from public.pbx_catalog_audio where id = p_audio;
    if not found then return false; end if;
    p_owner := a.owner_organization_id;
  end if;
  if private.pbx_is_platform_admin() then return true; end if;
  return p_owner is not null and private.pbx_has_permission(p_owner, 'pbx.manage')
    and exists (select 1 from public.pbx_catalog_company_settings s where s.organization_id = p_owner and s.own_uploads);
end $$;

create function public.pbx_catalog_register_version(p_actor uuid, p_audio uuid, p_owner uuid, p_name text, p_category text,
  p_description text, p_voice text, p_sha256 text, p_duration numeric, p_size integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.pbx_catalog_audio; v_version integer; v_id uuid := gen_random_uuid(); v_applied jsonb;
begin
  if p_audio is null then
    insert into public.pbx_catalog_audio (name, category, description, voice, availability, owner_organization_id, created_by, updated_by)
    values (btrim(p_name), p_category, nullif(btrim(coalesce(p_description, '')), ''), p_voice,
      case when p_owner is null then 'union' else 'selected' end, p_owner, p_actor, p_actor)
    returning * into a;
    if p_owner is not null then
      insert into public.pbx_catalog_audio_companies (audio_id, organization_id, granted_by) values (a.id, p_owner, p_actor);
    end if;
  else
    select * into a from public.pbx_catalog_audio where id = p_audio for update;
    if not found then raise exception 'Áudio inexistente.' using errcode = '23514'; end if;
    if exists (select 1 from public.pbx_catalog_audio_versions v where v.id = a.current_version_id and v.sha256 = p_sha256) then
      return jsonb_build_object('audio_id', a.id, 'unchanged', true);
    end if;
  end if;
  if a.category <> 'musica_espera' and p_duration > 60 then
    raise exception 'Avisos têm no máximo 60 segundos.' using errcode = '23514';
  end if;
  select coalesce(max(version), 0) + 1 into v_version from public.pbx_catalog_audio_versions where audio_id = a.id;
  insert into public.pbx_catalog_audio_versions (id, audio_id, version, sha256, duration_seconds, size_bytes, created_by)
  values (v_id, a.id, v_version, p_sha256, p_duration, p_size, p_actor);
  update public.pbx_catalog_audio set current_version_id = v_id, updated_at = now(), updated_by = p_actor where id = a.id;
  v_applied := private.pbx_catalog_propagate(a.id);
  insert into public.pbx_catalog_audio_audit (audio_id, organization_id, actor_id, action, detail)
  values (a.id, a.owner_organization_id, p_actor, case when p_audio is null then 'create' else 'new_version' end,
    jsonb_build_object('version', v_version, 'sha256', p_sha256, 'targets_requeued', v_applied->'requeued',
      'targets_deferred', v_applied->'deferred'));
  return jsonb_build_object('audio_id', a.id, 'version', v_version, 'targets_requeued', v_applied->'requeued',
    'targets_deferred', v_applied->'deferred');
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- Uso pela empresa
-- ---------------------------------------------------------------------------------------------------------
create function public.pbx_catalog_for_company(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.pbx_has_permission(p_org, 'pbx.view') then raise exception 'Sem permissao PABX.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'ready', private.pbx_audio_catalog_ready(p_org),
    'own_uploads', private.pbx_has_permission(p_org, 'pbx.manage')
      and coalesce((select s.own_uploads from public.pbx_catalog_company_settings s where s.organization_id = p_org), false),
    'audios', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'category', a.category,
        'description', a.description, 'voice', a.voice, 'origin', case
          when a.owner_organization_id is not null then 'company'
          when a.availability = 'selected' then 'exclusive' else 'union' end,
        'version', v.version, 'sha256', v.sha256, 'duration_seconds', v.duration_seconds) order by a.category, lower(a.name))
      from public.pbx_catalog_audio a join public.pbx_catalog_audio_versions v on v.id = a.current_version_id
      where private.pbx_catalog_available(a.id, p_org)), '[]'::jsonb));
end $$;

create function public.pbx_audio_selection(p_org uuid, p_kind text, p_target uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.pbx_has_permission(p_org, 'pbx.view') then raise exception 'Sem permissao PABX.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('role', s.role, 'audio_id', s.audio_id, 'name', a.name,
      'version', v.version, 'sha256', v.sha256, 'revoked', not private.pbx_catalog_available(a.id, p_org)))
    from public.pbx_audio_selections s
    join public.pbx_catalog_audio a on a.id = s.audio_id
    join public.pbx_catalog_audio_versions v on v.id = s.version_id
    where s.organization_id = p_org and s.target_kind = p_kind and s.target_id = p_target), '[]'::jsonb);
end $$;

-- p_selections: objeto {função: id do áudio ou null}. Funções ausentes não mudam.
create function public.pbx_save_audio_selection(p_org uuid, p_kind text, p_target uuid, p_selections jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare item record; a public.pbx_catalog_audio; v_current uuid; v_changed boolean := false; v_rows integer;
begin
  if not private.pbx_has_permission(p_org, 'pbx.manage') then raise exception 'Sem permissao PABX.' using errcode = '42501'; end if;
  if jsonb_typeof(p_selections) is distinct from 'object' then raise exception 'Seleção inválida.' using errcode = '23514'; end if;
  -- Mesma ordem de travas da publicação (áudio e depois empresa): sem impasse, e a disponibilidade
  -- avaliada abaixo não muda até o fim desta gravação.
  perform 1 from public.pbx_catalog_audio where id in (
    select (value #>> '{}')::uuid from jsonb_each(p_selections) where value <> 'null'::jsonb) order by id for share;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pbx-routing:' || p_org::text, 0));
  if not (p_kind = 'queue' and exists (select 1 from public.pbx_queues where id = p_target and organization_id = p_org)
    or p_kind = 'flow' and exists (select 1 from public.pbx_call_flows where id = p_target and organization_id = p_org)) then
    raise exception 'Fila ou fluxo de outra empresa.' using errcode = '42501';
  end if;
  for item in select key as role, value from jsonb_each(p_selections) loop
    select audio_id into v_current from public.pbx_audio_selections
    where target_kind = p_kind and target_id = p_target and role = item.role;
    if item.value = 'null'::jsonb then
      delete from public.pbx_audio_selections where target_kind = p_kind and target_id = p_target and role = item.role;
      get diagnostics v_rows = row_count;
      v_changed := v_changed or v_rows > 0;
      continue;
    end if;
    -- Manter o que já está escolhido é sempre permitido, mesmo em transição.
    if v_current is not distinct from (item.value #>> '{}')::uuid then continue; end if;
    select * into a from public.pbx_catalog_audio where id = (item.value #>> '{}')::uuid;
    if not found or not private.pbx_catalog_available(a.id, p_org) then
      raise exception 'Áudio não disponibilizado para esta empresa.' using errcode = '42501';
    end if;
    if not private.pbx_catalog_role_accepts(item.role, a.category) then
      raise exception 'Categoria do áudio incompatível com esta função.' using errcode = '23514';
    end if;
    if not private.pbx_audio_catalog_ready(p_org) then
      raise exception 'Atualize o agente da central antes de usar o catálogo de áudios.' using errcode = '23514';
    end if;
    insert into public.pbx_audio_selections (organization_id, target_kind, target_id, role, audio_id, version_id, updated_by)
    values (p_org, p_kind, p_target, item.role, a.id, a.current_version_id, (select auth.uid()))
    on conflict (target_kind, target_id, role) do update set audio_id = excluded.audio_id,
      version_id = excluded.version_id, updated_by = excluded.updated_by, updated_at = now();
    v_changed := true;
  end loop;
  if v_changed then
    perform private.pbx_catalog_requeue(p_kind, p_target, p_org);
    insert into public.pbx_catalog_audio_audit (organization_id, actor_id, action, detail)
    values (p_org, (select auth.uid()), 'selection', jsonb_build_object('kind', p_kind, 'target', p_target, 'selections', p_selections));
  end if;
end $$;

create function public.pbx_platform_release_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.pbx_is_platform_admin() then raise exception 'Somente a administração da Union.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'hosts', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'name', h.name, 'release', h.release,
      'release_at', h.release_at) order by h.name) from public.pbx_vps_hosts h where h.revoked_at is null), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(x) from (select h.name, r.version, r.digest, r.drift, r.seen_at
      from public.pbx_release_history r join public.pbx_vps_hosts h on h.id = r.vps_id order by r.id desc limit 20) x), '[]'::jsonb),
    'agents', coalesce((select jsonb_agg(jsonb_build_object('organization_id', o.id, 'name', o.name,
      'last_seen_at', a.last_seen_at, 'audio_ready', private.pbx_audio_catalog_ready(o.id),
      'pending', (select count(distinct s.target_id) from public.pbx_audio_selections s
        left join public.pbx_queues q on q.id = s.target_id left join public.pbx_call_flows f on f.id = s.target_id
        where s.organization_id = o.id and coalesce(q.provisioning_status, f.provisioning_status) = 'pending'),
      'failed', (select count(distinct s.target_id) from public.pbx_audio_selections s
        left join public.pbx_queues q on q.id = s.target_id left join public.pbx_call_flows f on f.id = s.target_id
        where s.organization_id = o.id and coalesce(q.provisioning_status, f.provisioning_status) = 'failed'),
      'previews', (select max(p.published_at) from public.pbx_preview_publications p where p.organization_id = o.id)
      ) order by lower(o.name))
      from public.pbx_agents a join public.organizations o on o.id = a.organization_id where a.enabled), '[]'::jsonb));
end $$;

revoke all on function private.pbx_catalog_audit_immutable(), private.pbx_drop_audio_selections(),
  private.pbx_catalog_available(uuid,uuid), private.pbx_catalog_role_accepts(text,text), private.pbx_audio_catalog_ready(uuid),
  private.pbx_catalog_requeue(text,uuid,uuid), private.pbx_catalog_propagate(uuid), private.pbx_catalog_object_access(text)
  from public, anon, authenticated;
grant execute on function private.pbx_catalog_object_access(text) to authenticated;
revoke all on function public.pbx_catalog_admin(), public.pbx_catalog_save(uuid,text,text,text,text,text,uuid[],boolean),
  public.pbx_catalog_delete(uuid), public.pbx_catalog_set_own_uploads(uuid,boolean), public.pbx_catalog_history(uuid),
  public.pbx_catalog_authorize_upload(uuid,uuid), public.pbx_catalog_for_company(uuid), public.pbx_audio_selection(uuid,text,uuid),
  public.pbx_save_audio_selection(uuid,text,uuid,jsonb), public.pbx_platform_release_status(),
  public.pbx_catalog_register_version(uuid,uuid,uuid,text,text,text,text,text,numeric,integer)
  from public, anon, authenticated, service_role;
grant execute on function public.pbx_catalog_admin(), public.pbx_catalog_save(uuid,text,text,text,text,text,uuid[],boolean),
  public.pbx_catalog_delete(uuid), public.pbx_catalog_set_own_uploads(uuid,boolean), public.pbx_catalog_history(uuid),
  public.pbx_catalog_authorize_upload(uuid,uuid), public.pbx_catalog_for_company(uuid), public.pbx_audio_selection(uuid,text,uuid),
  public.pbx_save_audio_selection(uuid,text,uuid,jsonb), public.pbx_platform_release_status() to authenticated;
grant execute on function public.pbx_catalog_register_version(uuid,uuid,uuid,text,text,text,text,text,numeric,integer) to service_role;

-- Armazenamento privado. Gravação só pela Edge Function (service_role); leitura conforme a disponibilidade.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pbx-audio-catalog', 'pbx-audio-catalog', false, 2880044, '{audio/wav}'::text[])
on conflict (id) do nothing;
create policy pbx_catalog_objects_read on storage.objects for select to authenticated
  using (bucket_id = 'pbx-audio-catalog' and private.pbx_catalog_object_access(name));
create policy pbx_catalog_objects_read_guard on storage.objects as restrictive for select to authenticated
  using (bucket_id <> 'pbx-audio-catalog' or private.pbx_catalog_object_access(name));
create policy pbx_catalog_objects_anon_guard on storage.objects as restrictive for select to anon
  using (bucket_id <> 'pbx-audio-catalog');
create policy pbx_catalog_objects_insert_guard on storage.objects as restrictive for insert to anon, authenticated
  with check (bucket_id <> 'pbx-audio-catalog');
create policy pbx_catalog_objects_update_guard on storage.objects as restrictive for update to anon, authenticated
  using (bucket_id <> 'pbx-audio-catalog') with check (bucket_id <> 'pbx-audio-catalog');
create policy pbx_catalog_objects_delete_guard on storage.objects as restrictive for delete to anon, authenticated
  using (bucket_id <> 'pbx-audio-catalog');
