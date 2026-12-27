-- Horário de acesso ao CRM, fase 2: efeito imediato das mudanças do gestor,
-- permissões efetivas respeitando o horário e guarda central para Edge Functions.
-- Não destrutiva: substitui uma função existente (mesma assinatura e privilégios),
-- cria objetos novos e reagenda uma rotina já existente. Nenhum dado de negócio é alterado.
begin;

-- 1) Permissões efetivas do usuário só valem dentro do expediente.
-- Antes, my_organization_permissions ignorava o horário: Edge Functions que a usam
-- como autorização (fiscal, WhatsApp, logística, filas, IA...) continuavam liberando
-- operações com service role para um token ainda válido fora do expediente.
-- employee_crm_access_now devolve true para quem não tem escala ativa, então
-- usuários sem restrição e acessos de plataforma não mudam.
create or replace function public.my_organization_permissions(p_organization_id uuid)
 returns table(permission_key text)
 language sql
 stable security definer
 set search_path to ''
as $function$
  with target_context as materialized (
    select
      target.id as organization_id,
      (select auth.uid()) as user_id,
      coalesce(target.settings ->> 'is_platform_operator', 'false') = 'true' as is_platform,
      coalesce(target.settings ->> 'is_artvideo_tenant', 'false') = 'true' as is_artvideo
    from public.organizations target
    where target.id = p_organization_id
      and target.status = 'active'
  ),
  access_gate as materialized (
    select private.employee_crm_access_now(p_organization_id, (select auth.uid())) as allowed
  ),
  organization_view_permission as materialized (
    select permission.id
    from public.permissions permission
    where permission.key = 'organizations.view'
    limit 1
  ),
  user_memberships as materialized (
    select
      member.organization_id,
      member.role_id,
      coalesce(organization.settings ->> 'is_platform_operator', 'false') = 'true' as is_platform
    from public.organization_members member
    join public.organizations organization
      on organization.id = member.organization_id
    cross join target_context target
    where member.user_id = target.user_id
      and member.status = 'active'
      and organization.status = 'active'
  ),
  access_memberships as materialized (
    select membership.organization_id as access_organization_id, membership.role_id
    from user_memberships membership
    cross join target_context target
    where membership.organization_id = target.organization_id

    union

    select membership.organization_id as access_organization_id, membership.role_id
    from user_memberships membership
    cross join target_context target
    cross join organization_view_permission view_permission
    where membership.is_platform
      and (
        exists (
          select 1
          from public.role_permissions role_permission
          where role_permission.role_id = membership.role_id
            and role_permission.permission_id = view_permission.id
        )
        or exists (
          select 1
          from public.user_permission_overrides override_permission
          where override_permission.organization_id = membership.organization_id
            and override_permission.user_id = target.user_id
            and override_permission.permission_id = view_permission.id
            and override_permission.is_allowed = true
        )
      )
  ),
  candidate_permissions as materialized (
    select permission.key as permission_key
    from access_memberships access_membership
    join public.role_permissions role_permission
      on role_permission.role_id = access_membership.role_id
    join public.permissions permission
      on permission.id = role_permission.permission_id
    where access_membership.role_id is not null

    union

    select permission.key as permission_key
    from access_memberships access_membership
    cross join target_context target
    join public.user_permission_overrides override_permission
      on override_permission.organization_id = access_membership.access_organization_id
     and override_permission.user_id = target.user_id
     and override_permission.is_allowed = true
    join public.permissions permission
      on permission.id = override_permission.permission_id
  )
  , target_modules as materialized (
    select coalesce(array_agg(module.module_key),array[]::text[]) as enabled_keys
    from public.organization_modules module
    where module.organization_id=p_organization_id and module.is_enabled
  ),
  candidate_scopes as materialized (
    select candidate.permission_key,
      private.is_platform_only_permission_key(candidate.permission_key) as platform_only,
      private.is_artvideo_only_permission_key(candidate.permission_key) as artvideo_only,
      private.permission_required_module_keys(candidate.permission_key) as required_modules,
      substring(candidate.permission_key from '^orders\.images\.situation\.([0-9a-fA-F-]{36})\.upload$') as situation_text
    from candidate_permissions candidate
  )
  select candidate.permission_key
  from candidate_scopes candidate
  cross join target_context target
  cross join target_modules modules
  cross join access_gate gate
  where gate.allowed
  and not exists (
    select 1 from public.user_permission_overrides denied
    join public.permissions deny_permission on deny_permission.id=denied.permission_id
    where denied.organization_id=target.organization_id and denied.user_id=target.user_id
      and denied.is_allowed=false and deny_permission.key=candidate.permission_key
  )
  and (not candidate.platform_only or target.is_platform)
  and (not candidate.artvideo_only or target.is_artvideo
    or (target.is_platform and candidate.permission_key='tools.uniq.use'))
  and (target.is_platform or coalesce(cardinality(candidate.required_modules),0)=0
    or candidate.required_modules && modules.enabled_keys)
  -- Keep the original parser/existence check for the uncommon dynamic scope.
  and (candidate.situation_text is null
    or private.permission_belongs_to_organization(target.organization_id,candidate.permission_key))
  and (candidate.permission_key <> 'orders.quote_contact.override'
    or private.has_organization_permission(target.organization_id, candidate.permission_key))
  order by candidate.permission_key;
