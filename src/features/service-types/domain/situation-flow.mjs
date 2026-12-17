// Event identifiers are stable; labels and mapped situations are company-specific.
export const situationFlowGroups = [
 {label:"Entrada e recebimento",events:[
 ["created_store","OS interna criada","Quando a OS é aberta com o equipamento na assistência.","assessment","Aguardando avaliação",true],
 ["created_dropoff","Cliente levará à assistência","Ao abrir uma OS externa que aguarda a chegada do equipamento.","receipt","Aguardando recebimento",true],
 ["pickup_capital","Coleta na capital solicitada","Ao solicitar coleta em município da região de capital.","pickup_capital","Aguardando coleta capital",true],
 ["pickup_interior","Coleta no interior solicitada","Ao solicitar coleta fora da região de capital.","pickup_interior","Aguardando coleta interior",true],
 ["collected","Equipamento coletado","Quando o motorista confirma a retirada; ainda não chegou à assistência.","receipt","Aguardando recebimento",false],
 ["received","Equipamento recebido","Quando a chegada física ou o recebimento do equipamento é confirmado.","assessment","Aguardando avaliação",false],
 ["visit","Atendimento em domicílio","Ao abrir uma OS para atendimento no endereço do cliente.","visit","Aguardando atendimento em domicílio",true],
 ["pickup_cancelled","Coleta cancelada","Quando uma coleta ainda não recebida é cancelada.","receipt","Aguardando recebimento",false]]},
 {label:"Avaliação e orçamento",quote:true,events:[
 ["quote_draft","Orçamento iniciado","Quando uma proposta entra em elaboração.","assessment","Aguardando avaliação",false],
 ["quote_pending","Orçamento aguardando aprovação","Quando a proposta é disponibilizada para aprovação.","quote_pending","Aguardando aprovação do orçamento",false],
 ["quote_approved","Orçamento aprovado","Quando a aprovação do orçamento é registrada.","quote_approved","Orçamento aprovado",false],
 ["quote_rejected","Orçamento rejeitado","Quando a rejeição da proposta é registrada.","quote_rejected","Orçamento rejeitado",false],
 ["quote_renegotiation","Orçamento em renegociação","Quando uma proposta volta para negociação.","assessment","Aguardando avaliação",false]]},
 {label:"Solução e entrega",events:[
 ["solved","OS solucionada","Ao confirmar a solução técnica, antes do encerramento financeiro.","solved","Produto pronto",false],
 ["unsolved","Solução desfeita","Ao desfazer a solução; o padrão considera se o orçamento continua aprovado.","assessment","Aguardando avaliação / orçamento aprovado",false],
 ["delivery_capital","Entrega na capital solicitada","Ao solicitar entrega de equipamento solucionado na região de capital.","delivery_capital","Aguardando entrega capital",false],
 ["delivery_interior","Entrega no interior solicitada","Ao solicitar entrega de equipamento solucionado fora da capital.","delivery_interior","Aguardando entrega interior",false],
 ["delivered","Entrega confirmada","Quando o motorista confirma a entrega física.","delivered","Produto entregue",false],
 ["delivery_cancelled","Entrega cancelada","Ao cancelar a entrega, mantendo o equipamento solucionado.","solved","Produto pronto",false]]},
 {label:"Encerramento e retorno",events:[
 ["completed","OS concluída","Ao concluir normalmente a OS, independentemente da entrega física.","completed","OS concluída",false],
 ["cancelled","OS cancelada","Ao confirmar o cancelamento da ordem de serviço.","cancelled","Cancelada",false],
 ["return_started","Retorno iniciado","Ao iniciar um retorno de garantia R1, em diagnóstico.","assessment","Aguardando avaliação",true],
 ["reopened","OS reaberta","Ao criar novo atendimento a partir de uma OS concluída.","assessment","Aguardando avaliação",true]]}
];
export const flowEvents=situationFlowGroups.flatMap(g=>g.events);
export function flowEnabled(type,companyAutomatic){return type?.situation_flow?.enabled ?? Boolean(companyAutomatic);}
export function isFlowSituation(type,situation,companyAutomatic){
 if(!flowEnabled(type,companyAutomatic))return false;
 return Boolean(situation?.automation_key || Object.values(type?.situation_flow?.events||{}).includes(situation?.id));
}
