import { useState } from "react";
import { ArrowLeft, Bot, BookOpen, Coins, ClipboardCheck } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { AdminDialog, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { UniChatPanel } from "./UniChatPanel";
import { UniKnowledgePanel } from "./UniKnowledgePanel";
import { UniUsagePanel } from "./UniUsagePanel";
import { UniRepairMemoryForm } from "./UniRepairMemoryForm";

export function UniToolPage({onBack}:{onBack:()=>void}){
 const {activeOrganizationId,hasModule,hasPermission}=useAuth();
 const [tab,setTab]=useState<"chat"|"knowledge"|"usage">("chat");
 const canKnowledge=hasPermission("uni.knowledge.manage"),canUsage=hasPermission("uni.usage.view")||hasPermission("settings.update");
 if(!activeOrganizationId||!hasModule("uni")||!hasPermission("uni.use"))return null;
 const visibleTab=tab==="knowledge"&&!canKnowledge||tab==="usage"&&!canUsage?"chat":tab;
 return <div className="space-y-3">
  <div className="flex flex-wrap items-center justify-between gap-2">
   <div className="flex flex-wrap gap-2"><BtnSecondary onClick={()=>setTab("chat")}><Bot size={15}/> Conversas</BtnSecondary>{canKnowledge&&<BtnSecondary onClick={()=>setTab("knowledge")}><BookOpen size={15}/> Base técnica</BtnSecondary>}{canUsage&&<BtnSecondary onClick={()=>setTab("usage")}><Coins size={15}/> Consumo</BtnSecondary>}</div>
   <BtnSecondary onClick={onBack}><ArrowLeft size={15}/> Voltar</BtnSecondary>
  </div>
  {visibleTab==="chat"?<UniChatPanel key={activeOrganizationId} organizationId={activeOrganizationId}/>:visibleTab==="knowledge"?<UniKnowledgePanel key={activeOrganizationId} organizationId={activeOrganizationId}/>:<UniUsagePanel key={activeOrganizationId} organizationId={activeOrganizationId}/>}
 </div>;
}
export function UniOrderEntry({organizationId,orderId,technicianContext=false,canRecordRepair=false}:{organizationId:string;orderId:string;technicianContext?:boolean;canRecordRepair?:boolean}){
 const {activeOrganizationId,hasModule,hasPermission}=useAuth();
 const [open,setOpen]=useState<"chat"|"memory"|"guided"|null>(null);
 if(activeOrganizationId!==organizationId||!hasModule("uni")||!hasPermission("uni.use"))return null;
 return <>
  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3">
   <div className="flex items-center gap-2"><Bot size={24} className="text-primary"/><div><h3 className="text-sm font-semibold">Uni — Assistente técnico</h3><p className="text-xs text-muted-foreground">Analise esta OS, formule hipóteses e confira os próximos testes.</p></div></div>
   <div className="flex flex-wrap gap-2">{canRecordRepair&&!technicianContext&&hasPermission("uni.knowledge.manage")&&<BtnSecondary onClick={()=>setOpen("memory")}><BookOpen size={15}/> Registrar aprendizado</BtnSecondary>}<BtnSecondary onClick={()=>setOpen("guided")}><ClipboardCheck size={15}/> Diagnóstico guiado</BtnSecondary><BtnSecondary onClick={()=>setOpen("chat")}><Bot size={15}/> Consultar Uni</BtnSecondary></div>
  </div>
  <AdminDialog open={Boolean(open)} onClose={()=>setOpen(null)} title={open==="memory"?"Registrar memória técnica":open==="guided"?"Uni · Diagnóstico guiado":"Uni · Assistência técnica"} className="max-w-3xl">
   {open==="memory"&&canRecordRepair&&hasPermission("uni.knowledge.manage")&&<UniRepairMemoryForm key={orderId} organizationId={organizationId} orderId={orderId} onClose={()=>setOpen(null)}/>}
   {(open==="chat"||open==="guided")&&<UniChatPanel key={organizationId+":"+orderId+":"+open} organizationId={organizationId} orderId={orderId} technicianContext={technicianContext} guided={open==="guided"}/>}
  </AdminDialog>
 </>;
}
