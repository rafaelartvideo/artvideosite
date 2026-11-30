-- Keep the return-transition helper restricted to its existing privileged RPCs.
-- Ordinary authenticated writes must not invoke it when the internal flag is absent.
CREATE OR REPLACE FUNCTION private.prevent_return_situation_before_diagnosis()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $function$
BEGIN
  IF current_setting('app.unrepaired_return_transition', true) = 'true' THEN
    IF private.is_authorized_unrepaired_return_transition(OLD, NEW) THEN
      RETURN NEW;
    END IF;
  END IF;

  IF current_setting('app.special_order_exit', true) = 'true'
    AND NEW.closure_outcome IN ('disposal_confirmed', 'returned_unrepaired')
  THEN RETURN NEW; END IF;

  IF OLD.return_root_id IS NOT NULL AND OLD.return_classification = 'analysis'
    AND NEW.return_classification = 'analysis'
    AND OLD.situation_id IS DISTINCT FROM NEW.situation_id
  THEN
    RAISE EXCEPTION 'Registre e classifique o diagnostico do retorno antes de alterar a situacao.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;
