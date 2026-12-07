import { CustomerActionDialogs } from "./CustomerActionDialogs";
import { useState } from "react";
import { useQuery,useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { AdminDialog,BtnPrimary,BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { AdminSelect } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
type Kind="os"|"proposal"|"sale";
type Link={id:string;service_order_id:string|null;proposal_id:string|null;sale_id:string|null;os:{os_number:string|number}|null;proposal:{proposal_number:string|number}|null;sale:{order_number:string|number}|null};
type Candidate={id:string;label:string};
export function CrmDealOperationalLinks({organizationId,dealId,entityId,title,onClose}:{organizationId:string;dealId:string;entityId:string;title:string;onClose:()=>void}){
 const {activeOrganizationId,user,hasPermission}=useAuth();const qc=useQueryClient();
 const enabled=!!user?.id&&activeOrganizationId===organizationId&&hasPermission("customers.view");
 const canWrite=enabled&&(hasPermission("customers.edit")||hasPermission("customers.update"));
 const kinds=[...(hasPermission("orders.view")||hasPermission("orders.view_all")?[{value:"os",label:"Ordem de serviço"}]:[]),...(hasPermission("sales.view")?[{value:"proposal",label:"Proposta comercial"},{value:"sale",label:"Venda"}]:[])];
 const [creating,setCreating]=useState<"order"|"sale"|null>(null);
 const [kind,setKind]=useState<Kind>((kinds[0]?.value||"os") as Kind);const [selection,setSelection]=useState("");const [busy,setBusy]=useState(false);const [remove,setRemove]=useState<string|null>(null);
 const key=["crm-deal-operational-links",organizationId,user?.id,dealId];
 const entity=useQuery({queryKey:["crm-deal-link-customer",organizationId,user?.id,entityId],enabled,retry:false,queryFn:async()=>{const {data,error}=await supabase.from("entities").select("legacy_customer_id,name").eq("organization_id",organizationId).eq("id",entityId).single();if(error)throw error;return {id:data.legacy_customer_id as string|null,name:String(data.name||"Cliente")};}});
 const links=useQuery({queryKey:key,enabled,retry:false,queryFn:async()=>{const {data,error}=await supabase.from("crm_deal_operational_links").select("id,service_order_id,proposal_id,sale_id,os:service_orders(os_number),proposal:sales_proposals(proposal_number),sale:sales_orders(order_number)").eq("organization_id",organizationId).eq("deal_id",dealId).order("created_at",{ascending:false});if(error)throw error;return (data||[]) as unknown as Link[];}});
 const candidates=useQuery({queryKey:["crm-deal-link-candidates",organizationId,user?.id,entity.data?.id,kind],enabled:canWrite&&!!entity.data?.id&&kinds.some(k=>k.value===kind),retry:false,queryFn:async():Promise<Candidate[]>=>{
  const cid=entity.data!.id!;
  if(kind==="os"){const {data,error}=await supabase.from("service_orders").select("id,os_number").eq("organization_id",organizationId).eq("customer_id",cid).order("created_at",{ascending:false}).limit(50);if(error)throw error;return (data||[]).map(x=>({id:x.id,label:"OS "+x.os_number}));}
  if(kind==="proposal"){const {data,error}=await supabase.from("sales_proposals").select("id,proposal_number").eq("organization_id",organizationId).eq("customer_id",cid).order("created_at",{ascending:false}).limit(50);if(error)throw error;return (data||[]).map(x=>({id:x.id,label:"Proposta "+x.proposal_number}));}
  const {data,error}=await supabase.from("sales_orders").select("id,order_number").eq("organization_id",organizationId).eq("customer_id",cid).order("created_at",{ascending:false}).limit(50);if(error)throw error;return (data||[]).map(x=>({id:x.id,label:"Venda "+x.order_number}));
 }});
 const refresh=()=>void qc.invalidateQueries({queryKey:key});
 const add=async()=>{if(!canWrite||busy||!candidates.data?.some(x=>x.id===selection))return;setBusy(true);try{const {error}=await supabase.from("crm_deal_operational_links").insert({organization_id:organizationId,deal_id:dealId,...(kind==="os"?{service_order_id:selection}:kind==="proposal"?{proposal_id:selection}:{sale_id:selection})});if(error)throw error;setSelection("");refresh();notifyAdmin("Registro vinculado.","success");}catch{notifyAdmin("Não foi possível vincular. Confira se já pertence a outro negócio.","error");}finally{setBusy(false);}};
 const unlink=async(id:string)=>{if(!canWrite||busy||remove!==id)return;setBusy(true);try{const {error}=await supabase.from("crm_deal_operational_links").delete().eq("organization_id",organizationId).eq("deal_id",dealId).eq("id",id).select("id").single();if(error)throw error;setRemove(null);refresh();notifyAdmin("Vínculo removido. O documento original permanece intacto.","success");}catch{notifyAdmin("Não foi possível remover o vínculo.","error");}finally{setBusy(false);}};
 const linkCreated=async(id:string,action:"order"|"sale")=>{
  try{const {error}=await supabase.from("crm_deal_operational_links").insert({organization_id:organizationId,deal_id:dealId,...(action==="order"?{service_order_id:id}:{sale_id:id})});if(error)throw error;notifyAdmin("Registro criado e vinculado ao negócio.","success");}
  catch{notifyAdmin("Registro criado, mas não vinculado. Use Vincular registro existente para concluir.","error");}
  finally{refresh();void qc.invalidateQueries({queryKey:["crm-deal-link-candidates",organizationId]});void qc.invalidateQueries({queryKey:["crm-customer-consumption",organizationId]});}
 };
 if(!enabled)return null;
 if(creating&&entity.data?.id&&canWrite)return <CustomerActionDialogs kind={creating} organizationId={organizationId} entityId={entityId} customerId={entity.data.id} name={entity.data.name} onClose={()=>setCreating(null)} onCreated={id=>void linkCreated(id,creating)}/>;
 return <AdminDialog open onClose={onClose} title="Registros vinculados" description={title} className="max-w-2xl"><div className="space-y-4">
 <p className="text-xs text-muted-foreground">Crie uma OS ou venda pelo fluxo normal, com vínculo automático, ou associe documentos existentes do cliente.</p>
 {canWrite&&entity.data?.id&&<div className="flex flex-wrap gap-2">{hasPermission("orders.create")&&<BtnPrimary onClick={()=>setCreating("order")}>Nova OS</BtnPrimary>}{hasPermission("sales.view")&&hasPermission("sales.create")&&<BtnSecondary onClick={()=>setCreating("sale")}>Nova venda</BtnSecondary>}</div>}
 {links.isError?<p className="text-xs text-destructive">Não foi possível consultar vínculos.</p>:links.isPending?<p className="text-xs text-muted-foreground">Consultando registros…</p>:!links.data?.length?<p className="py-4 text-center text-sm text-muted-foreground">Nenhum registro vinculado disponível.</p>:<div className="divide-y divide-border">{links.data.map(x=><div key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"><span className="font-semibold">{x.os?"OS "+x.os.os_number:x.proposal?"Proposta "+x.proposal.proposal_number:x.sale?"Venda "+x.sale.order_number:"Registro vinculado"}</span>{canWrite&&(remove===x.id?<div className="flex gap-1"><BtnSecondary disabled={busy} onClick={()=>setRemove(null)}>Cancelar</BtnSecondary><BtnSecondary disabled={busy} onClick={()=>void unlink(x.id)}>Confirmar desvínculo</BtnSecondary></div>:<BtnSecondary disabled={busy} onClick={()=>setRemove(x.id)}>Desvincular</BtnSecondary>)}</div>)}</div>}
 {canWrite&&kinds.length>0&&<div className="space-y-2 rounded-lg border border-border p-3"><p className="text-sm font-semibold">Vincular registro existente</p>{entity.isError?<p className="text-xs text-destructive">Não foi possível identificar o cliente.</p>:entity.isSuccess&&!entity.data?.id?<p className="text-xs text-muted-foreground">O cliente não tem cadastro operacional vinculado.</p>:<><AdminSelect ariaLabel="Tipo de registro" value={kind} options={kinds} onValueChange={v=>{if(busy)return;setKind(v as Kind);setSelection("");}}/>{candidates.isError?<p className="text-xs text-destructive">Consulta indisponível.</p>:candidates.isPending?<p className="text-xs text-muted-foreground">Consultando registros…</p>:<AdminSelect ariaLabel="Registro" value={selection||"none"} options={[{value:"none",label:"Selecione um dos últimos 50 registros disponíveis"},...(candidates.data||[]).filter(x=>!links.data?.some(l=>[l.service_order_id,l.proposal_id,l.sale_id].includes(x.id))).map(x=>({value:x.id,label:x.label}))]} onValueChange={v=>setSelection(v==="none"?"":v)}/>}<div className="flex justify-end"><BtnPrimary loading={busy} disabled={!selection||candidates.isPending||candidates.isError} onClick={()=>void add()}>Vincular</BtnPrimary></div></>}</div>}
 </div></AdminDialog>;
}
