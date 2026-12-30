-- Áudios próprios geridos pela própria empresa e limite de armazenamento por empresa.
-- Não destrutiva: uma coluna opcional e funções. Nenhuma empresa ganha limite, liberação ou permissão.
--
-- Contagem do armazenamento (só os áudios próprios da empresa; globais e exclusivos da Union não contam):
--   cada arquivo distinto (SHA-256) conta uma vez por empresa, em qualquer versão ainda guardada. Versões
--   anteriores contam, porque continuam guardadas e podem estar em uso em uma fila ou fluxo. Excluir um
--   áudio sem uso libera o espaço dele. A conta é lógica, por empresa: o mesmo arquivo em outra empresa
--   não a reduz, mesmo que fisicamente seja guardado uma vez só.
-- Sem valor configurado (null) não há limite.
--
-- Reversão, nesta ordem: (1) voltar o site e a função union-pbx-audio-catalog; (2) recriar
-- pbx_catalog_register_version, pbx_catalog_admin e private.pbx_catalog_propagate como em 20261231210000;
-- (3) remover o gatilho pbx_catalog_audio_platform_block, a função private.pbx_catalog_platform_block e as
-- funções pbx_catalog_storage_bytes, _storage_allows, _quota_allows, _orphan_objects, _company_library,
-- _company_save, _company_delete e _set_storage_limit; (4) remover as colunas storage_limit_bytes e
-- platform_blocked (os limites configurados se perdem).

alter table public.pbx_catalog_company_settings add column storage_limit_bytes bigint
  check (storage_limit_bytes is null or storage_limit_bytes between 0 and 1099511627776);
alter table public.pbx_catalog_audio add column platform_blocked boolean not null default false;

-- Desativação feita pela Union em áudio próprio é bloqueio: só ela reativa.
create function private.pbx_catalog_platform_block() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.owner_organization_id is null or new.active is not distinct from old.active then return new; end if;
  if private.pbx_is_platform_admin() then new.platform_blocked := not new.active;
  elsif old.platform_blocked and new.active then
    raise exception 'A Union desativou este áudio; somente ela pode reativá-lo.' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger pbx_catalog_audio_platform_block before update on public.pbx_catalog_audio
  for each row execute function private.pbx_catalog_platform_block();

-- Mesma regra de 20261231210000; um impasse com a troca de escolha na fila também adia só aquele destino,
-- em vez de abortar a publicação inteira.
create or replace function private.pbx_catalog_propagate(p_audio uuid) returns jsonb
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
    exception when check_violation or unique_violation or lock_not_available or deadlock_detected then
      v_deferred := v_deferred + 1;
    end;
  end loop;
  return jsonb_build_object('requeued', v_count, 'deferred', v_deferred);
end $$;

-- Arquivos sem nenhuma versão: sobras de exclusão ou de envio recusado. A função de publicação os remove
-- pela API de Storage. A idade mínima protege um envio em andamento, que renova a data do objeto.
create function public.pbx_catalog_orphan_objects(p_limit integer) returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(x.name), '{}') from (
    select o.name from storage.objects o
    where o.bucket_id = 'pbx-audio-catalog' and coalesce(o.updated_at, o.created_at) < now() - interval '24 hours'
      and not exists (select 1 from public.pbx_catalog_audio_versions v where v.sha256 || '.wav' = o.name)
    order by o.created_at limit greatest(0, least(coalesce(p_limit, 20), 100))
  ) x;
$$;

-- Bytes ocupados pelos áudios próprios; p_sha256/p_size simulam o arquivo que se pretende incluir.
create function private.pbx_catalog_storage_bytes(p_org uuid, p_sha256 text default null, p_size integer default null)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(f.size_bytes), 0)::bigint from (
    select sha256, max(size_bytes) as size_bytes from (
      select v.sha256, v.size_bytes from public.pbx_catalog_audio a
      join public.pbx_catalog_audio_versions v on v.audio_id = a.id
      where a.owner_organization_id = p_org
      union all
      select p_sha256, p_size where p_sha256 is not null
    ) files group by sha256
  ) f;
$$;

-- Só impede o que aumenta o consumo: nada do que já existe é afetado, mesmo acima do limite.
create function private.pbx_catalog_storage_allows(p_org uuid, p_sha256 text, p_size integer)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_org is null or coalesce((
    select s.storage_limit_bytes is null
      or private.pbx_catalog_storage_bytes(p_org, p_sha256, p_size) <= s.storage_limit_bytes
      or private.pbx_catalog_storage_bytes(p_org, p_sha256, p_size) <= private.pbx_catalog_storage_bytes(p_org)
    from public.pbx_catalog_company_settings s where s.organization_id = p_org), true);
$$;

-- Conferência antes de gravar o arquivo (só a função de publicação). A decisão final é a do registro.
create function public.pbx_catalog_quota_allows(p_audio uuid, p_owner uuid, p_sha256 text, p_size integer)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.pbx_catalog_storage_allows(
    case when p_audio is null then p_owner
      else (select a.owner_organization_id from public.pbx_catalog_audio a where a.id = p_audio) end,
    p_sha256, p_size);
