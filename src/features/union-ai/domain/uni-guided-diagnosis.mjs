// Shared client-side formatting: observations are technician-reported, never AI-confirmed.
export const outcomes=["observed","not_observed","inconclusive","not_performed"];
export const outcomeLabels={observed:"Observado",not_observed:"Não observado",inconclusive:"Inconclusivo",not_performed:"Não realizado"};
export const firstQuestion="Inicie um diagnóstico guiado da OS. Identifique o equipamento e o sintoma conhecido, indique até três hipóteses preliminares e proponha somente uma próxima verificação segura. Se faltar identificação ou informação, faça uma pergunta objetiva. Não confirme uma causa nem invente resultados.";
export function resultQuestion({test,result,observation}){
 const title=String(test??"").trim().slice(0,400);
 const notes=String(observation??"").trim().slice(0,1400);
 if(!title||!outcomes.includes(result)||!notes)return null;
 return ["Resultado informado pelo técnico (não verificado pela IA):","Verificação: "+title,"Resultado: "+outcomeLabels[result],"Observação: "+notes,"Atualize as hipóteses com base apenas nas evidências, explique o que permanece incerto e indique uma próxima verificação segura ou necessidade de encaminhamento."].join("\n");
}
export function summaryQuestion(){
 return "Resuma o diagnóstico guiado até aqui em fatos informados, testes e resultados, hipóteses ainda abertas e próximos passos seguros. Não declare reparo concluído nem causa confirmada sem evidência explícita. Indique quando faltar histórico.";
}
