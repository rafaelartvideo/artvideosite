import { TableDateTime } from "@/shared/ui/primitives/table-date-time";
import { DelayedLoadingText } from "@/shared/ui/admin/AdminFeedback";
import { CrmHelp } from "./CrmUi";
import { CrmSectionTabs,useCrmFocus } from "./CrmNavigation";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useProgressiveItemsQuery } from "@/shared/application/useProgressivePageQuery";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { Plus, Users, LayoutGrid, List, Link2 } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { AdminDialog, AdminPage, Section, BtnPrimary, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { AdminSelect, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { formatPhone, formatDateTime, formatCpf, formatCnpj } from "@/shared/domain/formatters";
import { listFutureOpportunities, FUTURE_STATUSES, futureOpportunityQueryKey } from "@/features/whatsapp-channels/infrastructure/future-opportunities.repository";

import { listRegistrationsPage, type Registration } from "@/features/registrations/infrastructure/registrations.repository";

import {STATUS_TONE_CLASSES} from "@/shared/domain/status-tone";
import {crmStageTone} from "../domain/crm-stage-tone";
const stages=[{value:"new",label:"Novo lead"},{value:"qualified",label:"Qualificação"},{value:"proposal",label:"Proposta"},{value:"negotiation",label:"Negociação"},{value:"won",label:"Ganho"},{value:"lost",label:"Perdido"}];
const origins=[{value:"whatsapp",label:"WhatsApp"},{value:"phone",label:"Telefone"},{value:"site",label:"Site"},{value:"referral",label:"Indicação"},{value:"store",label:"Loja física"},{value:"other",label:"Outra"}];
const label=(opts:{value:string;label:string}[],v:string)=>opts.find(o=>o.value===v)?.label||"—";
const qualifications=[{value:"unrated",label:"Não avaliado"},{value:"cold",label:"Frio"},{value:"warm",label:"Morno"},{value:"hot",label:"Quente"}];
type Lead={campaign_id:string|null;campaign_channel:string|null;priority_score:number;qualification:string;owner_employee_id:string|null;need_notes:string;next_contact_at:string|null;id:string;name:string;phone:string;interest:string;origin:string;stage:string;estimated_value:number|null;loss_reason:string;updated_at:string;customer_entity_id:string|null;converted_at:string|null};
const blank={name:"",phone:"",interest:"",origin:"other",value:"",qualification:"unrated",owner:"none",notes:"",next:"",campaign:"none",campaignChannel:"none"};
const localDate=(value:string|null)=>{if(!value)return "";const d=new Date(value);if(!Number.isFinite(d.getTime()))return "";return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);};
const currency=(n:number|null)=>n==null?"—":Number(n).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const SIZE=30;
export function CrmLeadsWorkspace({organizationId,onClose,onOpenCustomer,onCreateCustomer}:{organizationId:string;onClose:()=>void;onOpenCustomer:(id:string)=>void;onCreateCustomer?:(lead:{id:string;name:string;phone:string})=>void}){
  const {user,activeOrganizationId,hasPermission}=useAuth();
  const uid=user?.id||"";
  const enabled=Boolean(uid&&activeOrganizationId===organizationId&&hasPermission("customers.view"));
  const canWrite=enabled&&(hasPermission("customers.edit")||hasPermission("customers.update"));
  const qc=useQueryClient();
  const [source,setSource]=useState<"manual"|"whatsapp">("manual");
  const [stage,setStage]=useState("all");
  const [qualification,setQualification]=useState("all");
  const [ownerFilter,setOwnerFilter]=useState("all");
  const initialFocus=useCrmFocus();
  const [priorityOnly,setPriorityOnly]=useState(initialFocus==="priority");
  const [search,setSearch]=useState("");
  const [debouncedSearch,setDebouncedSearch]=useState("");
  useEffect(()=>{const timer=window.setTimeout(()=>setDebouncedSearch(search),350);return ()=>window.clearTimeout(timer);},[search]);
  const [draft,setDraft]=useState(blank);
  const [adding,setAdding]=useState(false);
  const [editingDetails,setEditingDetails]=useState<Lead|null>(null);
  const [editing,setEditing]=useState<Lead|null>(null);
  const [nextStage,setNextStage]=useState("");
  const [reason,setReason]=useState("");
  const [busy,setBusy]=useState(false);
  const [suggesting,setSuggesting]=useState(false);
  const [view,setView]=useState<"list"|"kanban">("list");
  const [converting,setConverting]=useState<Lead|null>(null);
  const [customerSearch,setCustomerSearch]=useState("");
  const [customerTerm,setCustomerTerm]=useState("");
  const [selectedCustomer,setSelectedCustomer]=useState<Registration|null>(null);
  useEffect(()=>{const timer=window.setTimeout(()=>setCustomerTerm(customerSearch.trim()),350);return ()=>window.clearTimeout(timer);},[customerSearch]);
  const candidates=useQuery({queryKey:["crm-conversion-customers",organizationId,uid,customerTerm],enabled:enabled&&canWrite&&!!converting&&customerTerm.length>=3,staleTime:30_000,retry:false,queryFn:()=>listRegistrationsPage({organizationId,page:1,pageSize:15,role:"customer",status:"active",...(/^\d[\d.\/-]*$/.test(customerTerm)?{documentSearch:customerTerm}:{nameSearch:customerTerm})})});
  const beginConversion=(lead:Lead)=>{setAdding(false);setEditing(null);setEditingDetails(null);setConverting(lead);setCustomerSearch("");setCustomerTerm("");setSelectedCustomer(null);};
  const convert=async()=>{
    if(!canWrite||busy||!converting||converting.customer_entity_id||!selectedCustomer||selectedCustomer.organization_id!==organizationId||!selectedCustomer.legacy_customer_id)return;
    setBusy(true);
    try{
      const {error}=await supabase.from("crm_manual_leads").update({customer_entity_id:selectedCustomer.id}).eq("organization_id",organizationId).eq("id",converting.id).is("customer_entity_id",null).select("id").single();
      if(error)throw error;
      void qc.invalidateQueries({queryKey:["crm-journey",organizationId,selectedCustomer.id]});
      setConverting(null);setSelectedCustomer(null);refresh();notifyAdmin("Lead vinculado ao cliente. Histórico preservado.","success");
    }catch(e){notifyAdmin(systemErrorMessage(e,"Não foi possível vincular o lead."),"error");}finally{setBusy(false);}
  };
  const owners=useQuery({queryKey:["crm-commercial-owners",organizationId,user?.id],enabled,staleTime:60000,queryFn:async()=>{const {data,error}=await supabase.from("employees").select("id,full_name,is_active").eq("organization_id",organizationId).eq("is_test",false).order("full_name").limit(500);if(error)throw error;return data||[];}});
  const campaigns=useQuery({queryKey:["crm-lead-campaign-options",organizationId,uid],enabled:enabled&&adding,staleTime:30000,retry:false,queryFn:async()=>{const {data,error}=await supabase.from("crm_campaign_drafts").select("id,name,channels,archived").eq("organization_id",organizationId).order("archived").order("updated_at",{ascending:false}).limit(200);if(error)throw error;return (data||[]) as {id:string;name:string;channels:string[];archived:boolean}[];}});
  const chosenCampaign=campaigns.data?.find(x=>x.id===draft.campaign);
  const channelNames:Record<string,string>={instagram:"Instagram",facebook:"Facebook",google:"Google",youtube:"YouTube",tiktok:"TikTok",whatsapp:"WhatsApp",email:"E-mail",sms:"SMS",website:"Site",linkedin:"LinkedIn",offline:"Offline",other:"Outro"};
  const base=["crm-manual-leads",organizationId,uid];
  const q=useProgressiveItemsQuery({queryKey:[...base,stage,qualification,ownerFilter,priorityOnly,debouncedSearch,1],pageSize:SIZE,enabled:enabled&&source==="manual",staleTime:30_000,retry:false,queryFn:async(page)=>{
    let request=supabase.from("crm_lead_priority").select("id,name,phone,interest,origin,stage,estimated_value,loss_reason,updated_at,customer_entity_id,converted_at,qualification,owner_employee_id,need_notes,next_contact_at,priority_score,campaign_id,campaign_channel",{count:"exact"}).eq("organization_id",organizationId);
    if(stage!=="all")request=request.eq("stage",stage);
    if(qualification!=="all")request=request.eq("qualification",qualification);
    if(priorityOnly)request=request.gte("priority_score",50);
    if(ownerFilter==="none")request=request.is("owner_employee_id",null);else if(ownerFilter!=="all")request=request.eq("owner_employee_id",ownerFilter);
    const s=debouncedSearch.replace(/[%_,.():\\]/g," ").trim().slice(0,100);
    if(s)request=request.or("name.ilike.%"+s+"%,interest.ilike.%"+s+"%");
    const {data,error,count}=await request.order("priority_score",{ascending:false}).order("updated_at",{ascending:false}).order("id",{ascending:false}).range((page-1)*SIZE,page*SIZE-1);
    if(error)throw error;return {items:(data||[]) as Lead[],total:count||0};
  }});
  const wa=useProgressiveItemsQuery({queryKey:[...futureOpportunityQueryKey(organizationId),"crm-leads",uid,debouncedSearch,1],pageSize:SIZE,enabled:enabled&&source==="whatsapp"&&hasPermission("whatsapp.inbox.view"),staleTime:30_000,retry:false,queryFn:page=>listFutureOpportunities(organizationId,{page:page-1,pageSize:SIZE,search:debouncedSearch})});
  const refresh=()=>{void qc.invalidateQueries({queryKey:base});void qc.invalidateQueries({queryKey:["crm-overview",organizationId]});void qc.invalidateQueries({queryKey:["crm-campaign-crm-summary",organizationId]});};
  const suggestOwner=async()=>{if(!canWrite||busy||suggesting||!adding)return;setSuggesting(true);try{const {data,error}=await supabase.rpc("crm_suggest_lead_owner",{p_org:organizationId});if(error)throw error;const suggestion=data?.[0] as {owner_id:string;owner_name:string;open_leads:number;open_deals:number}|undefined;if(!suggestion){notifyAdmin("Nenhum responsável comercial disponível. Selecione manualmente.","success");return;}setDraft(d=>({...d,owner:suggestion.owner_id}));notifyAdmin("Sugestão: "+suggestion.owner_name+" · "+suggestion.open_leads+" leads e "+suggestion.open_deals+" negócios abertos. Salve para confirmar.","success");}catch{notifyAdmin("Não foi possível sugerir um responsável.","error");}finally{setSuggesting(false);}};
  const save=async()=>{
    if(!canWrite||busy||draft.name.trim().length<2||draft.interest.trim().length<2)return;
    if(draft.campaign!=="none"&&draft.campaignChannel==="none"){notifyAdmin("Selecione o canal da campanha.","error");return;}
    const value=draft.value.trim()?Number(draft.value.replace(",",".")):null;
    if(value!==null&&(!Number.isFinite(value)||value<0||value>999999999999)){notifyAdmin("Informe um valor válido.","error");return;}
    setBusy(true);
    try{
      const next=draft.next?new Date(draft.next):null;if(next&&!Number.isFinite(next.getTime()))throw Error("Data de retorno inválida.");
      const values={name:draft.name.trim(),phone:draft.phone.trim(),interest:draft.interest.trim(),origin:draft.origin,estimated_value:value,qualification:draft.qualification,owner_employee_id:draft.owner==="none"?null:draft.owner,need_notes:draft.notes.trim(),next_contact_at:next?.toISOString()||null,campaign_id:draft.campaign==="none"?null:draft.campaign,campaign_channel:draft.campaign==="none"?null:draft.campaignChannel};
      const result=editingDetails?await supabase.from("crm_manual_leads").update(values).eq("organization_id",organizationId).eq("id",editingDetails.id).eq("updated_at",editingDetails.updated_at).select("id").single():await supabase.from("crm_manual_leads").insert({organization_id:organizationId,...values});
      if(result.error)throw result.error;
      if(!editingDetails){setStage("all");setSearch("");}
      setDraft(blank);setAdding(false);setEditingDetails(null);refresh();notifyAdmin(editingDetails?"Lead atualizado.":"Lead registrado.","success");
    }catch(e){notifyAdmin(systemErrorMessage(e,"Não foi possível cadastrar o lead."),"error");}finally{setBusy(false);}
  };
  const createDeal=async(lead:Lead)=>{
    if(!canWrite||busy||!lead.customer_entity_id||lead.stage==="lost")return;
    setBusy(true);
    try{
      const existing=await supabase.from("crm_deals").select("id").eq("organization_id",organizationId).eq("origin_lead_id",lead.id).maybeSingle();
      if(existing.error)throw existing.error;
      if(existing.data){notifyAdmin("Este lead já possui um negócio vinculado.","success");return;}
      const {error}=await supabase.from("crm_deals").insert({organization_id:organizationId,entity_id:lead.customer_entity_id,origin_lead_id:lead.id,title:lead.interest.slice(0,160),estimated_value:lead.estimated_value||0,owner_employee_id:lead.owner_employee_id});
      if(error)throw error;
      void qc.invalidateQueries({queryKey:["crm-deals",organizationId]});void qc.invalidateQueries({queryKey:["crm-campaign-crm-summary",organizationId]});void qc.invalidateQueries({queryKey:["crm-deals-summary",organizationId]});void qc.invalidateQueries({queryKey:["crm-pipeline-summary",organizationId]});void qc.invalidateQueries({queryKey:["crm-journey",organizationId,lead.customer_entity_id]});
      notifyAdmin("Negócio criado. Consulte CRM > Negócios.","success");
    }catch(e){notifyAdmin(systemErrorMessage(e,"Não foi possível criar o negócio."),"error");}finally{setBusy(false);}
  };
  const changeStage=async()=>{
    if(!canWrite||busy||!editing||!nextStage||nextStage===editing.stage||(nextStage==="lost"&&reason.trim().length<2))return;
    setBusy(true);
    try{
      const {error}=await supabase.from("crm_manual_leads").update({stage:nextStage,loss_reason:nextStage==="lost"?reason.trim():""}).eq("organization_id",organizationId).eq("id",editing.id).eq("stage",editing.stage).select("id").single();
      if(error)throw error;setEditing(null);refresh();notifyAdmin("Etapa atualizada.","success");
    }catch(e){notifyAdmin(systemErrorMessage(e,"Não foi possível atualizar a etapa."),"error");}finally{setBusy(false);}
  };
  if(!enabled)return null;
  const current=source==="manual"?q:wa;
  const total=current.data?.total||0;
  return <AdminPage open onClose={onClose} smoothMotion={false} breadcrumb="CRM" title="Leads e oportunidades" subtitle="Acompanhe os contatos e as etapas comerciais" maxW="max-w-none" fullPage>
    <div className="min-w-0 space-y-4"><CrmSectionTabs/>
      <div className="flex flex-wrap items-center gap-2">{[{value:"manual",label:"Leads comerciais"},{value:"whatsapp",label:"Oportunidades do WhatsApp"}].filter(s=>s.value==="manual"||hasPermission("whatsapp.inbox.view")).map(s=><button key={s.value} type="button" aria-pressed={source===s.value} className={"rounded-lg border px-3 py-2 text-xs font-bold "+(source===s.value?"border-primary text-primary":"border-border text-muted-foreground")} onClick={()=>{setSource(s.value as "manual"|"whatsapp");setSearch("");setStage("all");setQualification("all");setOwnerFilter("all");setPriorityOnly(false);setAdding(false);setEditing(null);setEditingDetails(null);setConverting(null);setSelectedCustomer(null);setDraft(blank);}} disabled={busy}>{s.label}</button>)}</div>
      <Section title={source==="manual"?"Gestão de leads":"Oportunidades registradas no atendimento"} actions={source==="manual"&&canWrite&&!adding?<BtnPrimary disabled={busy} onClick={()=>{setDraft(blank);setEditingDetails(null);setAdding(true);setEditing(null);setConverting(null);}}><Plus size={15}/> Novo lead</BtnPrimary>:undefined}>
        {source==="manual"&&<CrmHelp label="Leads">Cadastre interessados sem criar automaticamente um cliente. O vínculo com um cliente preserva o lead e é independente da etapa comercial. Nenhuma OS ou venda é criada automaticamente.</CrmHelp>}
        {source==="whatsapp"&&<CrmHelp label="Leads">Consulta dos registros já existentes nos atendimentos, sem duplicação. A edição continua no módulo de atendimento.</CrmHelp>}
        {adding&&source==="manual"&&<AdminDialog open title={editingDetails?"Editar lead":"Novo lead"} onClose={()=>{if(!busy){setAdding(false);setEditingDetails(null);setDraft(blank);}}} className="max-w-3xl" footer={<div className="flex justify-end gap-2"><BtnSecondary disabled={busy} onClick={()=>{setAdding(false);setEditingDetails(null);setDraft(blank);}}>Cancelar</BtnSecondary><BtnPrimary disabled={draft.name.trim().length<2||draft.interest.trim().length<2} loading={busy} onClick={()=>void save()}>{editingDetails?"Salvar":"Cadastrar"}</BtnPrimary></div>}><div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-bold text-muted-foreground">Nome<input className={INPUT+" mt-1 w-full"} maxLength={160} value={draft.name} onChange={e=>setDraft(d=>({...d,name:e.target.value}))}/></label>
            <label className="block text-xs font-bold text-muted-foreground">Telefone<input className={INPUT+" mt-1 w-full"} inputMode="tel" maxLength={32} value={draft.phone} onChange={e=>setDraft(d=>({...d,phone:e.target.value}))}/></label>
            <label className="block text-xs font-bold text-muted-foreground">Interesse<input className={INPUT+" mt-1 w-full"} maxLength={200} value={draft.interest} onChange={e=>setDraft(d=>({...d,interest:e.target.value}))}/></label>
            <div><label className="mb-1 block text-xs font-bold text-muted-foreground">Origem</label><AdminSelect ariaLabel="Origem do lead" value={draft.origin} options={origins} onValueChange={origin=>setDraft(d=>({...d,origin}))}/></div>
            <details className="sm:col-span-2 rounded-lg border border-border p-3"><summary className="cursor-pointer text-xs font-semibold text-primary">Mais informações (opcional)</summary><div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div><p className="mb-1 text-xs font-bold text-muted-foreground">Campanha de origem</p><AdminSelect ariaLabel="Campanha de origem" value={draft.campaign} options={[{value:"none",label:"Sem campanha"},...(campaigns.data||[]).filter(x=>!x.archived||x.id===editingDetails?.campaign_id).map(x=>({value:x.id,label:x.name+(x.archived?" (arquivada)":"")})),...(draft.campaign!=="none"&&!chosenCampaign?[{value:draft.campaign,label:"Campanha vinculada"}]:[])]} onValueChange={campaign=>setDraft(d=>({...d,campaign,campaignChannel:"none"}))}/>{campaigns.isError&&<p className="text-xs text-muted-foreground">Campanhas indisponíveis.</p>}</div>
            {draft.campaign!=="none"&&<div><p className="mb-1 text-xs font-bold text-muted-foreground">Canal da campanha</p><AdminSelect ariaLabel="Canal da campanha" value={draft.campaignChannel} options={[{value:"none",label:"Selecione"},...(chosenCampaign?.channels||[]).map(v=>({value:v,label:channelNames[v]||v})),...(!chosenCampaign&&draft.campaignChannel!=="none"?[{value:draft.campaignChannel,label:channelNames[draft.campaignChannel]||draft.campaignChannel}]:[])]} onValueChange={campaignChannel=>setDraft(d=>({...d,campaignChannel}))}/></div>}
            <div><label className="mb-1 block text-xs font-bold text-muted-foreground">Qualificação</label><AdminSelect ariaLabel="Qualificação" value={draft.qualification} options={qualifications} onValueChange={qualification=>setDraft(d=>({...d,qualification}))}/></div>
            <div><label className="mb-1 block text-xs font-bold text-muted-foreground">Responsável</label><AdminSelect ariaLabel="Responsável" value={draft.owner} options={[{value:"none",label:"Sem responsável"},...(owners.data||[]).filter(o=>o.is_active||o.id===draft.owner).map(o=>({value:o.id,label:o.full_name})),...(draft.owner!=="none"&&!(owners.data||[]).some(o=>o.id===draft.owner)?[{value:draft.owner,label:"Responsável atual"}]:[])]} onValueChange={owner=>setDraft(d=>({...d,owner}))}/>{!editingDetails&&<button type="button" disabled={busy||suggesting} onClick={()=>void suggestOwner()} className="mt-1 text-xs font-semibold text-primary disabled:opacity-50">{suggesting?"Consultando…":"Sugerir responsável"}</button>}</div>
            <label className="block text-xs font-bold text-muted-foreground">Próximo contato<input type="datetime-local" className={INPUT+" mt-1 w-full"} value={draft.next} onChange={e=>setDraft(d=>({...d,next:e.target.value}))}/></label>
            <label className="block text-xs font-bold text-muted-foreground sm:col-span-2">Necessidade e qualificação<textarea className={INPUT+" mt-1 w-full min-h-20 py-2"} maxLength={2000} value={draft.notes} onChange={e=>setDraft(d=>({...d,notes:e.target.value}))}/></label>
            <label className="block text-xs font-bold text-muted-foreground">Valor estimado (R$)<input className={INPUT+" mt-1 w-full"} inputMode="decimal" maxLength={16} value={draft.value} onChange={e=>setDraft(d=>({...d,value:e.target.value}))}/></label>
            </div></details>
          </div></div></AdminDialog>}
        {editing&&source==="manual"&&<div className="mb-4 space-y-3 rounded-lg border border-border p-3"><p className="text-sm font-bold">Alterar etapa · {editing.name}</p><AdminSelect ariaLabel="Nova etapa" value={nextStage} options={stages} onValueChange={setNextStage}/>{nextStage==="lost"&&<label className="block text-xs font-bold text-muted-foreground">Motivo da perda<input className={INPUT+" mt-1 w-full"} maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>}<div className="flex justify-end gap-2"><BtnSecondary disabled={busy} onClick={()=>setEditing(null)}>Cancelar</BtnSecondary><BtnPrimary loading={busy} disabled={nextStage===editing.stage||(nextStage==="lost"&&reason.trim().length<2)} onClick={()=>void changeStage()}>Salvar</BtnPrimary></div></div>}
        {converting&&source==="manual"&&<div className="mb-4 space-y-3 rounded-lg border border-border p-3">
          <p className="text-sm font-bold">Converter lead · {converting.name}</p>
          <p className="text-xs text-muted-foreground">Selecione o cadastro correto. Confira nome e documento antes de confirmar; não vinculamos automaticamente pelo telefone.</p>
          <input aria-label="Buscar cliente existente" className={INPUT+" w-full"} placeholder="Buscar nome, CPF ou CNPJ" value={customerSearch} onChange={e=>{setCustomerSearch(e.target.value);setSelectedCustomer(null);}}/>
          {customerTerm.length>=3&&customerTerm===customerSearch.trim()&&(candidates.isError?<p className="text-xs text-destructive">Não foi possível consultar clientes.</p>:candidates.isPending?<span className="text-xs text-muted-foreground"><DelayedLoadingText text="Consultando cadastros…" /></span>:<div className="max-h-56 divide-y divide-border overflow-y-auto">{candidates.data?.items.filter(x=>x.legacy_customer_id).map(x=><button key={x.id} type="button" disabled={busy} aria-pressed={selectedCustomer?.id===x.id} onClick={()=>setSelectedCustomer(x)} className={"block w-full rounded-md px-3 py-2 text-left text-xs "+(selectedCustomer?.id===x.id?"bg-primary/10 text-primary":"hover:bg-muted")}><span className="block font-semibold">{x.name}</span><span className="text-muted-foreground">{x.document?(x.person_type==="PJ"?formatCnpj(x.document):formatCpf(x.document)):"Documento não informado"}</span></button>)}{!candidates.data?.items.length&&<p className="p-3 text-xs text-muted-foreground">Nenhum cliente encontrado.</p>}</div>)}
          <div className="flex flex-wrap justify-end gap-2">{onCreateCustomer&&<BtnSecondary disabled={busy} onClick={()=>onCreateCustomer(converting)}>Cadastrar novo cliente</BtnSecondary>}<BtnSecondary disabled={busy} onClick={()=>{setConverting(null);setSelectedCustomer(null);}}>Cancelar</BtnSecondary><BtnPrimary loading={busy} disabled={!selectedCustomer||customerTerm!==customerSearch.trim()} onClick={()=>void convert()}>Confirmar vínculo</BtnPrimary></div>
        </div>}
        {source==="manual"&&<div className="mb-3 flex justify-end gap-1">{([{value:"list",label:"Lista",Icon:List},{value:"kanban",label:"Kanban",Icon:LayoutGrid}] as const).map(v=><button key={v.value} type="button" aria-pressed={view===v.value} onClick={()=>{setView(v.value);if(v.value==="kanban")setStage("all");}} className={"inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold "+(view===v.value?"border-primary text-primary":"border-border text-muted-foreground")}><v.Icon size={15}/>{v.label}</button>)}</div>}
        <div className="mb-3 grid gap-2 sm:grid-cols-2"><input type="search" aria-label="Buscar leads" placeholder="Buscar nome ou interesse" className={INPUT+" w-full"} value={search} onChange={e=>{setSearch(e.target.value)}}/>{source==="manual"&&view==="list"&&<AdminSelect ariaLabel="Filtrar etapa" value={stage} options={[{value:"all",label:"Todas as etapas"},...stages]} onValueChange={v=>{setStage(v)}}/>}</div>
        {source==="manual"&&<div className="mb-3 flex items-center justify-between gap-2"><label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={priorityOnly} onChange={e=>setPriorityOnly(e.target.checked)}/> Apenas prioridades</label><span title="Quente +50, morno +25, frio +5; retorno vencido +30; valor estimado +10; necessidade registrada +10. Encerrados: 0." className="text-xs text-muted-foreground">Ordenação automática por prioridade ⓘ</span></div>}
        {source==="manual"&&<div className="mb-3 grid gap-2 sm:grid-cols-2"><AdminSelect ariaLabel="Filtrar qualificação" value={qualification} options={[{value:"all",label:"Todas as qualificações"},...qualifications]} onValueChange={setQualification}/><AdminSelect ariaLabel="Filtrar responsável" value={ownerFilter} options={[{value:"all",label:"Todos os responsáveis"},{value:"none",label:"Sem responsável"},...(owners.data||[]).map(o=>({value:o.id,label:o.full_name}))]} onValueChange={setOwnerFilter}/></div>}
        {current.isError?<p className="text-sm text-destructive">Não foi possível consultar os registros.</p>:current.isPending?<span className="text-xs text-muted-foreground"><DelayedLoadingText text="Consultando registros…" /></span>:total===0?<div className="flex flex-col items-center gap-2 py-8 text-sm text-muted-foreground"><Users size={24}/> Nenhum registro encontrado.</div>:source==="manual"&&view==="kanban"?<AdminProgressiveTable {...q.progressive} fadeBottom countLabel="registros" className="!border-0 !bg-transparent !shadow-none">
          <p className="mb-2 text-xs text-muted-foreground">{q.data?.items.length||0} de {q.data?.total||0} leads carregados. Os totais de cada coluna representam somente os registros carregados.</p>
          <div className="grid auto-cols-[minmax(220px,1fr)] grid-flow-col items-start gap-3 overflow-x-auto pb-3">{stages.map(s=>{
            const rows=(q.data?.items||[]).filter(l=>l.stage===s.value);
            const sum=rows.reduce((acc,l)=>acc+Number(l.estimated_value||0),0);
            const tn=STATUS_TONE_CLASSES[crmStageTone(s.value)];return <div key={s.value} className="min-w-0 rounded-lg border border-border bg-muted/30 p-2"><div className={"mb-2 rounded-md border-b border-border px-2 pb-2 pt-2 "+tn.surface}><p className={"flex items-center gap-2 text-sm font-bold "+tn.text}><span className={"size-2 rounded-full "+tn.dot}/>{s.label} <span className="text-xs font-medium text-muted-foreground">({rows.length})</span></p><p className="text-xs text-muted-foreground">{currency(sum)}</p></div><div className="space-y-2">{rows.map(l=><article key={l.id} className="space-y-2 rounded-lg border border-border bg-card p-3"><p className="break-words text-xs font-bold">{l.name}</p><p className="break-words text-xs text-muted-foreground">{l.interest}</p><p className="text-xs font-semibold">{currency(l.estimated_value)}</p><p className="text-xs text-muted-foreground">{label(qualifications,l.qualification)}{l.priority_score>=50?" · Prioridade":""}{l.next_contact_at?" · Retorno: "+formatDateTime(l.next_contact_at,"—"):""}</p>{l.customer_entity_id?<button type="button" className="text-xs text-primary" onClick={()=>onOpenCustomer(l.customer_entity_id!)}>Abrir cliente</button>:canWrite&&<button type="button" disabled={busy} className="text-xs text-primary" onClick={()=>beginConversion(l)}>Converter lead</button>}{canWrite&&l.customer_entity_id&&l.stage!=="lost"&&<BtnSecondary disabled={busy} onClick={()=>void createDeal(l)}>Criar negócio</BtnSecondary>}{canWrite&&<BtnSecondary disabled={busy} onClick={()=>{setConverting(null);setAdding(false);setEditingDetails(null);setEditing(l);setNextStage(l.stage);setReason(l.loss_reason);}}>Alterar etapa</BtnSecondary>}</article>)}{!rows.length&&<p className="p-2 text-center text-xs text-muted-foreground">Nenhum lead carregado</p>}</div></div>;
          })}</div>
        </AdminProgressiveTable>:<AdminProgressiveTable {...current.progressive} fadeBottom countLabel="registros"><div className="overflow-x-auto"><table className="w-full min-w-[650px] text-left"><thead><tr className="border-b border-border text-muted-foreground"><th>Nome / telefone</th><th>Interesse</th><th>Origem</th><th>Etapa</th><th>Valor</th><th>Ações</th></tr></thead><tbody>
          {source==="manual"?q.data?.items.map(l=><tr key={l.id} className="border-b border-border"><td><p className="font-bold text-foreground">{l.name}</p><p className="text-muted-foreground">{formatPhone(l.phone)||"—"}</p></td><td>{l.interest}<p className="mt-1 text-muted-foreground">{label(qualifications,l.qualification)}{l.priority_score>=50?" · Prioridade":""} · {owners.data?.find(o=>o.id===l.owner_employee_id)?.full_name||(l.owner_employee_id?"Responsável indisponível":"Sem responsável")}</p>{l.next_contact_at&&<p className="text-muted-foreground">Retorno: {formatDateTime(l.next_contact_at,"—")}</p>}</td><td>{label(origins,l.origin)}{l.campaign_channel&&<p className="text-muted-foreground">Campanha · {channelNames[l.campaign_channel]||l.campaign_channel}</p>}</td><td><span className={"rounded-full border px-2 py-1 font-semibold "+STATUS_TONE_CLASSES[crmStageTone(l.stage)].badge}>{label(stages,l.stage)}</span>{l.loss_reason&&<p className="mt-1 text-muted-foreground">{l.loss_reason}</p>}{l.customer_entity_id&&<p className="mt-1 text-xs text-emerald-600 dark:text-emerald-400">Cliente vinculado</p>}</td><td>{currency(l.estimated_value)}</td><td><div className="flex flex-wrap gap-1">{l.customer_entity_id?<BtnSecondary onClick={()=>onOpenCustomer(l.customer_entity_id!)}>Abrir cliente</BtnSecondary>:canWrite&&<BtnSecondary disabled={busy} onClick={()=>beginConversion(l)}><Link2 size={14}/> Converter</BtnSecondary>}{canWrite&&<>{l.customer_entity_id&&l.stage!=="lost"&&<BtnSecondary disabled={busy} onClick={()=>void createDeal(l)}>Criar negócio</BtnSecondary>}<BtnSecondary disabled={busy} onClick={()=>{setConverting(null);setEditing(null);setEditingDetails(l);setDraft({name:l.name,phone:l.phone,interest:l.interest,origin:l.origin,value:l.estimated_value==null?"":String(l.estimated_value),qualification:l.qualification,owner:l.owner_employee_id||"none",notes:l.need_notes,next:localDate(l.next_contact_at),campaign:l.campaign_id||"none",campaignChannel:l.campaign_channel||"none"});setAdding(true);}}>Editar</BtnSecondary><BtnSecondary disabled={busy} onClick={()=>{setConverting(null);setAdding(false);setEditingDetails(null);setEditing(l);setNextStage(l.stage);setReason(l.loss_reason);}}>Alterar etapa</BtnSecondary></>}</div></td></tr>):wa.data?.items.map(l=><tr key={l.id} className="border-b border-border"><td><p className="font-bold">{l.contact_name}</p><p className="text-muted-foreground">{formatPhone(l.contact_phone||"")||"—"}</p></td><td>{l.service_interest}</td><td>WhatsApp</td><td>{FUTURE_STATUSES[l.status]}</td><td>—</td><td className="text-muted-foreground"><TableDateTime value={formatDateTime(l.updated_at,"—")} /></td></tr>)}
        </tbody></table></div></AdminProgressiveTable>}
      </Section>
    </div>
  </AdminPage>;
}
