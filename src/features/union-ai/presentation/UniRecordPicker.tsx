import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Eye, FileText, Film, Paperclip, RefreshCw, Search } from "lucide-react";
import { AdminButton, AdminDialog, AdminIconButton } from "@/shared/ui/admin/AdminLayout";
import { UnionWhatsAppMediaViewer } from "@/features/whatsapp-channels/presentation/UnionWhatsAppMediaViewer";
import { listUniRecords, searchUniOrders, type UniOrderChoice, type UniRecordItem, type UniRecordList } from "../infrastructure/uni-records.repository";

export type UniPickedRecords={orderId:string;orderNumber:string;items:UniRecordItem[]};
export const uniRecordKey=(item:{source:string;id:string})=>item.source+":"+item.id;
const TYPES:Record<string,string>={image:"Imagem",pdf:"PDF",xml:"XML",video:"Vídeo",file:"Arquivo"};
const size=(bytes:number|null)=>!bytes?"":bytes<1_000_000?Math.max(1,Math.round(bytes/1000))+" KB":(bytes/1_000_000).toFixed(1).replace(".",",")+" MB";
const day=(value:string|null)=>value?new Date(value).toLocaleDateString("pt-BR"):"";

function Status({text}:{text:string}){return <p role="status" className="py-8 text-center text-sm text-muted-foreground">{text}</p>;}

