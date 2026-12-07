import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useProgressiveItemsQuery } from "@/shared/application/useProgressivePageQuery";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { Plus, Users, LayoutGrid, List, Link2 } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { AdminPage, Section, BtnPrimary, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { AdminSelect, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { formatPhone, formatDateTime, formatCpf, formatCnpj } from "@/shared/domain/formatters";
import { listFutureOpportunities, FUTURE_STATUSES, futureOpportunityQueryKey } from "@/features/whatsapp-channels/infrastructure/future-opportunities.repository";

import { listRegistrationsPage, type Registration } from "@/features/registrations/infrastructure/registrations.repository";

const stages=[{value:"new",label:"Novo lead"},{value:"qualified",label:"Qualificação"},{value:"proposal",label:"Proposta"},{value:"negotiation",label:"Negociação"},{value:"won",label:"Ganho"},{value:"lost",label:"Perdido"}];
const origins=[{value:"whatsapp",label:"WhatsApp"},{value:"phone",label:"Telefone"},{value:"site",label:"Site"},{value:"referral",label:"Indicação"},{value:"store",label:"Loja física"},{value:"other",label:"Outra"}];
const label=(opts:{value:string;label:string}[],v:string)=>opts.find(o=>o.value===v)?.label||"—";
type Lead={id:string;name:string;phone:string;interest:string;origin:string;stage:string;estimated_value:number|null;loss_reason:string;updated_at:string;customer_entity_id:string|null;converted_at:string|null};
const blank={name:"",phone:"",interest:"",origin:"other",value:""};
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
  const base=["crm-manual-leads",organizationId,uid];
  const q=useProgressiveItemsQuery({queryKey:[...base,stage,debouncedSearch,1],pageSize:SIZE,enabled:enabled&&source==="manual",staleTime:30_000,retry:false,queryFn:async(page)=>{
    let request=supabase.from("crm_manual_leads").select("id,name,phone,interest,origin,stage,estimated_value,loss_reason,updated_at,customer_entity_id,converted_at",{count:"exact"}).eq("organization_id",organizationId);
    if(stage!=="all")request=request.eq("stage",stage);
    const s=debouncedSearch.replace(/[%_,.():\\]/g," ").trim().slice(0,100);
    if(s)request=request.or("name.ilike.%"+s+"%,interest.ilike.%"+s+"%");
    const {data,error,count}=await request.order("updated_at",{ascending:false}).order("id",{ascending:false}).range((page-1)*SIZE,page*SIZE-1);
    if(error)throw error;return {items:(data||[]) as Lead[],total:count||0};
  }});
  const wa=useProgressiveItemsQuery({queryKey:[...futureOpportunityQueryKey(organizationId),"crm-leads",uid,debouncedSearch,1],pageSize:SIZE,enabled:enabled&&source==="whatsapp"&&hasPermission("whatsapp.inbox.view"),staleTime:30_000,retry:false,queryFn:page=>listFutureOpportunities(organizationId,{page:page-1,pageSize:SIZE,search:debouncedSearch})});
  const refresh=()=>void qc.invalidateQueries({queryKey:base});
  const save=async()=>{
    if(!canWrite||busy||draft.name.trim().length<2||draft.interest.trim().length<2)return;
    const value=draft.value.trim()?Number(draft.value.replace(",",".")):null;
    if(value!==null&&(!Number.isFinite(value)||value<0||value>999999999999)){notifyAdmin("Informe um valor válido.","error");return;}
    setBusy(true);
    try{
      const values={name:draft.name.trim(),phone:draft.phone.trim(),interest:draft.interest.trim(),origin:draft.origin,estimated_value:value};
      const result=editingDetails?await supabase.from("crm_manual_leads").update(values).eq("organization_id",organizationId).eq("id",editingDetails.id).eq("updated_at",editingDetails.updated_at).select("id").single():await supabase.from("crm_manual_leads").insert({organization_id:organizationId,...values});
      if(result.error)throw result.error;
      if(!editingDetails){setStage("all");setSearch("");}
      setDraft(blank);setAdding(false);setEditingDetails(null);refresh();notifyAdmin(editingDetails?"Lead atualizado.":"Lead registrado.","success");
    }catch(e){notifyAdmin(systemErrorMessage(e,"Não foi possível cadastrar o lead."),"error");}finally{setBusy(false);}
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
  return <AdminPage open onClose={onClose} smoothMotion={false} breadcrumb="CRM" title="Leads e oportunidades" subtitle="Acompanhe os contatos e as etapas comerciais" maxW="max-w-7xl">
    <div className="space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">{[{value:"manual",label:"Leads comerciais"},{value:"whatsapp",label:"Oportunidades do WhatsApp"}].filter(s=>s.value==="manual"||hasPermission("whatsapp.inbox.view")).map(s=><button key={s.value} type="button" aria-pressed={source===s.value} className={"rounded-lg border px-3 py-2 text-xs font-bold "+(source===s.value?"border-primary text-primary":"border-border text-muted-foreground")} onClick={()=>{setSource(s.value as "manual"|"whatsapp");setSearch("");setStage("all");setAdding(false);setEditing(null);setEditingDetails(null);setConverting(null);setSelectedCustomer(null);setDraft(blank);}} disabled={busy}>{s.label}</button>)}</div>
      <Section title={source==="manual"?"Gestão de leads":"Oportunidades registradas no atendimento"} actions={source==="manual"&&canWrite&&!adding?<BtnPrimary disabled={busy} onClick={()=>{setDraft(blank);setEditingDetails(null);setAdding(true);setEditing(null);setConverting(null);}}><Plus size={15}/> Novo lead</BtnPrimary>:undefined}>
        {source==="manual"&&<p className="mb-3 text-xs text-muted-foreground">Cadastre interessados sem criar automaticamente um cliente. O vínculo com um cliente preserva o lead e é independente da etapa comercial. Nenhuma OS ou venda é criada automaticamente.</p>}
        {source==="whatsapp"&&<p className="mb-3 text-xs text-muted-foreground">Consulta dos registros já existentes nos atendimentos, sem duplicação. A edição continua no módulo de atendimento.</p>}
        {adding&&source==="manual"&&<div className="mb-4 space-y-3 rounded-lg border border-border p-3">
          <p className="text-sm font-bold">{editingDetails?"Editar lead":"Novo lead"}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-bold text-muted-foreground">Nome<input className={INPUT+" mt-1 w-full"} maxLength={160} value={draft.name} onChange={e=>setDraft(d=>({...d,name:e.target.value}))}/></label>
            <label className="block text-xs font-bold text-muted-foreground">Telefone<input className={INPUT+" mt-1 w-full"} inputMode="tel" maxLength={32} value={draft.phone} onChange={e=>setDraft(d=>({...d,phone:e.target.value}))}/></label>
            <label className="block text-xs font-bold text-muted-foreground">Interesse<input className={INPUT+" mt-1 w-full"} maxLength={200} value={draft.interest} onChange={e=>setDraft(d=>({...d,interest:e.target.value}))}/></label>
            <div><label className="mb-1 block text-xs font-bold text-muted-foreground">Origem</label><AdminSelect ariaLabel="Origem do lead" value={draft.origin} options={origins} onValueChange={origin=>setDraft(d=>({...d,origin}))}/></div>
            <label className="block text-xs font-bold text-muted-foreground">Valor estimado (R$)<input className={INPUT+" mt-1 w-full"} inputMode="decimal" maxLength={16} value={draft.value} onChange={e=>setDraft(d=>({...d,value:e.target.value}))}/></label>
          </div><div className="flex justify-end gap-2"><BtnSecondary disabled={busy} onClick={()=>{setAdding(false);setEditingDetails(null);setDraft(blank);}}>Cancelar</BtnSecondary><BtnPrimary disabled={draft.name.trim().length<2||draft.interest.trim().length<2} loading={busy} onClick={()=>void save()}>{editingDetails?"Salvar":"Cadastrar"}</BtnPrimary></div>
        </div>}
        {editing&&source==="manual"&&<div className="mb-4 space-y-3 rounded-lg border border-border p-3"><p className="text-sm font-bold">Alterar etapa · {editing.name}</p><AdminSelect ariaLabel="Nova etapa" value={nextStage} options={stages} onValueChange={setNextStage}/>{nextStage==="lost"&&<label className="block text-xs font-bold text-muted-foreground">Motivo da perda<input className={INPUT+" mt-1 w-full"} maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>}<div className="flex justify-end gap-2"><BtnSecondary disabled={busy} onClick={()=>setEditing(null)}>Cancelar</BtnSecondary><BtnPrimary loading={busy} disabled={nextStage===editing.stage||(nextStage==="lost"&&reason.trim().length<2)} onClick={()=>void changeStage()}>Salvar</BtnPrimary></div></div>}
        {converting&&source==="manual"&&<div className="mb-4 space-y-3 rounded-lg border border-border p-3">
          <p className="text-sm font-bold">Converter lead · {converting.name}</p>
          <p className="text-xs text-muted-foreground">Selecione o cadastro correto. Confira nome e documento antes de confirmar; não vinculamos automaticamente pelo telefone.</p>
          <input aria-label="Buscar cliente existente" className={INPUT+" w-full"} placeholder="Buscar nome, CPF ou CNPJ" value={customerSearch} onChange={e=>{setCustomerSearch(e.target.value);setSelectedCustomer(null);}}/>
          {customerTerm.length>=3&&customerTerm===customerSearch.trim()&&(candidates.isError?<p className="text-xs text-destructive">Não foi possível consultar clientes.</p>:candidates.isPending?<p className="text-xs text-muted-foreground">Consultando cadastros…</p>:<div className="max-h-56 divide-y divide-border overflow-y-auto">{candidates.data?.items.filter(x=>x.legacy_customer_id).map(x=><button key={x.id} type="button" disabled={busy} aria-pressed={selectedCustomer?.id===x.id} onClick={()=>setSelectedCustomer(x)} className={"block w-full rounded-md px-3 py-2 text-left text-xs "+(selectedCustomer?.id===x.id?"bg-primary/10 text-primary":"hover:bg-muted")}><span className="block font-semibold">{x.name}</span><span className="text-muted-foreground">{x.document?(x.person_type==="PJ"?formatCnpj(x.document):formatCpf(x.document)):"Documento não informado"}</span></button>)}{!candidates.data?.items.length&&<p className="p-3 text-xs text-muted-foreground">Nenhum cliente encontrado.</p>}</div>)}
          <div className="flex flex-wrap justify-end gap-2">{onCreateCustomer&&<BtnSecondary disabled={busy} onClick={()=>onCreateCustomer(converting)}>Cadastrar novo cliente</BtnSecondary>}<BtnSecondary disabled={busy} onClick={()=>{setConverting(null);setSelectedCustomer(null);}}>Cancelar</BtnSecondary><BtnPrimary loading={busy} disabled={!selectedCustomer||customerTerm!==customerSearch.trim()} onClick={()=>void convert()}>Confirmar vínculo</BtnPrimary></div>
        </div>}
        {source==="manual"&&<div className="mb-3 flex justify-end gap-1">{([{value:"list",label:"Lista",Icon:List},{value:"kanban",label:"Kanban",Icon:LayoutGrid}] as const).map(v=><button key={v.value} type="button" aria-pressed={view===v.value} onClick={()=>{setView(v.value);if(v.value==="kanban")setStage("all");}} className={"inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold "+(view===v.value?"border-primary text-primary":"border-border text-muted-foreground")}><v.Icon size={15}/>{v.label}</button>)}</div>}
        <div className="mb-3 grid gap-2 sm:grid-cols-2"><input type="search" aria-label="Buscar leads" placeholder="Buscar nome ou interesse" className={INPUT+" w-full"} value={search} onChange={e=>{setSearch(e.target.value)}}/>{source==="manual"&&view==="list"&&<AdminSelect ariaLabel="Filtrar etapa" value={stage} options={[{value:"all",label:"Todas as etapas"},...stages]} onValueChange={v=>{setStage(v)}}/>}</div>
        {current.isError?<p className="text-sm text-destructive">Não foi possível consultar os registros.</p>:current.isPending?<p className="text-xs text-muted-foreground">Consultando registros…</p>:total===0?<div className="flex flex-col items-center gap-2 py-8 text-sm text-muted-foreground"><Users size={24}/> Nenhum registro encontrado.</div>:source==="manual"&&view==="kanban"?<AdminProgressiveTable {...q.progressive} className="!border-0 !bg-transparent !shadow-none">
          <p className="mb-2 text-xs text-muted-foreground">{q.data?.items.length||0} de {q.data?.total||0} leads carregados. Os totais de cada coluna representam somente os registros carregados.</p>
          <div className="grid auto-cols-[minmax(220px,1fr)] grid-flow-col items-start gap-3 overflow-x-auto pb-3">{stages.map(s=>{
            const rows=(q.data?.items||[]).filter(l=>l.stage===s.value);
            const sum=rows.reduce((acc,l)=>acc+Number(l.estimated_value||0),0);
            return <div key={s.value} className="min-w-0 rounded-lg border border-border bg-muted/30 p-2"><div className="mb-2 border-b border-border px-1 pb-2"><p className="text-sm font-bold">{s.label} <span className="text-xs text-muted-foreground">({rows.length})</span></p><p className="text-xs text-muted-foreground">{currency(sum)}</p></div><div className="space-y-2">{rows.map(l=><article key={l.id} className="space-y-2 rounded-lg border border-border bg-card p-3"><p className="break-words text-xs font-bold">{l.name}</p><p className="break-words text-xs text-muted-foreground">{l.interest}</p><p className="text-xs font-semibold">{currency(l.estimated_value)}</p>{l.customer_entity_id?<button type="button" className="text-xs text-primary" onClick={()=>onOpenCustomer(l.customer_entity_id!)}>Abrir cliente</button>:canWrite&&<button type="button" disabled={busy} className="text-xs text-primary" onClick={()=>beginConversion(l)}>Converter lead</button>}{canWrite&&<BtnSecondary disabled={busy} onClick={()=>{setConverting(null);setAdding(false);setEditingDetails(null);setEditing(l);setNextStage(l.stage);setReason(l.loss_reason);}}>Alterar etapa</BtnSecondary>}</article>)}{!rows.length&&<p className="p-2 text-center text-xs text-muted-foreground">Nenhum lead carregado</p>}</div></div>;
          })}</div>
        </AdminProgressiveTable>:<AdminProgressiveTable {...current.progressive}><div className="overflow-x-auto"><table className="w-full min-w-[650px] text-left text-xs"><thead><tr className="border-b border-border text-muted-foreground"><th className="p-2">Nome / telefone</th><th className="p-2">Interesse</th><th className="p-2">Origem</th><th className="p-2">Etapa</th><th className="p-2">Valor</th><th className="p-2">Ações</th></tr></thead><tbody>
          {source==="manual"?q.data?.items.map(l=><tr key={l.id} className="border-b border-border"><td className="p-2"><p className="font-bold text-foreground">{l.name}</p><p className="text-muted-foreground">{formatPhone(l.phone)||"—"}</p></td><td className="p-2">{l.interest}</td><td className="p-2">{label(origins,l.origin)}</td><td className="p-2"><span className="rounded-full bg-primary/10 px-2 py-1 font-semibold text-primary">{label(stages,l.stage)}</span>{l.loss_reason&&<p className="mt-1 text-muted-foreground">{l.loss_reason}</p>}{l.customer_entity_id&&<p className="mt-1 text-xs text-emerald-600 dark:text-emerald-400">Cliente vinculado</p>}</td><td className="p-2">{currency(l.estimated_value)}</td><td className="p-2"><div className="flex flex-wrap gap-1">{l.customer_entity_id?<BtnSecondary onClick={()=>onOpenCustomer(l.customer_entity_id!)}>Abrir cliente</BtnSecondary>:canWrite&&<BtnSecondary disabled={busy} onClick={()=>beginConversion(l)}><Link2 size={14}/> Converter</BtnSecondary>}{canWrite&&<><BtnSecondary disabled={busy} onClick={()=>{setConverting(null);setEditing(null);setEditingDetails(l);setDraft({name:l.name,phone:l.phone,interest:l.interest,origin:l.origin,value:l.estimated_value==null?"":String(l.estimated_value)});setAdding(true);}}>Editar</BtnSecondary><BtnSecondary disabled={busy} onClick={()=>{setConverting(null);setAdding(false);setEditingDetails(null);setEditing(l);setNextStage(l.stage);setReason(l.loss_reason);}}>Alterar etapa</BtnSecondary></>}</div></td></tr>):wa.data?.items.map(l=><tr key={l.id} className="border-b border-border"><td className="p-2"><p className="font-bold">{l.contact_name}</p><p className="text-muted-foreground">{formatPhone(l.contact_phone||"")||"—"}</p></td><td className="p-2">{l.service_interest}</td><td className="p-2">WhatsApp</td><td className="p-2">{FUTURE_STATUSES[l.status]}</td><td className="p-2">—</td><td className="p-2 text-muted-foreground">{formatDateTime(l.updated_at,"—")}</td></tr>)}
        </tbody></table></div></AdminProgressiveTable>}
      </Section>
    </div>
  </AdminPage>;
}
