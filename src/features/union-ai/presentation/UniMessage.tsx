import { Check, Copy, Database, Square, Volume2, X } from "lucide-react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { UniMarkdown } from "./UniMarkdown";
import { UniExpenseCard } from "./UniExpenseCard";

export type UniSource={title:string;url:string|null;scope:string;kind?:string;brand?:string;model?:string};
export type UniAction={id:string;kind:string;summary:string;payload:Record<string,any>;status:string;message?:string;fingerprint?:string;expires_at?:string;duplicate?:boolean;entryId?:string};
export type UniChatMessage={role:"user"|"assistant";text:string;model?:string;sources?:UniSource[];consulted?:{tool:string;label:string}[];actions?:UniAction[];images?:number;pending?:boolean};
const sourceKinds:Record<string,string>={manual:"Manual",bulletin:"Boletim técnico",validated_repair:"Reparo validado",procedure:"Procedimento"};
const fieldLabels:Record<string,string>={content:"Texto da nota",category:"Equipamento",brand:"Marca",model:"Modelo",component:"Componente",symptoms:"Sintomas",tests:"Testes",cause:"Causa",solution:"Solução",os_number:"OS"};

function ActionCard({action,busy,onDecide}:{action:UniAction;busy:boolean;onDecide:(action:UniAction,confirm:boolean)=>Promise<void>}){
 return <div className="mt-3 space-y-2 rounded-lg border border-border bg-card p-3 text-xs">
  <p className="font-semibold">{action.summary}</p>
  <dl className="space-y-1">{Object.entries(action.payload).filter(([,value])=>value).map(([key,value])=><div key={key}><dt className="inline font-medium">{fieldLabels[key]||key}: </dt><dd className="inline whitespace-pre-wrap break-words text-muted-foreground">{value}</dd></div>)}</dl>
  {action.status==="pending"?<div className="flex flex-wrap justify-end gap-2">
   <AdminButton variant="secondary" size="sm" disabled={busy} onClick={()=>onDecide(action,false)}><X size={14}/> Descartar</AdminButton>
   <AdminButton size="sm" disabled={busy} onClick={()=>onDecide(action,true)}><Check size={14}/> Confirmar e gravar</AdminButton>
  </div>:<p role="status" className={action.status==="failed"?"text-destructive":"text-muted-foreground"}>{action.message||(action.status==="cancelled"?"Descartada. Nada foi gravado.":action.status)}</p>}
 </div>;
}
export function UniMessage({message,organizationId,copied,speaking,busy,onCopy,onSpeak,onStop,onDecide}:{message:UniChatMessage;organizationId:string;copied:boolean;speaking:boolean;busy:boolean;onCopy:()=>void;onSpeak:()=>void;onStop:()=>void;onDecide:(action:UniAction,confirm:boolean,allowDuplicate?:boolean)=>Promise<void>}){
 if(message.role==="user")return <div className="ml-auto max-w-[85%] whitespace-pre-wrap break-words rounded-xl bg-primary px-3 py-2 text-sm text-primary-foreground">{message.text}{message.images?<span className="mt-1 block text-xs opacity-80">{message.images} imagem(ns) enviada(s)</span>:null}</div>;
 return <div className="mr-auto w-full max-w-[95%] rounded-xl border border-border bg-muted/20 px-3 py-2 text-sm">
  <UniMarkdown text={message.text}/>
  {!!message.consulted?.length&&<div className="mt-3 border-t border-border pt-2 text-xs"><p className="flex items-center gap-1 font-semibold"><Database size={13}/> Consultado no CRM</p><ul className="text-muted-foreground">{message.consulted.map((item,i)=><li key={i}>{item.label}</li>)}</ul></div>}
  {!!message.sources?.length&&<div className="mt-3 space-y-1 border-t border-border pt-2 text-xs"><p className="font-semibold">Referências recuperadas</p><p className="text-muted-foreground">Consulte a fonte e confirme a compatibilidade com o equipamento.</p>{message.sources.map((source,i)=><div key={i} className="rounded-md border border-border bg-background/60 p-2">{source.url?.startsWith("https://")?<a href={source.url} target="_blank" rel="noopener noreferrer" className="underline">{source.title}</a>:source.title} <span className="text-muted-foreground">· {source.scope==="company"?"Base da empresa":source.scope==="union"?"Base Union":"Web"}{source.kind&&sourceKinds[source.kind]?" · "+sourceKinds[source.kind]:""}</span>{(source.brand||source.model)&&<p className="mt-1 text-muted-foreground">{[source.brand,source.model].filter(Boolean).join(" · ")}</p>}</div>)}</div>}
  {message.actions?.map(action=>action.kind==="finance_expense_create"
   ?<UniExpenseCard key={action.id} action={action} organizationId={organizationId} busy={busy} onDecide={onDecide}/>
   :<ActionCard key={action.id} action={action} busy={busy} onDecide={onDecide}/>)}
  {!message.pending&&<div className="mt-2 flex items-center justify-between gap-3 text-[10px] text-muted-foreground"><span>Uni{message.model?" · "+message.model:""}</span><div className="flex items-center gap-1">
   <AdminButton variant="ghost" size="sm" aria-label="Copiar resposta" title="Copiar resposta" onClick={onCopy}>{copied?<><Check size={14}/> Copiado</>:<Copy size={14}/>}</AdminButton>
   <AdminButton variant="ghost" size="sm" aria-label={speaking?"Parar leitura":"Ouvir resposta"} title={speaking?"Parar leitura":"Ouvir resposta"} onClick={speaking?onStop:onSpeak}>{speaking?<Square size={14}/>:<Volume2 size={14}/>}</AdminButton>
  </div></div>}
 </div>;
}
