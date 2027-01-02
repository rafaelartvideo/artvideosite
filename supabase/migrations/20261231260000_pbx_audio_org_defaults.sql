-- Avisos padrão por empresa no catálogo central (substitui os pacotes fixos instalados na VPS).
-- Não destrutiva: uma tabela nova e funções recriadas. Nada é criado, ativado ou reaplicado por esta
-- migration: os avisos só entram quando a central da Union envia os arquivos que ela já toca hoje.
--
-- Um aviso padrão vale para as filas da empresa sem escolha própria para a mesma função. A escolha feita
-- na fila continua tendo prioridade. A versão fica fixada: quem perde a disponibilidade mantém o que usa.
--
-- Reversão, nesta ordem: (1) voltar as funções union-pbx-agent e union-pbx-queue-preview; (2) recriar
-- private.pbx_catalog_propagate, public.pbx_catalog_admin (20261231220000), public.pbx_catalog_save,
-- public.pbx_catalog_delete e private.pbx_catalog_role_accepts (20261231210000); (3) remover
-- public.pbx_catalog_import_default e a tabela public.pbx_audio_org_defaults; (4) na VPS, renomear
-- audio-defaults.json no diretório de estado da central, que guarda o último aviso recebido, e reaplicar as
-- filas com recepção ativa. Só então a central volta a usar o pacote local, que nunca é apagado.

create table public.pbx_audio_org_defaults (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  role text not null check (role in ('busy','periodic','timeout')),
  voice text not null check (voice in ('feminino','masculino')),
  audio_id uuid not null references public.pbx_catalog_audio(id) on delete restrict,
  version_id uuid not null references public.pbx_catalog_audio_versions(id) on delete restrict,
  updated_at timestamptz not null default now(),
  primary key (organization_id, role, voice)
);
create index pbx_audio_org_defaults_audio_idx on public.pbx_audio_org_defaults (audio_id);
alter table public.pbx_audio_org_defaults enable row level security;
revoke all on table public.pbx_audio_org_defaults from public, anon, authenticated, service_role;
grant select on table public.pbx_audio_org_defaults to service_role;

create or replace function private.pbx_catalog_role_accepts(p_role text, p_category text) returns boolean
language sql immutable set search_path = '' as $$
  select case p_role
    when 'welcome' then p_category in ('boas_vindas','saudacao_recepcao','aviso_especial','promocional')
    when 'periodic' then p_category in ('aviso_periodico','aguarde_atendimento','aviso_especial','promocional')
    when 'wait' then p_category = 'aguarde_atendimento'
    when 'timeout' then p_category = 'encerramento'
    when 'closed' then p_category in ('fora_expediente','aviso_especial')
    when 'holiday' then p_category in ('feriado','aviso_especial')
    when 'music' then p_category = 'musica_espera'
    when 'busy' then p_category in ('aviso_especial','aguarde_atendimento')
    else false end;
$$;

-- Envio feito pela própria central (ponte assinada). Só a empresa operadora, uma única vez por função e voz:
-- depois disso o catálogo manda, e o pacote local nunca sobrescreve o que foi publicado aqui.
create function public.pbx_catalog_import_default(p_org uuid, p_role text, p_voice text, p_sha256 text,
  p_duration numeric, p_size integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_audio uuid; v_version uuid := gen_random_uuid(); v_name text; v_category text;
begin
  if not coalesce(private.is_platform_organization(p_org), false) then
    raise exception 'Somente a central da Union importa avisos padrão.' using errcode = '42501';
  end if;
  if p_role not in ('busy','periodic','timeout') or p_voice not in ('feminino','masculino')
     or p_duration > 60 then
    raise exception 'Aviso padrão inválido.' using errcode = '23514';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'pbx-default:' || p_org::text || ':' || p_role || ':' || p_voice, 0));
  if exists (select 1 from public.pbx_audio_org_defaults d
    where d.organization_id = p_org and d.role = p_role and d.voice = p_voice) then
    return jsonb_build_object('imported', false);
  end if;
  v_name := case p_role when 'busy' then 'Atendentes ocupados' when 'periodic' then 'Aguarde atendimento'
    else 'Tempo de espera excedido' end || ' (voz ' || case p_voice when 'feminino' then 'feminina' else 'masculina' end || ')';
  v_category := case p_role when 'busy' then 'aviso_especial' when 'periodic' then 'aguarde_atendimento' else 'encerramento' end;
  insert into public.pbx_catalog_audio (name, category, description, voice, availability)
  values (v_name, v_category, 'Aviso exclusivo trazido do pacote instalado na VPS, sem alteração do áudio.', p_voice, 'selected')
  returning id into v_audio;
  insert into public.pbx_catalog_audio_companies (audio_id, organization_id) values (v_audio, p_org);
  insert into public.pbx_catalog_audio_versions (id, audio_id, version, sha256, duration_seconds, size_bytes)
  values (v_version, v_audio, 1, p_sha256, p_duration, p_size);
  update public.pbx_catalog_audio set current_version_id = v_version where id = v_audio;
  insert into public.pbx_audio_org_defaults (organization_id, role, voice, audio_id, version_id)
  values (p_org, p_role, p_voice, v_audio, v_version);
  insert into public.pbx_catalog_audio_audit (audio_id, organization_id, action, detail)
  values (v_audio, p_org, 'import_default', jsonb_build_object('role', p_role, 'voice', p_voice, 'sha256', p_sha256));
  return jsonb_build_object('imported', true, 'audio_id', v_audio);
end $$;