$function$;

-- 2) Guarda central para Edge Functions que operam com service role em nome de
-- um usuário autenticado. Só o service role executa; o usuário final nunca a chama.
-- Com organização: vale a escala daquela empresa. Sem organização: mesma regra do
-- login (basta uma empresa liberada). Sem escala ativa, sempre permitido.
create or replace function public.employee_crm_access_guard_v1(
  p_user_id uuid,
  p_organization_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_allowed boolean := true;
  v_restricted boolean := false;
  v_intervals jsonb := '[]'::jsonb;
begin
  if p_user_id is null then
    return jsonb_build_object('allowed', false, 'restricted', true, 'today_intervals', '[]'::jsonb);
  end if;

  -- Caminho rápido: nenhuma escala ativa no sistema.
  if not exists (select 1 from public.employee_crm_access_hours where enabled) then
    return jsonb_build_object('allowed', true, 'restricted', false, 'today_intervals', '[]'::jsonb);
  end if;

  if p_organization_id is not null then
    v_allowed := private.employee_crm_access_now(p_organization_id, p_user_id);
    if not v_allowed then
      v_restricted := true;
      v_intervals := private.employee_crm_access_intervals(p_organization_id, p_user_id, now());
    end if;
  else
    -- Sem vínculo ativo, o bootstrap existente decide; com vínculos, basta uma
    -- empresa liberada (quem é irrestrito numa delas continua liberado).
    select coalesce(bool_or(candidates.is_allowed), true), coalesce(bool_or(not candidates.is_allowed), false)
    into v_allowed, v_restricted
    from (
      select member.organization_id,
        private.employee_crm_access_now(member.organization_id, p_user_id) as is_allowed
      from public.organization_members member
      join public.organizations organization on organization.id = member.organization_id
      where member.user_id = p_user_id and member.status = 'active' and organization.status = 'active'
    ) candidates;
    if not v_allowed then
      select coalesce(jsonb_agg(distinct item), '[]'::jsonb) into v_intervals
      from public.organization_members member
      cross join lateral jsonb_array_elements(
        private.employee_crm_access_intervals(member.organization_id, p_user_id, now())) item
      where member.user_id = p_user_id and member.status = 'active';
    end if;
  end if;

  return jsonb_build_object('allowed', v_allowed, 'restricted', v_restricted, 'today_intervals', v_intervals);
end;
$function$;
revoke all on function public.employee_crm_access_guard_v1(uuid, uuid) from public, anon, authenticated;
grant execute on function public.employee_crm_access_guard_v1(uuid, uuid) to service_role;

-- 3) Revogação de sessões de UM usuário (usada quando o gestor altera a escala).
create or replace function private.revoke_outside_hours_sessions_for_user_v1(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_deleted integer := 0;
begin
  if p_user_id is null then return 0; end if;
  if exists (
    select 1
    from public.organization_members member
    join public.organizations organization on organization.id = member.organization_id
    where member.user_id = p_user_id
      and member.status = 'active'
      and organization.status = 'active'
      and private.employee_crm_access_now(member.organization_id, p_user_id)
  ) then
    return 0; -- ao menos uma empresa liberada agora
  end if;
  if not exists (
    select 1 from public.organization_members member
    where member.user_id = p_user_id and member.status = 'active'
  ) then
    return 0; -- sem vínculo ativo: não é papel desta rotina
  end if;
  delete from auth.sessions where user_id = p_user_id;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$function$;
revoke all on function private.revoke_outside_hours_sessions_for_user_v1(uuid) from public, anon, authenticated;

-- 4) Sinal mínimo de alteração de escala, entregue por Realtime ao próprio usuário.
-- Sem horários nem dados pessoais: apenas "algo mudou, consulte novamente".
create table if not exists public.employee_crm_access_revision (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  updated_at timestamptz not null default now()
);
alter table public.employee_crm_access_revision enable row level security;
revoke all on public.employee_crm_access_revision from public, anon, authenticated;
grant select on public.employee_crm_access_revision to authenticated;
drop policy if exists employee_crm_access_revision_self_read on public.employee_crm_access_revision;
-- Deliberadamente sem a regra de horário: o aviso precisa chegar também a quem
-- acabou de ficar fora do expediente.
create policy employee_crm_access_revision_self_read on public.employee_crm_access_revision
  for select to authenticated using (user_id = (select auth.uid()));

