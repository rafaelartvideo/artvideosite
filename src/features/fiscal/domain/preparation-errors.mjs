// Explicações das falhas de consulta e gravação da preparação fiscal.
const messages={
  FISCAL_PROVIDER_BILLING_REQUIRED:"O Fiscontrole recusou a solicitação por assinatura inativa ou pagamento pendente. Confira a assinatura no portal do provedor.",
  FISCAL_PROVIDER_VALIDATION_REJECTED:"O Fiscontrole rejeitou os dados informados. Confira os campos destacados.",
  FISCAL_ACCESS_DENIED:"Você não possui a permissão fiscal necessária.",
  EMITTER_BINDING_REQUIRED:"O vínculo da empresa com o Fiscontrole não está confirmado.",
  EMITTER_ID_MISMATCH:"A empresa retornada pelo provedor não corresponde a este CNPJ.",
  GOODS_PREPARATION_VERSION_CHANGED:"A configuração mudou no provedor. Consulte novamente antes de salvar.",
  NFSE_PREPARATION_VERSION_CHANGED:"A configuração mudou no provedor. Consulte novamente antes de salvar.",
  GOODS_PREPARATION_NUMBERING_BACKWARDS:"O próximo número não pode ser menor que o já salvo na mesma série.",
  NFSE_PREPARATION_NUMBERING_LOCKED:"A série e o próximo RPS já salvos são protegidos e não mudam por aqui.",
  GOODS_PREPARATION_NUMBER_ALREADY_USED:"Este número de NF-e já foi autorizado nesta série. Informe um número maior.",
  GOODS_PREPARATION_NUMBERING_UNVERIFIED:"Não foi possível conferir a numeração já utilizada. Nada foi gravado.",
  GOODS_PREPARATION_INVALID_FIELDS:"Confira os campos obrigatórios e seus formatos.",
  NFSE_PREPARATION_INVALID_FIELDS:"Confira os campos obrigatórios e seus formatos.",
  GOODS_PREPARATION_NOT_CONFIRMED:"Marque todas as confirmações antes de salvar.",
  NFSE_PREPARATION_CONFIRMATION_REQUIRED:"Marque todas as confirmações antes de salvar.",
};
export function preparationErrorMessage(code,fallback){
  return messages[code]??fallback+(typeof code==="string"&&/^[A-Z_]{1,80}$/.test(code)?" ("+code+")":"");
}
/** Lê o corpo de erro de uma Edge Function sem expor respostas brutas. */
export async function functionErrorDetail(result){
  try{
    const context=result?.error?.context;
    const body=context&&typeof context.clone==="function"?await context.clone().json():result?.data;
    return body&&typeof body==="object"?body:{};
  }catch{return {};}
}
