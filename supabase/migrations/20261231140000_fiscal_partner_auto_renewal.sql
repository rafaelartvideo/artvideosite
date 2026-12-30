-- Renovação automática das autorizações de aplicação parceira (Fiscontrole).
-- Reaproveita private.fiscal_partner_credentials, o Vault, o worker de captura e o pg_cron.
-- Não destrutiva: nenhuma credencial válida é apagada. A chave nova fica como candidata
-- (activated_at nulo) até ser validada; só então substitui a anterior.
-- Para desligar sem reverter o banco: select cron.unschedule('fiscal-partner-renewal'); e o segredo
-- FISCAL_PARTNER_RENEWAL_ENABLED=false na função fiscal-capture-worker.

alter table private.fiscal_partner_credentials
  add column activated_at timestamptz,
  add column expires_at timestamptz,
  add column lease_until timestamptz,
  add column remote_revoked_at timestamptz,
  add column checked_at timestamptz,
  add column next_attempt_at timestamptz,
  add column attempts integer not null default 0,
  add column last_error text,
  -- Chave criada no provedor cujo token não foi guardado e cuja revogação falta confirmar.
  add column orphan_grant_id uuid;

update private.fiscal_partner_credentials set activated_at = created_at where grant_id is not null;
-- Registros já aposentados só o foram por estarem encerrados no provedor.
update private.fiscal_partner_credentials set remote_revoked_at = retired_at where retired_at is not null;

alter table private.fiscal_partner_credentials
  drop constraint fiscal_partner_credentials_retirement_reason_check;
alter table private.fiscal_partner_credentials
  add constraint fiscal_partner_credentials_retirement_reason_check
  check (retirement_reason = any (array['expired','revoked','inactive','replaced','abandoned']));

-- Revisões antigas da sessão principal deixavam mais de um registro vigente: fica o mais recente
-- que tenha credencial (um registro incompleto nunca vence um utilizável).
update private.fiscal_partner_credentials c
   set retired_at = now(), retired_by = c.actor_id, retirement_reason = 'abandoned',
       remote_revoked_at = case when c.grant_id is null then now() end
 where c.retired_at is null
   and exists (select 1 from private.fiscal_partner_credentials n
                where n.binding_id = c.binding_id and n.environment = c.environment and n.retired_at is null
                  and (n.grant_id is not null, n.created_at, n.id) > (c.grant_id is not null, c.created_at, c.id));

drop index private.fiscal_partner_current_slot;
-- Um vigente e, no máximo, uma candidata por empresa (CNPJ) e ambiente: é também a trava de concorrência.
create unique index fiscal_partner_active_slot on private.fiscal_partner_credentials (binding_id, environment)
  where retired_at is null and activated_at is not null;
create unique index fiscal_partner_pending_slot on private.fiscal_partner_credentials (binding_id, environment)
  where retired_at is null and activated_at is null;

create function private.fiscal_platform_operator(p_actor uuid)
 returns boolean language sql stable security definer set search_path to '' as $function$
 select exists (select 1 from public.organization_members m
   join public.organizations o on o.id = m.organization_id
   join public.profiles p on p.id = m.user_id
  where m.user_id = p_actor and m.status = 'active' and o.status = 'active' and p.is_active
    and o.settings->>'is_platform_operator' = 'true')
$function$;

-- Operador ativo, ou a continuação de uma autorização que essa pessoa já concedeu a este vínculo e
-- ambiente: a renovação não para se quem autorizou deixar de ser operador.
create function private.fiscal_partner_actor_allowed(p_actor uuid, p_binding uuid, p_environment integer)
 returns boolean language sql stable security definer set search_path to '' as $function$
 select private.fiscal_platform_operator(p_actor) or exists (select 1 from private.fiscal_partner_credentials c
   where c.binding_id = p_binding and c.environment = p_environment and c.actor_id = p_actor and c.activated_at is not null)
$function$;

drop function public.fiscal_partner_reserve(uuid, integer, bigint, uuid);
drop function private.fiscal_partner_reserve(uuid, integer, bigint, uuid);

