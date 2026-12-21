-- Retorno coberto: dispense apenas a validação de serviço/preço, sem alterar a cobrança do fabricante.
DO $patch$
DECLARE def text;
BEGIN
  SELECT pg_get_functiondef('public.complete_service_order_v2(uuid,numeric,text,numeric,jsonb)'::regprocedure) INTO def;
  IF strpos(def, 'v_coverage_free boolean := false;') > 0 THEN RETURN; END IF;
  IF strpos(def, $old$if v_order.general_service_id is null and v_charge_customer then$old$) = 0 THEN RAISE EXCEPTION 'Definição inesperada de complete_service_order_v2'; END IF;
  def := replace(def, $old$if v_order.general_service_id is null and v_charge_customer then$old$, $new$if v_order.general_service_id is null and v_charge_customer and not v_coverage_free then$new$);
  IF strpos(def, $old$if not found and v_charge_customer then$old$) = 0 THEN RAISE EXCEPTION 'Definição inesperada de complete_service_order_v2'; END IF;
  def := replace(def, $old$if not found and v_charge_customer then$old$, $new$if not found and v_charge_customer and not v_coverage_free then$new$);
  IF strpos(def, $old$if not v_charge_customer then
      -- Valor de referência opcional;$old$) = 0 THEN RAISE EXCEPTION 'Definição inesperada de complete_service_order_v2'; END IF;
  def := replace(def, $old$if not v_charge_customer then
      -- Valor de referência opcional;$old$, $new$if not v_charge_customer or v_coverage_free then
      -- Valor de referência opcional;$new$);
  IF strpos(def, $old$v_charge_customer boolean := true;$old$) = 0 THEN RAISE EXCEPTION 'Definição inesperada de complete_service_order_v2'; END IF;
  def := replace(def, $old$v_charge_customer boolean := true;$old$, $new$v_charge_customer boolean := true;
  v_coverage_free boolean := false;$new$);
  IF strpos(def, $old$v_charge_customer:=coalesce(v_charge_customer,true);$old$) = 0 THEN RAISE EXCEPTION 'Definição inesperada de complete_service_order_v2'; END IF;
  def := replace(def, $old$v_charge_customer:=coalesce(v_charge_customer,true);$old$, $new$v_charge_customer:=coalesce(v_charge_customer,true);
  v_coverage_free:=v_order.return_root_id is not null and coalesce(v_order.return_classification in ('covered','courtesy'),false);$new$);
  EXECUTE def;
END
$patch$;
