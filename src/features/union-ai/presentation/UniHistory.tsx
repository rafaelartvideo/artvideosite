import { useState } from "react";
import { Check, Pencil, Search, Trash2, X } from "lucide-react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";

export type UniThread={id:string;title:string;updated_at:string};
export function UniHistory({threads,loading,disabled,onSearch,onOpen,onRename,onDelete}:{threads:UniThread[];loading:boolean;disabled:boolean;onSearch:(query:string)=>Promise<void>;onOpen:(thread:UniThread)=>void;onRename:(thread:UniThread,title:string)=>Promise<boolean>;onDelete:(thread:UniThread)=>void}){
 const [query,setQuery]=useState(""),[editing,setEditing]=useState<string|null>(null),[title,setTitle]=useState("");
 const field="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-sm";
 return <div className="space-y-2 border-b border-border px-4 py-3">
  <form className="flex gap-2" onSubmit={e=>{e.preventDefault();void onSearch(query);}}>
   <input aria-label="Pesquisar no histórico" value={query} maxLength={60} onChange={e=>setQuery(e.target.value)} placeholder="Pesquisar nas conversas..." className={field}/>
   <AdminButton variant="secondary" size="sm" type="submit" disabled={loading}><Search size={14}/> Buscar</AdminButton>
  </form>
  <div className="max-h-52 overflow-y-auto">
   {loading?<p className="text-xs text-muted-foreground">Carregando conversas…</p>:!threads.length?<p className="text-xs text-muted-foreground">Nenhuma conversa encontrada.</p>:threads.map(thread=><div key={thread.id} className="flex items-center justify-between gap-2 border-b border-border py-1.5 last:border-0">
    {editing===thread.id?<form className="flex min-w-0 flex-1 gap-1" onSubmit={async e=>{e.preventDefault();if(await onRename(thread,title))setEditing(null);}}>
     <input autoFocus aria-label="Nome da conversa" value={title} maxLength={100} onChange={e=>setTitle(e.target.value)} className={field}/>
     <AdminButton variant="ghost" size="sm" type="submit" aria-label="Salvar nome" disabled={disabled||!title.trim()}><Check size={14}/></AdminButton>
     <AdminButton variant="ghost" size="sm" aria-label="Cancelar" onClick={()=>setEditing(null)}><X size={14}/></AdminButton>
    </form>:<>
     <button type="button" disabled={disabled} onClick={()=>onOpen(thread)} className="motion-interactive min-w-0 flex-1 truncate text-left text-sm hover:text-primary">{thread.title}</button>
     <AdminButton variant="ghost" size="sm" aria-label="Renomear conversa" title="Renomear" disabled={disabled} onClick={()=>{setEditing(thread.id);setTitle(thread.title);}}><Pencil size={14}/></AdminButton>
     <AdminButton variant="ghost" size="sm" aria-label="Excluir conversa" title="Excluir" disabled={disabled} onClick={()=>onDelete(thread)}><Trash2 size={14} className="text-destructive"/></AdminButton>
    </>}
   </div>)}
  </div>
 </div>;
}
