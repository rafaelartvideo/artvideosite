-- OS: retornos em andamento têm prioridade na ordenação padrão, antes da paginação.
-- Mantém filtros, permissões, ordenação explícita e prioridade de solução existentes.
-- Reversão: restaurar a expressão original de status_priority nas quatro funções.
do $migration$
declare
  target record;
  definition text;
  patched text;
  updated_count integer := 0;
  old_pattern constant text := $pattern$case lower\(coalesce\(order_status\.name,\s*''\)\)\s+when 'aberta' then 0\s+when 'fechada' then 1\s+when 'cancelada' then 2\s+else 3\s+end as status_priority$pattern$;
  new_expression constant text := $expression$case
        when service_order.return_root_id is not null
          and service_order.completed_at is null
          and service_order.cancelled_at is null then -1
        when lower(coalesce(order_status.name, '')) = 'aberta' then 0
        when lower(coalesce(order_status.name, '')) = 'fechada' then 1
        when lower(coalesce(order_status.name, '')) = 'cancelada' then 2
        else 3
      end as status_priority$expression$;
begin
  for target in
    select p.oid, p.proname
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'search_service_order_page_ids_v4',
        'search_service_order_page_ids_v4_base',
        'search_service_order_page_ids_v4_locations',
        'search_service_order_page_ids_v5_locations'
      )
  loop
    definition := pg_get_functiondef(target.oid);
    if strpos(definition, new_expression) > 0 then
      updated_count := updated_count + 1;
      continue;
    end if;
    if regexp_count(definition, old_pattern) <> 1 then
      raise exception 'Unexpected status priority expression in %', target.proname;
    end if;
    patched := regexp_replace(definition, old_pattern, new_expression);
    execute patched;
    updated_count := updated_count + 1;
  end loop;
  if updated_count <> 4 then
    raise exception 'Expected four order page functions, found %', updated_count;
  end if;
end;
$migration$;
