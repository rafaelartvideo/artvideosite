import { useState } from "react";
import { ArrowLeft, Bot, BookOpen, Coins, ClipboardCheck, FileText, Globe, Sparkles } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { AdminDialog, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { UniChatPanel } from "./UniChatPanel";
import { UniKnowledgePanel } from "./UniKnowledgePanel";
import { UniUsagePanel } from "./UniUsagePanel";
import { UniRepairMemoryForm } from "./UniRepairMemoryForm";
import { AiDocumentPanel } from "./AiDocumentPanel";
import { UniModelsPanel } from "./UniModelsPanel";
import { AdminSubsectionTabs } from "@/shared/ui/admin/AdminSubsectionTabs";
import { useAiSections, type AiSection } from "../application/use-ai-sections";

const SECTIONS={
 chat:{label:"Conversas",Icon:Bot},knowledge:{label:"Base técnica",Icon:BookOpen},usage:{label:"Consumo",Icon:Coins},
 documents:{label:"Documentos e histórico",Icon:FileText},global:{label:"Base global",Icon:Globe},
} as const;

/** Administração única de IA do CRM: agente Uni, leitura de documentos e histórico. */
export function UniToolPage({onBack}:{onBack:()=>void}){
 const {activeOrganizationId}=useAuth();
 const sections=useAiSections();
 const [tab,setTab]=useState<AiSection|null>(null);
 if(!activeOrganizationId||!sections.length)return null;
 const visible=tab&&sections.includes(tab)?tab:sections[0];
 return <div className="space-y-4 pb-6">
  <header className="flex flex-wrap items-center justify-between gap-3">
   <div className="flex items-center gap-2"><Sparkles size={19} className="text-primary"/><div><h1 className="text-xl font-bold text-foreground">Uni</h1><p className="text-xs text-muted-foreground">Assistente inteligente do Union World</p></div></div>
   <BtnSecondary onClick={onBack}><ArrowLeft size={15}/> Voltar</BtnSecondary>
  </header>
  {sections.length>1&&<AdminSubsectionTabs value={visible} items={sections.map(id=>({id,...SECTIONS[id]}))} onChange={setTab} ariaLabel="Seções do Uni"/>}
  <div key={activeOrganizationId+":"+visible}>
   {visible==="chat"?<UniChatPanel organizationId={activeOrganizationId}/>
    :visible==="knowledge"?<UniKnowledgePanel organizationId={activeOrganizationId}/>
    :visible==="usage"?<UniUsagePanel organizationId={activeOrganizationId}/>
    :visible==="documents"?<AiDocumentPanel organizationId={activeOrganizationId}/>
    :<div className="space-y-4"><UniModelsPanel organizationId={activeOrganizationId}/><UniKnowledgePanel organizationId={activeOrganizationId} global/></div>}
  </div>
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