do $realtime$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'employee_crm_access_revision'
  ) then
    alter publication supabase_realtime add table public.employee_crm_access_revision;
  end if;
end
$realtime$;

-- 5) Quando a escala muda: avisa o usuário (Realtime) e, se a nova escala o deixa
-- fora do expediente agora, encerra as sessões dele no mesmo instante.
create or replace function private.employee_crm_access_hours_changed_v1()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_entity uuid := coalesce(new.entity_id, old.entity_id);
  v_org uuid := coalesce(new.organization_id, old.organization_id);
  v_user uuid;
begin
  for v_user in
    select profile_id from (
      select detail.profile_id
      from public.entities entity
      join public.entity_employee_details detail on detail.entity_id = entity.id
      where entity.id = v_entity and entity.organization_id = v_org and detail.profile_id is not null
      union
      select legacy.profile_id
      from public.entities entity
      join public.employees legacy
        on legacy.id = entity.legacy_employee_id and legacy.organization_id = entity.organization_id
      where entity.id = v_entity and entity.organization_id = v_org and legacy.profile_id is not null
    ) affected
  loop
    insert into public.employee_crm_access_revision(user_id, updated_at)
    values (v_user, clock_timestamp())
    on conflict (user_id) do update set updated_at = excluded.updated_at;
    perform private.revoke_outside_hours_sessions_for_user_v1(v_user);
  end loop;
  return null;
end;
$function$;
revoke all on function private.employee_crm_access_hours_changed_v1() from public, anon, authenticated;

drop trigger if exists employee_crm_access_hours_changed on public.employee_crm_access_hours;
create trigger employee_crm_access_hours_changed
  after insert or update or delete on public.employee_crm_access_hours
  for each row execute function private.employee_crm_access_hours_changed_v1();

-- 6) Rotina de revogação a cada 30 s (antes 1 min): reduz a janela em que um
-- token ainda aceito pelo GoTrue pode operar após o fim do intervalo.
select cron.schedule(
  'revoke-outside-hours-crm-sessions',
  '30 seconds',
  $job$select private.revoke_outside_hours_sessions_v1();$job$
);

commit;
