import { useEffect, useRef, useState } from "react";
import { Bot, Camera, ImagePlus, Send, Plus, Sparkles, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { UniMascot } from "./UniMascot";
type Message={role:"user"|"assistant";text:string;model?:string};
export function UniChatPanel({organizationId,orderId,technicianContext=false}:{organizationId:string;orderId?:string;technicianContext?:boolean}){
 const [messages,setMessages]=useState<Message[]>([]);
 const [draft,setDraft]=useState("");
 const [photo,setPhoto]=useState<string|null>(null);
 const [advanced,setAdvanced]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const [reading,setReading]=useState(false);
 const generation=useRef(0),gallery=useRef<HTMLInputElement>(null),camera=useRef<HTMLInputElement>(null),end=useRef<HTMLDivElement>(null);
 useEffect(()=>{generation.current++;setMessages([]);setDraft("");setPhoto(null);setError("");setBusy(false);setReading(false);return ()=>{generation.current++;};},[organizationId,orderId]);
 useEffect(()=>{end.current?.scrollIntoView({block:"nearest"});},[messages,busy]);
 const attach=async(file?:File)=>{
  if(!file||busy)return;
  if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>1_450_000){setError("Selecione JPG, PNG ou WEBP de até 1,45 MB.");return;}
  const id=generation.current;setReading(true);setError("");
  try{
   const data=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=reject;reader.readAsDataURL(file);});
   if(id===generation.current)setPhoto(data);
  }catch{if(id===generation.current)setError("Não foi possível abrir a imagem.");}
  finally{if(id===generation.current)setReading(false);}
 };
 const send=async(question=draft)=>{
  if(busy||reading||!question.trim())return;
  const id=++generation.current;
  const text=question.trim().slice(0,4000);
  const previous=messages.slice(-6);
  setBusy(true);setError("");setDraft("");setMessages(old=>[...old,{role:"user",text}]);
  try{
   const {data,error:invokeError}=await supabase.functions.invoke("union-ai-text",{body:{action:"uni_chat",organization_id:organizationId,order_id:orderId,technician_context:technicianContext,message:text,history:previous.map(({role,text})=>({role,text})),image:photo,advanced}});
   if(id!==generation.current)return;
   if(invokeError){let msg="Não foi possível consultar o Uni.";try{msg=(await (invokeError as any).context?.json())?.error||msg;}catch{/* no body */}throw Error(msg);}
   if(!data?.success||!data.text)throw Error(data?.error||"Resposta indisponível.");
   setMessages(old=>[...old,{role:"assistant",text:data.text,model:data.model}]);setPhoto(null);
   window.dispatchEvent(new CustomEvent("union-ai-consumption",{detail:{organizationId}}));
  }catch(e){if(id===generation.current){setMessages(old=>old.slice(0,-1));setDraft(text);setError(e instanceof Error?e.message:"Falha na consulta.");}}
  finally{if(id===generation.current)setBusy(false);}
 };
 return <section className="flex min-h-[480px] flex-col rounded-xl border border-border bg-card">
  <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
   <div className="flex items-center gap-2"><Bot size={20} className="text-primary"/><div><h2 className="font-bold">Uni — Assistente técnico</h2><p className="text-xs text-muted-foreground">{orderId?"Contexto da OS selecionada":"Dúvidas sobre equipamentos, marcas e modelos"}</p></div></div>
   <button type="button" disabled={busy||reading} onClick={()=>{generation.current++;setMessages([]);setDraft("");setPhoto(null);setError("");}} className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs"><Plus size={14}/> Nova conversa</button>
  </header>
  <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 py-5">
   <div className="mx-auto flex w-full max-w-2xl flex-col items-center gap-2">
    <UniMascot busy={busy}/>
    <p role="status" className="text-xs text-muted-foreground">{busy?(photo?"Analisando imagem e contexto…":"Analisando sua dúvida…"):"Pronto para auxiliar no diagnóstico"}</p>
   </div>
   {!messages.length&&<div className="mx-auto flex max-w-xl flex-wrap justify-center gap-2">{(orderId?["Analise esta OS e sugira os próximos testes seguros","Quais são as hipóteses de defeito?"]:["Preciso de ajuda para diagnosticar um equipamento","Como identificar um componente pela foto?"]).map(s=><button type="button" key={s} disabled={busy||reading} onClick={()=>void send(s)} className="rounded-lg border border-border px-3 py-2 text-xs hover:bg-muted">{s}</button>)}</div>}
   <div className="mx-auto flex max-h-[48vh] w-full max-w-3xl flex-col gap-3 overflow-y-auto" aria-live="polite">
    {messages.map((m,i)=><div key={i} className={m.role==="user"?"ml-auto max-w-[85%] rounded-xl bg-primary px-3 py-2 text-sm text-primary-foreground":"mr-auto max-w-[95%] rounded-xl border border-border bg-muted/20 px-3 py-2 text-sm"}><div className="whitespace-pre-wrap break-words">{m.text}</div>{m.model&&<p className="mt-2 text-[10px] text-muted-foreground">Uni · {m.model}</p>}</div>)}
    <div ref={end}/>
   </div>
  </div>
  <form className="border-t border-border p-3" onSubmit={e=>{e.preventDefault();void send();}}>
   <div className="mx-auto max-w-3xl space-y-2">
    {error&&<p role="alert" className="text-xs text-destructive">{error}</p>}
    {photo&&<div className="flex items-center gap-2"><img src={photo} alt="Imagem selecionada" className="h-14 w-14 rounded-md object-cover"/><button type="button" disabled={busy} onClick={()=>setPhoto(null)} aria-label="Remover foto"><X size={16}/></button></div>}
    <div className="flex items-end gap-2"><textarea aria-label="Dúvida técnica" value={draft} onChange={e=>setDraft(e.target.value)} maxLength={4000} rows={2} disabled={busy} placeholder="Descreva o defeito, modelo ou resultado de um teste..." className="min-w-0 flex-1 resize-none rounded-lg border border-border bg-background p-3 text-sm"/><button type="submit" disabled={busy||reading||!draft.trim()} aria-label="Enviar" className="rounded-lg bg-primary p-3 text-primary-foreground disabled:opacity-50"><Send size={18}/></button></div>
    <div className="flex flex-wrap items-center justify-between gap-2">
     <div className="flex gap-2"><input ref={camera} hidden type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={e=>{void attach(e.target.files?.[0]);e.target.value="";}}/><input ref={gallery} hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{void attach(e.target.files?.[0]);e.target.value="";}}/>
      <button type="button" disabled={busy||reading} onClick={()=>camera.current?.click()} className="flex items-center gap-1 rounded-md border border-border px-2 py-1.5 text-xs"><Camera size={14}/> Câmera</button>
      <button type="button" disabled={busy||reading} onClick={()=>gallery.current?.click()} className="flex items-center gap-1 rounded-md border border-border px-2 py-1.5 text-xs"><ImagePlus size={14}/> Galeria</button></div>
     <label className="flex items-center gap-1.5 text-xs"><Sparkles size={14}/><input type="checkbox" checked={advanced} disabled={busy} onChange={e=>setAdvanced(e.target.checked)}/> Modo avançado</label>
    </div>
    <p className="text-[11px] text-muted-foreground">Não envie dados pessoais. Confirme hipóteses antes de reparar. Conversa temporária nesta versão.</p>
   </div>
  </form>
 </section>;
}
