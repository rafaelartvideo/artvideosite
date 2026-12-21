import { useEffect, useRef, useState } from "react";
import { BookOpen, Check, Archive, Plus, RefreshCw, Database } from "lucide-react";
import { invokeUni } from "../infrastructure/uni-client";
import { BtnPrimary, BtnSecondary, Section } from "@/shared/ui/admin/AdminLayout";
type Entry={id:string;title:string;body:string;category:string;brand:string;model:string;component:string;source_url:string|null;source_kind:string;status:"draft"|"approved"|"archived";index_state?:"unindexed"|"pending"|"ready"|"failed";indexed_at?:string|null};
const initial={category:"",brand:"",model:"",component:"",title:"",content:"",source_url:"",source_kind:"validated_repair"};
export function UniKnowledgePanel({organizationId,global=false}:{organizationId:string;global?:boolean}){
 const [entries,setEntries]=useState<Entry[]>([]);
 const [indexAvailable,setIndexAvailable]=useState(false);
 const [form,setForm]=useState(global?{...initial,source_kind:"manual"}:initial);
 const [confirmed,setConfirmed]=useState(false);
 const [creating,setCreating]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const [feedback,setFeedback]=useState("");
 const generation=useRef(0),lock=useRef(false);
 const refresh=async()=>{
  const id=generation.current;setBusy(true);setError("");
  try{const data=await invokeUni({action:global?"uni_platform_global_list":"uni_knowledge_list",organization_id:organizationId});if(id===generation.current){setEntries(data.entries||[]);setIndexAvailable(data.index_available===true);}}
  catch(e){if(id===generation.current)setError(e instanceof Error?e.message:"Falha ao consultar base técnica.");}
  finally{if(id===generation.current)setBusy(false);}
 };
 useEffect(()=>{generation.current++;lock.current=false;setEntries([]);setIndexAvailable(false);setForm(global?{...initial,source_kind:"manual"}:initial);setConfirmed(false);setCreating(false);setFeedback("");void refresh();return()=>{generation.current++;};},[organizationId,global]);
 const save=async()=>{
  if(lock.current||busy||!confirmed||!form.title.trim()||!form.content.trim())return;
  lock.current=true;setBusy(true);setError("");setFeedback("");const id=generation.current;
  try{
   await invokeUni({action:global?"uni_platform_global_create":"uni_knowledge_create",organization_id:organizationId,...form,confirm_no_personal_data:confirmed});
   if(id!==generation.current)return;setForm(global?{...initial,source_kind:"manual"}:initial);setConfirmed(false);setCreating(false);setFeedback("Registro criado como rascunho. Revise antes de aprovar.");await refresh();
  }catch(e){if(id===generation.current)setError(e instanceof Error?e.message:"Falha ao salvar.");}
  finally{if(id===generation.current){setBusy(false);lock.current=false;}}
 };
 const review=async(entry:Entry,status:"approved"|"archived")=>{
  if(lock.current||busy)return;
  if(!window.confirm(status==="approved"?"Confirma a validação técnica, ausência de dados pessoais e autorização para uso na base técnica?":"Arquivar este conhecimento? Ele deixará de ser usado pelo Uni."))return;
  const id=generation.current;lock.current=true;setBusy(true);setError("");setFeedback("");
  try{await invokeUni({action:global?"uni_platform_global_review":"uni_knowledge_review",organization_id:organizationId,entry_id:entry.id,status,confirm_validated:status==="approved"});if(id===generation.current){setFeedback(status==="approved"?"Conhecimento aprovado.":"Conhecimento arquivado.");await refresh();}}
  catch(e){if(id===generation.current)setError(e instanceof Error?e.message:"Falha ao revisar.");}
  finally{if(id===generation.current){setBusy(false);lock.current=false;}}
 };
 const indexEntry=async(entry:Entry)=>{
  if(lock.current||busy||!indexAvailable||entry.status!=="approved"||entry.index_state==="ready"||entry.index_state==="pending")return;
  if(!window.confirm(global?"Indexar este registro global? O consumo será contabilizado nos créditos da Union.":"Indexar este registro aprovado? O consumo será contabilizado nos créditos da empresa."))return;
  const id=generation.current;lock.current=true;setBusy(true);setError("");setFeedback("");
  try{await invokeUni({action:global?"uni_platform_global_index":"uni_knowledge_index",organization_id:organizationId,entry_id:entry.id,confirm_index:true});if(id===generation.current){await refresh();setFeedback("Conhecimento indexado.");}}
  catch(e){if(id===generation.current){const message=e instanceof Error?e.message:"Falha na indexação.";await refresh();if(id===generation.current)setError(message);}}
  finally{if(id===generation.current){setBusy(false);lock.current=false;}}
 };
 const inputClass="w-full rounded-md border border-border bg-background px-3 py-2 text-sm";
 return <Section title={global?"Conhecimento técnico global da Union":"Conhecimento técnico da empresa"} actions={<div className="flex gap-2"><BtnSecondary disabled={busy} onClick={()=>void refresh()}><RefreshCw size={14}/> Atualizar</BtnSecondary><BtnPrimary disabled={busy} onClick={()=>setCreating(!creating)}><Plus size={15}/> Novo</BtnPrimary></div>}>
  <div className="space-y-4">
   <p className="text-xs text-muted-foreground">Cadastre somente reparos confirmados, procedimentos e documentação autorizada. Os rascunhos não serão consultados pela IA. {global?"A base global aceita somente documentação autorizada, nunca casos privados de clientes.":"A base privada não é compartilhada com outras empresas."}</p>
   {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}{feedback&&<p role="status" className="text-sm text-emerald-600">{feedback}</p>}
   {creating&&<form onSubmit={e=>{e.preventDefault();void save();}} className="space-y-3 rounded-lg border border-border p-3">
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{(["category","brand","model","component"] as const).map((k,i)=><label key={k} className="space-y-1 text-xs font-medium"><span>{["Equipamento","Marca","Modelo/chassi","Componente"][i]}</span><input className={inputClass} maxLength={100} value={form[k]} onChange={e=>setForm(old=>({...old,[k]:e.target.value}))}/></label>)}</div>
    <label className="block space-y-1 text-xs font-medium"><span>Tipo de conhecimento</span><select className={inputClass} value={form.source_kind} onChange={e=>setForm(old=>({...old,source_kind:e.target.value}))}>{!global&&<option value="validated_repair">Reparo validado</option>}<option value="procedure">Procedimento técnico</option><option value="manual">Manual</option><option value="bulletin">Boletim técnico</option></select></label>
    <label className="block space-y-1 text-xs font-medium"><span>Título *</span><input required className={inputClass} value={form.title} maxLength={180} onChange={e=>setForm(old=>({...old,title:e.target.value}))}/></label>
    <label className="block space-y-1 text-xs font-medium"><span>Sintomas, testes confirmados e solução *</span><textarea required rows={5} className={inputClass} value={form.content} maxLength={6000} onChange={e=>{setForm(old=>({...old,content:e.target.value}));setConfirmed(false);}}/></label>
    <label className="block space-y-1 text-xs font-medium"><span>Fonte oficial (HTTPS)</span><input type="url" required={global} className={inputClass} value={form.source_url} maxLength={1000} onChange={e=>setForm(old=>({...old,source_url:e.target.value}))}/></label>
    <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Confirmei que não há dados pessoais de clientes ou terceiros e que tenho autorização para utilizar este conteúdo.</label>
    <div className="flex justify-end gap-2"><BtnSecondary onClick={()=>setCreating(false)}>Cancelar</BtnSecondary><button type="submit" disabled={busy||!confirmed||!form.title.trim()||!form.content.trim()} className="rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50">Salvar rascunho</button></div>
   </form>}
   <div className="space-y-2">{!entries.length?<p className="py-5 text-center text-sm text-muted-foreground">{busy?"Preparando conhecimento…":"Nenhum conhecimento cadastrado."}</p>:entries.map(e=><article key={e.id} className="rounded-lg border border-border p-3"><div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-2"><BookOpen size={16} className="text-primary"/><strong className="text-sm">{e.title}</strong></div><span className="rounded border border-border px-2 py-1 text-xs">{e.status==="approved"?"Aprovado":e.status==="archived"?"Arquivado":"Rascunho"}</span></div><p className="mt-1 text-xs text-muted-foreground">{[e.category,e.brand,e.model,e.component].filter(Boolean).join(" · ")}</p><p className="mt-2 whitespace-pre-wrap break-words text-sm">{e.body}</p>{e.source_url?.startsWith("https://")&&<a className="mt-2 block text-xs text-primary underline" href={e.source_url} target="_blank" rel="noopener noreferrer">Fonte</a>}{e.status==="approved"&&<p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground"><Database size={13}/>{e.index_state==="ready"?"Indexado":e.index_state==="pending"?"Indexação pendente de conciliação":e.index_state==="failed"?"Indexação não concluída":"Busca textual · aguardando indexação"}</p>}{e.status!=="archived"&&<div className="mt-3 flex flex-wrap justify-end gap-2">{e.status==="draft"&&<BtnPrimary disabled={busy} onClick={()=>void review(e,"approved")}><Check size={14}/> Aprovar</BtnPrimary>}{e.status==="approved"&&indexAvailable&&e.index_state!=="ready"&&e.index_state!=="pending"&&<BtnSecondary disabled={busy} onClick={()=>void indexEntry(e)}><Database size={14}/> Indexar</BtnSecondary>}<BtnSecondary disabled={busy} onClick={()=>void review(e,"archived")}><Archive size={14}/> Arquivar</BtnSecondary></div>}</article>)}</div>
  </div>
 </Section>;
}
