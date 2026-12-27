import type {StatusTone} from "@/shared/domain/status-tone";
/**
 * Semântica de cores do CRM (um único lugar, reaproveitando STATUS_TONE_CLASSES):
 * success = verde (sucesso, conclusão); danger = vermelho (atraso, perda, crítico);
 * warning = âmbar (atenção, pendência, prazo próximo); progress = azul (informação, em andamento);
 * review = violeta (prioridade, oportunidade comercial); neutral = cinza (inativo, cancelado, neutro).
 */
const LIFECYCLE:Record<string,StatusTone>={new:"progress",active:"success",recurring:"success",at_risk:"warning",inactive:"neutral",unclassified:"neutral"};
const LOYALTY:Record<string,StatusTone>={vip:"review",recurring:"success",recent:"progress",followup:"warning",reactivation:"review",no_history:"neutral"};
const CAMPAIGN:Record<string,StatusTone>={planning:"neutral",scheduled:"progress",active:"success",paused:"warning",finished:"neutral"};
export const lifecycleTone=(v:string|null|undefined):StatusTone=>LIFECYCLE[v||""]||"neutral";
export const loyaltyTone=(v:string|null|undefined):StatusTone=>LOYALTY[v||""]||"neutral";
export const campaignStatusTone=(v:string|null|undefined):StatusTone=>CAMPAIGN[v||""]||"neutral";
export type GoalState="achieved"|"in_progress"|"late"|"missed";
export const goalStateLabels:Record<GoalState,string>={achieved:"Atingida",in_progress:"Em andamento",late:"Atrasada",missed:"Não atingida"};
export const goalStateTones:Record<GoalState,StatusTone>={achieved:"success",in_progress:"progress",late:"warning",missed:"danger"};
/** month = "YYYY-MM"; today = "YYYY-MM-DD" (data local de Maceió). Mês encerrado abaixo da meta = não atingida;
 * mês corrente com avanço menor que 70% do ritmo esperado do mês = atrasada. */
export function goalState(percent:number,month:string,today:string):GoalState{
 if(percent>=100)return "achieved";
 const cur=today.slice(0,7);
 if(month<cur)return "missed";
 if(month>cur)return "in_progress";
 const [y,m]=month.split("-").map(Number);const days=new Date(Date.UTC(y,m,0)).getUTCDate();
 const expected=Number(today.slice(8,10))/days*100;
 return percent<expected*0.7?"late":"in_progress";
}
/** Consumo do orçamento de campanha: acima de 100% crítico, a partir de 80% atenção. */
export function budgetTone(spent:number,budget:number):StatusTone{
 if(!(budget>0))return "neutral";
 const r=spent/budget;return r>1?"danger":r>=0.8?"warning":"progress";
}
export const roasTone=(roas:number|null):StatusTone=>roas==null?"neutral":roas>=1?"success":"warning";
