import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fiscalWorkspaceCall } from "../infrastructure/fiscal-workspace.repository";
import { FileText, RefreshCw } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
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
export function OrderFiscalPreviewButton({organizationId,orderId,orderNumber}:{organizationId:string;orderId:string;orderNumber:string|number}){
  const {activeOrganizationId,hasModule,hasPermission}=useAuth();
  const [open,setOpen]=useState(false);
  const allowed=activeOrganizationId===organizationId&&hasModule("fiscal")&&hasPermission("fiscal.documents.view")&&hasPermission("orders.view")&&hasPermission("orders.details.view")&&hasPermission("orders.section.financial")&&hasPermission("orders.section.customer")&&hasPermission("orders.section.address");
  if(!allowed)return null;
  return <>
    <div className="min-w-0 flex-1 md:flex-none"><AdminButton type="button" size="sm" variant="secondary" onClick={()=>setOpen(true)}><FileText size={15}/> Fiscal</AdminButton></div>
    {open&&<OrderFiscalPreviewDialog organizationId={organizationId} orderId={orderId} orderNumber={orderNumber} onClose={()=>setOpen(false)}/>}
  </>;
}
function OrderFiscalPreviewDialog({organizationId,orderId,orderNumber,onClose}:{organizationId:string;orderId:string;orderNumber:string|number;onClose:()=>void}){
  const q=useQuery({queryKey:["order-fiscal-preview",organizationId,orderId],queryFn:()=>loadPreview(organizationId,orderId),retry:false,staleTime:0,gcTime:0,refetchOnMount:"always"});
  const {hasPermission}=useAuth();
  const queryClient=useQueryClient();
  const [saving,setSaving]=useState(false);
  const [draftNotice,setDraftNotice]=useState("");
  const [draftError,setDraftError]=useState("");
  const [savedModels,setSavedModels]=useState<string[]>([]);
  async function saveDraft(model:"55"|"NFSE"){
    if(saving||!hasPermission("fiscal.drafts.manage")||!q.data?.completedAt)return;
    setSaving(true);setDraftError("");setDraftNotice("");
    try{await fiscalWorkspaceCall("draft_save",organizationId,{orderId,model});setSavedModels(v=>Array.from(new Set([...v,model])));setDraftNotice("Rascunho comercial salvo em Fiscal → Rascunhos. Nenhuma nota foi enviada.");void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});}catch(e){setDraftError(e instanceof Error?e.message:"Não foi possível salvar.");}finally{setSaving(false);}
  }
  const p=q.data;
  const address=p?.customer.address;
  return <AdminDialog open onClose={onClose} title="Preparação fiscal" description={"OS "+orderNumber+" · Prévia comercial sem validade fiscal"} className="max-w-3xl" minimizable={false} footer={<div className="flex w-full justify-between gap-2"><AdminButton variant="secondary" onClick={()=>void q.refetch()} disabled={q.isFetching}><RefreshCw size={15}/> Atualizar</AdminButton><AdminButton variant="secondary" onClick={onClose}>Fechar</AdminButton></div>}>
    {q.isPending?<p className="py-8 text-center text-sm text-muted-foreground">Consultando os dados da OS…</p>:q.isError?<p role="alert" className="text-sm text-destructive">Não foi possível consultar a OS e seus itens. Confira as permissões e tente novamente.</p>:p&&<div className="space-y-4 text-sm">
      <p className="rounded-md border border-border bg-muted/30 p-3 text-xs text-muted-foreground">Prévia comercial. Nenhuma nota será criada ou transmitida. Os valores abaixo não são bases de cálculo de tributos.</p>
      <section className="space-y-2"><h3 className="font-semibold">Cliente</h3><div className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-2"><div><p className="text-xs text-muted-foreground">{p.customer.company?"Razão social":"Nome"}</p><p>{p.customer.name||"Não informado"}</p></div><div><p className="text-xs text-muted-foreground">{p.customer.company?"CNPJ":"CPF"}</p><p>{p.customer.document||"Não informado"}</p></div>{p.customer.company&&<div><p className="text-xs text-muted-foreground">Inscrição estadual</p><p>{p.customer.ie||"Não informada"}</p></div>}<div className="sm:col-span-2"><p className="text-xs text-muted-foreground">Endereço cadastrado</p><p>{address?[address.street,address.number,address.complement,address.neighborhood,address.city,address.state,address.zip_code].filter(Boolean).join(", "):"Não definido"}</p></div></div></section>
      {([["service","Serviços · NFS-e",p.service],["product","Produtos · NF-e / NFC-e",p.products]] as const).map(([kind,title,total])=><section key={kind} className="space-y-2"><div className="flex justify-between gap-2"><h3 className="font-semibold">{title}</h3><span className="font-semibold">{brl(total)}</span></div><div className="overflow-hidden rounded-lg border border-border">{p.grouped[kind].length?p.grouped[kind].map((item:{id:string;title:string;quantity:number;unit:string;amount:number|null;catalogId:string|null})=><div key={item.id} className="flex items-center justify-between gap-2 border-b border-border p-3 last:border-0"><div className="min-w-0"><p className="break-words font-medium">{item.title}</p><p className="text-xs text-muted-foreground">{item.quantity} {item.unit}{item.catalogId?" · Vinculado ao cadastro":" · Item avulso"}</p></div><span className="shrink-0">{brl(item.amount)}</span></div>):<p className="p-3 text-xs text-muted-foreground">Nenhum item comercial listado.</p>}</div>{kind==="product"&&p.consumedCount>0&&<p className="text-xs text-muted-foreground">{p.consumedCount} registro(s) de peças na resolução. Não somados novamente ao total comercial.</p>}</section>)}
      <section className="space-y-2 rounded-lg border border-border p-3"><div className="flex justify-between"><span>Subtotal registrado</span><span>{brl(p.subtotal)}</span></div><div className="flex justify-between"><span>Desconto registrado</span><span className="text-destructive">− {brl(p.discount)}</span></div><div className="flex justify-between border-t border-border pt-2 font-semibold"><span>Valor final da OS</span><span className="text-emerald-700 dark:text-emerald-400">{brl(p.final)}</span></div></section>
      <section className="space-y-2"><h3 className="font-semibold">Conferência antes da emissão</h3>{p.issues.length?<ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">{p.issues.map((issue:string,index:number)=><li key={index}>{issue}</li>)}</ul>:<p className="text-sm text-muted-foreground">Dados comerciais conferidos. Ainda é necessária a validação dos perfis tributários.</p>}<p className="text-xs text-muted-foreground">A classificação do documento, o rateio de descontos e os tributos deverão ser confirmados na emissão fiscal.</p></section>
      {hasPermission("fiscal.drafts.manage")&&<section className="space-y-2 border-t border-border pt-3"><h3 className="font-semibold">Rascunho em homologação</h3>{p.completedAt?<div className="flex flex-wrap gap-2">{(p.service??0)>0&&<AdminButton size="sm" variant="secondary" disabled={saving||q.isFetching||savedModels.includes("NFSE")} onClick={()=>void saveDraft("NFSE")}>{savedModels.includes("NFSE")?"NFS-e preparada":"Preparar NFS-e"}</AdminButton>}{(p.products??0)>0&&<AdminButton size="sm" variant="secondary" disabled={saving||q.isFetching||savedModels.includes("55")} onClick={()=>void saveDraft("55")}>{savedModels.includes("55")?"NF-e preparada":"Preparar NF-e"}</AdminButton>}</div>:<p className="text-xs text-muted-foreground">Conclua a OS antes de registrar uma preparação comercial.</p>}{draftNotice&&<p role="status" className="text-sm">{draftNotice}</p>}{draftError&&<p role="alert" className="text-sm text-destructive">{draftError}</p>}<p className="text-xs text-muted-foreground">O rascunho não reserva numeração, não calcula tributos e não gera movimentação financeira ou de estoque.</p></section>}
    </div>}
  </AdminDialog>;
}
