import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fiscalWorkspaceCall } from "../infrastructure/fiscal-workspace.repository";
import { FileText } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { AdminButton, AdminDialog, BtnSecondary, Section } from "@/shared/ui/admin/AdminLayout";
import { PrepareLinkedNfse, PrepareProductionNfe, type Draft } from "./FiscalTenantWorkspace";
import { buildOrderFiscalPreview } from "../domain/order-fiscal-preview.mjs";

const brl=(cents:number|null)=>cents===null?"Não informado":(cents/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
async function loadPreview(organizationId:string,orderId:string){
  // Authenticated RLS queries only, scoped to the selected company/order.
  const order=await supabase.from("service_orders")
    .select("id,organization_id,os_number,completed_at,closure_outcome,return_root_id,service_price,parts_total,subtotal,discount_amount,final_total,customer:customers(id,customer_type,full_name,legal_name,document,cnpj,state_registration,addresses:customer_addresses(id,zip_code,street,number,complement,neighborhood,city,state,is_default)),service_type:service_types(id,charge_customer,is_disposal)")
    .eq("organization_id",organizationId).eq("id",orderId).single();
  if(order.error||!order.data||order.data.organization_id!==organizationId)throw Error("OS indisponível.");
  const [items,used]=await Promise.all([
    supabase.from("service_order_items").select("id,item_type,title_snapshot,quantity,unit_snapshot,subtotal,general_service_id,inventory_item_id").eq("organization_id",organizationId).eq("service_order_id",orderId).order("created_at"),
    supabase.from("service_order_used_items").select("id",{count:"exact",head:true}).eq("service_order_id",orderId)
  ]);
  if(items.error||used.error)throw Error("Itens indisponíveis.");
  const preview=buildOrderFiscalPreview(order.data,items.data||[],[]);
  return {...preview,completedAt:order.data.completed_at,consumedCount:used.count??0};
}
const previewQuery=(organizationId:string,orderId:string)=>({
  queryKey:["order-fiscal-preview",organizationId,orderId],
  queryFn:()=>loadPreview(organizationId,orderId),
  retry:false,
  staleTime:10_000,
  gcTime:60_000,
  refetchOnMount:"always" as const,
});

export function OrderFiscalPreviewButton({organizationId,orderId,orderNumber}:{organizationId:string;orderId:string;orderNumber:string|number}){
  const {activeOrganizationId,hasModule,hasPermission}=useAuth();
  const queryClient=useQueryClient();
  const [open,setOpen]=useState(false);
  const allowed=activeOrganizationId===organizationId&&hasModule("fiscal")&&hasPermission("fiscal.documents.view")&&hasPermission("orders.view")&&hasPermission("orders.details.view")&&hasPermission("orders.section.financial")&&hasPermission("orders.section.customer")&&hasPermission("orders.section.address");
  if(!allowed)return null;
  const prefetch=()=>{void queryClient.prefetchQuery(previewQuery(organizationId,orderId));};
  return <>
    <div className="min-w-0 flex-1 md:flex-none"><AdminButton type="button" size="sm" variant="secondary" onPointerEnter={prefetch} onFocus={prefetch} onClick={()=>setOpen(true)}><FileText size={15}/> Fiscal</AdminButton></div>
    {open&&<OrderFiscalPreviewDialog organizationId={organizationId} orderId={orderId} orderNumber={orderNumber} onClose={()=>setOpen(false)}/>}
  </>;
}

function PreviewSkeleton(){
  return <div className="space-y-4" role="status" aria-busy="true">
    <span className="sr-only">Consultando os dados da OS</span>
    <div aria-hidden="true" className="space-y-4 motion-safe:animate-pulse">
      <Section title="Cliente"><div className="grid gap-4 sm:grid-cols-2">{[0,1,2].map(i=><div key={i} className={i===2?"sm:col-span-2":""}><div className="mb-2 h-3 w-24 rounded bg-muted"/><div className="h-4 w-3/4 rounded bg-muted"/></div>)}</div></Section>
      {["Serviços · NFS-e","Produtos · NF-e / NFC-e","Resumo financeiro","Conferência antes da emissão"].map(title=><Section key={title} title={title}><div className="h-4 w-2/3 rounded bg-muted"/></Section>)}
    </div>
  </div>;
}

export function OrderFiscalPreviewDialog({organizationId,orderId,orderNumber,onClose}:{organizationId:string;orderId:string;orderNumber:string|number;onClose:()=>void}){
  const q=useQuery(previewQuery(organizationId,orderId));
  const {hasPermission}=useAuth();
  const queryClient=useQueryClient();
  const [saving,setSaving]=useState(false);
  const [draftNotice,setDraftNotice]=useState("");
  const [draftError,setDraftError]=useState("");
  const [savedModels,setSavedModels]=useState<string[]>([]);
  const [nfseDraft,setNfseDraft]=useState<Draft|null>(null);
  async function saveDraft(model:"55"|"NFSE"){
    if(saving||q.isFetching||q.isError||!hasPermission("fiscal.drafts.manage")||!q.data?.completedAt)return;
    setSaving(true);setDraftError("");setDraftNotice("");
    try{const saved=await fiscalWorkspaceCall<Draft>("draft_save",organizationId,{orderId,model});if(model==="NFSE"||model==="55"){setNfseDraft(saved);void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});return;}setSavedModels(v=>Array.from(new Set([...v,model])));setDraftNotice("Rascunho comercial salvo em Fiscal → Rascunhos. Nenhuma nota foi enviada.");void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});}catch(e){setDraftError(e instanceof Error?e.message:"Não foi possível salvar.");}finally{setSaving(false);}
  }
  const p=q.data;
  const address=p?.customer.address;
  if(nfseDraft?.model==="55")return <PrepareProductionNfe organizationId={organizationId} draft={nfseDraft} onClose={()=>{void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});onClose();}}/>;
  if(nfseDraft)return <PrepareLinkedNfse organizationId={organizationId} draft={nfseDraft} onClose={()=>{void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});onClose();}}/>;
  return <AdminDialog open onClose={onClose} title="Fiscal" description={"OS "+orderNumber+" · Documentos fiscais"} className="max-w-3xl" minimizable={false} footer={<div className="flex w-full justify-end"><BtnSecondary onClick={onClose}>Fechar</BtnSecondary></div>}>
    {q.isPending?<PreviewSkeleton/>:q.isError?<div className="space-y-3"><p role="alert" className="text-sm text-destructive">Não foi possível consultar a OS e seus itens. Confira as permissões e tente novamente.</p><AdminButton variant="secondary" onClick={()=>void q.refetch()} disabled={q.isFetching}>Tentar novamente</AdminButton></div>:p&&<div className="space-y-4 text-sm">
      
      <Section title="Cliente">
        <dl className="grid gap-4 sm:grid-cols-2">
          <div><dt className="text-xs font-medium text-muted-foreground">{p.customer.company?"Razão social":"Nome"}</dt><dd className="mt-1 break-words font-medium">{p.customer.name||"Não informado"}</dd></div>
          <div><dt className="text-xs font-medium text-muted-foreground">{p.customer.company?"CNPJ":"CPF"}</dt><dd className="mt-1 font-medium">{p.customer.document||"Não informado"}</dd></div>
          {p.customer.company&&<div><dt className="text-xs font-medium text-muted-foreground">Inscrição estadual</dt><dd className="mt-1 font-medium">{p.customer.ie||"Não informada"}</dd></div>}
          <div className="sm:col-span-2"><dt className="text-xs font-medium text-muted-foreground">Endereço cadastrado</dt><dd className="mt-1 break-words font-medium">{address?[address.street,address.number,address.complement,address.neighborhood,address.city,address.state,address.zip_code].filter(Boolean).join(", ")||"Não definido":"Não definido"}</dd></div>
        </dl>
      </Section>
      {([["service","Serviços · NFS-e",p.service],["product","Produtos · NF-e / NFC-e",p.products]] as const).map(([kind,title,total])=><Section key={kind} title={title} actions={<span className="text-sm font-semibold tabular-nums">{brl(total)}</span>} flush>
        {p.grouped[kind].length?<div className="divide-y divide-border">{p.grouped[kind].map((item:{id:string;title:string;quantity:number;unit:string;amount:number|null;catalogId:string|null})=><div key={item.id} className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5"><div className="min-w-0"><p className="break-words font-medium">{item.title}</p><p className="text-xs text-muted-foreground">{item.quantity} {item.unit}{item.catalogId?" · Vinculado ao cadastro":" · Item avulso"}</p></div><span className="shrink-0 tabular-nums">{brl(item.amount)}</span></div>)}</div>:<div data-admin-section-empty="true" className="px-4 py-5 text-center text-xs text-muted-foreground">Nenhum item comercial listado.</div>}
        {kind==="product"&&p.consumedCount>0&&<p className="border-t border-border px-4 py-3 text-xs text-muted-foreground sm:px-5">{p.consumedCount} registro(s) de peças na resolução. Não somados novamente ao total comercial.</p>}
      </Section>)}
      <Section title="Resumo financeiro">
        <div className="space-y-2 tabular-nums"><div className="flex justify-between gap-3"><span>Subtotal registrado</span><span>{brl(p.subtotal)}</span></div><div className="flex justify-between gap-3"><span>Desconto registrado</span><span className={(p.discount??0)>0?"text-destructive":""}>{(p.discount??0)>0?"− ":""}{brl(p.discount)}</span></div><div className="flex justify-between gap-3 border-t border-border pt-3 font-semibold"><span>Valor final da OS</span><span className="text-emerald-700 dark:text-emerald-400">{brl(p.final)}</span></div></div>
      </Section>
      <Section title="Conferência antes da emissão">
        <div className="space-y-2">{p.issues.length?<ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">{p.issues.map((issue:string,index:number)=><li key={index}>{issue}</li>)}</ul>:<p className="text-sm text-muted-foreground">Dados comerciais conferidos. Ainda é necessária a validação dos perfis tributários.</p>}<p className="text-xs text-muted-foreground">A classificação do documento, o rateio de descontos e os tributos deverão ser confirmados na emissão fiscal.</p></div>
      </Section>
      {hasPermission("fiscal.drafts.manage")&&<Section title="Emissão fiscal"><div className="space-y-3">{p.completedAt?<div className="flex flex-wrap gap-2">{(p.service??0)>0&&<AdminButton size="sm" variant="secondary" disabled={saving||q.isFetching||savedModels.includes("NFSE")} onClick={()=>void saveDraft("NFSE")}>{"Emitir / consultar NFS-e"}</AdminButton>}{(p.products??0)>0&&<AdminButton size="sm" variant="secondary" disabled={saving||q.isFetching||savedModels.includes("55")} onClick={()=>void saveDraft("55")}>{"Emitir / consultar NF-e"}</AdminButton>}</div>:<p className="text-xs text-muted-foreground">Conclua a OS antes de registrar uma preparação comercial.</p>}{draftNotice&&<p role="status" className="text-sm">{draftNotice}</p>}{draftError&&<p role="alert" className="text-sm text-destructive">{draftError}</p>}</div></Section>}
    </div>}
  </AdminDialog>;
}
