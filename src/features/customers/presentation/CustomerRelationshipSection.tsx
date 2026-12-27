import { CustomerMarketingPermission } from "./CustomerMarketingPermission";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Plus, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { Section, BtnPrimary, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { AdminSelect, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { formatDateTime } from "@/shared/domain/formatters";

import {STATUS_TONE_CLASSES} from "@/shared/domain/status-tone";
import {lifecycleTone} from "../domain/crm-tones";
const lifecycleOptions=[{value:"unclassified",label:"Não classificado"},{value:"new",label:"Novo cliente"},{value:"active",label:"Ativo"},{value:"recurring",label:"Recorrente"},{value:"at_risk",label:"Em risco"},{value:"inactive",label:"Inativo"}];
const originOptions=[{value:"unknown",label:"Não informada"},{value:"whatsapp",label:"WhatsApp"},{value:"phone",label:"Telefone"},{value:"site",label:"Site"},{value:"referral",label:"Indicação"},{value:"store",label:"Loja física"},{value:"other",label:"Outra"}];
const kinds=[{value:"task",label:"Tarefa"},{value:"call",label:"Ligação"},{value:"whatsapp",label:"WhatsApp"},{value:"follow_up",label:"Acompanhamento"},{value:"post_sale",label:"Pós-venda"}];
const label=(options:{value:string;label:string}[],value:string)=>options.find(o=>o.value===value)?.label||"—";
type Relationship={lifecycle:string;origin:string;tags:string[];notes:string;owner_employee_id:string|null;preferred_channel:string};
const channels=[{value:"unspecified",label:"Não informado"},{value:"whatsapp",label:"WhatsApp"},{value:"phone",label:"Telefone"},{value:"email",label:"E-mail"},{value:"none",label:"Prefere não receber contatos"}];
type Owner={id:string;full_name:string;is_active:boolean};
type Activity={id:string;title:string;kind:string;due_at:string|null;status:string;created_at:string;updated_at:string};
const blank:Relationship={lifecycle:"unclassified",origin:"unknown",tags:[],notes:"",owner_employee_id:null,preferred_channel:"unspecified"};
const relationshipKey=(org:string,entity:string,user:string)=>["crm-relationship",org,entity,user];
const activitiesKey=(org:string,entity:string,user:string)=>["crm-activities",org,entity,user];
const cleanTags=(value:string)=>[...new Set(value.split(",").map(t=>t.trim()).filter(Boolean))].slice(0,20);
function RelationshipForm({data,exists,org,entity,owners,onCancel,onSaved}:{data:Relationship;exists:boolean;org:string;entity:string;owners:Owner[];onCancel:()=>void;onSaved:()=>void}){
  const [draft,setDraft]=useState(data);
  const [tagText,setTagText]=useState(data.tags.join(", "));
  const [saving,setSaving]=useState(false);
  const save=async()=>{
    if(saving)return;
    const tags=cleanTags(tagText);
    const payload={...draft,tags,notes:draft.notes.trim()};
    setSaving(true);
    try{
      const result=exists
        ?await supabase.from("crm_customer_relationships").update(payload).eq("organization_id",org).eq("entity_id",entity).select("entity_id").single()
        :await supabase.from("crm_customer_relationships").insert({...payload,organization_id:org,entity_id:entity}).select("entity_id").single();
      if(result.error)throw result.error;
      notifyAdmin("Relacionamento atualizado.","success");
      onSaved();
    }catch(e){notifyAdmin(systemErrorMessage(e,"Não foi possível salvar o relacionamento."),"error");}
    finally{setSaving(false);}
  };
  return <div className="space-y-3">
    <div className="grid gap-3 sm:grid-cols-2">
      <div><label className="mb-1 block text-xs font-bold text-muted-foreground">Classificação</label><AdminSelect ariaLabel="Classificação" value={draft.lifecycle} options={lifecycleOptions} onValueChange={lifecycle=>setDraft(d=>({...d,lifecycle}))}/></div>
      <div><label className="mb-1 block text-xs font-bold text-muted-foreground">Origem</label><AdminSelect ariaLabel="Origem" value={draft.origin} options={originOptions} onValueChange={origin=>setDraft(d=>({...d,origin}))}/></div>
      <div><label className="mb-1 block text-xs font-bold text-muted-foreground">Responsável comercial</label><AdminSelect ariaLabel="Responsável comercial" value={draft.owner_employee_id||"none"} options={[{value:"none",label:"Sem responsável"},...owners.filter(o=>o.is_active||o.id===draft.owner_employee_id).map(o=>({value:o.id,label:o.full_name+(o.is_active?"":" (inativo)")})),...(!owners.some(o=>o.id===draft.owner_employee_id)&&draft.owner_employee_id?[{value:draft.owner_employee_id,label:"Responsável atual indisponível"}]:[])]} onValueChange={v=>setDraft(d=>({...d,owner_employee_id:v==="none"?null:v}))}/></div>
      <div><label className="mb-1 block text-xs font-bold text-muted-foreground">Canal preferido</label><AdminSelect ariaLabel="Canal preferido" value={draft.preferred_channel} options={channels} onValueChange={preferred_channel=>setDraft(d=>({...d,preferred_channel}))}/></div>
    </div>
    <label className="block text-xs font-bold text-muted-foreground">Etiquetas (separadas por vírgula)<input className={INPUT+" mt-1 w-full"} maxLength={800} value={tagText} onChange={e=>setTagText(e.target.value)} placeholder="VIP, Empresa, Indicação..."/></label>
    <label className="block text-xs font-bold text-muted-foreground">Observações comerciais<textarea className={INPUT+" mt-1 min-h-24 w-full py-2"} maxLength={4000} value={draft.notes} onChange={e=>setDraft(d=>({...d,notes:e.target.value}))}/></label>
    <div className="flex justify-end gap-2"><BtnSecondary disabled={saving} onClick={onCancel}>Cancelar</BtnSecondary><BtnPrimary loading={saving} onClick={()=>void save()}>Salvar</BtnPrimary></div>
  </div>;
}
export function CustomerRelationshipSection({organizationId,entityId,canEdit}:{organizationId:string;entityId:string;canEdit:boolean}){
  const {user,activeOrganizationId,hasPermission}=useAuth();
  const uid=user?.id||"";
  const qc=useQueryClient();
  const enabled=Boolean(uid&&activeOrganizationId===organizationId&&hasPermission("customers.view"));
  const canWrite=enabled&&canEdit;
  const [editing,setEditing]=useState(false);
  const [adding,setAdding]=useState(false);
  const [title,setTitle]=useState("");
  const [kind,setKind]=useState("task");
  const [due,setDue]=useState("");
  const [busy,setBusy]=useState(false);
  const [statusFilter,setStatusFilter]=useState("pending");
  const relKey=relationshipKey(organizationId,entityId,uid);
  const actKey=activitiesKey(organizationId,entityId,uid);
  const owners=useQuery({queryKey:["crm-commercial-owners",organizationId,uid],enabled,staleTime:60_000,retry:false,queryFn:async()=>{const {data,error}=await supabase.from("employees").select("id,full_name,is_active").eq("organization_id",organizationId).eq("is_test",false).order("full_name").limit(500);if(error)throw error;return (data||[]) as Owner[];}});
  const rel=useQuery({queryKey:relKey,enabled,staleTime:60_000,retry:false,queryFn:async()=>{
    const {data,error}=await supabase.from("crm_customer_relationships").select("lifecycle,origin,tags,notes,owner_employee_id,preferred_channel").eq("organization_id",organizationId).eq("entity_id",entityId).maybeSingle();
    if(error)throw error;return data as Relationship|null;
  }});
  const act=useQuery({queryKey:[...actKey,statusFilter],enabled,staleTime:30_000,retry:false,queryFn:async()=>{
    const {data,error}=await supabase.from("crm_customer_activities").select("id,title,kind,due_at,status,created_at,updated_at").eq("organization_id",organizationId).eq("entity_id",entityId).eq("status",statusFilter).order("created_at",{ascending:false}).limit(50);
    if(error)throw error;return (data||[]) as Activity[];
  }});
  const refresh=()=>{void qc.invalidateQueries({queryKey:actKey});void qc.invalidateQueries({queryKey:["crm-journey",organizationId,entityId]});};
  const add=async()=>{
    if(!canWrite||busy||!title.trim())return;
    const date=due?new Date(due):null;if(date&&!Number.isFinite(date.getTime()))return;
    setBusy(true);
    try{
      const {error}=await supabase.from("crm_customer_activities").insert({organization_id:organizationId,entity_id:entityId,title:title.trim(),kind,due_at:date?.toISOString()||null});
      if(error)throw error;setTitle("");setDue("");setKind("task");setAdding(false);setStatusFilter("pending");refresh();notifyAdmin("Atividade registrada.","success");
    }catch(e){notifyAdmin(systemErrorMessage(e,"Não foi possível criar a atividade."),"error");}finally{setBusy(false);}
  };
  const changeStatus=async(id:string,status:"completed"|"cancelled")=>{
    if(!canWrite||busy)return;setBusy(true);
    try{
      const {error}=await supabase.from("crm_customer_activities").update({status}).eq("organization_id",organizationId).eq("entity_id",entityId).eq("id",id).eq("status","pending").select("id").single();
      if(error)throw error;refresh();notifyAdmin("Atividade atualizada.","success");
    }catch(e){notifyAdmin(systemErrorMessage(e,"Não foi possível atualizar a atividade."),"error");}finally{setBusy(false);}
  };
  if(!enabled)return null;
  const data=rel.data||blank;
  return <>
    <Section title="Relacionamento comercial" actions={canWrite&&rel.isSuccess&&!editing?<BtnSecondary onClick={()=>setEditing(true)}>Editar relacionamento</BtnSecondary>:undefined}>
      {rel.isError?<p className="text-xs text-destructive">Não foi possível consultar o relacionamento.</p>:rel.isPending?<p className="text-xs text-muted-foreground">Consultando relacionamento…</p>:editing&&canWrite?
        <RelationshipForm data={data} exists={!!rel.data} org={organizationId} entity={entityId} owners={owners.data||[]} onCancel={()=>setEditing(false)} onSaved={()=>{setEditing(false);void qc.invalidateQueries({queryKey:relKey});void qc.invalidateQueries({queryKey:["crm-portfolio",organizationId]});}}/>:
        <div className="grid gap-3 sm:grid-cols-2">
          <div><p className="mb-1 text-xs text-muted-foreground">Classificação</p><span className={"inline-block rounded-full border px-2.5 py-0.5 text-xs font-semibold "+STATUS_TONE_CLASSES[lifecycleTone(data.lifecycle)].badge}>{label(lifecycleOptions,data.lifecycle)}</span></div>
          <div><p className="text-xs text-muted-foreground">Origem do cliente</p><p className="text-sm font-bold">{label(originOptions,data.origin)}</p></div>
          <div><p className="text-xs text-muted-foreground">Responsável comercial</p><p className="text-sm font-bold">{data.owner_employee_id?owners.data?.find(o=>o.id===data.owner_employee_id)?.full_name||"Responsável indisponível":"Sem responsável"}</p></div>
          <div><p className="text-xs text-muted-foreground">Canal preferido</p><p className="text-sm font-bold">{label(channels,data.preferred_channel)}</p></div>
          <div className="sm:col-span-2"><p className="mb-1 text-xs text-muted-foreground">Etiquetas</p><div className="flex flex-wrap gap-1">{data.tags.length?data.tags.map(t=><span key={t} className="rounded-full bg-primary/10 px-2 py-1 text-xs font-semibold text-primary">{t}</span>):<span className="text-xs text-muted-foreground">Nenhuma etiqueta.</span>}</div></div>
          <div className="sm:col-span-2"><p className="text-xs text-muted-foreground">Observações comerciais</p><p className="whitespace-pre-wrap break-words text-sm">{data.notes||"—"}</p></div>
        </div>}
      <CustomerMarketingPermission key={organizationId+":"+entityId} organizationId={organizationId} entityId={entityId} canEdit={canWrite}/>
    </Section>
    <Section title="Atividades do cliente" actions={canWrite&&!adding?<BtnSecondary onClick={()=>setAdding(true)}><Plus size={15}/> Nova atividade</BtnSecondary>:undefined}>
      {adding&&canWrite&&<div className="mb-4 space-y-3 rounded-lg border border-border p-3">
        <label className="block text-xs font-bold text-muted-foreground">Atividade<input className={INPUT+" mt-1 w-full"} maxLength={160} value={title} onChange={e=>setTitle(e.target.value)} placeholder="Ex.: Retornar orçamento"/></label>
        <div className="grid gap-3 sm:grid-cols-2"><div><label className="mb-1 block text-xs font-bold text-muted-foreground">Tipo</label><AdminSelect ariaLabel="Tipo de atividade" value={kind} options={kinds} onValueChange={setKind}/></div><label className="block text-xs font-bold text-muted-foreground">Prazo (opcional)<input type="datetime-local" className={INPUT+" mt-1 w-full"} value={due} onChange={e=>setDue(e.target.value)}/></label></div>
        <div className="flex justify-end gap-2"><BtnSecondary disabled={busy} onClick={()=>setAdding(false)}>Cancelar</BtnSecondary><BtnPrimary disabled={!title.trim()} loading={busy} onClick={()=>void add()}>Registrar</BtnPrimary></div>
      </div>}
      <div className="mb-2 flex flex-wrap gap-2">{[{value:"pending",label:"Pendentes"},{value:"completed",label:"Concluídas"},{value:"cancelled",label:"Canceladas"}].map(s=><button key={s.value} type="button" aria-pressed={statusFilter===s.value} onClick={()=>setStatusFilter(s.value)} className={"rounded-lg border px-3 py-1.5 text-xs "+(statusFilter===s.value?"border-primary text-primary":"border-border text-muted-foreground")}>{s.label}</button>)}</div>
      {act.isError?<p className="text-xs text-destructive">Não foi possível consultar atividades.</p>:act.isPending?<p className="text-xs text-muted-foreground">Consultando atividades…</p>:!act.data?.length?<p className="py-3 text-center text-sm text-muted-foreground">Nenhuma atividade neste filtro.</p>:<div className="divide-y divide-border">{act.data.map(a=>{
        const overdue=a.status==="pending"&&a.due_at&&Date.parse(a.due_at)<Date.now();
        return <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-3"><div className="min-w-0"><p className="break-words text-sm font-bold">{a.title}</p><p className="text-xs text-muted-foreground">{label(kinds,a.kind)}{a.due_at?" · "+formatDateTime(a.due_at,"—"):""}</p>{overdue&&<span className="text-xs font-semibold text-destructive">Atrasada</span>}</div>{canWrite&&a.status==="pending"&&<div className="flex gap-1"><BtnSecondary disabled={busy} onClick={()=>void changeStatus(a.id,"completed")}><Check size={14}/> Concluir</BtnSecondary><BtnSecondary disabled={busy} onClick={()=>void changeStatus(a.id,"cancelled")}><X size={14}/> Cancelar</BtnSecondary></div>}</div>;
      })}</div>}
      {(act.data?.length||0)>=50&&<p className="mt-2 text-xs text-muted-foreground">Mostrando as 50 atividades mais recentes deste status.</p>}
    </Section>
  </>;
}