-- Devolve o slot reservado (novo, ou uma candidata a retomar). Nulo = outra execução em andamento
-- ou o registro vigente mudou desde que o chamador o leu.
create function private.fiscal_partner_reserve(p_binding uuid, p_environment integer, p_revision bigint, p_actor uuid, p_expected uuid default null)
 returns uuid language plpgsql security definer set search_path to '' as $function$
declare slot uuid; active_id uuid; pending private.fiscal_partner_credentials%rowtype;
begin
 if not private.fiscal_partner_actor_allowed(p_actor, p_binding, p_environment) then raise exception 'actor unavailable'; end if;
 perform 1 from public.fiscal_organization_bindings b join public.fiscal_provider_accounts a on a.id = b.account_id
  where b.id = p_binding and b.is_enabled and a.is_active and a.session_revision = p_revision for update of b;
 if not found then raise exception 'binding unavailable'; end if;
 select c.id into active_id from private.fiscal_partner_credentials c
  where c.binding_id = p_binding and c.environment = p_environment and c.retired_at is null and c.activated_at is not null;
 if active_id is distinct from p_expected then return null; end if;
 select * into pending from private.fiscal_partner_credentials c
  where c.binding_id = p_binding and c.environment = p_environment and c.retired_at is null and c.activated_at is null for update;
 if found then
  if pending.lease_until is not null and pending.lease_until > now() then return null; end if;
  if pending.grant_id is not null then
   update private.fiscal_partner_credentials set lease_until = now() + interval '5 minutes', actor_id = p_actor where id = pending.id;
   return pending.id;
  end if;
  -- Registro pendente sem credencial: a tentativa anterior não terminou e não pode bloquear a próxima.
  update private.fiscal_partner_credentials
     set retired_at = now(), retired_by = p_actor, retirement_reason = 'abandoned', remote_revoked_at = now(), lease_until = null
   where id = pending.id;
 end if;
 insert into private.fiscal_partner_credentials(binding_id, environment, session_revision, actor_id, lease_until)
 values (p_binding, p_environment, p_revision, p_actor, now() + interval '5 minutes') returning id into slot;
 return slot;
end $function$;

-- Token da candidata, apenas para o servidor validá-la antes da troca.
create function private.fiscal_partner_candidate(p_slot uuid)
 returns jsonb language sql stable security definer set search_path to '' as $function$
 select jsonb_build_object('grantId', c.grant_id, 'token', s.decrypted_secret)
   from private.fiscal_partner_credentials c
   join vault.decrypted_secrets s on s.id = c.secret_id and s.name = 'fiscal-partner-' || c.id::text
  where c.id = p_slot and c.retired_at is null and c.activated_at is null
$function$;

-- Troca atômica: a candidata validada passa a valer e a anterior é aposentada.
create function private.fiscal_partner_activate(p_slot uuid, p_actor uuid, p_expires timestamptz, p_replaces uuid)
 returns boolean language plpgsql security definer set search_path to '' as $function$
declare r private.fiscal_partner_credentials%rowtype; old private.fiscal_partner_credentials%rowtype; current_id uuid;
begin
 select * into r from private.fiscal_partner_credentials
  where id = p_slot and retired_at is null and activated_at is null and grant_id is not null for update;
 if not found or not private.fiscal_partner_actor_allowed(p_actor, r.binding_id, r.environment) then return false; end if;
 select c.id into current_id from private.fiscal_partner_credentials c
  where c.binding_id = r.binding_id and c.environment = r.environment and c.retired_at is null and c.activated_at is not null for update;
 -- A vigente mudou ou foi revogada depois da reserva: a troca não vale mais.
 if current_id is distinct from p_replaces then return false; end if;
 if not exists (select 1 from public.fiscal_organization_bindings b join public.fiscal_provider_accounts a on a.id = b.account_id
                 where b.id = r.binding_id and b.is_enabled and a.is_active) then return false; end if;
 for old in select * from private.fiscal_partner_credentials c
             where c.binding_id = r.binding_id and c.environment = r.environment and c.retired_at is null and c.activated_at is not null for update loop
  update private.fiscal_partner_credentials
     set retired_at = now(), retired_by = p_actor, retirement_reason = 'replaced', next_attempt_at = null, lease_until = null
   where id = old.id;
  delete from vault.secrets where id = old.secret_id and name = 'fiscal-partner-' || old.id::text;
 end loop;
 update private.fiscal_partner_credentials
    set activated_at = now(), expires_at = p_expires, checked_at = now(), lease_until = null,
        attempts = 0, next_attempt_at = null, last_error = null
  where id = r.id;
 return true;
