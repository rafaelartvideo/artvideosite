set local lock_timeout='3s';
CREATE OR REPLACE FUNCTION public.prevent_direct_service_order_resolution()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  changed_outside_workflow boolean;
begin

  if private.is_authorized_unrepaired_return_transition(old,new) then return new; end if;

  -- Fechamento por devolução: não representa serviço solucionado.
  if current_setting('app.return_rejected_quote',true)='true' then
    if old.completed_at is not null or old.cancelled_at is not null or old.is_solved
       or new.completed_at is null or new.cancelled_at is not null
       or new.is_solved is distinct from false
       or new.closure_outcome is distinct from 'rejected_quote_return'
       or (to_jsonb(new)-'status_id'-'completed_at'-'completed_by'-'closure_outcome'-'updated_at')
          is distinct from
          (to_jsonb(old)-'status_id'-'completed_at'-'completed_by'-'closure_outcome'-'updated_at') then
      raise exception 'Transição de devolução inválida.' using errcode='42501';
    end if;
    return new;
  end if;
  if old.completed_at is not null and old.closure_outcome='rejected_quote_return' then
    raise exception 'OS devolvida e concluída; não pode ser alterada diretamente.' using errcode='42501';
  end if;
  if current_setting('app.resolve_service_order',true)='true' then
    if old.cancelled_at is not null then
      raise exception 'Uma OS cancelada não pode ser resolvida.' using errcode='42501';
    end if;
    if old.cannot_be_solved=true and new.is_solved=true then
      raise exception 'Esta OS está marcada como não solucionável e não pode ser concluída como solucionada.' using errcode='42501';
    end if;
    return new;
  end if;

  if current_setting('app.cancel_service_order',true)='true' then
    return new;
  end if;

  if current_setting('app.update_order_commercial_totals',true)='true' then
    if old.completed_at is not null then
      raise exception 'Uma OS concluída não pode ter os valores comerciais alterados.' using errcode='42501';
    end if;
    if old.cancelled_at is not null then
      raise exception 'Uma OS cancelada não pode ter os valores comerciais alterados.' using errcode='42501';
    end if;
    if (
      to_jsonb(new)
        -'service_price'-'parts_total'-'subtotal'-'discount_type'-'discount_percentage'
        -'discount_amount'-'final_total'-'commercial_pricing_enabled'-'updated_at'
    ) is distinct from (
      to_jsonb(old)
        -'service_price'-'parts_total'-'subtotal'-'discount_type'-'discount_percentage'
        -'discount_amount'-'final_total'-'commercial_pricing_enabled'-'updated_at'
    ) then
      raise exception 'A atualização comercial só pode alterar os totais da OS.' using errcode='42501';
    end if;
    return new;
  end if;

  if current_setting('app.complete_service_order',true)='true' then
    if old.cancelled_at is not null then
      raise exception 'Uma OS cancelada não pode ser concluída.' using errcode='42501';
    end if;
    if old.is_solved is not true then
      raise exception 'Resolva a OS antes de concluir.' using errcode='42501';
    end if;
    if old.completed_at is not null then
      raise exception 'Esta OS já foi concluída.' using errcode='42501';
    end if;
    -- The lifecycle trigger runs before this guard; accept only the configured completion target.
    if new.situation_id is distinct from old.situation_id
       and (new.completed_at is null
         or new.situation_id is distinct from private.order_flow_lifecycle_target(old,new)) then
      raise exception 'A conclusão só pode alterar a situação automática de conclusão da OS.' using errcode='42501';
    end if;
    if (
      to_jsonb(new)
        -'status_id'-'situation_id'-'completed_at'-'completed_by'-'service_price'-'parts_total'-'warranty_amount'
        -'subtotal'-'discount_type'-'discount_percentage'-'discount_amount'-'final_total'
        -'commercial_pricing_enabled'-'updated_at'
    ) is distinct from (
      to_jsonb(old)
        -'status_id'-'situation_id'-'completed_at'-'completed_by'-'service_price'-'parts_total'-'warranty_amount'
        -'subtotal'-'discount_type'-'discount_percentage'-'discount_amount'-'final_total'
        -'commercial_pricing_enabled'-'updated_at'
    ) then
      raise exception 'A conclusão só pode alterar os campos financeiros da OS.' using errcode='42501';
    end if;
    return new;
  end if;

  if old.cancelled_at is not null then
    if (to_jsonb(new)-'status_id') is distinct from (to_jsonb(old)-'status_id') then
      raise exception 'Esta OS está cancelada e não pode mais ser alterada.' using errcode='42501';
    end if;
    return new;
  end if;

  changed_outside_workflow :=
    (to_jsonb(new)-'status_id'-'situation_id'-'customer_equipment_id')
    is distinct from
    (to_jsonb(old)-'status_id'-'situation_id'-'customer_equipment_id');

  if old.is_solved=true then
    if changed_outside_workflow then
      raise exception 'Esta OS está solucionada e somente situação, cancelamento ou a conclusão financeira podem ser alterados.' using errcode='42501';
    end if;
    return new;
  end if;

  if old.cannot_be_solved=true then
    if (
      to_jsonb(new)-'status_id'-'situation_id'-'cannot_be_solved'-'cannot_be_solved_reason'-'customer_equipment_id'
    ) is distinct from (
      to_jsonb(old)-'status_id'-'situation_id'-'cannot_be_solved'-'cannot_be_solved_reason'-'customer_equipment_id'
    ) then
      raise exception 'Esta OS não pode ser solucionada e somente situação ou o resultado explícito podem ser alterados.' using errcode='42501';
    end if;
  end if;

  if new.cannot_be_solved=true and nullif(trim(new.cannot_be_solved_reason),'') is null then
    raise exception 'Informe a justificativa para esta OS não solucionável.' using errcode='23514';
  end if;
  if new.cannot_be_solved is not true and new.cannot_be_solved_reason is not null then
    raise exception 'A justificativa deve ser removida ao retirar o estado não solucionável.' using errcode='23514';
  end if;
  if new.is_solved=true and new.cannot_be_solved=true then
    raise exception 'Uma OS solucionada não pode ser marcada como não solucionável.' using errcode='23514';
  end if;

  return new;
end;
$function$;
