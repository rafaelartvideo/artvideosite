-- Proteção contra spam e abuso nos formulários públicos de orçamento (fase 1, aditiva).
--
-- A Edge Function public-quote-intake passa a intermediar a reserva de protocolo e o envio dos
-- orçamentos (reparo e serviço). Ela calcula chaves opacas (SHA-256 com segredo do servidor)
-- da origem (IP) e do contato (telefone/WhatsApp); nada é guardado em texto claro.
--
-- Limites (ajustáveis aqui, sem mudar o site):
--   reserva de protocolo .... 20 por hora por origem
--   envio ................... 10 por hora e 30 por dia por origem
--   envio ................... 3 por hora por contato
--   reenvio idêntico ........ 10 minutos: devolve o protocolo já criado (duplo clique, rede lenta)
--   envio idêntico simultâneo  só um segue; o outro recebe "em andamento" (reserva atômica)
--   envio que falha ......... libera a reserva e devolve a cota do contato (o cliente corrige e reenvia)
--
-- As RPCs atuais continuam executáveis por anon até a fase 2
-- (docs/audits/2026-12-18-public-quote-revoke.candidate.sql), aplicada SÓ depois do deploy do site.
begin;

create table if not exists private.public_quote_rate_limits (
  bucket text primary key check (bucket ~ '^[a-z_]+:[a-f0-9]{64}$'),
  hits integer not null default 0,
  window_started_at timestamptz not null default now(),
  last_protocol text,
  claim_state text check (claim_state in ('pending', 'done', 'released')),
  updated_at timestamptz not null default now()
);
alter table private.public_quote_rate_limits enable row level security;
revoke all on private.public_quote_rate_limits from public, anon, authenticated;
grant select, insert, update, delete on private.public_quote_rate_limits to service_role;

-- Incrementa o contador da janela e diz se ainda está dentro do limite.
create or replace function private.public_quote_hit_v1(p_bucket text, p_limit integer, p_window interval)
returns boolean
language plpgsql volatile security definer set search_path = ''
as $fn$
declare
  v_hits integer;
begin
  insert into private.public_quote_rate_limits as r (bucket, hits, window_started_at)
    values (p_bucket, 1, now())
  on conflict (bucket) do update
    set hits = case when r.window_started_at < now() - p_window then 1 else r.hits + 1 end,
        window_started_at = case when r.window_started_at < now() - p_window then now() else r.window_started_at end,
        updated_at = now()
  returning hits into v_hits;
  return v_hits <= p_limit;
end;
$fn$;
revoke all on function private.public_quote_hit_v1(text, integer, interval) from public, anon, authenticated;

-- p_action: 'protocol' ou 'submit'. Chaves: 64 hex. p_contact_key, p_fingerprint e p_protocol só para 'submit'.
-- Retorno: {"allowed":bool,"reason":text|null,"duplicate_protocol":text|null}
-- reason: invalid, rate_ip, rate_contact, duplicate (já criado), in_progress (envio idêntico em curso).
create or replace function public.public_quote_intake_guard_v1(
  p_action text, p_ip_key text, p_contact_key text default null, p_fingerprint text default null,
  p_protocol text default null
)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $fn$
declare
  v_bucket text := 'fingerprint:' || coalesce(p_fingerprint, '');
  v_dup text;
  v_state text;
  v_claimed boolean;
