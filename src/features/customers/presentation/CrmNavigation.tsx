import {createContext,useContext,type ReactNode} from "react";
import {AdminSubsectionTabs} from "@/shared/ui/admin/AdminSubsectionTabs";
import {Users,Filter,UserRoundPlus,BriefcaseBusiness,Target} from "lucide-react";
export const crmGroups=[
 {id:"overview",label:"Visão geral",sections:["overview"]},
 {id:"portfolio",label:"Clientes",sections:["portfolio","segments"]},
 {id:"leads",label:"Comercial",sections:["leads","deals","goals"]},
 {id:"activities",label:"Atividades",sections:["activities"]},
 {id:"campaigns",label:"Marketing",sections:["campaigns"]},
] as const;
const tabs={portfolio:[{value:"portfolio",label:"Carteira"},{value:"segments",label:"Segmentos"}],leads:[{value:"leads",label:"Leads"},{value:"deals",label:"Negócios"},{value:"goals",label:"Metas e produtividade"}]} as const;
export type CrmFocus="priority"|"overdue"|"closing";
const CrmNavigationContext=createContext<{section:string;onSelect:(section:string)=>void;focus?:CrmFocus}|null>(null);
export function useCrmFocus(){return useContext(CrmNavigationContext)?.focus;}
export function CrmNavigationProvider({section,onSelect,focus,children}:{section:string;onSelect:(section:string)=>void;focus?:CrmFocus;children:ReactNode}){
 return <CrmNavigationContext.Provider value={{section,onSelect,focus}}>{children}</CrmNavigationContext.Provider>;
}
export function CrmSectionTabs(){
 const ctx=useContext(CrmNavigationContext);
 if(!ctx)return null;
 const options=ctx.section==="portfolio"||ctx.section==="segments"?tabs.portfolio:["leads","deals","goals"].includes(ctx.section)?tabs.leads:null;
 if(!options)return null;
 const icons:Record<string,typeof Users>={portfolio:Users,segments:Filter,leads:UserRoundPlus,deals:BriefcaseBusiness,goals:Target};
 return <AdminSubsectionTabs<string> value={ctx.section} items={options.map(x=>({id:x.value,label:x.label,Icon:icons[x.value]}))} onChange={ctx.onSelect} ariaLabel="Subseções do CRM"/>;
}
