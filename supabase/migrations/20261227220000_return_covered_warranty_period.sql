-- Retorno coberto em garantia ou de cortesia: o certificado do R1/R2 mantém o prazo do certificado
-- da OS original, sem reiniciar a contagem.
-- Só vale para certificados emitidos depois desta migration; nenhum certificado existente é alterado.
-- Rollback: drop trigger keep_covered_return_warranty_period on public.service_order_warranty_certificates;
-- drop function private.keep_covered_return_warranty_period_v1();
BEGIN;
CREATE OR REPLACE FUNCTION private.keep_covered_return_warranty_period_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path TO ''
AS $body$
DECLARE v_order public.service_orders%rowtype;
        v_root public.service_orders%rowtype;
        v_original public.service_order_warranty_certificates%rowtype;
BEGIN
  SELECT * INTO v_order FROM public.service_orders
    WHERE id=NEW.service_order_id AND organization_id=NEW.organization_id;
  IF NOT FOUND OR v_order.return_root_id IS NULL
     OR coalesce(v_order.return_classification,'analysis') NOT IN ('covered','courtesy')
  THEN RETURN NEW; END IF;
  SELECT * INTO v_root FROM public.service_orders
    WHERE id=v_order.return_root_id AND organization_id=NEW.organization_id;
  SELECT * INTO v_original FROM public.service_order_warranty_certificates
    WHERE service_order_id=v_order.return_root_id AND organization_id=NEW.organization_id;
  IF v_original.id IS NULL THEN
    RAISE EXCEPTION 'Não foi encontrado o certificado de garantia original para este retorno.' USING errcode='23514';
  END IF;
  NEW.starts_at:=v_original.starts_at;
  NEW.expires_at:=v_original.expires_at;
  NEW.warranty_days:=v_original.warranty_days;
  NEW.warranty_option_label:=v_original.warranty_option_label;
  NEW.snapshot:=coalesce(NEW.snapshot,'{}'::jsonb)||jsonb_build_object(
    'covered_return',true,'return_classification',v_order.return_classification,
    'original_os_number',v_root.os_number,
    'original_certificate_id',v_original.id::text,
    'original_warranty_expires_at',v_original.expires_at::text,
    'coverage_scope','Prazo original mantido no retorno');
  RETURN NEW;
END
$body$;
REVOKE ALL ON FUNCTION private.keep_covered_return_warranty_period_v1() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS keep_covered_return_warranty_period ON public.service_order_warranty_certificates;
CREATE TRIGGER keep_covered_return_warranty_period
BEFORE INSERT ON public.service_order_warranty_certificates
FOR EACH ROW EXECUTE FUNCTION private.keep_covered_return_warranty_period_v1();
COMMIT;
