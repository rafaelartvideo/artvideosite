-- Estações de trabalho: a sessão passa a registrar o mecanismo pedido e o motivo de uma reserva, e o relatório devolve o mecanismo
-- configurado, para o computador aplicar a troca durante a transmissão.
-- Migration não destrutiva: só redefine workstation_live_report_v1. Agentes anteriores não enviam as chaves novas e ignoram a resposta.
-- Reversão: restaurar a função como ficou em 20261231100000.
begin;

do $migration$
declare definition text; amended text; anchor text;
begin
  select pg_get_functiondef('public.workstation_live_report_v1(uuid,jsonb)'::regprocedure) into definition;
  if position('capture_note' in definition) > 0 then return; end if;

  anchor := '''capture'', case when p_stats->>''capture'' in (''wgc'',''dxgi'',''gdi'') then p_stats->>''capture'' end,';
  amended := replace(definition, anchor, anchor || '
      ''capture_requested'', case when p_stats->>''capture_requested'' in (''auto'',''wgc'',''dxgi'',''gdi'') then p_stats->>''capture_requested'' end,
      ''capture_note'', nullif(left(regexp_replace(p_stats->>''capture_note'', ''[[:cntrl:]]'', '' '', ''g''), 160), ''''),');
  if amended = definition then raise exception 'workstation_live_report_v1 mudou (métricas); revisar a migration'; end if;

  -- O motivo some quando o computador volta a informar sem ele (a união de jsonb não apagaria o anterior).
  definition := amended;
  amended := replace(definition, 'set connection = connection || clean || ',
    'set connection = (case when clean ? ''capture_requested'' then connection - ''capture_note'' else connection end) || clean || ');
  if amended = definition then raise exception 'workstation_live_report_v1 mudou (gravação); revisar a migration'; end if;

  definition := amended;
  amended := replace(definition,
    'return jsonb_build_object(''status'', s.status, ''mode'', s.mode, ''consent'', s.consent, ''grants'', s.grants);',
    'return jsonb_build_object(''status'', s.status, ''mode'', s.mode, ''consent'', s.consent, ''grants'', s.grants,
    ''capture'', private.ws_screen_policy_v1(s.organization_id)->>''live_capture_backend'');');
  if amended = definition then raise exception 'workstation_live_report_v1 mudou (retorno); revisar a migration'; end if;
  execute amended;
end
$migration$;

commit;