/** Seletor dos registros que a OS já guarda. Abrir, navegar e visualizar não envia nada para a IA. */
export function UniRecordPicker({organizationId,orderId,initial,limit,onClose,onAttach}:{
 organizationId:string;orderId?:string;initial:UniPickedRecords|null;limit:number;onClose:()=>void;onAttach:(picked:UniPickedRecords)=>void;
}){
 const [chosen,setChosen]=useState<string>(orderId||initial?.orderId||"");
 const [list,setList]=useState<UniRecordList|null>(null),[error,setError]=useState(""),[attempt,setAttempt]=useState(0);
 const [selected,setSelected]=useState<Map<string,UniRecordItem>>(()=>new Map((initial&&(!orderId||initial.orderId===orderId)?initial.items:[]).map(item=>[uniRecordKey(item),item])));
 const [viewing,setViewing]=useState<UniRecordItem|null>(null);
 const [term,setTerm]=useState(""),[orders,setOrders]=useState<UniOrderChoice[]|null>(null);
 const anchor=useRef<HTMLSpanElement>(null),[host,setHost]=useState<HTMLElement|null>(null);
 useLayoutEffect(()=>{const node=anchor.current;if(node)setHost(node.closest<HTMLElement>('[data-admin-dialog-content="true"]')||node.ownerDocument.body);},[list]);
 useEffect(()=>{
  if(!chosen)return;
  const controller=new AbortController();setList(null);setError("");
  listUniRecords(organizationId,chosen,controller.signal).then(setList).catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Não foi possível carregar os registros.");});
  return ()=>controller.abort();
 },[organizationId,chosen,attempt]);
 useEffect(()=>{
  if(chosen)return;
  let active=true;setError("");
  const timer=setTimeout(()=>{searchUniOrders(organizationId,term).then(found=>{if(active)setOrders(found);}).catch(e=>{if(active)setError(e.message);});},250);
  return ()=>{active=false;clearTimeout(timer);};
 },[organizationId,chosen,term,attempt]);
 const max=Math.min(limit,list?.max??limit);
 const toggle=(item:UniRecordItem)=>setSelected(old=>{
  const next=new Map(old),key=uniRecordKey(item);
  if(next.has(key))next.delete(key);else if(next.size<max)next.set(key,item);
  return next;
 });
 const count=selected.size;
 return <AdminDialog open onClose={onClose} title={list?`Registros da OS · ${list.order.number}`:"Registros da OS"} className="max-w-3xl"
  footer={chosen&&list?<div className="flex w-full flex-wrap items-center justify-between gap-2">
   <p role="status" className="text-xs text-muted-foreground">{count} de {max} selecionado(s). Os arquivos só são enviados à IA quando você mandar a mensagem.</p>
   <AdminButton size="sm" disabled={!count} onClick={()=>onAttach({orderId:list.order.id,orderNumber:list.order.number,items:[...selected.values()]})}><Paperclip size={14}/> Anexar ao Uni</AdminButton>
  </div>:undefined}>
  <span ref={anchor} hidden/>
  {error&&<div role="alert" className="mb-3 flex flex-wrap items-center gap-2 text-sm text-destructive">{error}<AdminButton variant="secondary" size="sm" onClick={()=>setAttempt(v=>v+1)}><RefreshCw size={14}/> Tentar novamente</AdminButton></div>}
  {!chosen?<div className="space-y-3">
    <label className="flex items-center gap-2 rounded-lg border border-border bg-background px-3 focus-within:border-primary/60"><Search size={15} className="shrink-0 text-muted-foreground"/>
     <input autoFocus aria-label="Número da OS" value={term} onChange={e=>setTerm(e.target.value)} placeholder="Número da OS" className="h-10 min-w-0 flex-1 !border-0 !bg-transparent text-sm !shadow-none outline-none focus-visible:!ring-0"/></label>
    {!orders&&!error?<Status text="Carregando ordens de serviço..."/>:orders&&!orders.length?<Status text="Nenhuma OS encontrada para o seu perfil."/>:
     <ul className="divide-y divide-border rounded-lg border border-border">{orders?.map(order=><li key={order.id}>
      <button type="button" onClick={()=>{setSelected(new Map());setChosen(order.id);}} className="motion-interactive flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-muted">
       <span className="font-semibold">{order.number}</span><span className="truncate text-xs text-muted-foreground">{order.detail}</span></button>
     </li>)}</ul>}
   </div>
  :!list?!error&&<Status text="Carregando registros da OS..."/>:<div className="space-y-4">
    {!orderId&&<AdminButton variant="secondary" size="sm" onClick={()=>{setChosen("");setList(null);setSelected(new Map());}}><ArrowLeft size={14}/> Escolher outra OS</AdminButton>}
    {!!list.unavailable.length&&<p role="status" className="text-xs text-muted-foreground">Não foi possível carregar: {list.unavailable.join(", ")}.</p>}
    {!list.groups.length&&<Status text="Esta OS não tem registros disponíveis para o seu perfil."/>}
    {list.groups.map(group=><section key={group.key} aria-label={group.label}>
     <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">{group.label} <span className="font-normal">({group.items.length})</span></h3>
     <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">{group.items.map(item=>{
      const key=uniRecordKey(item),marked=selected.has(key),blocked=!item.analyzable||(!marked&&count>=max);
      return <li key={key} className={`flex items-center gap-3 rounded-lg border p-2 ${marked?"border-primary bg-primary-soft":"border-border bg-card"}`}>
       <label className={`flex min-w-0 flex-1 items-center gap-3 ${blocked?"cursor-not-allowed":"cursor-pointer"}`}>
        <input type="checkbox" className="size-4 shrink-0 accent-[var(--primary)]" checked={marked} disabled={blocked} onChange={()=>toggle(item)} aria-label={`Selecionar ${item.name}`}/>
        {item.type==="image"?<img src={item.url} alt="" loading="lazy" className="size-14 shrink-0 rounded-md border border-border object-cover"/>
         :<span className="flex size-14 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground">{item.type==="video"?<Film size={20}/>:<FileText size={20}/>}</span>}
        <span className="min-w-0 text-xs">
         <span className="block truncate font-semibold text-foreground" title={item.name}>{item.name}</span>
         <span className="block truncate text-muted-foreground" title={item.origin}>{item.origin}</span>
         <span className="block text-muted-foreground">{[TYPES[item.type],day(item.date),size(item.size)].filter(Boolean).join(" · ")}</span>
         {!item.analyzable&&<span className="block text-muted-foreground">{item.type==="video"||item.type==="file"?"O Uni não analisa este tipo":"Análise não liberada"}</span>}
        </span>
       </label>
       <AdminIconButton variant="ghost" ariaLabel={`Visualizar ${item.name}`} title="Visualizar" onClick={()=>setViewing(item)}><Eye size={16}/></AdminIconButton>
      </li>;
     })}</ul>
    </section>)}
   </div>}
  {viewing&&host&&createPortal(<UnionWhatsAppMediaViewer url={viewing.url} name={viewing.name} type={viewing.type==="image"?"image":viewing.type==="video"?"video":"file"}
    pdfSource={viewing.type==="pdf"?viewing.url:undefined} onClose={()=>setViewing(null)} placement={host===host.ownerDocument.body?"viewport":"drawer"}/>,host)}
 </AdminDialog>;
}