-- Mesma regra de 20261231220000 para as escolhas; acrescenta os avisos padrão. Reaplica só as filas que
-- tocam o aviso (mesma voz e sem escolha própria para a função). Versão e reaplicações do mesmo padrão são
-- um bloco só: se uma fila não puder ser reaplicada agora, o padrão fica na versão anterior e é tentado de
-- novo na próxima gravação do áudio.
create or replace function private.pbx_catalog_propagate(p_audio uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s record; d record; q record; v_current uuid; v_count integer := 0; v_deferred integer := 0; v_queues integer;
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
  for d in select organization_id, role, voice from public.pbx_audio_org_defaults
    where audio_id = p_audio and version_id is distinct from v_current
      and private.pbx_catalog_available(p_audio, organization_id)
    order by organization_id, role, voice loop
    begin
      -- Mesma ordem de travas de pbx_save_audio_selection: áudio e depois a empresa.
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pbx-routing:' || d.organization_id::text, 0));
      update public.pbx_audio_org_defaults set version_id = v_current, updated_at = now()
      where organization_id = d.organization_id and role = d.role and voice = d.voice;
      v_queues := 0;
      for q in select p.id from public.pbx_queues p
        where p.organization_id = d.organization_id
          and exists (select 1 from public.pbx_queue_reception r where r.queue_id = p.id
            and r.organization_id = p.organization_id and r.enabled and r.voice = d.voice)
          and not exists (select 1 from public.pbx_audio_selections x
            where x.target_kind = 'queue' and x.target_id = p.id and x.role = d.role)
        order by p.id loop
        perform private.pbx_catalog_requeue('queue', q.id, d.organization_id);
        v_queues := v_queues + 1;
      end loop;
      v_count := v_count + v_queues;
    exception when check_violation or unique_violation or lock_not_available or deadlock_detected then
      v_deferred := v_deferred + 1;
    end;
  end loop;
  return jsonb_build_object('requeued', v_count, 'deferred', v_deferred);
end $$;

create or replace function public.pbx_catalog_save(p_audio uuid, p_name text, p_category text, p_description text, p_voice text,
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
  if a.category <> p_category and (exists (select 1 from public.pbx_audio_selections s
      where s.audio_id = a.id and not private.pbx_catalog_role_accepts(s.role, p_category))
    or exists (select 1 from public.pbx_audio_org_defaults d
      where d.audio_id = a.id and not private.pbx_catalog_role_accepts(d.role, p_category))) then
    raise exception 'Este áudio está em uso em uma função incompatível com a nova categoria.' using errcode = '23514';
  end if;
  if a.voice is distinct from p_voice and exists (select 1 from public.pbx_audio_org_defaults d where d.audio_id = a.id) then
    raise exception 'A voz de um aviso padrão não pode mudar.' using errcode = '23514';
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
  select count(distinct x.organization_id) into v_revoked from (
    select s.organization_id from public.pbx_audio_selections s where s.audio_id = a.id
    union all select d.organization_id from public.pbx_audio_org_defaults d where d.audio_id = a.id) x
  where not private.pbx_catalog_available(a.id, x.organization_id);
  v_applied := private.pbx_catalog_propagate(a.id);
  insert into public.pbx_catalog_audio_audit (audio_id, actor_id, action, detail)
  values (a.id, (select auth.uid()), 'update', jsonb_build_object('before', jsonb_build_object('availability', a.availability,
    'active', a.active, 'category', a.category, 'name', a.name), 'availability', p_availability, 'active', p_active,
    'companies', to_jsonb(v_companies), 'companies_in_transition', v_revoked, 'targets_deferred', v_applied->'deferred'));
  return jsonb_build_object('companies_in_transition', v_revoked, 'targets_deferred', v_applied->'deferred');
end $$;

create or replace function public.pbx_catalog_delete(p_audio uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.pbx_catalog_audio;
begin
  if not private.pbx_is_platform_admin() then raise exception 'Somente a administração da Union.' using errcode = '42501'; end if;
  select * into a from public.pbx_catalog_audio where id = p_audio for update;
  if not found then raise exception 'Áudio inexistente.' using errcode = '23514'; end if;
  if exists (select 1 from public.pbx_audio_org_defaults where audio_id = a.id) then
    raise exception 'Este é o aviso padrão de uma empresa. Publique uma nova versão em vez de excluir.' using errcode = '23514';
  end if;
  if exists (select 1 from public.pbx_audio_selections where audio_id = a.id) then
    raise exception 'Áudio em uso. Desative-o em vez de excluir.' using errcode = '23514';
  end if;
  insert into public.pbx_catalog_audio_audit (audio_id, actor_id, action, detail)
  values (a.id, (select auth.uid()), 'delete', jsonb_build_object('name', a.name, 'category', a.category));
  update public.pbx_catalog_audio set current_version_id = null where id = a.id;
  delete from public.pbx_catalog_audio where id = a.id;
end $$;

-- Igual a 20261231220000, com 'defaults': onde cada áudio é o aviso padrão.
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
          where s.audio_id = a.id), '[]'::jsonb),
        'defaults', coalesce((select jsonb_agg(jsonb_build_object('organization_id', d.organization_id, 'role', d.role,
          'voice', d.voice) order by d.organization_id, d.role, d.voice)
          from public.pbx_audio_org_defaults d where d.audio_id = a.id), '[]'::jsonb)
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

revoke all on function public.pbx_catalog_import_default(uuid, text, text, text, numeric, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.pbx_catalog_import_default(uuid, text, text, text, numeric, integer) to service_role;
