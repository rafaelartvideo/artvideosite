-- Executar depois de 20261218192000_public_quote_intake_rate_limits.sql.
-- Só leitura de catálogo; não grava nada.
do $test$
declare
  fn text;
  private_fns text[] := array[
    'public.public_quote_intake_guard_v1(text,text,text,text,text)',
    'public.public_quote_intake_remember_v1(text,text)',
    'public.public_quote_intake_release_v1(text,text)'
  ];
begin
  foreach fn in array private_fns loop
    if has_function_privilege('anon', fn, 'EXECUTE')
       or has_function_privilege('authenticated', fn, 'EXECUTE') then
      raise exception '% não pode ser executável pelo navegador', fn;
    end if;
    if not has_function_privilege('service_role', fn, 'EXECUTE') then
      raise exception '% precisa ser executável pela Edge Function', fn;
    end if;
  end loop;

  if has_function_privilege('anon', 'private.public_quote_hit_v1(text,integer,interval)', 'EXECUTE') then
    raise exception 'contador interno exposto a anon';
  end if;
  if has_table_privilege('anon', 'private.public_quote_rate_limits', 'SELECT')
     or has_table_privilege('authenticated', 'private.public_quote_rate_limits', 'SELECT') then
    raise exception 'tabela de limites exposta';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'private.public_quote_rate_limits'::regclass) then
    raise exception 'tabela de limites sem RLS';
  end if;
  if not exists (select 1 from cron.job where jobname = 'public-quote-rate-limits-cleanup') then
    raise exception 'limpeza agendada ausente';
  end if;
end;
$test$;
