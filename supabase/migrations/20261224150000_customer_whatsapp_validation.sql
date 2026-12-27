-- Validação do WhatsApp do cliente por código de segurança (4 dígitos).
--
-- "Verificado" = o número existe no WhatsApp (union_whatsapp_crm_number_verifications, já existente).
-- "Validado"   = o cliente informou o código recebido (tabelas abaixo). São registros separados.
--
-- O envio usa a mesma infraestrutura das notificações da fila (union_whatsapp_system_notifications): não cria
-- conversa, mensagem, protocolo nem atendimento. O navegador não lê nem grava nenhuma tabela desta migration;
-- tudo passa pelas funções SECURITY DEFINER abaixo.
--
-- Migration não destrutiva: cria coluna, tabelas, funções, gatilho e rotina; apenas amplia duas restrições
-- CHECK da tabela de notificações (nenhuma linha é alterada ou removida).

-- 1) Configuração por empresa, desativada por padrão.
alter table public.organization_company_settings
  add column if not exists customer_whatsapp_validation_enabled boolean not null default false;

-- 2) Notificações do sistema passam a aceitar a origem da validação e números fixos com WhatsApp.
alter table public.union_whatsapp_system_notifications
  drop constraint if exists union_whatsapp_system_notifications_source_check;
alter table public.union_whatsapp_system_notifications
  add constraint union_whatsapp_system_notifications_source_check
  check (source in ('union-senhas', 'union-customer-validation'));
alter table public.union_whatsapp_system_notifications
  drop constraint if exists union_whatsapp_system_notifications_recipient_phone_check;
alter table public.union_whatsapp_system_notifications
  add constraint union_whatsapp_system_notifications_recipient_phone_check
  check (recipient_phone ~ '^55[1-9][0-9][0-9]{8,9}$');

-- 3) Desafios (código). O código nunca é gravado: só o HMAC calculado com segredo do backend.
create table if not exists public.customer_whatsapp_validation_challenges (
  id uuid primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null,
  context_id uuid not null,
  customer_id uuid references public.customers(id) on delete cascade,
  phone_e164 text not null check (phone_e164 ~ '^55[1-9][0-9]{9,10}$'),
  code_hmac text check (code_hmac is null or code_hmac ~ '^[a-f0-9]{64}$'),
  status text not null default 'sending' check (status in
    ('sending', 'active', 'verified', 'consumed', 'cancelled', 'superseded', 'expired', 'locked', 'failed')),
  failed_attempts smallint not null default 0 check (failed_attempts between 0 and 5),
  expires_at timestamptz not null,
  proof_hash text unique check (proof_hash is null or proof_hash ~ '^[a-f0-9]{64}$'),
  proof_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists customer_wa_challenges_phone_idx
  on public.customer_whatsapp_validation_challenges (organization_id, phone_e164, created_at desc);
create index if not exists customer_wa_challenges_user_idx
  on public.customer_whatsapp_validation_challenges (organization_id, user_id, created_at desc);
create index if not exists customer_wa_challenges_created_idx
  on public.customer_whatsapp_validation_challenges (organization_id, created_at desc);
create index if not exists customer_wa_challenges_customer_idx
  on public.customer_whatsapp_validation_challenges (customer_id) where customer_id is not null;

-- 4) Validações concluídas, vinculadas ao cliente e ao número.
create table if not exists public.customer_whatsapp_validations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  phone_e164 text not null check (phone_e164 ~ '^55[1-9][0-9]{9,10}$'),
  validated_at timestamptz not null default now(),
  validated_by uuid not null,
  method text not null default 'whatsapp_code' check (method = 'whatsapp_code'),
  challenge_id uuid,
  revoked_at timestamptz,
  revoked_reason text check (revoked_reason is null or revoked_reason in ('number_changed', 'replaced'))
);
create unique index if not exists customer_wa_validations_active_uidx
  on public.customer_whatsapp_validations (organization_id, customer_id) where revoked_at is null;
create index if not exists customer_wa_validations_customer_idx
  on public.customer_whatsapp_validations (customer_id);

