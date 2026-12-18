// Events are actions; situations are configurable operational destinations.
export const situationFlowGroups = [
 {label:"Entrada e recebimento",events:[
 ["created_store","OS interna criada","Abertura com equipamento na assistência.","assessment","Aguardando avaliação",true],
 ["created_dropoff","Cliente levará à assistência","Abertura aguardando a chegada do equipamento.","receipt","Aguardando recebimento",true],
 ["pickup_capital","Coleta na capital solicitada","Solicitação de coleta na região de capital.","pickup_capital","Aguardando coleta capital",true],
 ["pickup_interior","Coleta no interior solicitada","Solicitação de coleta fora da capital.","pickup_interior","Aguardando coleta interior",true],
 ["collected","Equipamento coletado","Motorista confirma a coleta, antes da chegada à assistência.","receipt","Aguardando recebimento",false],
 ["received","Equipamento recebido","Confirmação do recebimento físico.","assessment","Aguardando avaliação",false],
 ["visit","Atendimento em domicílio","Abertura de atendimento no endereço do cliente.","visit","Aguardando atendimento em domicílio",true],
 ["pickup_cancelled","Coleta cancelada","Cancelamento da coleta ainda não recebida.","receipt","Aguardando recebimento",false]]},
 {label:"Avaliação e orçamento",events:[
 ["diagnosis_recorded","Diagnóstico registrado","Primeiro diagnóstico preenchido; não significa orçamento aprovado.",null,"Não alterar situação",false],
 ["quote_draft","Orçamento iniciado","Proposta em elaboração.","assessment","Aguardando avaliação",false],
 ["quote_pending","Orçamento encaminhado","Proposta enviada para aprovação.","quote_pending","Aguardando aprovação do orçamento",false],
 ["quote_approved","Orçamento aprovado","Aprovação registrada.","quote_approved","Orçamento aprovado",false],
 ["quote_rejected","Orçamento rejeitado","Rejeição registrada.","quote_rejected","Orçamento rejeitado",false],
 ["quote_renegotiation","Orçamento em renegociação","Proposta voltou à negociação.","assessment","Aguardando avaliação",false]]},
 {label:"Reparo",events:[
 ["part_requested","Peça solicitada","Solicitação de peça para reparo registrada; não significa peça aprovada.",null,"Não alterar situação",false],
 ["part_approved","Solicitação de peça aprovada","Aprovação da solicitação de peça para reparo; não significa instalação ou reparo concluído.",null,"Não alterar situação",false],
 ["solved","OS solucionada","Solução técnica confirmada, antes do encerramento.","solved","Produto pronto",false],
 ["unsolved","Solução desfeita","Solução técnica desfeita; padrão considera o orçamento aprovado.","assessment","Aguardando avaliação / orçamento aprovado",false]]},
 {label:"Entrega",events:[
 ["delivery_capital","Entrega na capital solicitada","Solicitação de entrega na região de capital.","delivery_capital","Aguardando entrega capital",false],
 ["delivery_interior","Entrega no interior solicitada","Solicitação de entrega fora da capital.","delivery_interior","Aguardando entrega interior",false],
 ["delivery_departed","Deslocamento para entrega iniciado","Motorista inicia deslocamento de entrega.",null,"Não alterar situação",false],
 ["delivered","Entrega confirmada","Motorista confirma a entrega física.","delivered","Produto entregue",false],
 ["delivery_cancelled","Entrega cancelada","Entrega cancelada; solução técnica permanece.","solved","Produto pronto",false]]},
 {label:"Encerramento",events:[
 ["completed","Conclusão normal","Encerramento administrativo/financeiro. A tag OS concluída é independente.","completed","Atendimento finalizado",false],
 ["cancelled","Cancelamento da OS","Cancelamento confirmado. A tag Cancelada é independente.","cancelled","Atendimento interrompido",false],
 ["unrepaired_started","Devolução sem reparo iniciada","Início da devolução pelo fluxo próprio, sem concluir a OS.","aguardando-retirada-sem-reparo","Aguardando retirada sem reparo",true],
 ["unrepaired_completed","Devolução sem reparo confirmada","Confirmação com evidências e regras do encerramento.","equipamento-devolvido-sem-reparo","Equipamento devolvido sem reparo",true],
 ["disposal_started","Descarte iniciado","Início da destinação pelo fluxo próprio.","aguardando-descarte","Aguardando descarte",true],
 ["disposal_completed","Descarte confirmado","Confirmação com evidências e regras de destinação.","descarte","Descarte",true]]},
 {label:"Retorno",events:[
 ["return_started","Retorno iniciado","Abertura de retorno em garantia, em diagnóstico.","assessment","Aguardando avaliação",true],
 ["return_classified","Diagnóstico do retorno classificado","Classificação do retorno registrada. Não aprova orçamento nem altera cobertura.",null,"Não alterar situação",false],
 ["reopened","OS reaberta","Novo atendimento originado de uma OS concluída.","assessment","Aguardando avaliação",true]]}
];
export const specialEvents=["unrepaired_started","unrepaired_completed","disposal_started","disposal_completed"];
export const quoteEvents=["quote_draft","quote_pending","quote_approved","quote_rejected","quote_renegotiation"];
export const flowEvents=situationFlowGroups.flatMap(g=>g.events);
export function flowEnabled(type,companyAutomatic){return type?.situation_flow?.enabled ?? Boolean(companyAutomatic);}
export function isFlowSituation(type,situation,companyAutomatic){
 if(!flowEnabled(type,companyAutomatic))return false;
 return Boolean(situation?.automation_key || Object.values(type?.situation_flow?.events||{}).includes(situation?.id));
}

