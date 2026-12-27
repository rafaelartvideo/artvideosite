// Carga incremental do percurso: a consulta do CRM devolve no máximo 1.000 linhas por vez.
export const POINTS_PAGE=1000;
export const POINTS_MAX=10000;
// Junta os pontos já carregados com os novos (inclusive os enviados depois de ficar offline),
// sem duplicar, em ordem de coleta.
export function mergeJourneyPoints(previous,next,max=POINTS_MAX){
 if(!next.length)return previous;
 const byId=new Map(previous.map(p=>[p.id,p]));
 for(const p of next)byId.set(p.id,p);
 return [...byId.values()].sort((a,b)=>Date.parse(a.recorded_at)-Date.parse(b.recorded_at)||a.id-b.id).slice(-max);
}
export const lastPointId=points=>points.reduce((max,p)=>p.id>max?p.id:max,0);