-- 5) Eventos técnicos de segurança (sem código; do telefone só os 4 últimos dígitos).
create table if not exists public.customer_whatsapp_validation_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid,
  challenge_id uuid,
  customer_id uuid,
  event text not null check (event in
    ('requested', 'sent', 'send_unconfirmed', 'send_failed', 'validated', 'associated', 'wrong_code',
     'locked', 'expired', 'rate_limited', 'attempts_limited', 'cancelled', 'invalidated')),
  phone_last4 text check (phone_last4 is null or phone_last4 ~ '^[0-9]{4}$'),
  created_at timestamptz not null default now()
);
create index if not exists customer_wa_events_org_idx
  on public.customer_whatsapp_validation_events (organization_id, created_at desc);

alter table public.customer_whatsapp_validation_challenges enable row level security;
alter table public.customer_whatsapp_validations enable row level security;
alter table public.customer_whatsapp_validation_events enable row level security;
revoke all on table public.customer_whatsapp_validation_challenges from public, anon, authenticated;
revoke all on table public.customer_whatsapp_validations from public, anon, authenticated;
revoke all on table public.customer_whatsapp_validation_events from public, anon, authenticated;
grant select, insert, update, delete on table public.customer_whatsapp_validation_challenges to service_role;
grant select, insert, update, delete on table public.customer_whatsapp_validations to service_role;
grant select, insert, delete on table public.customer_whatsapp_validation_events to service_role;

-- 6) Funções internas.
create or replace function private.wa_validation_event_v1(
  p_organization_id uuid, p_user_id uuid, p_challenge_id uuid, p_customer_id uuid, p_event text, p_phone text
) returns void language sql security definer set search_path to '' as $$
  insert into public.customer_whatsapp_validation_events
    (organization_id, user_id, challenge_id, customer_id, event, phone_last4)
  values (p_organization_id, p_user_id, p_challenge_id, p_customer_id, p_event, right(p_phone, 4));
$$;

-- Aceita o id do cliente ou o id do cadastro (entities) que aponta para ele, sempre dentro da empresa.
create or replace function private.wa_validation_customer_v1(p_organization_id uuid, p_customer_ref uuid)
returns uuid language sql stable security definer set search_path to '' as $$
  select found.id from (
    select c.id, 1 as priority from public.customers c
      where c.organization_id = p_organization_id and c.id = p_customer_ref
    union all
    select c.id, 2 from public.entities e
      join public.customers c on c.id = e.legacy_customer_id and c.organization_id = e.organization_id
      where e.organization_id = p_organization_id and e.id = p_customer_ref
  ) found order by found.priority limit 1;
$$;

-- Força bruta: os erros são somados entre reenvios, por número e por usuário.
create or replace function private.wa_validation_attempts_exhausted_v1(
  p_organization_id uuid, p_user_id uuid, p_phone text
) returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce(sum(failed_attempts) filter (where phone_e164 = p_phone and created_at > now() - interval '1 hour'), 0) >= 10
      or coalesce(sum(failed_attempts) filter (where phone_e164 = p_phone), 0) >= 20
      or coalesce(sum(failed_attempts) filter (where user_id = p_user_id and created_at > now() - interval '1 hour'), 0) >= 30
  from public.customer_whatsapp_validation_challenges
  where organization_id = p_organization_id and created_at > now() - interval '24 hours'
    and (phone_e164 = p_phone or user_id = p_user_id);
$$;

-- Grava a validação no cliente somente se o número salvo dele for o número validado.
create or replace function private.wa_validation_apply_v1(p_challenge_id uuid, p_customer_id uuid)
returns boolean language plpgsql security definer set search_path to '' as $$
declare
  v_challenge public.customer_whatsapp_validation_challenges%rowtype;
begin
  select * into v_challenge from public.customer_whatsapp_validation_challenges
    where id = p_challenge_id and status = 'verified' for update;
  if not found then return false; end if;

  perform 1 from public.customers c
    where c.id = p_customer_id and c.organization_id = v_challenge.organization_id
      and public.customer_whatsapp_canonical_v1(c.whatsapp) = v_challenge.phone_e164
    for update;
  if not found then return false; end if;

  update public.customer_whatsapp_validations set revoked_at = now(), revoked_reason = 'replaced'
    where organization_id = v_challenge.organization_id and customer_id = p_customer_id and revoked_at is null;
  insert into public.customer_whatsapp_validations
    (organization_id, customer_id, phone_e164, validated_by, challenge_id)
  values (v_challenge.organization_id, p_customer_id, v_challenge.phone_e164, v_challenge.user_id, v_challenge.id);
  update public.customer_whatsapp_validation_challenges
    set status = 'consumed', customer_id = p_customer_id, proof_hash = null, proof_expires_at = null, updated_at = now()
    where id = v_challenge.id;
  perform private.wa_validation_event_v1(v_challenge.organization_id, v_challenge.user_id, v_challenge.id,
    p_customer_id, 'associated', v_challenge.phone_e164);
  return true;