end $function$;

create function private.fiscal_partner_abandon(p_slot uuid, p_actor uuid, p_revoked boolean, p_orphan uuid default null)
 returns boolean language plpgsql security definer set search_path to '' as $function$
declare r private.fiscal_partner_credentials%rowtype;
begin
 select * into r from private.fiscal_partner_credentials
  where id = p_slot and retired_at is null and activated_at is null for update;
 if not found or not private.fiscal_partner_actor_allowed(p_actor, r.binding_id, r.environment) then return false; end if;
 update private.fiscal_partner_credentials
    set retired_at = now(), retired_by = p_actor, retirement_reason = 'abandoned', lease_until = null, next_attempt_at = null,
        remote_revoked_at = case when p_revoked or (r.grant_id is null and p_orphan is null) then now() end,
        orphan_grant_id = case when r.grant_id is null and not p_revoked then p_orphan end
  where id = r.id;
 delete from vault.secrets where id = r.secret_id and name = 'fiscal-partner-' || r.id::text;
 return true;
end $function$;

-- Resultado de uma verificação ou tentativa. Nunca recebe credencial.
create function private.fiscal_partner_note(p_slot uuid, p_expires timestamptz, p_error text, p_next timestamptz, p_attempts integer, p_release boolean)
 returns void language sql security definer set search_path to '' as $function$
 update private.fiscal_partner_credentials
    set checked_at = now(), expires_at = coalesce(p_expires, expires_at), last_error = left(p_error, 80),
        next_attempt_at = p_next, attempts = coalesce(p_attempts, attempts),
        lease_until = case when p_release then null else lease_until end
  where id = p_slot
$function$;

create function private.fiscal_partner_remote_revoked(p_grant uuid)
 returns void language sql security definer set search_path to '' as $function$
 update private.fiscal_partner_credentials set remote_revoked_at = now(), next_attempt_at = null
  where (grant_id = p_grant or orphan_grant_id = p_grant) and retired_at is not null
$function$;

-- Metadados para a tela e para o worker: sem token e sem referência ao cofre.
create function private.fiscal_partner_state(p_binding uuid)
 returns jsonb language sql stable security definer set search_path to '' as $function$
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at), '[]'::jsonb) from (
  select c.id, c.environment, coalesce(c.grant_id, c.orphan_grant_id) as grant_id, c.actor_id, c.created_at, c.activated_at, c.expires_at, c.lease_until,
         c.checked_at, c.next_attempt_at, c.attempts, c.last_error, c.retired_at, c.retirement_reason, c.remote_revoked_at
    from private.fiscal_partner_credentials c
   where c.binding_id = p_binding
     and (c.retired_at is null or c.retired_at > now() - interval '90 days')
   order by c.created_at desc limit 50) x
$function$;

-- A chave parceira pertence à empresa e ao ambiente no provedor, não à sessão principal:
-- renovar a sessão deixa de torná-la órfã. A conta continua precisando estar ativa e revalidada.
create or replace function private.fiscal_partner_read(p_binding uuid, p_environment integer, p_revision bigint)
 returns text language sql stable security definer set search_path to '' as $function$
 select s.decrypted_secret from private.fiscal_partner_credentials c
 join public.fiscal_organization_bindings b on b.id = c.binding_id and b.is_enabled
 join public.fiscal_provider_accounts a on a.id = b.account_id and a.is_active and a.session_revision = p_revision
 join vault.decrypted_secrets s on s.id = c.secret_id and s.name = 'fiscal-partner-' || c.id::text
 where c.binding_id = p_binding and c.environment = p_environment and c.retired_at is null and c.activated_at is not null
$function$;

