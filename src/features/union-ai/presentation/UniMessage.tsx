import { Check, Copy, Database, Pause, Play, Square, Volume2, X } from "lucide-react";
import { AdminButton, AdminIconButton } from "@/shared/ui/admin/AdminLayout";
import { UniMarkdown } from "./UniMarkdown";
import { UniExpenseCard } from "./UniExpenseCard";
import { UniChoicePrompt, type UniChoice, type UniPrompt } from "./UniChoicePrompt";
import { UniDataCard, type UniCard } from "./UniDataCard";
import { ACTION_STATE_LABELS, actionState } from "../domain/uni-chat-view.mjs";

export type UniSource={title:string;url:string|null;scope:string;kind?:string;brand?:string;model?:string};
export type UniAction={id:string;kind:string;summary:string;payload:Record<string,any>;status:string;message?:string;fingerprint?:string;expires_at?:string;duplicate?:boolean;entryId?:string};
export type UniChatMessage={id?:number;role:"user"|"assistant";text:string;model?:string;sources?:UniSource[];consulted?:{tool:string;label:string;card?:UniCard}[];actions?:UniAction[];prompt?:UniPrompt;attachments?:string[];pending?:boolean};
export type UniReading="idle"|"loading"|"speaking"|"paused";
const sourceKinds:Record<string,string>={manual:"Manual",bulletin:"Boletim técnico",validated_repair:"Reparo validado",procedure:"Procedimento"};
const fieldLabels:Record<string,string>={content:"Texto da nota",category:"Equipamento",brand:"Marca",model:"Modelo",component:"Componente",symptoms:"Sintomas",tests:"Testes",cause:"Causa",solution:"Solução",os_number:"OS"};

function ActionCard({action,busy,onDecide}:{action:UniAction;busy:boolean;onDecide:(action:UniAction,confirm:boolean)=>Promise<void>}){
 const state=actionState(action) as keyof typeof ACTION_STATE_LABELS;
 return <article aria-label={action.summary} className="mt-3 w-full max-w-xl space-y-2 rounded-xl border border-border bg-card p-4 text-xs">
  <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-semibold">{action.summary}</p><span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">{ACTION_STATE_LABELS[state]}</span></div>
  <dl className="space-y-1">{Object.entries(action.payload).filter(([,value])=>value).map(([key,value])=><div key={key}><dt className="inline font-medium">{fieldLabels[key]||key}: </dt><dd className="inline whitespace-pre-wrap break-words text-muted-foreground">{value}</dd></div>)}</dl>
  {state==="pending"?<div className="flex flex-wrap justify-end gap-2">
   <AdminButton variant="secondary" size="sm" disabled={busy} onClick={()=>onDecide(action,false)}><X size={14}/> Descartar</AdminButton>
   <AdminButton size="sm" disabled={busy} onClick={()=>onDecide(action,true)}><Check size={14}/> Confirmar e gravar</AdminButton>
  </div>:<p role="status" className={state==="failed"?"text-destructive":"text-muted-foreground"}>{action.message||(state==="cancelled"?"Descartada. Nada foi gravado.":state==="expired"?"O prazo para confirmar terminou. Nada foi gravado.":"")}</p>}
 </article>;
}
type Props={message:UniChatMessage;organizationId:string;copied:boolean;reading:UniReading;busy:boolean;promptOpen:boolean;
 onCopy:()=>void;onSpeak:()=>void;onPause:()=>void;onResume:()=>void;onStop:()=>void;
 onDecide:(action:UniAction,confirm:boolean,allowDuplicate?:boolean)=>Promise<void>;onChoose:(prompt:UniPrompt,choice:UniChoice)=>void;onPick?:(message:string)=>void;onNavigate?:()=>void;
 /** Só os cartões e as prévias, para o modo de voz. */
 cardsOnly?:boolean};
