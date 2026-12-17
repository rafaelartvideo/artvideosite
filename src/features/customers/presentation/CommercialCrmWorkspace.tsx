import { CrmManagementOverview } from "./CrmManagementOverview";
import { CrmNavigationProvider,type CrmFocus } from "./CrmNavigation";
import { useState,useEffect } from "react";
import { useAuth } from "@/lib/auth";
import { TabRegistrations } from "@/features/registrations/presentation/TabRegistrations";

import { CrmActivitiesWorkspace } from "./CrmActivitiesWorkspace";
import { CrmGoalsWorkspace } from "./CrmGoalsWorkspace";
import { CrmCampaignsWorkspace } from "./CrmCampaignsWorkspace";
export const commercialSections=["overview","portfolio","leads","deals","activities","segments","goals","campaigns"] as const;
export type CommercialSection=typeof commercialSections[number];
export function CommercialCrmWorkspace({section,onSection,onOpenCustomer,onOpenOrder}:{section:string|null;onSection:(section:CommercialSection)=>void;onOpenCustomer:(id:string)=>void;onOpenOrder?:(id:string,customerId?:string)=>void}){
 const {activeOrganizationId,user,hasPermission}=useAuth();
 const current=commercialSections.includes(section as CommercialSection)?section as CommercialSection:"overview";
 const [editor,setEditor]=useState<{id:string;subpage:string|null}|null>(null);
 const [focus,setFocus]=useState<{section:CommercialSection;kind:CrmFocus}|null>(null);
 useEffect(()=>{setFocus(old=>old&&old.section!==current?null:old);},[current]);
 const openPriority=(section:CommercialSection,kind:CrmFocus)=>{setFocus({section,kind});onSection(section);};
 const enabled=!!activeOrganizationId&&!!user?.id&&hasPermission("customers.view");
 if(!enabled)return null;
 if(current==="campaigns")return <CrmCampaignsWorkspace organizationId={activeOrganizationId!} onClose={()=>onSection("overview")}/>;
 if(current==="goals")return <CrmNavigationProvider section={current} onSelect={s=>onSection(s as CommercialSection)}><CrmGoalsWorkspace organizationId={activeOrganizationId!} onClose={()=>onSection("overview")}/></CrmNavigationProvider>;
 if(current==="activities")return <CrmNavigationProvider section={current} onSelect={s=>onSection(s as CommercialSection)} focus={focus?.section===current?focus.kind:undefined}><CrmActivitiesWorkspace organizationId={activeOrganizationId!} onClose={()=>onSection("overview")} onOpenCustomer={onOpenCustomer} onOpenOrder={onOpenOrder}/></CrmNavigationProvider>;
 if(current!=="overview")return <CrmNavigationProvider section={current} focus={focus?.section===current?focus.kind:undefined} onSelect={s=>{setEditor(null);onSection(s as CommercialSection);}}><TabRegistrations crmSection={current} onCloseCrm={()=>onSection("overview")} routeResourceId={editor?.id||null} routeSubpage={editor?.subpage||null} onRouteChange={(id,subpage)=>{
   if(id==="new")setEditor({id,subpage:subpage||null});
   else if(id){setEditor(null);onOpenCustomer(id);}
   else setEditor(null);
 }} onOpenOrder={onOpenOrder}/></CrmNavigationProvider>;
 return <CrmManagementOverview key={activeOrganizationId} organizationId={activeOrganizationId!} onSection={onSection} onPriority={openPriority} onOpenCustomer={onOpenCustomer}/>;
}
