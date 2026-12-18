import { useEffect, useState } from "react";
import { RotateCcw, Plus, Trash2 } from "lucide-react";
import { AdminButton, AdminDialog, AdminIconButton, BtnPrimary, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { FHoursInput, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { CatalogSearchSelect } from "@/shared/ui/admin/CatalogCombobox";
import { AdminSubsectionTabs } from "@/shared/ui/admin/AdminSubsectionTabs";
import { CrmHelp } from "@/features/customers/presentation/CrmUi";
import { visibleSituationFlowGroups, flowEnabled, defaultEventSituation, eventSituation, automaticSituationTargets, positiveSituationHours, specialSituationSlugs } from "../domain/situation-flow.mjs";
import { createOrderSituation } from "@/features/order-situations/infrastructure/order-situations.repository";
import { generateUniqueSlug } from "@/shared/infrastructure/unique-slug.repository";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { notifyAdmin, isHexColor } from "@/shared/ui/admin/AdminFeedback";
import { formatDurationHours } from "@/shared/domain/formatters";
import { OrderSituationFields, type OrderSituationForm, type OrderSituationErrors } from "@/features/order-situations/presentation/OrderSituationFields";
import type { SelectedSituation } from "../infrastructure/service-types.repository";

export type SituationFlow = {enabled?: boolean; events?: Record<string,string|null>};
type Situation={id:string;name:string;slug?:string;automation_key?:string|null;color?:string|null;is_active?:boolean;hours?:number|null;sort_order?:number};
type Props={
 value:SituationFlow; onChange:(value:SituationFlow)=>void; situations:Situation[];
 companyAutomatic:boolean; quote:boolean; disposal:boolean; disabled:boolean; canCreate:boolean;
 onReload:()=>Promise<Situation[]>; slaLinks:SelectedSituation[];
 onLinkSla?:(link:SelectedSituation)=>void; onRemoveSla?:(id:string)=>void;
 slaErrors?:Record<string,string>; situationsError?:string;
};

function SituationDeadline({ situation, link, disabled, onChange, onClear, error, label }: {
 situation:Situation;link?:SelectedSituation;disabled:boolean;onChange?:(link:SelectedSituation)=>void;onClear?:()=>void;error?:string;label:string;
}) {
 const custom=link?.use_default_hours===false;
 const hours=custom?link.sla_hours:positiveSituationHours(situation.hours)?String(situation.hours):"";
 return <div className="flex min-w-0 items-start gap-1.5">
  <div className="min-w-0 flex-1">
   <FHoursInput aria-label={`Prazo de ${label}`} value={hours} placeholder="Sem prazo" error={error}
    disabled={disabled||!onChange} onChange={e=>{
      // FHoursInput emits on blur as well: merely focusing the inherited
      // deadline must not convert it into a custom override.
      const next=e.target.value;
      if(next===hours||(next!==""&&hours!==""&&Number(next)===Number(hours)))return;
      onChange?.({situation_id:situation.id,use_default_hours:false,sla_hours:next});
    }}/>
  </div>
  {custom&&<AdminIconButton ariaLabel={`Restaurar prazo padrão de ${label}`} title="Restaurar prazo padrão" disabled={disabled||!onChange||(!positiveSituationHours(situation.hours)&&!onClear)}
   onClick={()=>positiveSituationHours(situation.hours)?onChange?.({situation_id:situation.id,use_default_hours:true,sla_hours:""}):onClear?.()}><RotateCcw size={14}/></AdminIconButton>}
 </div>;
}

export function ServiceTypeSituationFlow({value,onChange,situations,companyAutomatic,quote,disposal,disabled,canCreate,onReload,slaLinks,onLinkSla,onRemoveSla,slaErrors,situationsError}:Props){
 const enabled=flowEnabled({situation_flow:value},companyAutomatic);
 const automatic=enabled||disposal;
 const [section,setSection]=useState("flow");
 const [newEvent,setNewEvent]=useState("");
 const [form,setForm]=useState<OrderSituationForm>({name:"",color:"#2563eb",hours:"",is_active:true,sort_order:0});
 const [fieldErrors,setFieldErrors]=useState<OrderSituationErrors>({});
 const [creating,setCreating]=useState(false);
 const busy=disabled||creating;
 const groups=visibleSituationFlowGroups(quote,disposal);
 const tabs=automatic?[...groups.map(g=>({id:String(g.label),label:String(g.label)})),{id:"manual",label:"Manuais"}]:[{id:"manual",label:"Manuais"}];
 const sectionId=tabs.some(tab=>tab.id===section)?section:tabs[0]?.id||"manual";
 const group=groups.find(g=>g.label===sectionId);
 const targets=automaticSituationTargets(value,situations,companyAutomatic,quote,disposal);
 const targetIds=new Set(targets.map(s=>s.id));
 const manualLinks=slaLinks.filter(link=>!targetIds.has(link.situation_id));
 const optionsSituations=situations.filter(s=>s.is_active!==false&&!specialSituationSlugs.includes(s.slug||""));
 const slaLabel=(s:Situation)=>{const link=slaLinks.find(l=>l.situation_id===s.id);const hours=link&&!link.use_default_hours?link.sla_hours:s.hours;return positiveSituationHours(hours)?formatDurationHours(Number(hours)):"Sem prazo";};
 const optionLabel=(s:Situation)=>s.name+" · "+slaLabel(s);
 const situationColor=(s:Situation)=>s.color||"#2563eb";
 const update=(key:string,selected:string)=>{const events={...value.events};if(selected==="default")delete events[key];else events[key]=selected==="none"?null:selected;onChange({...value,enabled,events});};
 const addManual=(s:Situation)=>{if(!slaLinks.some(l=>l.situation_id===s.id))onLinkSla?.({situation_id:s.id,use_default_hours:positiveSituationHours(s.hours),sla_hours:""});};
 const openCreate=(event:string)=>{setNewEvent(event);setFieldErrors({});setForm({name:"",color:"#2563eb",hours:"",is_active:true,sort_order:Math.max(situations.length,...situations.map(s=>Number(s.sort_order??0)+1))});};

 // Save validation must reveal the phase that contains an invalid deadline.
 useEffect(()=>{
  if(situationsError){setSection("manual");return;}
  if(!slaErrors||!Object.keys(slaErrors).length)return;
  const invalidGroup=automatic&&groups.find(g=>g.events.some(event=>{const s=eventSituation(event,value,situations);return s&&slaErrors[s.id];}));
  setSection(invalidGroup?String(invalidGroup.label):"manual");
 },[slaErrors,situationsError]);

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
    if(created.is_active!==false){if(event==="manual")addManual(created);else update(event,created.id);}
    setNewEvent("");
    notifyAdmin(created.is_active===false?"Situação criada inativa; ative-a para utilizar no fluxo.":"Situação criada e selecionada.","success");
   }catch(e){if(saved)setNewEvent("");notifyAdmin(systemErrorMessage(e),"error");}finally{setCreating(false);}
 };
 return <>
  <div className="space-y-4">
   <div className="flex flex-wrap items-center gap-4">
    <div className="flex items-center gap-2">
     {!disposal?<FToggle label="Automatizar situações" checked={enabled} disabled={busy} onChange={enabled=>{onChange({...value,enabled});setSection(enabled?"flow":"manual");}}/>:<h3 className="text-sm font-bold text-foreground">Fluxo de descarte</h3>}
     <CrmHelp label="Fluxo de situação">A situação será aplicada quando o evento acontecer. Tags especiais (OS concluída, Cancelada, Retorno e Descarte) são independentes. O prazo cadastrado é utilizado automaticamente; você pode ajustá-lo neste atendimento.</CrmHelp>
    </div>
    {tabs.length>1&&<div className="min-w-0 flex-1"><AdminSubsectionTabs value={sectionId} items={tabs} onChange={setSection} ariaLabel="Etapas das situações"/></div>}
    {!automatic&&<div className="min-w-0 flex-1"><div className="flex flex-wrap items-end gap-2">
     <div className="min-w-[180px] flex-1">
      <CatalogSearchSelect label="Adicionar situação manual" value="" disabled={busy||!onLinkSla}
       options={[{value:"",label:"Selecionar situação..."},...optionsSituations.filter(s=>!targetIds.has(s.id)&&!slaLinks.some(l=>l.situation_id===s.id)).map(s=>({value:s.id,label:optionLabel(s),colorDot:situationColor(s)}))]}
       onValueChange={id=>{const s=optionsSituations.find(s=>s.id===id);if(s)addManual(s);}}/>
     </div>
     {canCreate&&onLinkSla&&<AdminButton variant="tertiary" disabled={busy} onClick={()=>openCreate("manual")}><Plus size={16}/> Nova situação</AdminButton>}
    </div></div>}
   </div>
   {!onLinkSla&&<p className="text-xs text-muted-foreground">Seu perfil pode consultar, mas não alterar os prazos.</p>}
   {situationsError&&<p role="alert" className="text-xs font-semibold text-destructive">{situationsError}</p>}
   {slaErrors&&Object.keys(slaErrors).length>0&&<p role="alert" className="text-xs font-semibold text-destructive">Revise os prazos destacados antes de salvar.</p>}
   {group&&automatic?<div className="rounded-xl border border-border overflow-hidden">
    <div className="hidden grid-cols-[minmax(0,1fr)_minmax(0,1.65fr)_minmax(120px,0.55fr)] gap-3 bg-muted/40 px-4 py-3 text-xs font-semibold text-muted-foreground md:grid"><span>Quando acontecer</span><span>Situação atribuída</span><span>Prazo (hh:mm)</span></div>
    <div className="divide-y divide-border">{group.events.map(event=>{
     const [key,label,help,,defaultLabel,initial]=event;
     const current=value.events?.[String(key)];
     const defaultSituation=defaultEventSituation(event,situations);
     const selectedSituation=eventSituation(event,value,situations) as Situation|undefined;
     const selectedLink=selectedSituation?slaLinks.find(l=>l.situation_id===selectedSituation.id):undefined;
     const options=[{value:"default",label:(defaultSituation?optionLabel(defaultSituation):String(defaultLabel))+" (padrão)",colorDot:defaultSituation?situationColor(defaultSituation):undefined},...(!initial?[{value:"none",label:"Não alterar situação"}]:[]),...optionsSituations.map(s=>({value:s.id,label:optionLabel(s),colorDot:situationColor(s)}))];
     if(typeof current==="string"&&!options.some(o=>o.value===current))options.push({value:current,label:"Situação indisponível"});
     return <div key={String(key)} className="grid min-w-0 items-center gap-3 px-4 py-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.65fr)_minmax(120px,0.55fr)]">
      <div className="flex min-w-0 items-center gap-1.5"><span className="text-sm font-semibold text-foreground">{String(label)}</span><CrmHelp label={String(label)}>{String(help)}</CrmHelp></div>
      <div className="flex min-w-0 items-center gap-2">
       <div className="min-w-0 flex-1"><CatalogSearchSelect ariaLabel={String(label)} disabled={busy} value={current===null?"none":current||"default"} options={options} onValueChange={selected=>update(String(key),selected)}/></div>
       {canCreate&&<AdminIconButton variant="tertiary" ariaLabel={"Nova situação para "+label} title="Nova situação" disabled={busy} onClick={()=>openCreate(String(key))}><Plus size={17}/></AdminIconButton>}
      </div>
      {selectedSituation?<div className="min-w-0"><span className="mb-1 block text-xs text-muted-foreground md:hidden">Prazo (hh:mm)</span><SituationDeadline key={selectedSituation.id} situation={selectedSituation} link={selectedLink} label={String(label)} disabled={busy} onChange={onLinkSla} onClear={onRemoveSla?()=>onRemoveSla(selectedSituation.id):undefined} error={slaErrors?.[selectedSituation.id]}/></div>:<span className="text-center text-sm text-muted-foreground">—</span>}
     </div>;
    })}</div>
   </div>:<div className="space-y-3">
    {automatic&&<div className="flex flex-wrap items-end gap-2">
     <div className="min-w-[180px] flex-1">
      <CatalogSearchSelect label="Adicionar situação manual" value="" disabled={busy||!onLinkSla}
       options={[{value:"",label:"Selecionar situação..."},...optionsSituations.filter(s=>!targetIds.has(s.id)&&!slaLinks.some(l=>l.situation_id===s.id)).map(s=>({value:s.id,label:optionLabel(s),colorDot:situationColor(s)}))]}
       onValueChange={id=>{const s=optionsSituations.find(s=>s.id===id);if(s)addManual(s);}}/>
     </div>
     {canCreate&&onLinkSla&&<AdminButton variant="tertiary" disabled={busy} onClick={()=>openCreate("manual")}><Plus size={16}/> Nova situação</AdminButton>}
    </div>}
    {manualLinks.length?<div className="rounded-xl border border-border overflow-hidden">
     <div className="hidden grid-cols-[minmax(0,1fr)_minmax(125px,0.36fr)_auto] gap-3 bg-muted/40 px-4 py-3 text-xs font-semibold text-muted-foreground sm:grid"><span>Situação</span><span>Prazo (hh:mm)</span><span className="w-9"/></div>
     <div className="divide-y divide-border">{manualLinks.map(link=>{
      const situation=situations.find(s=>s.id===link.situation_id);
      return <div key={link.situation_id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(125px,0.36fr)_auto]">
       <div className="flex min-w-0 items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{backgroundColor:situation?.color||"#2563eb"}}/><span className="min-w-0 break-words text-sm font-semibold text-foreground">{situation?.name||"Situação indisponível"}{situation?.is_active===false&&<span className="ml-2 text-xs font-normal text-muted-foreground">(inativa)</span>}</span></div>
       {situation?<div className="min-w-0 col-start-1 row-start-2 sm:col-start-2 sm:row-start-1"><SituationDeadline situation={situation} link={link} label={situation.name} disabled={busy} onChange={onLinkSla} error={slaErrors?.[link.situation_id]}/></div>:<span className="text-xs text-muted-foreground">—</span>}
       <AdminIconButton ariaLabel={`Remover ${situation?.name||"situação"}`} title="Remover situação" variant="danger" disabled={busy||!onRemoveSla} className="col-start-2 row-start-1 sm:col-start-3" onClick={()=>onRemoveSla?.(link.situation_id)}><Trash2 size={15}/></AdminIconButton>
      </div>;
     })}</div>
    </div>:<p className="rounded-xl border border-dashed border-border px-4 py-7 text-center text-sm text-muted-foreground">Nenhuma situação manual vinculada.</p>}
   </div>}
  </div>
  {newEvent&&<AdminDialog open onClose={()=>{if(!creating)setNewEvent("");}} title="Nova situação" className="max-w-lg" minimizable={false}
   headerActions={<FToggle label="Ativa" checked={form.is_active} disabled={creating} onChange={is_active=>setForm(current=>({...current,is_active}))}/>}
   footer={<div className="flex justify-end gap-2"><BtnSecondary disabled={creating} onClick={()=>setNewEvent("")}>Cancelar</BtnSecondary><BtnPrimary loading={creating} disabled={busy} onClick={()=>void create()}>Salvar</BtnPrimary></div>}>
   <OrderSituationFields form={form} setForm={setForm} fieldErrors={fieldErrors} setFieldErrors={setFieldErrors} saving={creating}/>
  </AdminDialog>}
 </>;
}
