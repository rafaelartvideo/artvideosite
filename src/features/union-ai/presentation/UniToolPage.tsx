import { useState } from "react";
import { ArrowLeft, Bot } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { AdminDialog, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { UniChatPanel } from "./UniChatPanel";

export function UniToolPage({onBack}:{onBack:()=>void}){
 const {activeOrganizationId,hasModule,hasPermission}=useAuth();
 if(!activeOrganizationId||!hasModule("uni")||!hasPermission("uni.use"))return null;
 return <div className="space-y-3"><div className="flex justify-end"><BtnSecondary onClick={onBack}><ArrowLeft size={15}/> Voltar</BtnSecondary></div><UniChatPanel key={activeOrganizationId} organizationId={activeOrganizationId}/></div>;
}
export function UniOrderEntry({organizationId,orderId,technicianContext=false}:{organizationId:string;orderId:string;technicianContext?:boolean}){
 const {activeOrganizationId,hasModule,hasPermission}=useAuth();
 const [open,setOpen]=useState(false);
 if(activeOrganizationId!==organizationId||!hasModule("uni")||!hasPermission("uni.use"))return null;
 return <>
  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3">
   <div className="flex items-center gap-2"><Bot size={24} className="text-primary"/><div><h3 className="text-sm font-semibold">Uni — Assistente técnico</h3><p className="text-xs text-muted-foreground">Analise esta OS, formule hipóteses e confira os próximos testes.</p></div></div>
   <BtnSecondary onClick={()=>setOpen(true)}><Bot size={15}/> Consultar Uni</BtnSecondary>
  </div>
  <AdminDialog open={open} onClose={()=>setOpen(false)} title="Uni · Assistência técnica" className="max-w-3xl">
   {open&&<UniChatPanel key={organizationId+":"+orderId} organizationId={organizationId} orderId={orderId} technicianContext={technicianContext}/>}
  </AdminDialog>
 </>;
}
