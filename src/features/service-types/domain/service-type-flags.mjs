// Regras de exclusividade entre as classificações de um tipo de atendimento.
// "Fluxo de orçamento" e "Atendimento em garantia" nunca ficam ativos juntos; ambos podem ficar desligados.
// O banco repete a regra (service_types_warranty_service_exclusive); aqui ela só orienta a tela.

export function setDisposal(form, value) {
  return {
    ...form,
    is_disposal: value,
    quote_workflow_enabled: value ? false : form.quote_workflow_enabled,
    generates_warranty: value ? false : form.generates_warranty,
    is_warranty_service: value ? false : form.is_warranty_service,
    enable_payment_proof_on_completion: value ? false : form.enable_payment_proof_on_completion,
    enable_delivery_evidence_on_completion: value ? false : form.enable_delivery_evidence_on_completion,
  };
}

export function setQuoteWorkflow(form, value) {
  // Bloqueado enquanto "Atendimento em garantia" está ativo: a tela não chama isto, mas a regra vale mesmo assim.
  if (value && form.is_warranty_service) return form;
  return {
    ...form,
    quote_workflow_enabled: value,
    is_disposal: value ? false : form.is_disposal,
    is_warranty_service: value ? false : form.is_warranty_service,
    generates_warranty: value ? form.generates_warranty : false,
  };
}

export function setWarrantyService(form, value) {
  if (value && (form.quote_workflow_enabled || form.is_disposal)) return form;
  return {
    ...form,
    is_warranty_service: value,
    quote_workflow_enabled: value ? false : form.quote_workflow_enabled,
    generates_warranty: value ? false : form.generates_warranty,
  };
}

export function flagLocks(form) {
  return {
    quoteLocked: form.is_warranty_service === true,
    warrantyLocked: form.quote_workflow_enabled === true,
  };
}

/** Valores gravados: a classificação de garantia só vale sem orçamento e sem descarte. */
export function persistedFlags(form) {
  const disposal = form.is_disposal === true;
  const quote = !disposal && form.quote_workflow_enabled === true;
  return {
    is_disposal: disposal,
    quote_workflow_enabled: quote,
    generates_warranty: quote && form.generates_warranty === true,
    is_warranty_service: !disposal && !quote && form.is_warranty_service === true,
  };
}
