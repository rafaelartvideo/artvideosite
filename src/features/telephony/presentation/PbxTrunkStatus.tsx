import type { UniversalEntity } from '../application/universal-telephony';

export type TrunkObservation={connection_id:string;state:string;used?:number;inbound_used?:number;outbound_used?:number;available?:number|null;checked_at?:string};
const labels:Record<string,string>={registered:'Registrada',available:'Disponível',registering:'Registrando',unregistered:'Sem registro',authentication_failed:'Falha de autenticação',network_failed:'Falha de rede',disabled:'Desativada',unknown:'Sem confirmação recente',divergent:'Configuração divergente',pending:'Sincronizando',applied:'Aplicada',failed:'Falha na aplicação'};
export function PbxTrunkStatus({state}:{state:string}){
 const tone=['registered','available','applied'].includes(state)?'bg-emerald-500': ['registering','pending','unknown','divergent'].includes(state)?'bg-amber-500':state==='disabled'?'bg-muted-foreground':'bg-red-500';
 return <span className="inline-flex min-w-0 items-center gap-2 text-xs font-medium text-foreground"><span aria-hidden="true" className="relative flex h-2 w-2 shrink-0">{state!=='disabled'&&<span className={`absolute inset-0 rounded-full opacity-50 motion-safe:animate-ping ${tone}`}/>}<span className={`relative h-2 w-2 rounded-full ${tone}`}/></span>{labels[state]||labels.unknown}</span>;
}
export function freshObservation(row:TrunkObservation|undefined,now:number){
 const stamp=Date.parse(row?.checked_at||'');
 return row&&Number.isFinite(stamp)&&now-stamp<=120000&&stamp<=now+5000?row:undefined;
}
export function ChannelUsage({pool,observation,inbound=true,outbound=true}:{pool?:UniversalEntity;observation?:Pick<TrunkObservation,'used'|'inbound_used'|'outbound_used'>;inbound?:boolean;outbound?:boolean}){
 const items=pool?.mode==='shared'?[{label:'Entrada e saída · compartilhadas',used:observation?.used,limit:pool.shared_limit}]:[{label:'Entrada',used:observation?.inbound_used,limit:inbound?pool?.inbound_limit:null},{label:'Saída',used:observation?.outbound_used,limit:outbound?pool?.outbound_limit:null}];
 return <div className={`grid gap-3 ${items.length>1?'grid-cols-2':''}`}>{items.map(item=>{const limit=pool?.confidence!=='unknown'&&Number.isInteger(item.limit)&&item.limit>0?Number(item.limit):null;const used=typeof item.used==='number'&&Number.isFinite(item.used)&&item.used>=0?item.used:null;return <div key={item.label} className="min-w-0 space-y-1.5"><div className="flex flex-wrap items-baseline justify-between gap-x-2"><span className="text-xs text-muted-foreground">{item.label}</span><span className="text-sm font-semibold tabular-nums">{used??'—'} / {limit??'—'}</span></div><div role={limit!==null&&used!==null?'meter':undefined} aria-label={item.label} aria-valuemin={limit!==null&&used!==null?0:undefined} aria-valuemax={limit!==null&&used!==null?Math.max(limit,used):undefined} aria-valuenow={limit!==null&&used!==null?used:undefined} className="h-1.5 overflow-hidden rounded-full bg-muted"><div className={`h-full rounded-full transition-all ${limit!==null&&used!==null&&used>=limit?'bg-amber-500':'bg-primary'}`} style={{width:limit!==null&&used!==null?Math.min(100,100*used/limit)+'%':'0%'}}/></div></div>})}</div>;
}