end $$;

-- 7) Ciclo do código. Chamadas somente pela Edge Function (service_role), que já autenticou o usuário.
create or replace function public.wa_validation_start_v1(
  p_challenge_id uuid, p_organization_id uuid, p_user_id uuid, p_context_id uuid,
  p_customer_ref uuid, p_phone text, p_code_hmac text
) returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_customer_id uuid;
  v_last timestamptz;
begin
  -- Serializa por empresa: pedidos simultâneos não furam intervalo nem limites.
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text || ':wa_validation', 0));
  v_customer_id := private.wa_validation_customer_v1(p_organization_id, p_customer_ref);

  select max(created_at) into v_last from public.customer_whatsapp_validation_challenges
    where organization_id = p_organization_id and phone_e164 = p_phone and status <> 'failed'
      and created_at > now() - interval '60 seconds';
  if v_last is not null then
    return jsonb_build_object('status', 'cooldown',
      'retry_after', greatest(1, ceil(extract(epoch from (v_last + interval '60 seconds' - now())))::integer));
  end if;

  if (select count(*) from public.customer_whatsapp_validation_challenges
        where organization_id = p_organization_id and phone_e164 = p_phone and created_at > now() - interval '1 hour') >= 5
    or (select count(*) from public.customer_whatsapp_validation_challenges
        where organization_id = p_organization_id and phone_e164 = p_phone and created_at > now() - interval '24 hours') >= 10
    or (select count(*) from public.customer_whatsapp_validation_challenges
        where organization_id = p_organization_id and user_id = p_user_id and created_at > now() - interval '1 hour') >= 20
    or (select count(*) from public.customer_whatsapp_validation_challenges
        where organization_id = p_organization_id and created_at > now() - interval '1 hour') >= 100
  then
    perform private.wa_validation_event_v1(p_organization_id, p_user_id, null, v_customer_id, 'rate_limited', p_phone);
    return jsonb_build_object('status', 'rate_limited');
  end if;

  if private.wa_validation_attempts_exhausted_v1(p_organization_id, p_user_id, p_phone) then
    perform private.wa_validation_event_v1(p_organization_id, p_user_id, null, v_customer_id, 'attempts_limited', p_phone);
    return jsonb_build_object('status', 'attempts_limited');
  end if;

  -- Um novo código invalida os anteriores deste número.
  update public.customer_whatsapp_validation_challenges
    set status = 'superseded', code_hmac = null, proof_hash = null, proof_expires_at = null, updated_at = now()
    where organization_id = p_organization_id and phone_e164 = p_phone and status in ('sending', 'active', 'verified');

  insert into public.customer_whatsapp_validation_challenges
    (id, organization_id, user_id, context_id, customer_id, phone_e164, code_hmac, expires_at)
  values (p_challenge_id, p_organization_id, p_user_id, p_context_id, v_customer_id, p_phone, p_code_hmac,
    now() + interval '5 minutes');
  perform private.wa_validation_event_v1(p_organization_id, p_user_id, p_challenge_id, v_customer_id, 'requested', p_phone);
  return jsonb_build_object('status', 'ok');
end $$;

create or replace function public.wa_validation_mark_send_v1(
  p_challenge_id uuid, p_organization_id uuid, p_result text
) returns boolean language plpgsql security definer set search_path to '' as $$
declare
  v_challenge public.customer_whatsapp_validation_challenges%rowtype;
begin
  if p_result not in ('sent', 'unconfirmed', 'failed') then raise exception 'resultado inválido'; end if;
  update public.customer_whatsapp_validation_challenges set
    status = case when p_result = 'failed' then 'failed' else 'active' end,
    code_hmac = case when p_result = 'failed' then null else code_hmac end,
    expires_at = now() + interval '5 minutes', updated_at = now()
  where id = p_challenge_id and organization_id = p_organization_id and status = 'sending'
  returning * into v_challenge;
  if not found then return false; end if;
  perform private.wa_validation_event_v1(v_challenge.organization_id, v_challenge.user_id, v_challenge.id,
    v_challenge.customer_id,
    case p_result when 'sent' then 'sent' when 'failed' then 'send_failed' else 'send_unconfirmed' end,
    v_challenge.phone_e164);
  return true;
