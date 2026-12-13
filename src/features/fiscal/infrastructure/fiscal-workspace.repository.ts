import { supabase } from "@/lib/supabase";

const messages:Record<string,string>={
 FISCAL_UNSENT_RETRY_UNAVAILABLE:"A Fiscontrole não comprovou que a tentativa anterior ficou sem transmissão ou a identidade fiscal mudou. Consulte a situação do documento original; não crie outra nota.",
 FISCAL_PARTNER_PROFILE_SCHEMA_UNVERIFIED:"O formato da configuração não permite edição segura. Consulte o responsável fiscal no Fiscontrole.",
 FISCAL_PARTNER_PROFILE_REVISION_CHANGED:"A revisão fiscal mudou. Consulte novamente os campos antes de salvar.",
 FISCAL_PARTNER_PROFILE_SAVE_UNCERTAIN:"Gravação do perfil não confirmada. Consulte novamente a preparação e a versão; não repita a alteração sem conferir.",
 FISCAL_RECONCILIATION_NOT_AVAILABLE:"A consulta do RPS original não está disponível neste estado. Aguarde pelo menos dois minutos após a última tentativa e confira a situação; não crie outra nota.",
 FISCAL_PARTNER_CREDENTIAL_REQUIRED:"Autorize a aplicação parceira neste ambiente antes de consultar ou gravar dados.",
 FISCAL_PARTNER_OPERATION_UNAVAILABLE:"O provedor não confirmou esta operação para a credencial atual.",
 FISCAL_PARTNER_RESPONSE_UNRECOGNIZED:"O formato da resposta do provedor ainda não foi reconhecido. Nenhum dado fiscal foi presumido.",
 FISCAL_NFSE_CONSOLIDATION_REQUIRED:"Não foi possível consolidar os serviços sem alterar dados fiscais ou exceder o limite da descrição. Separe os serviços em notas compatíveis.",
 FISCAL_ADDITIONAL_INFORMATION_INVALID:"Informe apenas texto simples, sem HTML, emojis ou caracteres de controle.",
 FISCAL_ADDITIONAL_INFORMATION_LIMIT:"Informações complementares excedem o limite fiscal. Em Aracaju, confira também a descrição do serviço e o separador.",
 FISCAL_PARTNER_DELETE_UNAVAILABLE:"O Fiscontrole não confirmou acesso à exclusão remota com a credencial atual. Nenhuma exclusão foi solicitada.",
 FISCAL_DELETE_UNCERTAIN:"Exclusão inconclusiva. Não repita nem transmita este rascunho; concilie no Fiscontrole.",
 FISCAL_DRAFT_EDIT_CONFLICT:"A revisão remota mudou ou não pôde ser confirmada. Consulte o rascunho antes de alterar.",
 FISCAL_SALE_REVIEW_REQUIRED:"A emissão exige venda confirmada, entregue e paga, sem cancelamento, troca ou devolução. Confira o pedido.",
 FISCAL_MANIFESTATION_SECRET_REQUIRED:"A conta precisa de credenciais de serviço específicas para manifestação fiscal.",
 FISCAL_MANIFESTATION_RECIPIENT_UNVERIFIED:"Não foi possível confirmar que a nota de produto pertence ao destinatário desta empresa.",
 FISCAL_MANIFESTATION_REVIEW_REQUIRED:"Existe uma manifestação ainda não conciliada. Não repita o envio.",
 FISCAL_PAYMENT_REVIEW_REQUIRED:"Confira as formas de pagamento: a soma precisa corresponder ao valor fiscal, exceto quando a operação for sem pagamento.",
 FISCAL_GOODS_PROFILE_CONFLICT:"Os produtos precisam compartilhar um perfil fiscal vigente compatível.",
 FISCAL_NFSE_SERVICE_TOTALS:"Confira quantidades, valores e descontos dos serviços. Os itens devem somar o valor registrado na OS.",
 FISCAL_NFSE_PREPARATION_UNCERTAIN:"O provedor ainda não confirmou a gravação. Consulte a configuração antes de repetir.",
 FISCAL_NFSE_FORMAT_UNVERIFIED:"O formato de competência ou município da nota de serviço de referência não foi reconhecido. Nenhum rascunho foi criado.",
 FISCAL_NFSE_MIXED_ORDER:"A emissão conjunta de produtos e serviços exige revisão da separação fiscal e do desconto.",
 FISCAL_NFSE_SINGLE_SERVICE_REQUIRED:"Selecione uma OS concluída com um único serviço registrado, quantidade 1 e valor conferido.",
 FISCAL_NFSE_CUSTOMER_INCOMPLETE:"Confira CPF/CNPJ, endereço completo e código IBGE do tomador em Sergipe.",
 MODEL_NOT_READY:"O Fiscontrole não confirmou a preparação fiscal de produção.",
 FISCAL_NFSE_ISSUE_REVIEW_REQUIRED:"O Fiscontrole não confirmou o mesmo rascunho validado sem numeração ou os dados comerciais divergiram. Consulte a situação antes de transmitir.",
 DOCUMENT_NOT_AUTHORIZED:"A autorização municipal ainda não foi confirmada.",
 FISCAL_ACCESS_DENIED:"Você não possui a permissão fiscal necessária.",
 FISCAL_ORDER_REVIEW_REQUIRED:"A OS não está concluída ou possui um atendimento especial que exige revisão.",
 FISCAL_ORDER_TOTALS_UNVERIFIED:"Confira os valores comerciais da OS antes de preparar a nota.",
 FISCAL_DRAFT_SOURCE_CHANGED:"A OS mudou depois da preparação. Revise e descarte o rascunho anterior antes de preparar novamente.",
 FISCAL_DRAFT_EXISTS:"Já existe um rascunho para esta OS e modelo. Consulte a lista.",
 FISCAL_PAYMENT_OUTSIDE_PILOT:"A forma de pagamento registrada não corresponde ao piloto à vista em dinheiro.",
 FISCAL_PROFILE_LINK_REQUIRED:"Selecione ou vincule um perfil fiscal vigente em Fiscal > Configurações. Se o produto ou perfil não existir, cadastre-o no portal do Fiscontrole e atualize os perfis.",
 FISCAL_USED_PRODUCTS_REVIEW_REQUIRED:"Os produtos utilizados na solução não conferem com os produtos e quantidades comerciais. Revise a OS antes de emitir.",
 FISCAL_ORDER_OUTSIDE_PILOT:"Os itens ou quantidades estão fora do fluxo fiscal atualmente suportado. Confira a composição comercial, unidades e registros de estoque.",
 INVALID_REQUEST:"A solicitação fiscal contém parâmetros não reconhecidos. Atualize o sistema antes de repetir.",
 FISCAL_GROUP_CONFLICT:"O grupo mudou, já existe ou precisa de revisão. Atualize a consulta e confira os vínculos.",
 INVALID_FIELD:"Confira os campos fiscais obrigatórios e seus formatos.",
 RECOVERY_DRAFT_NOT_MATCHED:"O rascunho encontrado não corresponde integralmente à preparação local ou não está comprovadamente sem transmissão. Nenhum vínculo foi realizado.",
 RECOVERY_CONFIRMATION_REQUIRED:"Selecione e confirme um rascunho da consulta atual antes de vincular.",
 OPERATION_CONFLICT:"A operação está em outra etapa ou ainda está em andamento. Consulte o documento existente antes de repetir.",
 FISCAL_DRAFT_EDIT_UNAVAILABLE:"Este rascunho não pode ser alterado nessa etapa. Confira o estado e a revisão no Fiscontrole.",
 FISCAL_PROVIDER_VALIDATION_REJECTED:"O Fiscontrole rejeitou os dados da operação. Confira o perfil, os campos e a situação do mesmo documento.",
 CONFIRMATION_REQUIRED:"Confirme os dados da conferência fiscal antes de prosseguir.",
 FISCAL_CUSTOMER_OUTSIDE_PILOT:"Confira o destinatário PF e o endereço fiscal único em Sergipe.",
 FISCAL_DRAFT_ALREADY_LINKED:"Este rascunho já está vinculado a uma operação. Consulte a emissão.",
 FISCAL_EVENT_NOT_AVAILABLE:"O Fiscontrole não confirmou a disponibilidade ou os dados obrigatórios deste evento fiscal.",
 FISCAL_EVENT_CONTEXT_UNVERIFIED:"Não foi possível conferir o documento fiscal e seu protocolo no provedor.",
 FISCAL_EVENT_TEXT_INVALID:"Confira a justificativa: 15 a 255 caracteres para cancelamento ou 15 a 1.000 para CC-e, sem quebras de linha.",
 FISCAL_EVENT_ALREADY_OPEN:"Já existe um evento pendente para esta nota. Consulte-o antes de preparar outro.",
 FISCAL_EVENT_QUEUE_UNVERIFIED:"A fila de eventos não foi confirmada. Nenhum processamento foi solicitado.",
 FISCAL_EVENT_RESULT_UNCERTAIN:"Resultado ainda inconclusivo. Não reenvie o evento; consulte o mesmo registro.",
 FISCAL_EVENT_STATE_CONFLICT:"O evento já está em outra etapa. Atualize a consulta.",
 FISCAL_DRAFT_NOT_FOUND:"Rascunho indisponível ou já descartado.",
 PROFILE_OR_SERIES_UNVERIFIED:"O perfil não está mais disponível nessa versão. Atualize a consulta.",
 EMITTER_BINDING_REQUIRED:"O emitente precisa ser vinculado pela administração da plataforma.",
 EMITTER_IDENTITY_UNVERIFIED:"A identidade do emitente não pôde ser confirmada.",
 FISCAL_PROVIDER_INVENTORY_UNAVAILABLE:"Não foi possível conferir a empresa no Fiscontrole."
};
export async function fiscalWorkspaceCall<T=unknown>(action:string,organizationId:string,extra:Record<string,unknown>={}):Promise<T>{
 const r=await supabase.functions.invoke("fiscal-read",{body:{...extra,action,organizationId}});
 if(r.error||!r.data||r.data.data===undefined){
  let code="";let providerStatus=0;let providerCode="";try{const response=(r.error as {context?:Response}|null)?.context;const detail=response?await response.json():r.data;code=typeof detail?.error==="string"?detail.error:"";if(action.startsWith("partner_")){providerStatus=Number.isInteger(detail?.providerStatus)?detail.providerStatus:0;providerCode=typeof detail?.providerCode==="string"&&/^[A-Za-z0-9_-]{1,40}$/.test(detail.providerCode)?detail.providerCode:"";}}catch{/* no raw provider data */}
  const message=providerStatus===403?"A Fiscontrole não autorizou esta operação com a credencial atual.":providerStatus===429?"Limite de consultas atingido. Evite repetir a operação imediatamente.":messages[code]||"Não foi possível concluir a operação fiscal. Confira o estado atual antes de tentar novamente.";
  throw Error(message+(providerStatus?" (HTTP "+providerStatus+(providerCode?" · "+providerCode:"")+")":""));
 }
 return r.data.data as T;
}
