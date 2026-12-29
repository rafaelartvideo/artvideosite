import { ChevronDown, Clock3, MessageCircle, Search } from "lucide-react";
import { LoadingDots } from "@/shared/ui/admin/AdminFeedback";

export function ConversationListSkeleton({count=8,more=false}:{count?:number;more?:boolean}){
  return <div role="status" aria-label={more ? "Carregando mais conversas" : "Carregando conversas"} aria-busy="true" className="overflow-hidden">
    {Array.from({length:count},(_,index)=><div key={index} aria-hidden="true" className="box-border flex w-full min-w-0 items-start gap-2.5 border-b border-border px-2.5 py-2.5 md:px-3 md:py-2 [@media(max-height:800px)]:py-1.5">
      <div className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-muted motion-reduce:animate-none"/>
      <div className="min-w-0 flex-1 space-y-2 py-0.5">
        <div className="flex items-center justify-between gap-2"><span className="h-3 w-[54%] animate-pulse rounded bg-muted motion-reduce:animate-none"/><span className="h-2 w-8 shrink-0 animate-pulse rounded bg-muted motion-reduce:animate-none"/></div>
        <div className="h-2.5 w-[40%] animate-pulse rounded bg-muted motion-reduce:animate-none"/>
        <div className={`h-2.5 animate-pulse rounded bg-muted motion-reduce:animate-none ${index%3===0?"w-[82%]":index%3===1?"w-[66%]":"w-[92%]"}`}/>
      </div>
    </div>)}
  </div>;
}

export function SelectConversationPlaceholder(){
 return <div className="flex flex-col items-center gap-3 text-center" aria-live="polite">
  <p className="text-sm font-semibold text-muted-foreground">Selecione uma conversa</p>
  <LoadingDots />
 </div>;
}

// Lightweight code-split fallback. Tabs are visible (not skeletons) while the
// real interactive inbox loads; only the conversation rows animate.
export function WhatsAppInboxLoading(){
 return <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-hidden md:gap-3">
  <header className="flex shrink-0 items-center gap-3 border-b border-border pb-2 md:pb-3"><h1 className="text-lg font-black text-foreground sm:text-2xl">Atendimentos</h1><span className="rounded-lg border border-primary/35 bg-primary/10 px-3 py-2 text-xs font-bold text-primary">WhatsApp</span></header>
  <div className="min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border border-border bg-card shadow-sm">
   <div className="grid h-full min-h-0 grid-cols-1 grid-rows-1 lg:grid-cols-[clamp(16rem,30%,21.25rem)_minmax(0,1fr)]">
    <aside className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden border-border bg-card lg:border-r">
     <div className="shrink-0 border-b border-border bg-muted/35 px-3 py-2">
      <div className="flex h-8 items-center justify-between"><p className="text-sm font-black text-foreground sm:text-base">Conversas</p></div>
      <div className="mt-1.5 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-1.5">
       {["Aguardando","Em atendimento"].map((label,index)=><button key={label} type="button" disabled className={`flex min-h-9 items-center justify-between gap-1.5 min-w-0 rounded-lg border px-2 py-2 text-[11px] font-bold ${index===0?"border-primary bg-primary-soft text-foreground":"border-border bg-card text-muted-foreground"}`}><span className="min-w-0 break-words leading-tight">{label}</span><span className="min-w-6 rounded-full bg-muted px-1.5 text-center text-[10px]">—</span></button>)}
       <button disabled type="button" aria-label="Mais situações" className="flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground"><ChevronDown size={16}/></button>
      </div>
      <div className="mt-1.5 grid grid-cols-2 gap-1.5">
       <button disabled type="button" className="flex min-h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-2 text-[11px] font-semibold"><MessageCircle size={14}/> Não lidas</button>
       <button disabled type="button" className="flex min-h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-2 text-[11px] font-semibold"><Clock3 size={14}/> Sem resposta</button>
      </div>
      <div className="relative mt-1.5"><Search size={16} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"/><input disabled aria-label="Buscar conversa" placeholder="Nome, telefone ou protocolo" className="h-9 w-full rounded-lg border border-border bg-card pl-8 pr-2 text-xs"/></div>
     </div>
     <div className="min-h-0 flex-1 overflow-hidden"><ConversationListSkeleton count={12}/></div>
    </aside>
    <section className="hidden h-full items-center justify-center bg-card lg:flex"><SelectConversationPlaceholder/></section>
   </div>
  </div>
 </div>;
}