end $$;

create or replace function public.wa_validation_verify_v1(
  p_challenge_id uuid, p_organization_id uuid, p_user_id uuid, p_context_id uuid,
  p_phone text, p_code_hmac text, p_proof_hash text
) returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_challenge public.customer_whatsapp_validation_challenges%rowtype;
  v_attempts integer;
  v_applied boolean := false;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text || ':wa_validation', 0));
  select * into v_challenge from public.customer_whatsapp_validation_challenges
    where id = p_challenge_id and organization_id = p_organization_id and user_id = p_user_id for update;
  if not found or v_challenge.context_id <> p_context_id then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_challenge.phone_e164 <> p_phone then return jsonb_build_object('status', 'phone_changed'); end if;
  if v_challenge.status = 'locked' then return jsonb_build_object('status', 'locked'); end if;
  if v_challenge.status = 'superseded' then return jsonb_build_object('status', 'superseded'); end if;
  if v_challenge.status = 'expired' then return jsonb_build_object('status', 'expired'); end if;
  -- Código consumido, cancelado ou ainda não enviado nunca é aceito.
  if v_challenge.status <> 'active' then return jsonb_build_object('status', 'not_found'); end if;
  if v_challenge.expires_at <= now() then
    update public.customer_whatsapp_validation_challenges
      set status = 'expired', code_hmac = null, updated_at = now() where id = v_challenge.id;
    perform private.wa_validation_event_v1(p_organization_id, p_user_id, v_challenge.id, v_challenge.customer_id, 'expired', p_phone);
    return jsonb_build_object('status', 'expired');
  end if;
  if private.wa_validation_attempts_exhausted_v1(p_organization_id, p_user_id, p_phone) then
    return jsonb_build_object('status', 'attempts_limited');
  end if;

  if v_challenge.code_hmac is distinct from p_code_hmac then
    v_attempts := v_challenge.failed_attempts + 1;
    update public.customer_whatsapp_validation_challenges set
      failed_attempts = v_attempts,
      status = case when v_attempts >= 5 then 'locked' else status end,
      code_hmac = case when v_attempts >= 5 then null else code_hmac end,
      updated_at = now()
    where id = v_challenge.id;
    perform private.wa_validation_event_v1(p_organization_id, p_user_id, v_challenge.id, v_challenge.customer_id,
      case when v_attempts >= 5 then 'locked' else 'wrong_code' end, p_phone);
    if v_attempts >= 5 then return jsonb_build_object('status', 'locked'); end if;
    return jsonb_build_object('status', 'invalid_code', 'attempts_left', 5 - v_attempts);
  end if;

  -- Uso único: o código é apagado no mesmo comando que registra a comprovação.
  update public.customer_whatsapp_validation_challenges set
    status = 'verified', code_hmac = null, proof_hash = p_proof_hash,
    proof_expires_at = now() + interval '30 minutes', updated_at = now()
  where id = v_challenge.id;
  perform private.wa_validation_event_v1(p_organization_id, p_user_id, v_challenge.id, v_challenge.customer_id, 'validated', p_phone);
  if v_challenge.customer_id is not null then
    v_applied := private.wa_validation_apply_v1(v_challenge.id, v_challenge.customer_id);
  end if;
  return jsonb_build_object('status', 'verified', 'applied', v_applied, 'validated_at', now());
end $$;

create or replace function public.wa_validation_cancel_v1(
  p_challenge_id uuid, p_organization_id uuid, p_user_id uuid
) returns boolean language plpgsql security definer set search_path to '' as $$
declare
  v_challenge public.customer_whatsapp_validation_challenges%rowtype;
begin
  update public.customer_whatsapp_validation_challenges
    set status = 'cancelled', code_hmac = null, updated_at = now()
    where id = p_challenge_id and organization_id = p_organization_id and user_id = p_user_id
      and status in ('sending', 'active')
    returning * into v_challenge;
  if not found then return false; end if;
  perform private.wa_validation_event_v1(p_organization_id, p_user_id, v_challenge.id, v_challenge.customer_id,
    'cancelled', v_challenge.phone_e164);
  return true;