export function UniMessage({message,organizationId,copied,reading,busy,promptOpen,onCopy,onSpeak,onPause,onResume,onStop,onDecide,onChoose,onPick,onNavigate,cardsOnly=false}:Props){
 if(message.role==="user")return <div className="flex justify-end"><div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-primary px-4 py-2 text-sm text-primary-foreground">{message.text}{message.attachments?.length?<span className="mt-1 block text-xs opacity-80">Anexos: {message.attachments.join(", ")}</span>:null}</div></div>;
 return <div className="min-w-0 text-sm leading-relaxed">
  {!cardsOnly&&<UniMarkdown text={message.text}/>}
  {message.consulted?.map((item,index)=>item.card?<div key={index} className="mt-3"><UniDataCard card={item.card} busy={busy} onPick={promptOpen?onPick:undefined} onNavigate={onNavigate}/></div>:null)}
  {!cardsOnly&&!!message.consulted?.length&&<p className="mt-2 flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground"><Database size={12} aria-hidden="true"/> Consultado no CRM: {message.consulted.map(item=>item.label).join(" · ")}</p>}
  {!cardsOnly&&!!message.sources?.length&&<details className="mt-2 text-xs"><summary className="cursor-pointer font-semibold text-muted-foreground hover:text-foreground">Referências recuperadas ({message.sources.length})</summary>
   <p className="mt-1 text-muted-foreground">Consulte a fonte e confirme a compatibilidade com o equipamento.</p>
   <ul className="mt-1 space-y-1">{message.sources.map((source,i)=><li key={i} className="rounded-md border border-border p-2">{source.url?.startsWith("https://")?<a href={source.url} target="_blank" rel="noopener noreferrer" className="underline">{source.title}</a>:source.title} <span className="text-muted-foreground">· {source.scope==="company"?"Base da empresa":source.scope==="union"?"Base Union":"Web"}{source.kind&&sourceKinds[source.kind]?" · "+sourceKinds[source.kind]:""}</span>{(source.brand||source.model)&&<p className="mt-1 text-muted-foreground">{[source.brand,source.model].filter(Boolean).join(" · ")}</p>}</li>)}</ul>
  </details>}
  {message.actions?.map(action=>action.kind==="finance_expense_create"
   ?<UniExpenseCard key={action.id} action={action} organizationId={organizationId} busy={busy} onDecide={onDecide}/>
   :<ActionCard key={action.id} action={action} busy={busy} onDecide={onDecide}/>)}
  {message.prompt&&promptOpen&&<UniChoicePrompt prompt={message.prompt} disabled={busy} onChoose={onChoose}/>}
  {!cardsOnly&&!message.pending&&<div className="mt-1 flex flex-wrap items-center gap-0.5 text-[11px] text-muted-foreground">
   <AdminIconButton variant="ghost" className="!size-7" ariaLabel="Copiar resposta" title={copied?"Copiado":"Copiar resposta"} onClick={onCopy}>{copied?<Check size={14}/>:<Copy size={14}/>}</AdminIconButton>
   {reading==="idle"?<AdminIconButton variant="ghost" className="!size-7" ariaLabel="Ouvir resposta" title="Ouvir resposta" onClick={onSpeak}><Volume2 size={14}/></AdminIconButton>:<>
    <AdminIconButton variant="ghost" className="!size-7" loading={reading==="loading"} ariaLabel={reading==="loading"?"Preparando a voz":reading==="paused"?"Continuar leitura":"Pausar leitura"} title={reading==="loading"?"Preparando a voz":reading==="paused"?"Continuar leitura":"Pausar leitura"} onClick={reading==="paused"?onResume:onPause}>{reading==="paused"?<Play size={14}/>:<Pause size={14}/>}</AdminIconButton>
    <AdminIconButton variant="ghost" className="!size-7" ariaLabel="Parar leitura" title="Parar leitura" onClick={onStop}><Square size={14}/></AdminIconButton>
   </>}
   {message.model&&message.model!=="seleção"&&<span className="ml-1 opacity-70">{message.model}</span>}
  </div>}
 </div>;
}
