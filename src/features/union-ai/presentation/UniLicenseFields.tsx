import { FInput, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";

export type UniFeatureInfo={key:string;label:string;group:string;included:boolean};
export type UniCatalog={features:UniFeatureInfo[];future:{key:string;label:string}[]};
export type UniLimits={monthly_budget_usd:number;daily_request_limit:number;per_minute_limit:number;voice_monthly_minutes:number;voice_max_session_seconds:number;voice_max_idle_seconds:number;voice_max_concurrent:number};
export const DEFAULT_LIMITS:UniLimits={monthly_budget_usd:0,daily_request_limit:40,per_minute_limit:5,voice_monthly_minutes:0,voice_max_session_seconds:300,voice_max_idle_seconds:60,voice_max_concurrent:1};
const LIMIT_FIELDS:[keyof UniLimits,string,number,number,number,boolean][]=[
 ["monthly_budget_usd","Orçamento mensal (US$)",0,500,.01,false],
 ["daily_request_limit","Pedidos por dia / funcionário",1,500,1,false],
 ["per_minute_limit","Pedidos por minuto / funcionário",1,30,1,false],
 ["voice_monthly_minutes","Minutos de voz por mês",0,6000,1,true],
 ["voice_max_session_seconds","Duração máxima da conversa (s; 900 = 15 min, 3600 = 60 min)",60,3600,30,true],
 ["voice_max_idle_seconds","Encerrar após silêncio de (s)",15,300,5,true],
 ["voice_max_concurrent","Conversas por voz simultâneas",1,10,1,true],
];
/** Os recursos que são colunas próprias do contrato; os demais ficam no mapa de recursos. */
export const COLUMN_FEATURES:Record<string,"allow_advanced"|"allow_web_search">={advanced_models:"allow_advanced",web_search:"allow_web_search"};

export function UniLimitFields({value,onChange,disabled,voice}:{value:UniLimits;onChange:(next:UniLimits)=>void;disabled?:boolean;voice:boolean}){
 return <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{LIMIT_FIELDS.filter(field=>voice||!field[5]).map(([key,label,min,max,step])=>
  <FInput key={key} label={label} type="number" min={min} max={max} step={step} disabled={disabled} value={String(value[key])} onChange={(e:any)=>onChange({...value,[key]:Number(e.target.value)})}/>)}</div>;
}
/** Recursos contratáveis. `value` já é o resultado (plano + exceção); os futuros aparecem desligados e travados. */
export function UniFeatureToggles({catalog,value,overridden,disabled,onChange,onReset}:{
 catalog:UniCatalog;value:(key:string)=>boolean;overridden?:(key:string)=>boolean;disabled?:boolean;
 onChange:(key:string,enabled:boolean)=>void;onReset?:(key:string)=>void;
}){
 const groups=[...new Set(catalog.features.map(f=>f.group))];
 return <div className="space-y-3">
  <div className="grid gap-4 sm:grid-cols-2">{groups.map(group=><fieldset key={group} className="rounded-lg border border-border p-3">
   <legend className="px-1 text-xs font-bold uppercase tracking-wider text-muted-foreground">{group}</legend>
   <div className="space-y-2">{catalog.features.filter(f=>f.group===group).map(feature=><div key={feature.key} className="flex items-center justify-between gap-2">
    <FToggle label={feature.label} checked={value(feature.key)} disabled={disabled} onChange={enabled=>onChange(feature.key,enabled)}/>
    {onReset&&overridden?.(feature.key)&&<AdminButton variant="ghost" size="sm" disabled={disabled} title="Voltar ao padrão do plano" onClick={()=>onReset(feature.key)}>Exceção ×</AdminButton>}
   </div>)}</div>
  </fieldset>)}</div>
  {!!catalog.future.length&&<p className="text-xs text-muted-foreground">Ainda não disponíveis: {catalog.future.map(f=>f.label).join(" · ")}.</p>}
 </div>;
}