end $$;

-- 8) Chamadas pelo CRM.
-- Associa ao cadastro salvo uma validação feita antes de salvar (comprovação temporária de uso único).
create or replace function public.consume_customer_whatsapp_validation_v1(
  p_organization_id uuid, p_customer_ref uuid, p_proof text
) returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_user uuid := auth.uid();
  v_challenge public.customer_whatsapp_validation_challenges%rowtype;
  v_customer_id uuid;
begin
  if v_user is null or not exists (
    select 1 from public.my_organization_permissions(p_organization_id) p
    where p.permission_key in ('customers.create', 'customers.edit', 'customers.update', 'orders.create', 'customer_requests.create')
  ) then
    raise exception 'Sem permissão para registrar a validação do cliente.' using errcode = '42501';
  end if;
  if p_proof is null or length(p_proof) < 32 then return jsonb_build_object('applied', false, 'reason', 'invalid_proof'); end if;

  select * into v_challenge from public.customer_whatsapp_validation_challenges
    where organization_id = p_organization_id and user_id = v_user and status = 'verified'
      and proof_hash = encode(sha256(convert_to(p_proof, 'UTF8')), 'hex') and proof_expires_at > now()
    for update;
  if not found then return jsonb_build_object('applied', false, 'reason', 'invalid_proof'); end if;

  v_customer_id := private.wa_validation_customer_v1(p_organization_id, p_customer_ref);
  if v_customer_id is null then return jsonb_build_object('applied', false, 'reason', 'customer_not_found'); end if;
  if not private.wa_validation_apply_v1(v_challenge.id, v_customer_id) then
    return jsonb_build_object('applied', false, 'reason', 'phone_mismatch');
  end if;
  return jsonb_build_object('applied', true);
end $$;

-- Situação exibida no campo, na configuração e na abertura da OS. Só booleanos: nenhum dado do canal.
create or replace function public.customer_whatsapp_validation_status_v1(
  p_organization_id uuid, p_customer_ref uuid default null, p_phone text default null
) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare
  v_phone text := public.customer_whatsapp_canonical_v1(p_phone);
  v_customer_id uuid;
  v_validated_at timestamptz;
begin
  if auth.uid() is null or not (
    private.can_read_company_settings(p_organization_id) or exists (
      select 1 from public.my_organization_permissions(p_organization_id) p
      where p.permission_key in ('customers.view', 'customers.create', 'customers.edit', 'customers.update',
        'orders.view', 'orders.create', 'orders.edit', 'customer_requests.create'))
  ) then
    raise exception 'Sem permissão para consultar a validação do WhatsApp.' using errcode = '42501';
  end if;

  v_customer_id := private.wa_validation_customer_v1(p_organization_id, p_customer_ref);
  if v_customer_id is not null and v_phone is not null then
    select v.validated_at into v_validated_at
      from public.customer_whatsapp_validations v
      join public.customers c on c.id = v.customer_id and c.organization_id = v.organization_id
      where v.organization_id = p_organization_id and v.customer_id = v_customer_id and v.revoked_at is null
        and v.phone_e164 = v_phone and public.customer_whatsapp_canonical_v1(c.whatsapp) = v_phone;
  end if;

  return jsonb_build_object(
    'enabled', coalesce((select s.customer_whatsapp_validation_enabled
      from public.organization_company_settings s where s.organization_id = p_organization_id), false),
    -- Configurada e habilitada: módulo WhatsApp liberado para a empresa e canal de Atendimentos cadastrado.
    'integration_configured', exists (select 1 from public.organization_modules m
        where m.organization_id = p_organization_id and m.module_key = 'whatsapp' and m.is_enabled)
      and exists (select 1 from public.whatsapp_channel_connections w
        where w.organization_id = p_organization_id and w.provider = 'wuzapi' and w.purpose = 'service'),
    'connected', exists (select 1 from public.whatsapp_channel_connections w
      where w.organization_id = p_organization_id and w.provider = 'wuzapi' and w.purpose = 'service'
        and w.state = 'connected' and w.webhook_ready and coalesce(w.phone, '') ~ '^[0-9]{10,15}$'),
    'validated', v_validated_at is not null,
    'validated_at', v_validated_at);
end $$;

