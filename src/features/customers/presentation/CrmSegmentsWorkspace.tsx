import { WhatsAppValidatedMark } from "@/features/customers/presentation/WhatsAppValidatedMark";
import {STATUS_TONE_CLASSES} from "@/shared/domain/status-tone";
import {lifecycleTone} from "../domain/crm-tones";
import {LoadingState} from "@/shared/ui/admin/AdminFeedback";
import { CrmHelp } from "./CrmUi";
import { FilterX } from "lucide-react";
import { CrmSectionTabs } from "./CrmNavigation";
import { useEffect, useState } from "react";
import { useQuery,useQueryClient } from "@tanstack/react-query";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { AdminPage, Section, BtnSecondary, BtnPrimary } from "@/shared/ui/admin/AdminLayout";
import { AdminSelect, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { useProgressiveItemsQuery } from "@/shared/application/useProgressivePageQuery";
import { formatPhone } from "@/shared/domain/formatters";

const lifecycleOptions=[{value:"all",label:"Todas as classificações"},{value:"unclassified",label:"Não classificado"},{value:"new",label:"Novo cliente"},{value:"active",label:"Ativo"},{value:"recurring",label:"Recorrente"},{value:"at_risk",label:"Em risco"},{value:"inactive",label:"Inativo"}];
const originOptions=[{value:"all",label:"Todas as origens"},{value:"unknown",label:"Não informada"},{value:"whatsapp",label:"WhatsApp"},{value:"phone",label:"Telefone"},{value:"site",label:"Site"},{value:"referral",label:"Indicação"},{value:"store",label:"Loja física"},{value:"other",label:"Outra"}];
type SegmentRow={entity_id:string;lifecycle:string;origin:string;tags:string[];name:string;phone:string|null;whatsapp:string|null;preferred_channel:string;last_receipt_at:string|null};
type SavedSegment={id:string;name:string;lifecycle:string;origin:string;tag:string;search:string;recency:string};
const recencyOptions=[{value:"all",label:"Qualquer data"},{value:"recent",label:"Recebimento nos últimos 90 dias"},{value:"followup",label:"Último recebimento há 91–180 dias"},{value:"reactivation",label:"Último recebimento há mais de 180 dias"}];
const label=(opts:{value:string;label:string}[],value:string)=>opts.find(x=>x.value===value)?.label||"—";
const SIZE=30;
export function CrmSegmentsWorkspace({organizationId,onClose,onOpenCustomer}:{organizationId:string;onClose:()=>void;onOpenCustomer:(id:string)=>void}){
  const {activeOrganizationId,user,hasPermission}=useAuth();
  const enabled=!!user?.id&&activeOrganizationId===organizationId&&hasPermission("customers.view");
  const canWrite=enabled&&(hasPermission("customers.edit")||hasPermission("customers.update"));
  const finance=enabled&&hasPermission("finance.receivables.view");
  const qc=useQueryClient();
  const [recency,setRecency]=useState("all");
  const [savedId,setSavedId]=useState("none");
  const [saving,setSaving]=useState(false);const [name,setName]=useState("");const [busy,setBusy]=useState(false);const [confirmRemove,setConfirmRemove]=useState(false);
  const savedKey=["crm-saved-segments",organizationId,user?.id];
  const saved=useQuery({queryKey:savedKey,enabled,retry:false,queryFn:async()=>{const {data,error}=await supabase.from("crm_saved_segments").select("id,name,lifecycle,origin,tag,search,recency").eq("organization_id",organizationId).order("name");if(error)throw error;return (data||[]) as SavedSegment[];}});
  const [lifecycle,setLifecycle]=useState("all");
  const [origin,setOrigin]=useState("all");
  const [tag,setTag]=useState("");
  const [search,setSearch]=useState("");
  const [filters,setFilters]=useState({tag:"",search:""});
  useEffect(()=>{const timer=window.setTimeout(()=>setFilters({tag:tag.trim(),search:search.trim().replace(/[%_,.():\\]/g," ").slice(0,100)}),300);return ()=>window.clearTimeout(timer);},[tag,search]);
  const effectiveRecency=finance?recency:"all";
  const q=useProgressiveItemsQuery({queryKey:["crm-segments",organizationId,user?.id,lifecycle,origin,effectiveRecency,filters,1],pageSize:SIZE,enabled,retry:false,staleTime:30_000,queryFn:async(page)=>{
    const {data,error,count}=await supabase.rpc("crm_segment_audience",{p_org:organizationId,p_lifecycle:lifecycle,p_origin:origin,p_tag:filters.tag,p_search:filters.search,p_recency:effectiveRecency},{count:"exact"}).order("entity_id",{ascending:true}).range((page-1)*SIZE,page*SIZE-1);
    if(error)throw error;
    return {items:(data||[]) as unknown as SegmentRow[],total:count||0};
  }});
  const clear=()=>{setSavedId("none");setLifecycle("all");setOrigin("all");setSearch("");setTag("");setRecency("all");setConfirmRemove(false);};
  const choose=(id:string)=>{if(id==="none"){clear();return;}const s=saved.data?.find(x=>x.id===id);if(!s)return;if(s.recency!=="all"&&!finance){notifyAdmin("Este público exige acesso ao financeiro.","error");return;}setSavedId(id);setLifecycle(s.lifecycle);setOrigin(s.origin);setSearch(s.search);setTag(s.tag);setRecency(s.recency);setConfirmRemove(false);};
  const save=async()=>{if(!canWrite||busy||name.trim().length<2)return;setBusy(true);try{const {data,error}=await supabase.from("crm_saved_segments").insert({organization_id:organizationId,name:name.trim(),lifecycle,origin,tag:tag.trim(),search:search.trim().slice(0,100),recency:effectiveRecency}).select("id").single();if(error)throw error;setSavedId(data.id);setSaving(false);setName("");void qc.invalidateQueries({queryKey:savedKey});notifyAdmin("Segmento salvo.","success");}catch{notifyAdmin("Não foi possível salvar. Confira se o nome já existe.","error");}finally{setBusy(false);}};
  const remove=async()=>{if(!canWrite||busy||!confirmRemove||savedId==="none")return;setBusy(true);try{const {error}=await supabase.from("crm_saved_segments").delete().eq("organization_id",organizationId).eq("id",savedId).select("id").single();if(error)throw error;setSavedId("none");setConfirmRemove(false);void qc.invalidateQueries({queryKey:savedKey});notifyAdmin("Segmento removido. Nenhum cliente foi excluído.","success");}catch{notifyAdmin("Não foi possível remover o segmento.","error");}finally{setBusy(false);}};
  if(!enabled)return null;
  return <AdminPage open onClose={onClose} smoothMotion={false} breadcrumb="CRM" title="Segmentação de clientes" subtitle="Consulte públicos por perfil comercial" maxW="max-w-none" fullPage>
    <div className="min-w-0 space-y-4"><CrmSectionTabs/>
      <Section title={<span className="inline-flex items-center gap-1">Selecionar público<CrmHelp label="Selecionar público">Todos os clientes ativos são considerados, inclusive os ainda não classificados. Os públicos são recalculados ao consultar. Nenhuma mensagem é enviada.</CrmHelp></span>} actions={<BtnSecondary onClick={clear}><FilterX size={15}/> Limpar filtros</BtnSecondary>}>
        
        <div className="mb-3 flex flex-wrap items-end gap-2"><div className="min-w-[200px] flex-1"><p className="mb-1 text-xs font-semibold text-muted-foreground">Segmentos salvos</p><AdminSelect ariaLabel="Segmentos salvos" value={savedId} onValueChange={choose} options={[{value:"none",label:"Selecionar público"},...(saved.data||[]).filter(s=>finance||s.recency==="all").map(s=>({value:s.id,label:s.name}))]}/></div>{canWrite&&<BtnSecondary disabled={busy} onClick={()=>{setSaving(v=>!v);setConfirmRemove(false);}}>Salvar filtros</BtnSecondary>}{canWrite&&savedId!=="none"&&<BtnSecondary disabled={busy} onClick={()=>setConfirmRemove(v=>!v)}>Remover segmento</BtnSecondary>}</div>
        {saved.isError&&<p className="mb-2 text-xs text-destructive">Não foi possível consultar segmentos salvos.</p>}
        {saving&&<div className="mb-3 flex flex-wrap items-end gap-2"><label className="flex-1 text-xs font-semibold">Nome do segmento<input className={INPUT+" mt-1 w-full"} value={name} maxLength={100} onChange={e=>setName(e.target.value)} placeholder="Ex.: Clientes recorrentes"/></label><BtnPrimary loading={busy} disabled={name.trim().length<2} onClick={()=>void save()}>Salvar</BtnPrimary></div>}
        {confirmRemove&&<div className="mb-3 flex flex-wrap items-center gap-2 text-xs">Remover apenas o segmento salvo?<BtnSecondary disabled={busy} onClick={()=>setConfirmRemove(false)}>Cancelar</BtnSecondary><BtnSecondary disabled={busy} onClick={()=>void remove()}>Confirmar</BtnSecondary></div>}
        {finance&&<div className="mb-3"><p className="mb-1 text-xs font-semibold text-muted-foreground">Públicos sugeridos</p><div className="flex flex-wrap gap-2">{[{v:"all",t:"Todos os períodos"},{v:"recent",t:"Clientes recentes"},{v:"followup",t:"Acompanhar"},{v:"reactivation",t:"Possível reativação"}].map(x=><button key={x.v} type="button" aria-pressed={recency===x.v} onClick={()=>{setRecency(x.v);setSavedId("none");setConfirmRemove(false);}} className={"inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold "+(recency===x.v?"border-primary bg-primary/10 text-primary":"border-border text-muted-foreground hover:bg-muted/40")}><span className={"size-2 rounded-full "+STATUS_TONE_CLASSES[({all:"neutral",recent:"progress",followup:"warning",reactivation:"review"} as const)[x.v as "all"|"recent"|"followup"|"reactivation"]].dot}/>{x.t}</button>)}</div><p className="mt-1 text-xs text-muted-foreground">{label(recencyOptions,effectiveRecency)}. Critério: recebimentos baixados, não autorização para marketing.</p></div>}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block text-xs font-bold text-muted-foreground">Nome<input className={INPUT+" mt-1 w-full"} value={search} maxLength={100} onChange={e=>setSearch(e.target.value)} placeholder="Buscar cliente"/></label>
          <div><label className="mb-1 block text-xs font-bold text-muted-foreground">Classificação</label><AdminSelect ariaLabel="Classificação" value={lifecycle} options={lifecycleOptions} onValueChange={setLifecycle}/></div>
          <div><label className="mb-1 block text-xs font-bold text-muted-foreground">Origem</label><AdminSelect ariaLabel="Origem" value={origin} options={originOptions} onValueChange={setOrigin}/></div>
          <label className="block text-xs font-bold text-muted-foreground">Etiqueta exata<input className={INPUT+" mt-1 w-full"} value={tag} maxLength={80} onChange={e=>setTag(e.target.value)} placeholder="Ex.: VIP"/></label>
        </div>
      </Section>
      <Section title={<span className="inline-flex items-center gap-2">{q.data?<span className={"rounded-md border px-2 py-0.5 text-xs font-semibold tabular-nums "+STATUS_TONE_CLASSES.progress.badge}>{q.data.total}</span>:null}{q.data?"clientes no público":"Público selecionado"}</span>}>
        {q.isError?<p className="text-sm text-destructive">Não foi possível consultar o público.</p>:q.isPending?<LoadingState text="Consultando público..."/>:!q.data?.items.length?<p className="py-8 text-center text-sm text-muted-foreground">Nenhum cliente neste segmento. Ajuste os filtros.</p>:<AdminProgressiveTable {...q.progressive} fadeBottom countLabel="clientes">
          <div className="overflow-x-auto"><table className="min-w-[650px] text-left"><thead><tr><th>Cliente</th><th>Contato</th><th>Classificação</th><th>Origem</th><th>Etiquetas</th><th>Preferência</th><th>Ações</th></tr></thead><tbody>{q.data.items.map(row=><tr key={row.entity_id}><td className="font-semibold">{row.name}</td><td>{formatPhone(row.whatsapp||row.phone)||"—"}<WhatsAppValidatedMark customerRef={row.entity_id} whatsapp={row.whatsapp} /></td><td><span className={"inline-block rounded-full border px-2 py-0.5 text-xs font-semibold "+STATUS_TONE_CLASSES[lifecycleTone(row.lifecycle)].badge}>{label(lifecycleOptions,row.lifecycle)}</span></td><td>{label(originOptions,row.origin)}</td><td><div className="flex flex-wrap gap-1">{row.tags.map(t=><span key={t} className="rounded-full bg-primary/10 px-2 py-1 text-[10px] font-semibold text-primary">{t}</span>)}</div></td><td>{row.preferred_channel==="none"?<span className={"inline-block rounded-full border px-2 py-0.5 text-xs font-semibold "+STATUS_TONE_CLASSES.danger.badge}>Não deseja contato</span>:row.preferred_channel==="whatsapp"?"WhatsApp":row.preferred_channel==="phone"?"Telefone":row.preferred_channel==="email"?"E-mail":<span className="text-muted-foreground">Não informado</span>}</td><td><BtnSecondary onClick={()=>onOpenCustomer(row.entity_id)}>Abrir cliente</BtnSecondary></td></tr>)}</tbody></table></div>
        </AdminProgressiveTable>}
      </Section>
    </div>
  </AdminPage>;
}
