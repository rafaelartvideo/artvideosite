import { useState } from "react";
import { ArrowLeft, BookOpen, ChevronDown, Coins, ClipboardCheck, FileText, Globe, KeyRound, MessageSquare, Users } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { AdminDialog, AdminIconButton } from "@/shared/ui/admin/AdminLayout";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/primitives/dropdown-menu";
import { UniMark } from "./UniBrand";
import { UniChatPanel } from "./UniChatPanel";
import { UniKnowledgePanel } from "./UniKnowledgePanel";
import { UniUsagePanel } from "./UniUsagePanel";
import { UniAccessPanel } from "./UniAccessPanel";
import { UniLicensingPanel } from "./UniLicensingPanel";
import { UniRepairMemoryForm } from "./UniRepairMemoryForm";
import { AiDocumentPanel } from "./AiDocumentPanel";
import { UniModelsPanel } from "./UniModelsPanel";
import { UNI_DIALOG_BODY_CLASS, UNI_DIALOG_CLASS, UNI_DIALOG_MAXIMIZED_CLASS } from "./UniDrawer";
import type { UniAdminSection } from "./UniSettingsDialog";
import { AdminSubsectionTabs } from "@/shared/ui/admin/AdminSubsectionTabs";
import { useAiSections, type AiSection } from "../application/use-ai-sections";

const SECTIONS={
 knowledge:{label:"Base técnica",Icon:BookOpen},usage:{label:"Consumo",Icon:Coins},
 access:{label:"Acesso",Icon:Users},documents:{label:"Documentos e histórico",Icon:FileText},
 licensing:{label:"Licenciamento",Icon:KeyRound},global:{label:"Base global",Icon:Globe},
} as const;
type AdminSection=keyof typeof SECTIONS;
const adminPanel=(id:AdminSection,organizationId:string)=>id==="knowledge"?<UniKnowledgePanel organizationId={organizationId}/>
 :id==="usage"?<UniUsagePanel organizationId={organizationId}/>
 :id==="documents"?<AiDocumentPanel organizationId={organizationId}/>
 :id==="access"?<UniAccessPanel organizationId={organizationId}/>
 :id==="licensing"?<UniLicensingPanel organizationId={organizationId}/>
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
   <UniMark size={19} className="text-primary"/><div><h1 className="text-xl font-bold text-foreground">Uni</h1><p className="text-xs text-muted-foreground">Assistente inteligente do Union World</p></div></header>
  {administration.length>1&&<AdminSubsectionTabs value={visible} items={administration.map(id=>({id,...SECTIONS[id]}))} onChange={setTab} ariaLabel="Seções do Uni"/>}
  <div key={activeOrganizationId+":"+visible}>{adminPanel(visible,activeOrganizationId)}</div>
 </div>;
}
/** Botão único do Uni na barra da OS; vale para qualquer aba da ordem. */
export function UniOrderEntry({organizationId,orderId,orderNumber,technicianContext=false,canRecordRepair=false,className="min-w-0"}:{organizationId:string;orderId:string;orderNumber?:string;technicianContext?:boolean;canRecordRepair?:boolean;className?:string}){
 const {activeOrganizationId,hasModule,hasPermission}=useAuth();
 const [open,setOpen]=useState<"chat"|"memory"|"guided"|null>(null);
 const [maximized,setMaximized]=useState(false);
 if(activeOrganizationId!==organizationId||!hasModule("uni")||!hasPermission("uni.use"))return null;
 const conversation=open==="chat"||open==="guided";
 const canRecord=canRecordRepair&&!technicianContext&&hasPermission("uni.knowledge.manage");
 return <>
  <div className={className}>
   <DropdownMenu>
    <DropdownMenuTrigger asChild><button type="button" title="Uni, o assistente desta OS" className="admin-action-neutral-outline inline-flex min-h-10 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-2 text-xs font-bold"><UniMark size={14}/> Uni <ChevronDown size={13}/></button></DropdownMenuTrigger>
    <DropdownMenuContent align="end" collisionPadding={12} className="z-[var(--z-popover)] min-w-52">
     <DropdownMenuItem onSelect={()=>setOpen("chat")}><MessageSquare size={15}/> Consultar Uni</DropdownMenuItem>
     <DropdownMenuItem onSelect={()=>setOpen("guided")}><ClipboardCheck size={15}/> Diagnóstico guiado</DropdownMenuItem>
     {canRecord&&<DropdownMenuItem onSelect={()=>setOpen("memory")}><BookOpen size={15}/> Registrar aprendizado</DropdownMenuItem>}
    </DropdownMenuContent>
   </DropdownMenu>
  </div>
  <AdminDialog open={Boolean(open)} onClose={()=>setOpen(null)} title={open==="memory"?"Registrar memória técnica":open==="guided"?"Uni · Diagnóstico guiado":"Uni · Assistência técnica"}
   hideHeader={conversation} coverShell={conversation&&maximized} className={conversation?(maximized?UNI_DIALOG_MAXIMIZED_CLASS:UNI_DIALOG_CLASS):"max-w-3xl"} bodyClassName={conversation?UNI_DIALOG_BODY_CLASS:undefined}>
   {open==="memory"&&canRecord&&<UniRepairMemoryForm key={orderId} organizationId={organizationId} orderId={orderId} onClose={()=>setOpen(null)}/>}
   {conversation&&<UniChatPanel key={organizationId+":"+orderId+":"+open} organizationId={organizationId} orderId={orderId} orderNumber={orderNumber} technicianContext={technicianContext} guided={open==="guided"} onClose={()=>setOpen(null)} inDialog onReopen={()=>setOpen(open)} maximized={maximized} onToggleMaximize={()=>setMaximized(value=>!value)}/>}
  </AdminDialog>
 </>;
}