export function visibleSituationFlowGroups(quote, disposal) {
 return situationFlowGroups.map(group=>({...group,events:group.events.filter(event=>disposal
  ? ["disposal_started","disposal_completed"].includes(event[0])
  : quote||!quoteEvents.includes(event[0]))})).filter(group=>group.events.length>0);
}

export const specialSituationSlugs=["descarte","equipamento-devolvido-sem-reparo","aguardando-retirada-sem-reparo","aguardando-descarte"];

export function defaultEventSituation(event,situations) {
 const [key,,,defaultKey]=event;
 // Unsolved has a contextual server fallback; do not imply one fixed target.
 if(key==="unsolved"||defaultKey==null)return undefined;
 return situations.find(s=>s.is_active!==false&&(specialEvents.includes(key)?s.slug===defaultKey:s.automation_key===defaultKey));
}

export function eventSituation(event,value,situations) {
 const current=value?.events?.[event[0]];
 if(current===null)return undefined;
 if(typeof current==="string")return situations.find(s=>s.id===current&&s.is_active!==false);
 return defaultEventSituation(event,situations);
}

export function automaticSituationTargets(value,situations,companyAutomatic,quote,disposal) {
 if(!disposal&&!flowEnabled({situation_flow:value},companyAutomatic))return [];
 const entries=visibleSituationFlowGroups(quote,disposal).flatMap(group=>group.events)
  .map(event=>eventSituation(event,value,situations)).filter(Boolean);
 return [...new Map(entries.map(s=>[s.id,s])).values()];
}

export function positiveSituationHours(hours) {
 return Number.isFinite(Number(hours))&&Number(hours)>0;
}

// Each assigned situation must belong to the service type, including those
// without a default duration (the Kanban and allowed lists use these links).
// Inherit any registered SLA and materialize once per situation on save;
// never overwrite custom deadlines or silently remove an existing manual link.
export function mergeAutomaticSlaLinks(links,targets) {
 const merged=new Map(links.map(link=>[link.situation_id,link]));
 for(const situation of targets)if(!merged.has(situation.id))
  merged.set(situation.id,{situation_id:situation.id,use_default_hours:true,sla_hours:""});
 return [...merged.values()];
}
