-- Delete only a queue whose removal from Asterisk has already been confirmed.
-- The history of calls is independent from the queue configuration.
CREATE OR REPLACE FUNCTION private.pbx_delete_queue(p_organization_id uuid, p_queue_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE q public.pbx_queues%rowtype;
BEGIN
  IF (select auth.uid()) IS NULL OR NOT private.pbx_has_permission(p_organization_id,'pbx.manage') THEN
    RAISE EXCEPTION 'Sem permissão para excluir filas.' USING ERRCODE='42501';
  END IF;
  SELECT * INTO q FROM public.pbx_queues
    WHERE id=p_queue_id AND organization_id=p_organization_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Fila não encontrada nesta empresa.' USING ERRCODE='42501'; END IF;
  IF q.enabled OR q.provisioning_status <> 'applied' THEN
    RAISE EXCEPTION 'Desative a fila e aguarde a sincronização antes de excluir.' USING ERRCODE='23514';
  END IF;
  -- Same locks as the existing routing/flow and universal configuration writers.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pbx-routing:'||p_organization_id::text,0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_organization_id::text,786251));
  IF EXISTS (SELECT 1 FROM public.pbx_call_flows f WHERE f.organization_id=p_organization_id
       AND private.pbx_flow_uses_target(f.config,'queue',p_queue_id))
    OR EXISTS (SELECT 1 FROM public.pbx_queue_reception r WHERE r.organization_id=p_organization_id
       AND r.queue_id<>p_queue_id AND r.timeout_action='queue' AND r.timeout_target_id=p_queue_id)
    OR EXISTS (SELECT 1 FROM public.pbx_inbound_route_plans r WHERE r.organization_id=p_organization_id AND r.queue_id=p_queue_id)
    OR EXISTS (SELECT 1 FROM private.pbx_universal_configs c WHERE c.organization_id=p_organization_id
      AND (EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(c.document->'dids') d
           WHERE d->>'destination_kind'='queue' AND d->>'destination_id'=p_queue_id::text)
        OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(coalesce(c.applied_document->'dids','[]'::jsonb)) d
           WHERE d->>'destination_kind'='queue' AND d->>'destination_id'=p_queue_id::text))) THEN
    RAISE EXCEPTION 'Fila vinculada a um fluxo, recepção ou rota. Remova os vínculos antes de excluir.' USING ERRCODE='23514';
  END IF;
  DELETE FROM public.pbx_queues WHERE id=p_queue_id AND organization_id=p_organization_id;
END;
$$;
CREATE OR REPLACE FUNCTION public.pbx_delete_queue(p_organization_id uuid, p_queue_id uuid)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path TO ''
AS $$ SELECT private.pbx_delete_queue(p_organization_id,p_queue_id); $$;
REVOKE ALL ON FUNCTION private.pbx_delete_queue(uuid,uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.pbx_delete_queue(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.pbx_delete_queue(uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pbx_delete_queue(uuid,uuid) TO authenticated;