revoke all on function private.wa_validation_event_v1(uuid, uuid, uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function private.wa_validation_customer_v1(uuid, uuid) from public, anon, authenticated;
revoke all on function private.wa_validation_attempts_exhausted_v1(uuid, uuid, text) from public, anon, authenticated;
revoke all on function private.wa_validation_apply_v1(uuid, uuid) from public, anon, authenticated;
revoke all on function public.wa_validation_start_v1(uuid, uuid, uuid, uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.wa_validation_mark_send_v1(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.wa_validation_verify_v1(uuid, uuid, uuid, uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.wa_validation_cancel_v1(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.wa_validation_start_v1(uuid, uuid, uuid, uuid, uuid, text, text) to service_role;
grant execute on function public.wa_validation_mark_send_v1(uuid, uuid, text) to service_role;
grant execute on function public.wa_validation_verify_v1(uuid, uuid, uuid, uuid, text, text, text) to service_role;
grant execute on function public.wa_validation_cancel_v1(uuid, uuid, uuid) to service_role;
revoke all on function public.consume_customer_whatsapp_validation_v1(uuid, uuid, text) from public, anon;
grant execute on function public.consume_customer_whatsapp_validation_v1(uuid, uuid, text) to authenticated;
revoke all on function public.customer_whatsapp_validation_status_v1(uuid, uuid, text) from public, anon;
grant execute on function public.customer_whatsapp_validation_status_v1(uuid, uuid, text) to authenticated;

-- 9) Troca de número invalida a validação e os códigos pendentes, venha de qual módulo vier.
create or replace function private.wa_validation_customer_phone_changed_v1()
returns trigger language plpgsql security definer set search_path to '' as $$
declare
  v_old text := public.customer_whatsapp_canonical_v1(old.whatsapp);
  v_new text := public.customer_whatsapp_canonical_v1(new.whatsapp);
begin
  if v_new is not distinct from v_old then return new; end if;
  update public.customer_whatsapp_validations set revoked_at = now(), revoked_reason = 'number_changed'
    where organization_id = new.organization_id and customer_id = new.id and revoked_at is null
      and phone_e164 is distinct from v_new;
  if found then
    perform private.wa_validation_event_v1(new.organization_id, auth.uid(), null, new.id, 'invalidated', coalesce(v_old, '0000'));
  end if;
  update public.customer_whatsapp_validation_challenges set status = 'cancelled', code_hmac = null, updated_at = now()
    where organization_id = new.organization_id and customer_id = new.id and status in ('sending', 'active')
      and phone_e164 is distinct from v_new;
  return new;
end $$;
revoke all on function private.wa_validation_customer_phone_changed_v1() from public, anon, authenticated;

drop trigger if exists customers_whatsapp_validation_reset on public.customers;
create trigger customers_whatsapp_validation_reset after update of whatsapp on public.customers
  for each row execute function private.wa_validation_customer_phone_changed_v1();

-- 10) Retenção: códigos vencidos são apagados; desafios 30 dias; eventos 180 dias.
create or replace function private.wa_validation_maintenance_v1()
returns void language plpgsql security definer set search_path to '' as $$
begin
  update public.customer_whatsapp_validation_challenges set status = 'expired', code_hmac = null, updated_at = now()
    where status in ('sending', 'active') and expires_at < now() - interval '1 minute';
  update public.customer_whatsapp_validation_challenges
    set status = 'expired', proof_hash = null, proof_expires_at = null, updated_at = now()
    where status = 'verified' and proof_expires_at < now();
  delete from public.customer_whatsapp_validation_challenges where created_at < now() - interval '30 days';
  delete from public.customer_whatsapp_validation_events where created_at < now() - interval '180 days';
  delete from public.union_whatsapp_system_notifications
    where source = 'union-customer-validation' and created_at < now() - interval '30 days';
end $$;
revoke all on function private.wa_validation_maintenance_v1() from public, anon, authenticated;

do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('customer-whatsapp-validation-maintenance', '7 * * * *', $job$select private.wa_validation_maintenance_v1();$job$);
  else
    raise notice 'pg_cron ausente: a limpeza dos códigos de validação não foi agendada.';
  end if;
end
$cron$;

comment on table public.customer_whatsapp_validations is
  'Clientes que confirmaram o código enviado ao WhatsApp. Distinto da verificação de existência do número.';
