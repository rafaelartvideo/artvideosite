-- Horário de acesso ao CRM: informações para login/avisos e revogação de sessões.
-- Não destrutiva: substitui uma função (mesma assinatura e privilégios), cria
-- funções privadas e agenda uma rotina. Nenhuma tabela de negócio é alterada.
begin;

-- Intervalos do dia (fuso de São Paulo) de um usuário numa empresa, com os
-- intervalos que se tocam já unidos (08:00-12:00 + 12:00-14:00 => 08:00-14:00).
create or replace function private.employee_crm_access_intervals(
  p_organization_id uuid,
  p_user_id uuid,
  p_at timestamptz default now()
)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $function$
  with slots as (
    select (slot->>'start')::time as s, (slot->>'end')::time as e
    from public.employee_crm_access_hours config
    join public.entities entity
      on entity.id = config.entity_id and entity.organization_id = config.organization_id
    join public.entity_roles er
      on er.entity_id = entity.id and er.role = 'employee' and er.is_active
    left join public.entity_employee_details detail on detail.entity_id = entity.id
    left join public.employees legacy
      on legacy.id = entity.legacy_employee_id and legacy.organization_id = entity.organization_id
    cross join lateral jsonb_array_elements(config.days) day
    cross join lateral jsonb_array_elements(day->'intervals') slot
    where config.organization_id = p_organization_id
      and config.enabled
      and (detail.profile_id = p_user_id or legacy.profile_id = p_user_id)
      and (day->>'weekday')::int = extract(dow from p_at at time zone 'America/Sao_Paulo')::int
  ), ordered as (
    select s, e,
      max(e) over (order by s, e rows between unbounded preceding and 1 preceding) as previous_end
    from slots
  ), grouped as (
    select s, e,
      count(*) filter (where previous_end is null or s > previous_end) over (order by s, e) as island
    from ordered
  ), merged as (
    select min(s) as s, max(e) as e from grouped group by island
  )
  select coalesce(
    jsonb_agg(jsonb_build_object('start', to_char(s, 'HH24:MI'), 'end', to_char(e, 'HH24:MI')) order by s),
    '[]'::jsonb
  ) from merged;
$function$;
revoke all on function private.employee_crm_access_intervals(uuid, uuid, timestamptz) from public, anon, authenticated;

-- Mesma regra de decisão de antes (employee_crm_access_now); acrescenta
-- today_intervals e passa a informar o fim do intervalo CONTÍGUO atual, para
-- que o aviso "termina às 18:00" não dispare no meio de dois intervalos colados.
create or replace function public.check_my_employee_crm_access_hours_v2(p_organization_id uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
DECLARE
  v_actor uuid := auth.uid();
  v_member boolean := false;
  v_restricted boolean := false;
  v_allowed boolean := true;
  v_end_at timestamptz;
  v_intervals jsonb := '[]'::jsonb;
  v_local timestamp := now() AT TIME ZONE 'America/Sao_Paulo';
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado.' USING errcode='42501';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.organization_members member
    JOIN public.organizations organization ON organization.id=member.organization_id
    WHERE member.organization_id=p_organization_id
      AND member.user_id=v_actor
      AND member.status='active' AND organization.status='active'
  ) INTO v_member;

  IF NOT v_member AND NOT private.can_access_organization(p_organization_id) THEN
    RETURN jsonb_build_object('allowed',false,'restricted',true,
      'timezone','America/Sao_Paulo','server_now',now(),'next_end_at',null,
      'today_intervals','[]'::jsonb);
  END IF;

  -- Nenhuma escala ativa na empresa: caminho rápido, sem junções de identidade.
  IF NOT EXISTS (
    SELECT 1 FROM public.employee_crm_access_hours config
    WHERE config.organization_id=p_organization_id AND config.enabled
  ) THEN
    RETURN jsonb_build_object('allowed',true,'restricted',false,
      'timezone','America/Sao_Paulo','server_now',now(),'next_end_at',null,
      'today_intervals','[]'::jsonb);
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.employee_crm_access_hours config
    JOIN public.entities entity
      ON entity.id=config.entity_id AND entity.organization_id=config.organization_id
    JOIN public.entity_roles er
      ON er.entity_id=entity.id AND er.role='employee' AND er.is_active
    LEFT JOIN public.entity_employee_details detail ON detail.entity_id=entity.id
    LEFT JOIN public.employees legacy
      ON legacy.id=entity.legacy_employee_id AND legacy.organization_id=entity.organization_id
    WHERE config.organization_id=p_organization_id AND config.enabled
      AND (detail.profile_id=v_actor OR legacy.profile_id=v_actor)
  ) INTO v_restricted;

  IF v_restricted THEN
    v_allowed := private.employee_crm_access_now(p_organization_id,v_actor);
    v_intervals := private.employee_crm_access_intervals(p_organization_id,v_actor,now());
    IF v_allowed THEN
      SELECT ((v_local::date + (run->>'end')::time) AT TIME ZONE 'America/Sao_Paulo')
      INTO v_end_at
      FROM jsonb_array_elements(v_intervals) run
      WHERE v_local::time >= (run->>'start')::time
        AND v_local::time < (run->>'end')::time
      LIMIT 1;
    END IF;
  END IF;

  RETURN jsonb_build_object('allowed',v_allowed,'restricted',v_restricted,
    'timezone','America/Sao_Paulo','server_now',now(),'next_end_at',v_end_at,
    'today_intervals',v_intervals);
END;
$function$;

-- Encerra no servidor as sessões de quem está fora do horário em TODAS as
-- empresas em que tem vínculo ativo (mesma regra do login: basta uma empresa
-- liberada para manter a sessão). Cobre outros dispositivos, abas em segundo
-- plano e sessões restauradas por "lembrar de mim", mesmo sem o navegador
-- executar o temporizador local. Só remove sessões de autenticação, nunca dados.
create or replace function private.revoke_outside_hours_sessions_v1()
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_deleted integer := 0;
begin
  with candidates as (
    select detail.profile_id as user_id
    from public.employee_crm_access_hours config
    join public.entity_roles er
      on er.entity_id = config.entity_id and er.role = 'employee' and er.is_active
    join public.entity_employee_details detail on detail.entity_id = config.entity_id
    where config.enabled and detail.profile_id is not null
    union
    select legacy.profile_id
    from public.employee_crm_access_hours config
    join public.entities entity
      on entity.id = config.entity_id and entity.organization_id = config.organization_id
    join public.entity_roles er
      on er.entity_id = entity.id and er.role = 'employee' and er.is_active
    join public.employees legacy
      on legacy.id = entity.legacy_employee_id and legacy.organization_id = entity.organization_id
    where config.enabled and legacy.profile_id is not null
  ), blocked as (
    select candidate.user_id
    from candidates candidate
    where not exists (
      select 1
      from public.organization_members member
      join public.organizations organization on organization.id = member.organization_id
      where member.user_id = candidate.user_id
        and member.status = 'active'
        and organization.status = 'active'
        and private.employee_crm_access_now(member.organization_id, candidate.user_id)
    )
  )
  delete from auth.sessions session
  using blocked
  where session.user_id = blocked.user_id;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$function$;
revoke all on function private.revoke_outside_hours_sessions_v1() from public, anon, authenticated;

select cron.schedule(
  'revoke-outside-hours-crm-sessions',
  '* * * * *',
  $job$select private.revoke_outside_hours_sessions_v1();$job$
);

commit;
