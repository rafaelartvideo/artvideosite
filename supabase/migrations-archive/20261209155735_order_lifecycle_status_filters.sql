-- Reserved selector IDs, never inserted as order_statuses. Preserve existing
-- function signatures, grants, tenant predicates, counts and pagination.
do $migration$
declare fn record; original text; updated text; found_count integer:=0;
  needle constant text := '(coalesce(cardinality(p_status_ids), 0) = 0 or service_order.status_id = any(p_status_ids))';
  replacement constant text := $predicate$(coalesce(cardinality(p_status_ids), 0) = 0
    or service_order.status_id = any(p_status_ids)
    or ('f0000000-0000-4000-8000-000000000001'::uuid = any(p_status_ids) and service_order.return_root_id is not null)
    or ('f0000000-0000-4000-8000-000000000002'::uuid = any(p_status_ids) and service_order.equipment_received_at is null
        and coalesce(cardinality(service_order.equipment_provisional_fields),0)>0
        and service_order.completed_at is null and service_order.cancelled_at is null
        and service_order.return_root_id is null)
    or ('f0000000-0000-4000-8000-000000000003'::uuid = any(p_status_ids) and service_order.is_solved is true
        and service_order.completed_at is null and service_order.cancelled_at is null)
    or ('f0000000-0000-4000-8000-000000000004'::uuid = any(p_status_ids) and service_order.cannot_be_solved is true
        and service_order.completed_at is null and service_order.cancelled_at is null))$predicate$;
begin
  if exists(select 1 from public.order_statuses where id in ('f0000000-0000-4000-8000-000000000001'::uuid,'f0000000-0000-4000-8000-000000000002'::uuid,'f0000000-0000-4000-8000-000000000003'::uuid,'f0000000-0000-4000-8000-000000000004'::uuid)) then
    raise exception 'Reserved order filter ID conflicts with a persisted status';
  end if;
  for fn in select p.oid,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('search_service_order_page_ids_v4','search_service_order_page_ids_v4_base','search_service_order_page_ids_v4_locations','search_service_order_page_ids_v5_locations')
  loop
    original:=pg_get_functiondef(fn.oid);
    if strpos(original,replacement)>0 then
      found_count:=found_count+1; continue;
    end if;
    updated:=replace(original,needle,replacement);
    if updated=original or (length(original)-length(replace(original,needle,'')))/length(needle)<>1 then
      raise exception 'Unexpected order filter definition: %',fn.proname;
    end if;
    execute updated;
    found_count:=found_count+1;
  end loop;
  if found_count<>4 then raise exception 'Expected four order search paths, found %',found_count; end if;
end
$migration$;
notify pgrst,'reload schema';
