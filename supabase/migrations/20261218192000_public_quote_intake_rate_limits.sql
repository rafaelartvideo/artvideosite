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
--
-- As RPCs atuais continuam executáveis por anon até a fase 2
-- (docs/audits/2026-12-18-public-quote-revoke.candidate.sql), aplicada SÓ depois do deploy do site.
begin;

create table if not exists private.public_quote_rate_limits (
  bucket text primary key check (bucket ~ '^[a-z_]+:[a-f0-9]{64}$'),
  hits integer not null default 0,
  window_started_at timestamptz not null default now(),
  last_protocol text,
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

-- p_action: 'protocol' ou 'submit'. Chaves: 64 hex. p_fingerprint só para 'submit'.
-- Retorno: {"allowed":bool,"reason":text|null,"duplicate_protocol":text|null}
create or replace function public.public_quote_intake_guard_v1(
  p_action text, p_ip_key text, p_contact_key text default null, p_fingerprint text default null
)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $fn$
declare
  v_dup text;
begin
  if p_action not in ('protocol', 'submit') or coalesce(p_ip_key, '') !~ '^[a-f0-9]{64}$'
     or (p_action = 'submit' and (coalesce(p_contact_key, '') !~ '^[a-f0-9]{64}$'
                                  or coalesce(p_fingerprint, '') !~ '^[a-f0-9]{64}$')) then
    return jsonb_build_object('allowed', false, 'reason', 'invalid');
  end if;

  if p_action = 'protocol' then
    if not private.public_quote_hit_v1('protocol_ip_hour:' || p_ip_key, 20, interval '1 hour') then
      return jsonb_build_object('allowed', false, 'reason', 'rate_ip');
    end if;
    return jsonb_build_object('allowed', true);
  end if;

  -- Reenvio idêntico recente: não cria outro orçamento, devolve o protocolo já gerado.
  select last_protocol into v_dup from private.public_quote_rate_limits
   where bucket = 'fingerprint:' || p_fingerprint
     and last_protocol is not null and updated_at > now() - interval '10 minutes';
  if v_dup is not null then
    return jsonb_build_object('allowed', false, 'reason', 'duplicate', 'duplicate_protocol', v_dup);
  end if;

  if not private.public_quote_hit_v1('submit_ip_hour:' || p_ip_key, 10, interval '1 hour')
     or not private.public_quote_hit_v1('submit_ip_day:' || p_ip_key, 30, interval '1 day') then
    return jsonb_build_object('allowed', false, 'reason', 'rate_ip');
  end if;
  if not private.public_quote_hit_v1('submit_contact_hour:' || p_contact_key, 3, interval '1 hour') then
    return jsonb_build_object('allowed', false, 'reason', 'rate_contact');
  end if;
  return jsonb_build_object('allowed', true);
end;
$fn$;
revoke all on function public.public_quote_intake_guard_v1(text, text, text, text) from public, anon, authenticated;
grant execute on function public.public_quote_intake_guard_v1(text, text, text, text) to service_role;

-- Registra o protocolo criado para reconhecer reenvios idênticos.
create or replace function public.public_quote_intake_remember_v1(p_fingerprint text, p_protocol text)
returns void
language sql volatile security definer set search_path = ''
as $fn$
  insert into private.public_quote_rate_limits (bucket, hits, last_protocol)
    select 'fingerprint:' || p_fingerprint, 1, p_protocol
     where p_fingerprint ~ '^[a-f0-9]{64}$' and p_protocol ~ '^ORC-[1-9][0-9]*$'
  on conflict (bucket) do update
    set last_protocol = excluded.last_protocol, updated_at = now();
$fn$;
revoke all on function public.public_quote_intake_remember_v1(text, text) from public, anon, authenticated;
grant execute on function public.public_quote_intake_remember_v1(text, text) to service_role;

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
