import { useState } from "react";
import { ArrowLeft, BookOpen, Bot, Coins, ClipboardCheck, FileText, Globe, Sparkles } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { AdminDialog, AdminIconButton, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { UniChatPanel } from "./UniChatPanel";
import { UniKnowledgePanel } from "./UniKnowledgePanel";
import { UniUsagePanel } from "./UniUsagePanel";
import { UniRepairMemoryForm } from "./UniRepairMemoryForm";
import { AiDocumentPanel } from "./AiDocumentPanel";
import { UniModelsPanel } from "./UniModelsPanel";
import { UNI_DIALOG_BODY_CLASS, UNI_DIALOG_CLASS } from "./UniDrawer";
import type { UniAdminSection } from "./UniSettingsDialog";
import { AdminSubsectionTabs } from "@/shared/ui/admin/AdminSubsectionTabs";
import { useAiSections, type AiSection } from "../application/use-ai-sections";

const SECTIONS={
 knowledge:{label:"Base técnica",Icon:BookOpen},usage:{label:"Consumo",Icon:Coins},
 documents:{label:"Documentos e histórico",Icon:FileText},global:{label:"Base global",Icon:Globe},
} as const;
type AdminSection=keyof typeof SECTIONS;
const adminPanel=(id:AdminSection,organizationId:string)=>id==="knowledge"?<UniKnowledgePanel organizationId={organizationId}/>
 :id==="usage"?<UniUsagePanel organizationId={organizationId}/>
 :id==="documents"?<AiDocumentPanel organizationId={organizationId}/>
 :<div className="space-y-4"><UniModelsPanel organizationId={organizationId}/><UniKnowledgePanel organizationId={organizationId} global/></div>;

/** Uni e a administração única de IA do CRM: a conversa ocupa a tela; a administração fica nas configurações. */
export function UniToolPage({onBack}:{onBack:()=>void}){
 const {activeOrganizationId}=useAuth();
 const sections=useAiSections();
 const [tab,setTab]=useState<AiSection|null>(null);
 if(!activeOrganizationId||!sections.length)return null;
 const administration=sections.filter((id):id is AdminSection=>id!=="chat");
 if(sections.includes("chat")){
  const adminSections:UniAdminSection[]=administration.map(id=>({id,...SECTIONS[id],render:()=>adminPanel(id,activeOrganizationId)}));
  return <div className="flex min-h-0 flex-1 overflow-hidden rounded-xl border border-border">
   <UniChatPanel key={activeOrganizationId} organizationId={activeOrganizationId} onBack={onBack} adminSections={adminSections}/>
  </div>;
 }
 // Sem acesso à conversa: somente a administração de IA permitida.
 const visible=tab&&tab!=="chat"&&administration.includes(tab)?tab:administration[0];
 return <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pb-6">
  <header className="flex items-center gap-2"><AdminIconButton variant="ghost" ariaLabel="Voltar" title="Voltar" onClick={onBack}><ArrowLeft size={17}/></AdminIconButton>
   <Sparkles size={19} className="text-primary"/><div><h1 className="text-xl font-bold text-foreground">Uni</h1><p className="text-xs text-muted-foreground">Assistente inteligente do Union World</p></div></header>
  {administration.length>1&&<AdminSubsectionTabs value={visible} items={administration.map(id=>({id,...SECTIONS[id]}))} onChange={setTab} ariaLabel="Seções do Uni"/>}
  <div key={activeOrganizationId+":"+visible}>{adminPanel(visible,activeOrganizationId)}</div>
 </div>;
}
export function UniOrderEntry({organizationId,orderId,technicianContext=false,canRecordRepair=false}:{organizationId:string;orderId:string;technicianContext?:boolean;canRecordRepair?:boolean}){
 const {activeOrganizationId,hasModule,hasPermission}=useAuth();
 const [open,setOpen]=useState<"chat"|"memory"|"guided"|null>(null);
 if(activeOrganizationId!==organizationId||!hasModule("uni")||!hasPermission("uni.use"))return null;
 const conversation=open==="chat"||open==="guided";
 return <>
  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3">
   <div className="flex items-center gap-2"><Bot size={24} className="text-primary"/><div><h3 className="text-sm font-semibold">Uni</h3><p className="text-xs text-muted-foreground">Analise esta OS, formule hipóteses e confira os próximos testes.</p></div></div>
   <div className="flex flex-wrap gap-2">{canRecordRepair&&!technicianContext&&hasPermission("uni.knowledge.manage")&&<BtnSecondary onClick={()=>setOpen("memory")}><BookOpen size={15}/> Registrar aprendizado</BtnSecondary>}<BtnSecondary onClick={()=>setOpen("guided")}><ClipboardCheck size={15}/> Diagnóstico guiado</BtnSecondary><BtnSecondary onClick={()=>setOpen("chat")}><Bot size={15}/> Consultar Uni</BtnSecondary></div>
  </div>
  <AdminDialog open={Boolean(open)} onClose={()=>setOpen(null)} title={open==="memory"?"Registrar memória técnica":open==="guided"?"Uni · Diagnóstico guiado":"Uni · Assistência técnica"}
   hideHeader={conversation} className={conversation?UNI_DIALOG_CLASS:"max-w-3xl"} bodyClassName={conversation?UNI_DIALOG_BODY_CLASS:undefined}>
   {open==="memory"&&canRecordRepair&&hasPermission("uni.knowledge.manage")&&<UniRepairMemoryForm key={orderId} organizationId={organizationId} orderId={orderId} onClose={()=>setOpen(null)}/>}
   {conversation&&<UniChatPanel key={organizationId+":"+orderId+":"+open} organizationId={organizationId} orderId={orderId} technicianContext={technicianContext} guided={open==="guided"} onClose={()=>setOpen(null)} inDialog/>}
  </AdminDialog>
 </>;
}