create or replace function private.fiscal_partner_current_grant(p_binding uuid, p_environment integer, p_revision bigint)
 returns uuid language sql stable security definer set search_path to '' as $function$
 select c.grant_id from private.fiscal_partner_credentials c
 join public.fiscal_organization_bindings b on b.id = c.binding_id and b.is_enabled
 join public.fiscal_provider_accounts a on a.id = b.account_id and a.is_active and a.session_revision = p_revision
 where c.binding_id = p_binding and c.environment = p_environment and c.retired_at is null and c.activated_at is not null
$function$;

-- Não grava credencial em reserva já encerrada.
create or replace function private.fiscal_partner_complete(p_slot uuid, p_grant uuid, p_token text)
 returns boolean language plpgsql security definer set search_path to '' as $function$
declare r private.fiscal_partner_credentials%rowtype; sid uuid;
begin
 if p_grant is null or p_token is null or length(p_token) not between 1 and 8192 or p_token ~ '[[:space:]]' then raise exception 'invalid grant'; end if;
 select * into r from private.fiscal_partner_credentials where id = p_slot and grant_id is null and retired_at is null for update;
 if not found then return false; end if;
 sid := vault.create_secret(p_token, 'fiscal-partner-' || r.id::text, 'Fiscontrole partner credential');
 update private.fiscal_partner_credentials set grant_id = p_grant, secret_id = sid where id = r.id;
 return true;
end $function$;

create or replace function private.fiscal_partner_retire(p_binding uuid, p_environment integer, p_revision bigint, p_grant uuid, p_actor uuid, p_reason text)
 returns boolean language plpgsql security definer set search_path to '' as $function$
declare r private.fiscal_partner_credentials%rowtype;
begin
 if p_reason is null or p_reason not in ('expired','revoked','inactive') or p_grant is null then return false; end if;
 if not private.fiscal_partner_actor_allowed(p_actor, p_binding, p_environment) then return false; end if;
 if not exists (select 1 from public.fiscal_organization_bindings b join public.fiscal_provider_accounts a on a.id = b.account_id
                 where b.id = p_binding and b.is_enabled and a.is_active and a.session_revision = p_revision) then return false; end if;
 select * into r from private.fiscal_partner_credentials
  where binding_id = p_binding and environment = p_environment and grant_id = p_grant and retired_at is null and activated_at is not null for update;
 if not found then return false; end if;
 update private.fiscal_partner_credentials
    set retired_at = now(), retired_by = p_actor, retirement_reason = p_reason, remote_revoked_at = now(), next_attempt_at = null
  where id = r.id;
 -- Erase the retired secret; retain only its former reference and grant history.
 delete from vault.secrets where id = r.secret_id and name = 'fiscal-partner-' || r.id::text;
 -- Revogação explícita: a candidata pendente não pode reativar a autorização. A rotina a revoga.
 if p_reason <> 'expired' then
  for r in select * from private.fiscal_partner_credentials c
            where c.binding_id = p_binding and c.environment = p_environment and c.retired_at is null and c.activated_at is null for update loop
   update private.fiscal_partner_credentials
      set retired_at = now(), retired_by = p_actor, retirement_reason = 'abandoned', lease_until = null, next_attempt_at = null,
          remote_revoked_at = case when r.grant_id is null then now() end
    where id = r.id;
   delete from vault.secrets where id = r.secret_id and name = 'fiscal-partner-' || r.id::text;
  end loop;
 end if;
 return true;
end $function$;

create function public.fiscal_partner_reserve(p_binding uuid, p_environment integer, p_revision bigint, p_actor uuid, p_expected uuid default null)
 returns uuid language sql set search_path to '' as $function$ select private.fiscal_partner_reserve(p_binding,p_environment,p_revision,p_actor,p_expected) $function$;
create function public.fiscal_partner_candidate(p_slot uuid)
 returns jsonb language sql stable set search_path to '' as $function$ select private.fiscal_partner_candidate(p_slot) $function$;
create function public.fiscal_partner_activate(p_slot uuid, p_actor uuid, p_expires timestamptz, p_replaces uuid)
 returns boolean language sql set search_path to '' as $function$ select private.fiscal_partner_activate(p_slot,p_actor,p_expires,p_replaces) $function$;
