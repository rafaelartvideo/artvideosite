import { useState, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fiscalWorkspaceCall } from "../infrastructure/fiscal-workspace.repository";
import { FileText } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { AdminButton, BtnSecondary, Section } from "@/shared/ui/admin/AdminLayout";
import { PrepareLinkedNfse, PrepareProductionNfe, type Draft } from "./FiscalTenantWorkspace";
import { FiscalEmissionWizard } from "./FiscalEmissionWizard";
import { buildOrderFiscalPreview } from "../domain/order-fiscal-preview.mjs";

const operationLabels:Record<string,string>={incomplete:"OS em andamento",disposal:"Descarte",unrepaired_return:"Devolução sem reparo",return_or_warranty:"Retorno / garantia",special_billing:"Cobrança especial ou não confirmada",paid_warranty_review:"Garantia adicional · revisar classificação fiscal",commercial_values:"Valores comerciais incompletos",no_charge:"Sem cobrança",mixed_repair:"Serviço e mercadorias",service:"Prestação de serviço",goods:"Venda de mercadorias na OS"};
const brl=(cents:number|null)=>cents===null?"Não informado":(cents/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
async function loadPreview(organizationId:string,orderId:string){
  // Authenticated RLS queries only, scoped to the selected company/order.
  const order=await supabase.from("service_orders")
    .select("id,organization_id,os_number,completed_at,closure_outcome,return_root_id,service_price,parts_total,warranty_amount,subtotal,discount_amount,final_total,customer:customers(id,customer_type,full_name,legal_name,document,cnpj,state_registration,addresses:customer_addresses(id,zip_code,street,number,complement,neighborhood,city,state,is_default)),service_type:service_types(id,charge_customer,is_disposal)")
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
    <div className="min-w-0 flex-1 md:flex-none"><AdminButton type="button" size="sm" variant="secondary" className="admin-action-neutral-outline min-h-10 w-full md:w-auto" onPointerEnter={prefetch} onFocus={prefetch} onClick={()=>setOpen(true)}><FileText size={15}/> Fiscal</AdminButton></div>
    {open&&<OrderFiscalPreviewDialog organizationId={organizationId} orderId={orderId} orderNumber={orderNumber} onClose={()=>setOpen(false)}/>}
  </>;
}

function PreviewSkeleton(){
  return <div className="space-y-4" role="status" aria-busy="true">
    <span className="sr-only">Consultando os dados da OS</span>
    <div aria-hidden="true" className="space-y-4 motion-safe:animate-pulse">
      <Section title="Operação fiscal"><div className="h-4 w-2/3 rounded bg-muted"/></Section>
      <Section title="Cliente"><div className="grid gap-4 sm:grid-cols-2">{[0,1,2].map(i=><div key={i} className={i===2?"sm:col-span-2":""}><div className="mb-2 h-3 w-24 rounded bg-muted"/><div className="h-4 w-3/4 rounded bg-muted"/></div>)}</div></Section>
      {["Nota de serviço","Nota de produto / Nota de consumidor","Resumo financeiro","Conferência antes da emissão"].map(title=><Section key={title} title={title}><div className="h-4 w-2/3 rounded bg-muted"/></Section>)}
    </div>
  </div>;
}

export function OrderFiscalPreviewDialog({organizationId,orderId,orderNumber,onClose,preferredModel}:{organizationId:string;orderId:string;orderNumber:string|number;onClose:()=>void;preferredModel?:"55"|"NFSE"}){
  const q=useQuery(previewQuery(organizationId,orderId));
  const {hasPermission}=useAuth();
  const queryClient=useQueryClient();
  const [saving,setSaving]=useState(false);
  const [draftError,setDraftError]=useState("");
  const saveLock=useRef(false);
  const [nfseDraft,setNfseDraft]=useState<Draft|null>(null);
  async function saveDraft(model:"55"|"NFSE"){
    if(saveLock.current||saving||q.isFetching||q.isError||!hasPermission("fiscal.drafts.manage")||!q.data?.completedAt||!q.data?.fiscalPlan?.documents.some((d:{model:string})=>d.model===model))return;
    saveLock.current=true;setSaving(true);setDraftError("");
    try{const saved=await fiscalWorkspaceCall<Draft>("draft_save",organizationId,{orderId,model});setNfseDraft(saved);void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});}
    catch(e){setDraftError(e instanceof Error?e.message:"Não foi possível preparar.");}
    finally{saveLock.current=false;setSaving(false);}
  }
  const p=q.data;
  const address=p?.customer.address;
  if(nfseDraft?.model==="55")return <PrepareProductionNfe organizationId={organizationId} draft={nfseDraft} onClose={()=>{void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});onClose();}}/>;
  if(nfseDraft)return <PrepareLinkedNfse organizationId={organizationId} draft={nfseDraft} onClose={()=>{void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});onClose();}}/>;
  const canPrepare=!!p?.completedAt&&!!p.fiscalPlan&&hasPermission("fiscal.drafts.manage");
  const models:("55"|"NFSE")[]=(["NFSE","55"] as const).filter(model=>(!preferredModel||preferredModel===model)&&p?.fiscalPlan?.documents.some((d:{model:string})=>d.model===model));
  return <FiscalEmissionWizard step={0} busy={saving} onClose={onClose} title="Emissão fiscal" description={"OS "+orderNumber+" · Documentos fiscais"} footer={<div className="flex w-full flex-wrap items-center justify-end gap-2"><BtnSecondary disabled={saving} onClick={onClose}>Fechar</BtnSecondary>{q.isError&&<AdminButton variant="secondary" disabled={q.isFetching} onClick={()=>void q.refetch()}>Tentar novamente</AdminButton>}{canPrepare&&models.map(model=><AdminButton key={model} disabled={saving||q.isFetching} onClick={()=>void saveDraft(model)}>{saving?"Preparando…":model==="NFSE"?"Preparar / consultar nota de serviço":"Preparar / consultar nota de produto"}</AdminButton>)}</div>}>
    {q.isPending?<PreviewSkeleton/>:q.isError?<div className="space-y-3"><p role="alert" className="text-sm text-destructive">Não foi possível consultar a OS e seus itens. Confira as permissões e tente novamente.</p></div>:p&&<div className="space-y-4 text-sm">
      <Section title="Operação fiscal"><p className="font-medium">{operationLabels[p.operation.code]??"Revisar operação"}</p>{!p.operation.eligible?<p role="status" className="mt-1 text-xs text-amber-600 dark:text-amber-400">Esta operação não está liberada para preparação fiscal padrão. Revise a natureza da operação e o tomador.</p>:!p.fiscalPlan?<p role="status" className="mt-1 text-xs text-destructive">Os valores comerciais não permitem preparar os documentos.</p>:<div className="mt-2 space-y-2">{p.fiscalPlan.documents.map((d:{model:string;gross:number;discount:number;net:number})=><div key={d.model} className="flex items-center justify-between gap-3 border-t border-border pt-2"><div><p>{d.model==="NFSE"?"Nota de serviço":"Nota de produto"}</p>{d.discount>0&&<p className="text-xs text-muted-foreground">Bruto {brl(d.gross)} · Desconto {brl(d.discount)}</p>}</div><span className="font-semibold tabular-nums">{brl(d.net)}</span></div>)}<p className="text-xs text-muted-foreground">Planejamento comercial. O perfil e os tributos ainda serão validados antes da emissão.</p></div>}</Section>
      <Section title="Cliente">
        <dl className="grid gap-4 sm:grid-cols-2">
          <div><dt className="text-xs font-medium text-muted-foreground">{p.customer.company?"Razão social":"Nome"}</dt><dd className="mt-1 break-words font-medium">{p.customer.name||"Não informado"}</dd></div>
          <div><dt className="text-xs font-medium text-muted-foreground">{p.customer.company?"CNPJ":"CPF"}</dt><dd className="mt-1 font-medium">{p.customer.document||"Não informado"}</dd></div>
          {p.customer.company&&<div><dt className="text-xs font-medium text-muted-foreground">Inscrição estadual</dt><dd className="mt-1 font-medium">{p.customer.ie||"Não informada"}</dd></div>}
          <div className="sm:col-span-2"><dt className="text-xs font-medium text-muted-foreground">Endereço cadastrado</dt><dd className="mt-1 break-words font-medium">{address?[address.street,address.number,address.complement,address.neighborhood,address.city,address.state,address.zip_code].filter(Boolean).join(", ")||"Não definido":"Não definido"}</dd></div>
        </dl>
      </Section>
      {([["service","Nota de serviço",p.service],["product","Nota de produto / Nota de consumidor",p.products]] as const).map(([kind,title,total])=><Section key={kind} title={title} actions={<span className="text-sm font-semibold tabular-nums">{brl(total)}</span>} flush>
        {p.grouped[kind].length?<div className="divide-y divide-border">{p.grouped[kind].map((item:{id:string;title:string;quantity:number;unit:string;amount:number|null;catalogId:string|null})=><div key={item.id} className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5"><div className="min-w-0"><p className="break-words font-medium">{item.title}</p><p className="text-xs text-muted-foreground">{item.quantity} {item.unit}{item.catalogId?" · Vinculado ao cadastro":" · Item avulso"}</p></div><span className="shrink-0 tabular-nums">{brl(item.amount)}</span></div>)}</div>:<div data-admin-section-empty="true" className="px-4 py-5 text-center text-xs text-muted-foreground">Nenhum item comercial listado.</div>}
        {kind==="product"&&p.consumedCount>0&&<p className="border-t border-border px-4 py-3 text-xs text-muted-foreground sm:px-5">{p.consumedCount} registro(s) de peças na resolução. Não somados novamente ao total comercial.</p>}
      </Section>)}
      <Section title="Resumo financeiro">
        <div className="space-y-2 tabular-nums">{(p.warranty??0)>0&&<div className="flex justify-between gap-3"><span>Garantia adicional</span><span>{brl(p.warranty)}</span></div>}<div className="flex justify-between gap-3"><span>Subtotal registrado</span><span>{brl(p.subtotal)}</span></div><div className="flex justify-between gap-3"><span>Desconto registrado</span><span className={(p.discount??0)>0?"text-destructive":""}>{(p.discount??0)>0?"− ":""}{brl(p.discount)}</span></div><div className="flex justify-between gap-3 border-t border-border pt-3 font-semibold"><span>Valor final da OS</span><span className="text-emerald-700 dark:text-emerald-400">{brl(p.final)}</span></div></div>
      </Section>
      <Section title="Conferência antes da emissão">
        <div className="space-y-2">{p.issues.length?<ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">{p.issues.map((issue:string,index:number)=><li key={index}>{issue}</li>)}</ul>:<p className="text-sm text-muted-foreground">Dados comerciais conferidos. Ainda é necessária a validação dos perfis tributários.</p>}<p className="text-xs text-muted-foreground">A classificação do documento, o rateio de descontos e os tributos deverão ser confirmados na emissão fiscal.</p></div>
      </Section>
      {!p.completedAt&&<p className="text-xs text-muted-foreground">Conclua a OS antes de preparar a nota.</p>}
      {draftError&&<p role="alert" className="text-sm text-destructive">{draftError}</p>}
    </div>}
  </FiscalEmissionWizard>;
}
