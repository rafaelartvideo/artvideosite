// O provedor e o servidor usam códigos internos; a tela mostra somente frases.
const CODE=/^[A-Za-z0-9]+(?:_[A-Za-z0-9]+)+$/;
const CLASSIFICATION={reference_requires_validity_review:"Confirme a vigência antes de usar",active:"Vigente",current:"Vigente",inactive:"Fora de uso",revoked:"Revogado",expired:"Vigência encerrada",historical:"Redação histórica"};
export function classificationStatusLabel(value){
 const text=typeof value==="string"?value.trim():"";
 if(!text)return "";
 const known=CLASSIFICATION[text.toLowerCase()];
 return known??(CODE.test(text)?"Confirme a vigência antes de usar":text);
}
const DRAFT_ERRORS={
 FISCAL_DELETE_UNCERTAIN:"A exclusão ainda não foi confirmada. Verifique a situação antes de tentar de novo.",
 FISCAL_DRAFT_EDIT_CONFLICT:"O rascunho mudou no Fiscontrole. Abra a versão atual antes de editar.",
 FISCAL_DRAFT_EDIT_UNCERTAIN:"A alteração ainda não foi confirmada. Verifique a situação antes de editar de novo.",
 FISCAL_PROVIDER_VALIDATION_REJECTED:"O Fiscontrole recusou os dados. Revise o rascunho.",
 FISCAL_RESULT_UNCERTAIN:"O resultado não foi confirmado. Verifique a situação antes de repetir.",
 VALIDATION_RESPONSE_UNRECOGNIZED:"O retorno da validação ainda não foi confirmado. Consulte a situação do mesmo rascunho.",
};
export function draftErrorLabel(value){
 const text=typeof value==="string"?value.trim():"";
 if(!text)return "";
 return DRAFT_ERRORS[text]??(CODE.test(text)?"A operação não foi concluída. Verifique a situação do documento.":text);
}
const STATES={draft:"Rascunho",prepared:"Preparada",local_draft:"Rascunho",creating:"Criando",create_uncertain:"Criação inconclusiva",validating:"Validando",validated:"Validada",validation_rejected:"Validação rejeitada",validation_unknown:"Validação inconclusiva",queued:"Na fila",processing:"Processando",issuing:"Emitindo",issue_uncertain:"Emissão inconclusiva",authorized:"Autorizada",rejected:"Rejeitada",cancelled:"Cancelada",deleted:"Excluída",discarded:"Descartada",failed:"Falhou"};
export function fiscalStateLabel(value){
 const text=typeof value==="string"?value.trim():"";
 return STATES[text]??(text&&!CODE.test(text)?text:"Situação a confirmar");
}
