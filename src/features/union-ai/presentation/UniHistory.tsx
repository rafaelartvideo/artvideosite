import { useEffect, useRef, useState } from "react";
import { Check, PanelLeftClose, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { AdminButton, AdminIconButton } from "@/shared/ui/admin/AdminLayout";
import { LoadingState } from "@/shared/ui/admin/AdminFeedback";
import { groupThreads } from "../domain/uni-chat-view.mjs";

export type UniThread={id:string;title:string;updated_at:string};
export function UniHistory({threads,activeId,loading,failed,disabled,onSearch,onOpen,onNew,onRename,onDelete,onCollapse}:{
 threads:UniThread[];activeId:string|null;loading:boolean;failed?:boolean;disabled:boolean;onSearch:(query:string)=>Promise<void>;onOpen:(thread:UniThread)=>void;onNew:()=>void;
 onRename:(thread:UniThread,title:string)=>Promise<boolean>;onDelete:(thread:UniThread)=>void;onCollapse:()=>void;
}){
 const [query,setQuery]=useState(""),[editing,setEditing]=useState<string|null>(null),[title,setTitle]=useState("");
 const typed=useRef(false);
 useEffect(()=>{
  if(!typed.current)return;
  const timer=window.setTimeout(()=>{void onSearch(query);},350);
  return ()=>window.clearTimeout(timer);
 },[query]);
 const field="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40";
 // No computador aparecem ao passar o mouse ou ao focar, sem roubar largura do título.
 const icon="!size-7 md:!hidden md:group-focus-within:!inline-flex md:group-hover:!inline-flex";
 return <div className="flex h-full min-h-0 flex-col">
  <div className="flex items-center gap-2 border-b border-border px-3 py-2">
   <AdminButton size="sm" variant="secondary" className="flex-1" disabled={disabled} onClick={onNew}><Plus size={14}/> Nova conversa</AdminButton>
   <AdminIconButton variant="ghost" ariaLabel="Recolher histórico" title="Recolher histórico" onClick={onCollapse}><PanelLeftClose size={15}/></AdminIconButton>
  </div>
  <form className="relative px-3 py-2" onSubmit={e=>{e.preventDefault();void onSearch(query);}}>
   <Search size={14} aria-hidden="true" className="pointer-events-none absolute left-5 top-1/2 -translate-y-1/2 text-muted-foreground"/>
   <input aria-label="Pesquisar no histórico" type="search" value={query} maxLength={60} onChange={e=>{typed.current=true;setQuery(e.target.value);}} placeholder="Pesquisar conversas" className={`${field} w-full pl-7`}/>
  </form>
  <nav aria-label="Conversas recentes" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3">
   {loading&&!threads.length?<LoadingState text="Carregando conversas..."/>
    :failed&&!threads.length?<div className="space-y-2 px-1 py-4 text-center text-xs text-muted-foreground"><p role="alert">Não foi possível carregar as conversas.</p><AdminButton size="sm" variant="secondary" onClick={()=>void onSearch(query)}>Tentar novamente</AdminButton></div>
    :!threads.length?<p className="px-1 py-2 text-xs text-muted-foreground">{query?"Nenhuma conversa encontrada.":"Suas conversas aparecem aqui."}</p>
    :(groupThreads(threads) as {label:string;items:UniThread[]}[]).map(group=><section key={group.label} className="mt-2 first:mt-0">
     <h3 className="px-1 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{group.label}</h3>
     <ul>{group.items.map(thread=><li key={thread.id}>
      {editing===thread.id?<form className="flex min-w-0 items-center gap-1 py-0.5" onSubmit={async e=>{e.preventDefault();if(await onRename(thread,title))setEditing(null);}}>
       <input autoFocus aria-label="Nome da conversa" value={title} maxLength={100} onChange={e=>setTitle(e.target.value)} className={field}/>
       <AdminIconButton variant="ghost" type="submit" className="!size-7" ariaLabel="Salvar nome" title="Salvar" disabled={disabled||!title.trim()}><Check size={14}/></AdminIconButton>
       <AdminIconButton variant="ghost" className="!size-7" ariaLabel="Cancelar" title="Cancelar" onClick={()=>setEditing(null)}><X size={14}/></AdminIconButton>
      </form>
      :<div className={`group flex items-center gap-0.5 rounded-md ${thread.id===activeId?"bg-muted":"hover:bg-muted/60"}`}>
       <button type="button" disabled={disabled} aria-current={thread.id===activeId?"true":undefined} title={thread.title} onClick={()=>onOpen(thread)} className={`motion-interactive min-w-0 flex-1 truncate rounded-md px-2 py-1.5 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${thread.id===activeId?"font-semibold text-foreground":"text-muted-foreground hover:text-foreground"}`}>{thread.title}</button>
       <AdminIconButton variant="ghost" className={icon} ariaLabel="Renomear conversa" title="Renomear" disabled={disabled} onClick={()=>{setEditing(thread.id);setTitle(thread.title);}}><Pencil size={13}/></AdminIconButton>
       <AdminIconButton variant="ghost" className={icon} ariaLabel="Excluir conversa" title="Excluir" disabled={disabled} onClick={()=>onDelete(thread)}><Trash2 size={13}/></AdminIconButton>
      </div>}
     </li>)}</ul>
    </section>)}
  </nav>
 </div>;
}
