import type { ReactNode } from "react";
import { CircleHelp, LoaderCircle, Check } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/primitives/popover";
import { AdminCard, AdminCardHeader } from "@/shared/ui/admin/AdminLayout";
import { STATUS_TONE_CLASSES, type StatusTone } from "@/shared/domain/status-tone";

export function PbxHelp({children}:{children:ReactNode}){
 return <Popover><PopoverTrigger asChild><button type="button" aria-label="Mais informações" className="inline-flex shrink-0 items-center text-muted-foreground hover:text-primary"><CircleHelp size={15}/></button></PopoverTrigger><PopoverContent className="w-72 text-sm leading-relaxed">{children}</PopoverContent></Popover>;
}
export function PbxStatus({tone,children,pending=false}:{tone:StatusTone;children:ReactNode;pending?:boolean}){
 const colors=STATUS_TONE_CLASSES[tone];
 return <span role="status" className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold leading-4 ${colors.badge}`}>{pending?<LoaderCircle size={13} className="shrink-0 animate-spin"/>:<span className={`h-2 w-2 shrink-0 rounded-full ${colors.dot}`}/>}<span>{children}</span></span>;
}
export function PbxSyncStatus({status}:{status:string}){
 return <PbxStatus tone={status==="failed"?"danger":status==="pending"?"pending":status==="applied"||status==="manual"?"success":"neutral"} pending={status==="pending"}>{status==="failed"?"Falha na aplicação":status==="pending"?"Aguardando aplicação":status==="applied"?"Sincronizado":status==="manual"?"Manual":"Não confirmado"}</PbxStatus>;
}
export function PbxChoice({selected,disabled,onChange,children,success=false}:{selected:boolean;disabled?:boolean;onChange:()=>void;children:ReactNode;success?:boolean}){
 return <button type="button" aria-pressed={selected} disabled={disabled} onClick={onChange} className={`inline-flex max-w-full min-h-9 items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${selected?(success?"border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400":"border-primary bg-primary/10 text-primary"):"border-border bg-card text-muted-foreground hover:border-primary/40"}`}>{success?<span className={`flex size-4 shrink-0 items-center justify-center rounded border ${selected?"border-emerald-600 bg-emerald-600 text-white":"border-muted-foreground/50"}`}>{selected&&<Check size={12}/>}</span>:<span className={`h-2 w-2 shrink-0 rounded-full ${selected?"bg-primary":"bg-muted-foreground/50"}`}/>}{children}</button>;
}

/** Seção padrão das configurações do PABX: título, contagem e ações no cabeçalho. */
export function PbxSection({title,count,actions,flush=false,children}:{title:string;count?:number;actions?:ReactNode;flush?:boolean;children:ReactNode}){
 return <AdminCard square><section aria-label={title} className="min-w-0">
  <AdminCardHeader className="flex-wrap"><h3 className="flex items-center gap-2 text-sm font-semibold">{title}{count!==undefined&&<span className="inline-flex min-w-6 items-center justify-center rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold tabular-nums text-primary">{count}</span>}</h3>{actions&&<div className="flex flex-wrap items-center justify-end gap-2">{actions}</div>}</AdminCardHeader>
  <div className={flush?"min-w-0":"min-w-0 p-4"}>{children}</div>
 </section></AdminCard>;
}
