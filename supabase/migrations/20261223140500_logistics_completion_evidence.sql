CREATE OR REPLACE FUNCTION private.order_logistics_completion_error(p_org uuid, p_order uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare j public.logistics_jobs;
begin
 if exists(select 1 from public.logistics_jobs where organization_id=p_org and order_id=p_order and status not in ('received','delivered','cancelled')) then
  return 'Confirme o recebimento ou a entrega na logística antes de concluir a OS.';
 end if;
 select * into j from public.logistics_jobs where organization_id=p_org and order_id=p_order and kind='delivery'
 order by (status='delivered') desc,created_at desc,id desc limit 1;
 if found then
  if j.status='cancelled' and exists(select 1 from private.order_logistics_counter_receipts c where c.job_id=j.id and c.organization_id=p_org and c.service_order_id=p_order) then return null;end if;
  if j.status<>'delivered' then return 'A última entrega foi cancelada. Reagende ou confirme a retirada na assistência.';end if;
  -- Delivery evidence is enforced at confirmation; historical completed deliveries remain valid.
 end if;
 return null;
end $function$
;

CREATE OR REPLACE FUNCTION public.get_order_completion_evidence_config_v1(p_organization_id uuid, p_service_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_type uuid;
  v_payment_enabled boolean;
  v_delivery_enabled boolean;
  v_payment_required boolean;
  v_delivery_required boolean;
  v_payment_type_id uuid;
  v_delivery_type_id uuid;
  v_payment_attached boolean;
  v_delivery_attached boolean;
  v_logistics boolean;
BEGIN
  IF (SELECT auth.uid()) IS NULL
    OR NOT private.can_access_shared_organization_resource(p_organization_id,'orders','read')
    OR NOT private.has_effective_organization_permission(p_organization_id,'orders.complete')
  THEN
    RAISE EXCEPTION 'Sem permissão para consultar a conclusão desta empresa.'
      USING errcode='42501';
  END IF;

  SELECT o.service_type_id INTO v_type
  FROM public.service_orders o
  WHERE o.id=p_service_order_id AND o.organization_id=p_organization_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'OS não encontrada na empresa selecionada.' USING errcode='22023';
  END IF;

  SELECT COALESCE(st.enable_payment_proof_on_completion,true),
         COALESCE(st.enable_delivery_evidence_on_completion,false)
  INTO v_payment_enabled,v_delivery_enabled
  FROM public.service_types st
  WHERE st.id=v_type AND st.organization_id=p_organization_id;
  v_payment_enabled := COALESCE(v_payment_enabled,true);
  v_delivery_enabled := COALESCE(v_delivery_enabled,false);

  SELECT COALESCE(s.require_payment_proof_on_completion,false),
         COALESCE(s.require_delivery_evidence_on_completion,false)
  INTO v_payment_required,v_delivery_required
  FROM public.organization_company_settings s
  WHERE s.organization_id=p_organization_id;

  IF v_payment_enabled THEN
    SELECT typ.id INTO v_payment_type_id
    FROM public.attachment_types typ
    WHERE typ.organization_id=p_organization_id AND typ.is_active
      AND lower(btrim(typ.name))='comprovante de pagamento'
    ORDER BY typ.created_at,typ.id LIMIT 1;
  END IF;

  SELECT EXISTS(select 1 from public.logistics_jobs j where j.organization_id=p_organization_id and j.order_id=p_service_order_id and j.kind='delivery' and j.status<>'cancelled') INTO v_logistics;
  IF v_logistics THEN v_delivery_enabled:=true; v_delivery_required:=false; END IF;
  IF v_delivery_enabled THEN
    SELECT typ.id INTO v_delivery_type_id
    FROM public.attachment_types typ
    WHERE typ.organization_id=p_organization_id AND typ.is_active
      AND lower(btrim(typ.name)) IN ('evidência de entrega','evidencia de entrega')
    ORDER BY CASE WHEN lower(btrim(typ.name))='evidência de entrega' THEN 0 ELSE 1 END,
             typ.created_at,typ.id LIMIT 1;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.service_order_situation_media link
    JOIN public.attachment_types typ
      ON typ.id=link.attachment_type_id AND typ.organization_id=p_organization_id
    WHERE link.organization_id=p_organization_id
      AND link.service_order_id=p_service_order_id
      AND link.situation_id IS NULL
      AND lower(btrim(typ.name))='comprovante de pagamento'
  ) INTO v_payment_attached;

  SELECT EXISTS (
    SELECT 1
    FROM public.service_order_situation_media link
    JOIN public.attachment_types typ
      ON typ.id=link.attachment_type_id AND typ.organization_id=p_organization_id
    WHERE link.organization_id=p_organization_id
      AND link.service_order_id=p_service_order_id
      AND link.situation_id IS NULL
      AND lower(btrim(typ.name)) IN ('evidência de entrega','evidencia de entrega')
  ) INTO v_delivery_attached;

  RETURN jsonb_build_object(
    'delivery_from_logistics',v_logistics,
    'logistics_block_reason',private.order_logistics_completion_error(p_organization_id,p_service_order_id),
    'payment_enabled',v_payment_enabled,
    'payment_required',v_payment_enabled AND COALESCE(v_payment_required,false),
    'payment_attachment_type_id',v_payment_type_id,
    'payment_attached',v_payment_attached,
    'delivery_enabled',v_delivery_enabled,
    'delivery_required',v_delivery_enabled AND COALESCE(v_delivery_required,false),
    'delivery_attachment_type_id',v_delivery_type_id,
    'delivery_attached',v_delivery_attached
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION private.require_order_payment_proof_before_completion_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_payment_enabled boolean := true; v_delivery_enabled boolean := false;
        v_payment_required boolean := false; v_delivery_required boolean := false;
        v_covered_free boolean;
        v_logistics_delivered boolean;
BEGIN
  if current_setting('app.special_order_exit',true)='true'
    and new.closure_outcome in ('disposal_confirmed','returned_unrepaired')
    then return new; end if;

  if exists(select 1 from public.service_types st where st.id=new.service_type_id and st.organization_id=new.organization_id and st.is_disposal) then return new; end if;

  SELECT EXISTS(select 1 from public.logistics_jobs j where j.organization_id=new.organization_id and j.order_id=new.id and j.kind='delivery' and j.status='delivered') INTO v_logistics_delivered;
  -- Sem pagamento na devolução; evidência de entrega obrigatória mesmo se o tipo a desabilitar.
  IF new.closure_outcome='rejected_quote_return' THEN
    IF NOT v_logistics_delivered AND NOT EXISTS (
      SELECT 1 FROM public.service_order_situation_media a
      JOIN public.attachment_types t ON t.id=a.attachment_type_id
        AND t.organization_id=new.organization_id
      JOIN public.media m ON m.id=a.media_id AND m.organization_id=new.organization_id
      WHERE a.organization_id=new.organization_id AND a.service_order_id=new.id
        AND a.situation_id IS NULL
        AND lower(btrim(t.name)) IN ('evidência de entrega','evidencia de entrega')
        AND m.bucket_id in ('service-images','logistics-evidence') AND nullif(m.storage_path,'') IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'Anexe a evidência de entrega antes de finalizar a devolução.' USING errcode='23514';
    END IF;
    RETURN new;
  END IF;
  SELECT COALESCE(t.enable_payment_proof_on_completion,true),
         COALESCE(t.enable_delivery_evidence_on_completion,false)
  INTO v_payment_enabled,v_delivery_enabled
  FROM public.service_types t WHERE t.id=new.service_type_id AND t.organization_id=new.organization_id;
  v_payment_enabled := COALESCE(v_payment_enabled,true);
  v_delivery_enabled := COALESCE(v_delivery_enabled,false);
  SELECT COALESCE(c.require_payment_proof_on_completion,false),
         COALESCE(c.require_delivery_evidence_on_completion,false)
  INTO v_payment_required,v_delivery_required
  FROM public.organization_company_settings c WHERE c.organization_id=new.organization_id;
  v_covered_free := new.return_root_id IS NOT NULL
       AND new.return_classification IN ('covered','courtesy')
       AND COALESCE(new.final_total,0)=0;

  IF v_payment_enabled AND COALESCE(v_payment_required,false) AND NOT v_covered_free
     AND NOT EXISTS (
       SELECT 1 FROM public.service_order_situation_media attachment
       JOIN public.attachment_types classification ON classification.id=attachment.attachment_type_id
         AND classification.organization_id=new.organization_id
       JOIN public.media media_file ON media_file.id=attachment.media_id
         AND media_file.organization_id=new.organization_id
       WHERE attachment.service_order_id=new.id
         AND attachment.organization_id=new.organization_id
         AND attachment.situation_id IS NULL
         AND lower(btrim(classification.name))='comprovante de pagamento'
         AND media_file.bucket_id='service-images'
         AND nullif(media_file.storage_path,'') IS NOT NULL
     ) THEN
    RAISE EXCEPTION 'Anexe o comprovante de pagamento antes de concluir a OS.' USING errcode='23514';
  END IF;

  IF v_delivery_enabled AND COALESCE(v_delivery_required,false) AND NOT v_logistics_delivered
     AND NOT EXISTS (
       SELECT 1 FROM public.service_order_situation_media attachment
       JOIN public.attachment_types classification ON classification.id=attachment.attachment_type_id
         AND classification.organization_id=new.organization_id
       JOIN public.media media_file ON media_file.id=attachment.media_id
         AND media_file.organization_id=new.organization_id
       WHERE attachment.service_order_id=new.id
         AND attachment.organization_id=new.organization_id
         AND attachment.situation_id IS NULL
         AND lower(btrim(classification.name)) IN ('evidência de entrega','evidencia de entrega')
         AND media_file.bucket_id in ('service-images','logistics-evidence')
         AND nullif(media_file.storage_path,'') IS NOT NULL
     ) THEN
    RAISE EXCEPTION 'Anexe a evidência de entrega antes de concluir a OS.' USING errcode='23514';
  END IF;
  RETURN new;
END; $function$
;