$$;

create or replace function public.pbx_catalog_register_version(p_actor uuid, p_audio uuid, p_owner uuid, p_name text,
  p_category text, p_description text, p_voice text, p_sha256 text, p_duration numeric, p_size integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.pbx_catalog_audio; v_version integer; v_id uuid := gen_random_uuid(); v_applied jsonb; v_owner uuid;
begin
  if p_audio is null then
    v_owner := p_owner;
  else
    select * into a from public.pbx_catalog_audio where id = p_audio for update;
    if not found then raise exception 'Áudio inexistente.' using errcode = '23514'; end if;
    if exists (select 1 from public.pbx_catalog_audio_versions v where v.id = a.current_version_id and v.sha256 = p_sha256) then
      return jsonb_build_object('audio_id', a.id, 'unchanged', true);
    end if;
    v_owner := a.owner_organization_id;
  end if;
  if v_owner is not null then
    -- Envios simultâneos da mesma empresa são conferidos um de cada vez: o limite não é ultrapassado.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pbx-catalog-quota:' || v_owner::text, 0));
    if not private.pbx_catalog_storage_allows(v_owner, p_sha256, p_size) then
      raise exception 'Limite de armazenamento de áudios da empresa atingido. Exclua um áudio sem uso ou peça à Union para ampliar o limite.'
        using errcode = '23514';
    end if;
  end if;
  if p_audio is null then
    insert into public.pbx_catalog_audio (name, category, description, voice, availability, owner_organization_id, created_by, updated_by)
    values (btrim(p_name), p_category, nullif(btrim(coalesce(p_description, '')), ''), p_voice,
      case when p_owner is null then 'union' else 'selected' end, p_owner, p_actor, p_actor)
    returning * into a;
    if p_owner is not null then
      insert into public.pbx_catalog_audio_companies (audio_id, organization_id, granted_by) values (a.id, p_owner, p_actor);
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
-- Gestão pela empresa: somente os próprios áudios
-- ---------------------------------------------------------------------------------------------------------
create function public.pbx_catalog_company_library(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_manage boolean;
begin
  if not private.pbx_has_permission(p_org, 'pbx.view') then raise exception 'Sem permissao PABX.' using errcode = '42501'; end if;
  v_manage := private.pbx_has_permission(p_org, 'pbx.manage');
  return jsonb_build_object(
    'can_manage', v_manage,
    'own_uploads', coalesce((select s.own_uploads from public.pbx_catalog_company_settings s where s.organization_id = p_org), false),
    'ready', private.pbx_audio_catalog_ready(p_org),
    'used_bytes', private.pbx_catalog_storage_bytes(p_org),
    'limit_bytes', (select s.storage_limit_bytes from public.pbx_catalog_company_settings s where s.organization_id = p_org),
    'audios', coalesce((select jsonb_agg(jsonb_build_object(
        'id', a.id, 'name', a.name, 'category', a.category, 'description', a.description, 'voice', a.voice,
        'active', a.active, 'version', v.version, 'sha256', v.sha256, 'duration_seconds', v.duration_seconds,
        'updated_at', a.updated_at,
        'stored_bytes', (select coalesce(sum(f.size_bytes), 0) from (select h.sha256, max(h.size_bytes) as size_bytes
          from public.pbx_catalog_audio_versions h where h.audio_id = a.id group by h.sha256) f),
        'versions', (select count(*) from public.pbx_catalog_audio_versions h where h.audio_id = a.id),
        'usage', coalesce((select jsonb_agg(jsonb_build_object('kind', s.target_kind, 'role', s.role,
            'name', coalesce(q.name, f.name), 'status', coalesce(q.provisioning_status, f.provisioning_status)))
          from public.pbx_audio_selections s
          left join public.pbx_queues q on s.target_kind = 'queue' and q.id = s.target_id
          left join public.pbx_call_flows f on s.target_kind = 'flow' and f.id = s.target_id
          where s.audio_id = a.id and s.organization_id = p_org), '[]'::jsonb)
      ) order by a.category, lower(a.name))
      from public.pbx_catalog_audio a
      left join public.pbx_catalog_audio_versions v on v.id = a.current_version_id
      where a.owner_organization_id = p_org), '[]'::jsonb));
end $$;

create function public.pbx_catalog_company_save(p_org uuid, p_audio uuid, p_name text, p_category text, p_description text,
  p_voice text, p_active boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.pbx_catalog_audio; v_applied jsonb;
begin
  if not private.pbx_has_permission(p_org, 'pbx.manage')
     or not coalesce((select s.own_uploads from public.pbx_catalog_company_settings s where s.organization_id = p_org), false) then
    raise exception 'A empresa não está liberada para gerenciar áudios próprios.' using errcode = '42501';
  end if;
  select * into a from public.pbx_catalog_audio where id = p_audio and owner_organization_id = p_org for update;
  if not found then raise exception 'Áudio inexistente.' using errcode = '23514'; end if;
  if a.category <> p_category and exists (select 1 from public.pbx_audio_selections s
    where s.audio_id = a.id and not private.pbx_catalog_role_accepts(s.role, p_category)) then
    raise exception 'Este áudio está em uso em uma função incompatível com a nova categoria.' using errcode = '23514';
  end if;
  if p_category <> 'musica_espera' and exists (select 1 from public.pbx_catalog_audio_versions v
    where v.id = a.current_version_id and v.duration_seconds > 60) then
    raise exception 'Avisos têm no máximo 60 segundos.' using errcode = '23514';
  end if;
  update public.pbx_catalog_audio set name = btrim(p_name), category = p_category,
    description = nullif(btrim(coalesce(p_description, '')), ''), voice = p_voice, active = p_active,
    updated_at = now(), updated_by = (select auth.uid())
  where id = a.id;
  v_applied := private.pbx_catalog_propagate(a.id);
  insert into public.pbx_catalog_audio_audit (audio_id, organization_id, actor_id, action, detail)
  values (a.id, p_org, (select auth.uid()), 'update', jsonb_build_object('before', jsonb_build_object('active', a.active,
    'category', a.category, 'name', a.name), 'active', p_active, 'category', p_category, 'name', btrim(p_name)));
  return jsonb_build_object('targets_deferred', v_applied->'deferred');
end $$;

-- Excluir libera espaço, por isso continua permitido mesmo com a liberação de envio retirada.
create function public.pbx_catalog_company_delete(p_org uuid, p_audio uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.pbx_catalog_audio;
begin
  if not private.pbx_has_permission(p_org, 'pbx.manage') then raise exception 'Sem permissao PABX.' using errcode = '42501'; end if;
  select * into a from public.pbx_catalog_audio where id = p_audio and owner_organization_id = p_org for update;
  if not found then raise exception 'Áudio inexistente.' using errcode = '23514'; end if;
  if exists (select 1 from public.pbx_audio_selections where audio_id = a.id) then
    raise exception 'Áudio em uso em uma fila ou fluxo. Escolha outro nelas ou desative este.' using errcode = '23514';
  end if;
  insert into public.pbx_catalog_audio_audit (audio_id, organization_id, actor_id, action, detail)
  values (a.id, p_org, (select auth.uid()), 'delete', jsonb_build_object('name', a.name, 'category', a.category));
  update public.pbx_catalog_audio set current_version_id = null where id = a.id;
  delete from public.pbx_catalog_audio where id = a.id;
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- Union
-- ---------------------------------------------------------------------------------------------------------
create function public.pbx_catalog_set_storage_limit(p_org uuid, p_bytes bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.pbx_is_platform_admin() then raise exception 'Somente a administração da Union.' using errcode = '42501'; end if;
  insert into public.pbx_catalog_company_settings (organization_id, storage_limit_bytes, updated_by)
  values (p_org, p_bytes, (select auth.uid()))
  on conflict (organization_id) do update set storage_limit_bytes = excluded.storage_limit_bytes,
    updated_by = excluded.updated_by, updated_at = now();
  insert into public.pbx_catalog_audio_audit (organization_id, actor_id, action, detail)
  values (p_org, (select auth.uid()), 'storage_limit', jsonb_build_object('limit_bytes', p_bytes));
end $$;

create or replace function public.pbx_catalog_admin() returns jsonb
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
        'own_uploads', coalesce(cs.own_uploads, false), 'ready', private.pbx_audio_catalog_ready(o.id),
        'used_bytes', private.pbx_catalog_storage_bytes(o.id), 'limit_bytes', cs.storage_limit_bytes) order by lower(o.name))
      from public.organizations o
      left join public.pbx_catalog_company_settings cs on cs.organization_id = o.id
      where o.status = 'active' and private.pbx_org_enabled(o.id)), '[]'::jsonb));
end $$;

revoke all on function private.pbx_catalog_storage_bytes(uuid, text, integer), private.pbx_catalog_storage_allows(uuid, text, integer),
  private.pbx_catalog_platform_block() from public, anon, authenticated, service_role;
revoke all on function public.pbx_catalog_orphan_objects(integer) from public, anon, authenticated, service_role;
grant execute on function public.pbx_catalog_orphan_objects(integer) to service_role;
revoke all on function public.pbx_catalog_quota_allows(uuid, uuid, text, integer), public.pbx_catalog_company_library(uuid),
  public.pbx_catalog_company_save(uuid, uuid, text, text, text, text, boolean), public.pbx_catalog_company_delete(uuid, uuid),
  public.pbx_catalog_set_storage_limit(uuid, bigint) from public, anon, authenticated, service_role;
grant execute on function public.pbx_catalog_quota_allows(uuid, uuid, text, integer) to service_role;
grant execute on function public.pbx_catalog_company_library(uuid),
  public.pbx_catalog_company_save(uuid, uuid, text, text, text, text, boolean), public.pbx_catalog_company_delete(uuid, uuid),
  public.pbx_catalog_set_storage_limit(uuid, bigint) to authenticated;