begin
  if p_action not in ('protocol', 'submit') or coalesce(p_ip_key, '') !~ '^[a-f0-9]{64}$'
     or (p_action = 'submit' and (coalesce(p_contact_key, '') !~ '^[a-f0-9]{64}$'
                                  or coalesce(p_fingerprint, '') !~ '^[a-f0-9]{64}$'
                                  or coalesce(p_protocol, '') !~ '^ORC-[1-9][0-9]*$')) then
    return jsonb_build_object('allowed', false, 'reason', 'invalid');
  end if;

  if p_action = 'protocol' then
    if not private.public_quote_hit_v1('protocol_ip_hour:' || p_ip_key, 20, interval '1 hour') then
      return jsonb_build_object('allowed', false, 'reason', 'rate_ip');
    end if;
    return jsonb_build_object('allowed', true);
  end if;

  -- Reenvio idêntico: concluído há menos de 10 min devolve o protocolo já gerado;
  -- em andamento há menos de 2 min pede para aguardar. Nenhum dos dois gasta cota.
  select claim_state, last_protocol into v_state, v_dup from private.public_quote_rate_limits
   where bucket = v_bucket
     and ((claim_state = 'done' and updated_at > now() - interval '10 minutes')
       or (claim_state = 'pending' and updated_at > now() - interval '2 minutes'));
  if v_state = 'done' then
    return jsonb_build_object('allowed', false, 'reason', 'duplicate', 'duplicate_protocol', v_dup);
  elsif v_state = 'pending' then
    return jsonb_build_object('allowed', false, 'reason', 'in_progress');
  end if;

  if not private.public_quote_hit_v1('submit_ip_hour:' || p_ip_key, 10, interval '1 hour')
     or not private.public_quote_hit_v1('submit_ip_day:' || p_ip_key, 30, interval '1 day') then
    return jsonb_build_object('allowed', false, 'reason', 'rate_ip');
  end if;
  if not private.public_quote_hit_v1('submit_contact_hour:' || p_contact_key, 3, interval '1 hour') then
    return jsonb_build_object('allowed', false, 'reason', 'rate_contact');
  end if;

  -- Reserva atômica: de dois envios idênticos simultâneos, só um segue. O índice único
  -- de bucket serializa as duas inserções; a segunda vê a reserva da primeira e não a substitui.
  insert into private.public_quote_rate_limits as r (bucket, hits, last_protocol, claim_state)
    values (v_bucket, 1, p_protocol, 'pending')
  on conflict (bucket) do update
    set hits = 1, window_started_at = now(), last_protocol = excluded.last_protocol,
        claim_state = 'pending', updated_at = now()
    where r.claim_state is null or r.claim_state = 'released'
       or (r.claim_state = 'done' and r.updated_at <= now() - interval '10 minutes')
       or (r.claim_state = 'pending' and r.updated_at <= now() - interval '2 minutes')
  returning true into v_claimed;
  if v_claimed is null then
    select claim_state, last_protocol into v_state, v_dup from private.public_quote_rate_limits where bucket = v_bucket;
    if v_state = 'done' then
      return jsonb_build_object('allowed', false, 'reason', 'duplicate', 'duplicate_protocol', v_dup);
    end if;
    return jsonb_build_object('allowed', false, 'reason', 'in_progress');
  end if;
  return jsonb_build_object('allowed', true);
end;
$fn$;
revoke all on function public.public_quote_intake_guard_v1(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.public_quote_intake_guard_v1(text, text, text, text, text) to service_role;

-- Envio criado: conclui a reserva com o protocolo, para reconhecer reenvios idênticos.
create or replace function public.public_quote_intake_remember_v1(p_fingerprint text, p_protocol text)
returns void
language sql volatile security definer set search_path = ''
as $fn$
  insert into private.public_quote_rate_limits (bucket, hits, last_protocol, claim_state)
    select 'fingerprint:' || p_fingerprint, 1, p_protocol, 'done'
     where p_fingerprint ~ '^[a-f0-9]{64}$' and p_protocol ~ '^ORC-[1-9][0-9]*$'
  on conflict (bucket) do update
    set last_protocol = excluded.last_protocol, claim_state = 'done', updated_at = now();
$fn$;
revoke all on function public.public_quote_intake_remember_v1(text, text) from public, anon, authenticated;
grant execute on function public.public_quote_intake_remember_v1(text, text) to service_role;

-- Envio recusado ou com erro: libera a reserva e devolve a cota do contato, para o cliente
-- corrigir os dados e reenviar sem ficar bloqueado. Só age sobre uma reserva ainda pendente,
-- então uma mesma falha não devolve a cota duas vezes.
create or replace function public.public_quote_intake_release_v1(p_fingerprint text, p_contact_key text)
returns void
language plpgsql volatile security definer set search_path = ''
as $fn$
begin
  if coalesce(p_fingerprint, '') !~ '^[a-f0-9]{64}$' or coalesce(p_contact_key, '') !~ '^[a-f0-9]{64}$' then
    return;
  end if;
  update private.public_quote_rate_limits set claim_state = 'released', updated_at = now()
   where bucket = 'fingerprint:' || p_fingerprint and claim_state = 'pending';
  if found then
    update private.public_quote_rate_limits set hits = greatest(hits - 1, 0), updated_at = now()
     where bucket = 'submit_contact_hour:' || p_contact_key;
  end if;
end;
$fn$;
revoke all on function public.public_quote_intake_release_v1(text, text) from public, anon, authenticated;
grant execute on function public.public_quote_intake_release_v1(text, text) to service_role;

create or replace function private.public_quote_rate_limits_cleanup_v1()
returns void
language sql security definer set search_path = ''
as $fn$
  delete from private.public_quote_rate_limits where updated_at < now() - interval '2 days';
$fn$;
revoke all on function private.public_quote_rate_limits_cleanup_v1() from public, anon, authenticated;

select cron.schedule(
  'public-quote-rate-limits-cleanup',
  '35 3 * * *',
  $job$select private.public_quote_rate_limits_cleanup_v1();$job$
);

commit;
