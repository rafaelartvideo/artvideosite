import { useState } from "react";
import { RotateCcw, Plus } from "lucide-react";
import { AdminButton, AdminCard } from "@/shared/ui/admin/AdminLayout";
import { AdminSelect, FInput, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { CrmHelp } from "@/features/customers/presentation/CrmUi";
import { situationFlowGroups, flowEnabled, specialEvents, quoteEvents } from "../domain/situation-flow.mjs";
import { createOrderSituation } from "@/features/order-situations/infrastructure/order-situations.repository";
import { generateUniqueSlug } from "@/shared/infrastructure/unique-slug.repository";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";

export type SituationFlow = {enabled?: boolean; events?: Record<string,string|null>};
type Situation={id:string;name:string;slug?:string;automation_key?:string|null;color?:string|null;is_active?:boolean;hours?:number|null};
const specialSlugs=["descarte","equipamento-devolvido-sem-reparo","aguardando-retirada-sem-reparo","aguardando-descarte"];
export function ServiceTypeSituationFlow({value,onChange,situations,companyAutomatic,quote,disposal,disabled,canCreate,onReload}:{value:SituationFlow;onChange:(value:SituationFlow)=>void;situations:Situation[];companyAutomatic:boolean;quote:boolean;disposal:boolean;disabled:boolean;canCreate:boolean;onReload:()=>Promise<Situation[]>}){
 const enabled=flowEnabled({situation_flow:value},companyAutomatic);
 const [section,setSection]=useState(0);
 const [newEvent,setNewEvent]=useState("");
 const [name,setName]=useState(""),[color,setColor]=useState("#2563eb"),[creating,setCreating]=useState(false);
 const groups=situationFlowGroups.map(g=>({...g,events:g.events.filter(e=>disposal?["disposal_started","disposal_completed"].includes(String(e[0])):quote||!quoteEvents.includes(String(e[0])))})).filter(g=>g.events.length>0);
 const group=groups[Math.min(section,groups.length-1)];
 const update=(key:string,selected:string)=>{const events={...value.events};if(selected==="default")delete events[key];else events[key]=selected==="none"?null:selected;onChange({...value,enabled,events});};
 const create=async()=>{if(!name.trim()||creating||!newEvent||disabled||!canCreate)return;setCreating(true);try{
   const slug=await generateUniqueSlug("os_situations",name.trim());
   await createOrderSituation({name:name.trim(),slug,color,hours:null,is_active:true,sort_order:situations.length});
   const fresh=await onReload();const created=fresh.find(s=>s.slug===slug);
   if(!created)throw Error("Situação criada. Atualize a lista para vinculá-la.");
   update(newEvent,created.id);setNewEvent("");setName("");
 }catch(e){notifyAdmin(systemErrorMessage(e),"error");}finally{setCreating(false);}};
 return <AdminCard className="space-y-4 p-4 shadow-none">
 <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-1.5"><h3 className="text-sm font-bold">Fluxo de situação</h3><CrmHelp label="Fluxo de situação">Escolha a situação operacional que será aplicada quando cada evento acontecer. Tags especiais, como OS concluída, Cancelada, Retorno e Descarte, são independentes e continuam sendo geradas pelas ações reais da OS.</CrmHelp></div>{(enabled||disposal)&&<AdminButton variant="secondary" size="sm" disabled={disabled||creating} onClick={()=>{onChange({enabled:true,events:{}});setNewEvent("");}}><RotateCcw size={14}/> Restaurar padrão</AdminButton>}</div>
 {!disposal&&<FToggle label="Automatizar situações" checked={enabled} disabled={disabled||creating} onChange={enabled=>{onChange({...value,enabled});setNewEvent("");}}/>}
  {(enabled||disposal)&&<>
 <div className="flex flex-wrap gap-1 border-b border-border pb-2" role="group" aria-label="Etapas do fluxo">{groups.map((g,i)=><AdminButton key={g.label} size="sm" variant={g===group?"tertiary":"ghost"} aria-pressed={g===group} onClick={()=>{setSection(i);setNewEvent("");}}>{g.label}</AdminButton>)}</div>
 <div className="hidden grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] gap-2 px-0 text-xs font-semibold text-muted-foreground sm:grid"><span>Quando acontecer</span><span>Situação atribuída</span></div>
 <div className="divide-y divide-border">{group.events.map(([key,label,help,defaultKey,defaultLabel,initial])=>{
  const current=value.events?.[String(key)];
  const special=specialEvents.includes(String(key));
  const defaultSituation=situations.find(s=>special?s.slug===defaultKey:defaultKey!=null&&s.automation_key===defaultKey);
  const options=[{value:"default",label:(key==="unsolved"?String(defaultLabel):defaultSituation?.name||String(defaultLabel))+" (padrão)"},...(!initial?[{value:"none",label:"Não alterar situação"}]:[]),...situations.filter(s=>s.is_active!==false&&!specialSlugs.includes(s.slug||"")).map(s=>({value:s.id,label:s.name}))];
  if(typeof current==="string"&&!options.some(o=>o.value===current))options.push({value:current,label:"Situação indisponível"});
  return <div key={String(key)} className="space-y-2 py-2.5"><div className="grid min-w-0 items-center gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]"><div className="flex min-w-0 items-center gap-1.5"><span className="text-sm font-semibold">{String(label)}</span><CrmHelp label={String(label)}>{String(help)}</CrmHelp></div><div className="flex min-w-0 items-center gap-2"><div className="min-w-0 flex-1"><AdminSelect ariaLabel={String(label)} disabled={disabled||creating} value={current===null?"none":current||"default"} options={options} onValueChange={selected=>update(String(key),selected)}/></div>{canCreate&&<AdminButton variant="tertiary" size="sm" ariaLabel={"Nova situação para "+label} disabled={disabled||creating} onClick={()=>{setNewEvent(String(key));setName("");}}><Plus size={14}/></AdminButton>}</div></div>
  {newEvent===key&&<div className="grid items-end gap-2 rounded-md border border-border p-3 sm:grid-cols-[minmax(0,1fr)_5rem_auto_auto]"><FInput label="Nova situação" value={name} maxLength={100} disabled={creating} onChange={e=>setName(e.target.value)}/><FInput label="Cor" type="color" value={color} onChange={e=>setColor(e.target.value)}/><AdminButton variant="secondary" disabled={creating} onClick={()=>setNewEvent("")}>Cancelar</AdminButton><AdminButton disabled={!name.trim()||creating} loading={creating} onClick={()=>void create()}>Criar</AdminButton></div>}</div>;
 })}</div>
 {group.label==="Reparo"&&<p className="text-xs text-muted-foreground">Aguardando peça, Em reparo e Cliente avisado podem ser utilizados manualmente em Situações e SLA quando não houver um evento automático correspondente.</p>}
 </>}

 </AdminCard>;
}