create function public.fiscal_partner_abandon(p_slot uuid, p_actor uuid, p_revoked boolean, p_orphan uuid default null)
 returns boolean language sql set search_path to '' as $function$ select private.fiscal_partner_abandon(p_slot,p_actor,p_revoked,p_orphan) $function$;
create function public.fiscal_partner_note(p_slot uuid, p_expires timestamptz, p_error text, p_next timestamptz, p_attempts integer, p_release boolean)
 returns void language sql set search_path to '' as $function$ select private.fiscal_partner_note(p_slot,p_expires,p_error,p_next,p_attempts,p_release) $function$;
create function public.fiscal_partner_remote_revoked(p_grant uuid)
 returns void language sql set search_path to '' as $function$ select private.fiscal_partner_remote_revoked(p_grant) $function$;
create function public.fiscal_partner_state(p_binding uuid)
 returns jsonb language sql stable set search_path to '' as $function$ select private.fiscal_partner_state(p_binding) $function$;

revoke all on function private.fiscal_platform_operator(uuid) from public, anon, authenticated, service_role;
revoke all on function private.fiscal_partner_actor_allowed(uuid, uuid, integer) from public, anon, authenticated, service_role;
do $grants$
declare f record;
begin
 for f in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public','private') and p.proname in ('fiscal_partner_reserve','fiscal_partner_candidate',
     'fiscal_partner_activate','fiscal_partner_abandon','fiscal_partner_note','fiscal_partner_remote_revoked','fiscal_partner_state') loop
  execute format('revoke all on function %s from public, anon, authenticated, service_role', f.signature);
  execute format('grant execute on function %s to service_role', f.signature);
 end loop;
end $grants$;

-- Verificação diária (a rotina roda de hora em hora só para atender às novas tentativas).
create function private.dispatch_fiscal_partner_renewal()
 returns void language plpgsql security definer set search_path to '' as $function$
declare target record; token_value text; worker_url text;
begin
 if not exists (select 1 from pg_extension where extname = 'pg_net') then return; end if;
 select token into token_value from private.fiscal_capture_worker_credentials where singleton;
 -- Mesmo endereço do worker de captura já agendado.
 select substring(p.prosrc from 'https://[a-z0-9]+\.supabase\.co/functions/v1/fiscal-capture-worker') into worker_url
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'private' and p.proname = 'dispatch_fiscal_capture_worker';
 if token_value is null or worker_url is null then return; end if;
 for target in
  select c.binding_id from private.fiscal_partner_credentials c
   join public.fiscal_organization_bindings b on b.id = c.binding_id and b.is_enabled
   join public.organizations o on o.id = b.organization_id and o.status = 'active'
   join public.organization_modules m on m.organization_id = o.id and m.module_key = 'fiscal' and m.is_enabled
  where (c.retired_at is null and c.activated_at is not null
          and (c.next_attempt_at <= now() or (c.next_attempt_at is null and (c.checked_at is null or c.checked_at < now() - interval '23 hours'))))
     or (c.retired_at is null and c.activated_at is null and c.grant_id is not null
          and (c.lease_until is null or c.lease_until < now()) and (c.next_attempt_at is null or c.next_attempt_at <= now()))
     or (c.retired_at > now() - interval '90 days' and c.remote_revoked_at is null and coalesce(c.grant_id, c.orphan_grant_id) is not null
          and (c.next_attempt_at is null or c.next_attempt_at <= now()))
  group by c.binding_id order by min(c.checked_at) nulls first
  limit 20
 loop
  perform net.http_post(url := worker_url,
   headers := jsonb_build_object('Content-Type','application/json','x-fiscal-worker-key', token_value),
   body := jsonb_build_object('bindingId', target.binding_id, 'type', 'partner_renewal'),
   timeout_milliseconds := 60000);
 end loop;
end $function$;
revoke all on function private.dispatch_fiscal_partner_renewal() from public, anon, authenticated, service_role;

select cron.schedule('fiscal-partner-renewal', '17 * * * *', 'select private.dispatch_fiscal_partner_renewal();');
