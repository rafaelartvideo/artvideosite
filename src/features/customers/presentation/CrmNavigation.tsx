import {createContext,useContext,type ReactNode} from "react";
import {AdminSegmentedControl} from "@/shared/ui/admin/AdminLayout";
export const crmGroups=[
 {id:"overview",label:"Visão geral",sections:["overview"]},
 {id:"portfolio",label:"Clientes",sections:["portfolio","segments"]},
 {id:"leads",label:"Comercial",sections:["leads","deals","goals"]},
 {id:"activities",label:"Atividades",sections:["activities"]},
 {id:"campaigns",label:"Marketing",sections:["campaigns"]},
] as const;
const tabs={portfolio:[{value:"portfolio",label:"Carteira"},{value:"segments",label:"Segmentos"}],leads:[{value:"leads",label:"Leads"},{value:"deals",label:"Negócios"},{value:"goals",label:"Metas e produtividade"}]} as const;
const CrmNavigationContext=createContext<{section:string;onSelect:(section:string)=>void}|null>(null);
export function CrmNavigationProvider({section,onSelect,children}:{section:string;onSelect:(section:string)=>void;children:ReactNode}){
 return <CrmNavigationContext.Provider value={{section,onSelect}}>{children}</CrmNavigationContext.Provider>;
}
export function CrmSectionTabs(){
 const ctx=useContext(CrmNavigationContext);
 if(!ctx)return null;
 const options=ctx.section==="portfolio"||ctx.section==="segments"?tabs.portfolio:["leads","deals","goals"].includes(ctx.section)?tabs.leads:null;
 if(!options)return null;
 return <AdminSegmentedControl<string> value={ctx.section} options={options.map(x=>({...x}))} onChange={ctx.onSelect} className={options.length===2?"grid-cols-2":"grid-cols-3"}/>;
}
