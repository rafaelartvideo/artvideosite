import { useState } from "react";
import { RotateCcw, Plus } from "lucide-react";
import { AdminButton, AdminCard, AdminDialog, BtnPrimary, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { AdminSelect, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { CrmHelp } from "@/features/customers/presentation/CrmUi";
import { situationFlowGroups, flowEnabled, specialEvents, quoteEvents } from "../domain/situation-flow.mjs";
import { createOrderSituation } from "@/features/order-situations/infrastructure/order-situations.repository";
import { generateUniqueSlug } from "@/shared/infrastructure/unique-slug.repository";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { notifyAdmin, isHexColor } from "@/shared/ui/admin/AdminFeedback";
import { formatDurationHours } from "@/shared/domain/formatters";
import { OrderSituationFields, type OrderSituationForm, type OrderSituationErrors } from "@/features/order-situations/presentation/OrderSituationFields";
import type { SelectedSituation } from "../infrastructure/service-types.repository";

export type SituationFlow = {enabled?: boolean; events?: Record<string,string|null>};
type Situation={id:string;name:string;slug?:string;automation_key?:string|null;color?:string|null;is_active?:boolean;hours?:number|null;sort_order?:number};
const specialSlugs=["descarte","equipamento-devolvido-sem-reparo","aguardando-retirada-sem-reparo","aguardando-descarte"];
export function ServiceTypeSituationFlow({value,onChange,situations,companyAutomatic,quote,disposal,disabled,canCreate,onReload,slaLinks,onLinkSla}:{value:SituationFlow;onChange:(value:SituationFlow)=>void;situations:Situation[];companyAutomatic:boolean;quote:boolean;disposal:boolean;disabled:boolean;canCreate:boolean;onReload:()=>Promise<Situation[]>;slaLinks:SelectedSituation[];onLinkSla?:(id:string)=>void}){
 const enabled=flowEnabled({situation_flow:value},companyAutomatic);
 const [section,setSection]=useState(0);
 const [newEvent,setNewEvent]=useState("");
 const [form,setForm]=useState<OrderSituationForm>({name:"",color:"#2563eb",hours:"",is_active:true,sort_order:0});
 const [fieldErrors,setFieldErrors]=useState<OrderSituationErrors>({});
 const [creating,setCreating]=useState(false);
 const positive=(hours:unknown)=>Number.isFinite(Number(hours))&&Number(hours)>0;
 const slaLabel=(s:Situation)=>{const link=slaLinks.find(l=>l.situation_id===s.id);const hours=link&&!link.use_default_hours?link.sla_hours:s.hours;return positive(hours)?formatDurationHours(Number(hours)):"Sem prazo";};
 const optionLabel=(s:Situation)=>s.name+" · "+slaLabel(s);
 const linkSla=(s:Situation|undefined)=>{if(s&&positive(s.hours)&&!slaLinks.some(l=>l.situation_id===s.id))onLinkSla?.(s.id);};
 const groups=situationFlowGroups.map(g=>({...g,events:g.events.filter(e=>disposal?["disposal_started","disposal_completed"].includes(String(e[0])):quote||!quoteEvents.includes(String(e[0])))})).filter(g=>g.events.length>0);
 const group=groups[Math.min(section,groups.length-1)];
 const update=(key:string,selected:string)=>{const events={...value.events};if(selected==="default")delete events[key];else events[key]=selected==="none"?null:selected;onChange({...value,enabled,events});};
 const create=async()=>{if(creating||!newEvent||disabled||!canCreate)return;
   const errors:OrderSituationErrors={};
   if(!form.name.trim())errors.name="Informe o nome da situação.";
   if(form.color&&!isHexColor(form.color))errors.color="Informe uma cor HEX válida.";
   if(form.hours!==""&&(!Number.isFinite(Number(form.hours))||Number(form.hours)<0))errors.hours="Informe um prazo de SLA válido.";
   if(!Number.isInteger(form.sort_order)||form.sort_order<0)errors.sort_order="Informe uma ordem de exibição válida.";
   setFieldErrors(errors);if(Object.keys(errors).length)return;
   const event=newEvent;setCreating(true);let saved=false;try{
    const slug=await generateUniqueSlug("os_situations",form.name.trim());
    await createOrderSituation({name:form.name.trim(),slug,color:form.color.trim().toUpperCase()||null,hours:form.hours===""?null:Number(form.hours),is_active:form.is_active,sort_order:form.sort_order});
    saved=true;
    const fresh=await onReload();const created=fresh.find(s=>s.slug===slug);
    if(!created)throw Error("Situação criada. Atualize a lista para vinculá-la.");
    if(created.is_active!==false){update(event,created.id);linkSla(created);}
    setNewEvent("");
    notifyAdmin(created.is_active===false?"Situação criada inativa; ative-a para utilizar no fluxo.":"Situação criada e selecionada no fluxo.","success");
   }catch(e){if(saved)setNewEvent("");notifyAdmin(systemErrorMessage(e),"error");}finally{setCreating(false);}
 };
 return <><AdminCard className="space-y-4 p-4 shadow-none">
 <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-1.5"><h3 className="text-sm font-bold">Fluxo de situação</h3><CrmHelp label="Fluxo de situação">Escolha a situação operacional que será aplicada quando cada evento acontecer. Tags especiais, como OS concluída, Cancelada, Retorno e Descarte, são independentes e continuam sendo geradas pelas ações reais da OS.</CrmHelp></div>{(enabled||disposal)&&<AdminButton variant="secondary" size="sm" disabled={disabled||creating} onClick={()=>{onChange({enabled:true,events:{}});setNewEvent("");}}><RotateCcw size={14}/> Restaurar padrão</AdminButton>}</div>
 {!disposal&&<FToggle label="Automatizar situações" checked={enabled} disabled={disabled||creating} onChange={enabled=>{onChange({...value,enabled});setNewEvent("");}}/>}
  {(enabled||disposal)&&<>
 <div className="flex flex-wrap gap-1 border-b border-border pb-2" role="group" aria-label="Etapas do fluxo">{groups.map((g,i)=><AdminButton key={g.label} size="sm" variant={g===group?"tertiary":"ghost"} aria-pressed={g===group} onClick={()=>{setSection(i);setNewEvent("");}}>{g.label}</AdminButton>)}</div>
 <div className="hidden grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] gap-2 px-0 text-xs font-semibold text-muted-foreground sm:grid"><span>Quando acontecer</span><span>Situação atribuída</span></div>
 <div className="divide-y divide-border">{group.events.map(([key,label,help,defaultKey,defaultLabel,initial])=>{
  const current=value.events?.[String(key)];
  const special=specialEvents.includes(String(key));
  const defaultSituation=situations.find(s=>special?s.slug===defaultKey:defaultKey!=null&&s.automation_key===defaultKey);
  const options=[{value:"default",label:(key==="unsolved"?String(defaultLabel):defaultSituation?optionLabel(defaultSituation):String(defaultLabel))+" (padrão)"},...(!initial?[{value:"none",label:"Não alterar situação"}]:[]),...situations.filter(s=>s.is_active!==false&&!specialSlugs.includes(s.slug||"")).map(s=>({value:s.id,label:optionLabel(s)}))];
  const selectedSituation=current===null?undefined:typeof current==="string"?situations.find(s=>s.id===current):key==="unsolved"?undefined:defaultSituation;
  const selectedLink=selectedSituation?slaLinks.find(l=>l.situation_id===selectedSituation.id):undefined;
  if(typeof current==="string"&&!options.some(o=>o.value===current))options.push({value:current,label:"Situação indisponível"});
  return <div key={String(key)} className="space-y-2 py-2.5"><div className="grid min-w-0 items-center gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]"><div className="flex min-w-0 items-center gap-1.5"><span className="text-sm font-semibold">{String(label)}</span><CrmHelp label={String(label)}>{String(help)}</CrmHelp></div><div className="flex min-w-0 items-center gap-2"><div className="min-w-0 flex-1"><AdminSelect ariaLabel={String(label)} disabled={disabled||creating} value={current===null?"none":current||"default"} options={options} onValueChange={selected=>{update(String(key),selected);linkSla(selected==="default"?defaultSituation: situations.find(s=>s.id===selected));}}/></div>{canCreate&&<AdminButton variant="tertiary" size="sm" ariaLabel={"Nova situação para "+label} disabled={disabled||creating} onClick={()=>{setNewEvent(String(key));setFieldErrors({});setForm({name:"",color:"#2563eb",hours:"",is_active:true,sort_order:Math.max(situations.length,...situations.map(s=>Number(s.sort_order??0)+1))});}}><Plus size={14}/></AdminButton>}</div></div>
  {selectedSituation&&positive(selectedSituation.hours)&&!selectedLink&&<p className="text-xs text-muted-foreground sm:pl-[45%]">SLA cadastrado: {formatDurationHours(Number(selectedSituation.hours))}. {onLinkSla?<button type="button" className="font-semibold text-primary underline" disabled={disabled||creating} onClick={()=>linkSla(selectedSituation)}>Vincular prazo ao atendimento</button>:"Prazo ainda não vinculado ao atendimento."}</p>}</div>;
 })}</div>
 {group.label==="Reparo"&&<p className="text-xs text-muted-foreground">Aguardando peça, Em reparo e Cliente avisado podem ser utilizados manualmente em Situações e SLA quando não houver um evento automático correspondente.</p>}
 </>}

 </AdminCard>
 {newEvent&&<AdminDialog open onClose={()=>{if(!creating)setNewEvent("");}} title="Nova situação" className="max-w-lg" minimizable={false}
 headerActions={<FToggle label="Ativa" checked={form.is_active} disabled={creating} onChange={is_active=>setForm(current=>({...current,is_active}))}/>}
 footer={<div className="flex justify-end gap-2"><BtnSecondary disabled={creating} onClick={()=>setNewEvent("")}>Cancelar</BtnSecondary><BtnPrimary loading={creating} disabled={disabled||creating} onClick={()=>void create()}>Salvar</BtnPrimary></div>}>
 <OrderSituationFields form={form} setForm={setForm} fieldErrors={fieldErrors} setFieldErrors={setFieldErrors} saving={creating}/>
 </AdminDialog>}
 </>;
}
