import { useState, type ReactNode } from "react";
import { Settings2, Wrench, type LucideIcon } from "lucide-react";
import { AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { AdminSubsectionTabs } from "@/shared/ui/admin/AdminSubsectionTabs";
import { TOOL_LABELS } from "../domain/uni-chat-view.mjs";

export type UniAdminSection={id:string;label:string;Icon:LucideIcon;render:()=>ReactNode};
export type UniToolInfo={name:string;effect:string};

/** Catálogo do que o Uni pode fazer com as permissões deste usuário: consulta ou ação que pede confirmação. */
function ToolCatalog({tools}:{tools?:UniToolInfo[]}){
 if(!tools)return <p className="text-sm text-muted-foreground">A lista de ferramentas fica disponível depois da próxima atualização do servidor do Uni.</p>;
 const groups=[["Consultas",tools.filter(tool=>tool.effect==="leitura")],["Ações que pedem a sua confirmação",tools.filter(tool=>tool.effect!=="leitura")]] as const;
 return <div className="space-y-4">
  <p className="text-xs text-muted-foreground">Cada ferramenta exige a mesma permissão da tela correspondente. Nenhuma ação é gravada sem o seu botão de confirmação.</p>
  {groups.map(([title,list])=><section key={title} className="space-y-1"><h3 className="text-sm font-bold">{title}</h3>
   {!list.length?<p className="text-xs text-muted-foreground">Nenhuma disponível para o seu perfil.</p>
    :<ul className="grid gap-1 sm:grid-cols-2">{list.map(tool=><li key={tool.name} className="rounded-md border border-border px-3 py-1.5 text-xs">{(TOOL_LABELS as Record<string,string>)[tool.name]||tool.name}</li>)}</ul>}
  </section>)}
 </div>;
}

export function UniSettingsDialog({preferences,tools,adminSections=[],onClose}:{preferences:ReactNode;tools?:UniToolInfo[];adminSections?:UniAdminSection[];onClose:()=>void}){
 const items=[{id:"preferences",label:"Preferências",Icon:Settings2},{id:"tools",label:"Ferramentas",Icon:Wrench},...adminSections.map(({id,label,Icon})=>({id,label,Icon}))];
 const [tab,setTab]=useState("preferences");
 const admin=adminSections.find(section=>section.id===tab);
 return <AdminDialog open onClose={onClose} title="Configurações do Uni" className="w-[min(56rem,calc(100vw-1.5rem))] max-w-none">
  <div className="space-y-4">
   <AdminSubsectionTabs value={tab} items={items} onChange={setTab} ariaLabel="Seções das configurações do Uni"/>
   {admin?admin.render():tab==="tools"?<ToolCatalog tools={tools}/>:preferences}
  </div>
 </AdminDialog>;
}
