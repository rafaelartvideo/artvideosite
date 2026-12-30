import { PhoneCall } from "lucide-react";
import { AdminSubsectionTabs } from "@/shared/ui/admin/AdminSubsectionTabs";
import { useState, useCallback } from "react";
import { AdminModalMenu } from "@/shared/ui/admin/AdminLayout";
import type { UnionPbxSection } from "./UnionPbxSectionTabs";
import { PbxSettingsPreparation, PbxSettingsFooterContext, PbxSettingsHeaderContext } from "./PbxSettingsPreparation";
import { UnionPbxExtensionsPage as Extensions } from "./UnionPbxExtensionsPage";
import { UnionPbxQueuesPage as Queues } from "./UnionPbxQueuesPage";
import { UnionPbxFlowsPage as Flows, type FlowSyncState } from "./UnionPbxFlowsPage";
import { UnionPbxInboundPage as Inbound } from "./UnionPbxInboundPage";
import { UnionPbxTrunksPage as Trunks } from "./UnionPbxTrunksPage";
import { UnionPbxRecordingsPage as Recordings } from "./UnionPbxRecordingsPage";
import { UnionPbxHistoryPage as History } from "./UnionPbxHistoryPage";
import { PbxCompanyAudios } from "./PbxCompanyAudios";
const sectionTitles:Record<UnionPbxSection,string>={
 telefone:"Chamadas",ramais:"Ramais",filas:"Filas",fluxos:"URA e Horários",troncos:"Troncos SIP",entrada:"Entrada de chamadas",historico:"Histórico de chamadas",gravacoes:"Gravações",audios:"Áudios próprios",
};
export function UnionPbxSettingsDialog({section:initialSection,onClose,canManage,canRecordings,canManageInbound,organizationKey}:{
 section:UnionPbxSection|null;onClose:()=>void;canManage:boolean;canRecordings:boolean;canManageInbound:boolean;organizationKey:string;
}){
 const [section,setSection]=useState<UnionPbxSection|null>(initialSection);
 const [preparing,setPreparing]=useState(true);
 const [recordingsTab,setRecordingsTab]=useState(false);
 const fixedRecordings=section==="gravacoes"&&recordingsTab;
 const [flowSyncState,setFlowSyncState]=useState<FlowSyncState>(null);
 const [flowEditBlocked,setFlowEditBlocked]=useState(false);
 const blockClose=section==="fluxos"&&flowEditBlocked;
 const compactFlow=section==="fluxos"&&flowSyncState!==null;
 const flowSyncing=compactFlow&&flowSyncState==="syncing";
 const [footerCount,setFooterCount]=useState(0);
 const [footerTarget,setFooterTarget]=useState<HTMLDivElement|null>(null);
 const [headerTarget,setHeaderTarget]=useState<HTMLDivElement|null>(null);
 const register=useCallback((delta:number)=>setFooterCount(count=>Math.max(0,count+delta)),[]);
 const authorized=section==="historico"||section==="gravacoes"&&canRecordings||
 (section==="entrada"?canManageInbound:section==="ramais"||section==="filas"||section==="fluxos"||section==="troncos"||section==="audios")&&canManage;
 const openSection=(next:UnionPbxSection)=>{setPreparing(true);setRecordingsTab(false);setFlowSyncState(null);setFlowEditBlocked(false);setSection(next);};
 return <AdminModalMenu viewKey={section??"closed"} onBack={section==="entrada"&&canManage?()=>openSection("troncos"):undefined} navigationBusy={flowSyncing||blockClose} open={Boolean(initialSection)} onClose={()=>{if(!flowSyncing&&!blockClose)onClose();}}
  headerActions={section==="filas"?<div ref={setHeaderTarget} className="mr-2"/>:undefined}
  title={section==="entrada"?"Troncos SIP":section?sectionTitles[section]:"Configurações do PABX"}
  className={compactFlow?"!w-[calc(100vw-1.5rem)] !max-w-[460px]":section==="gravacoes"?(fixedRecordings?"!w-[calc(100vw-1.5rem)] !max-w-[1100px] !h-[min(740px,calc(100dvh_-_var(--admin-shell-header-height,4rem)_-_var(--admin-browser-bottom-inset,0px)_-_3rem))]":"!w-[calc(100vw-1.5rem)] !max-w-[1100px]"):section==="historico"?"!w-[calc(100vw-1.5rem)] !max-w-[1100px]":section==="troncos"?"!w-[calc(100vw-1.5rem)] !max-w-[900px] !h-[min(740px,calc(100dvh_-_var(--admin-shell-header-height,4rem)_-_var(--admin-browser-bottom-inset,0px)_-_3rem))]":"!w-[calc(100vw-1.5rem)] !max-w-[900px]"}
  bodyClassName={fixedRecordings?"!pt-0 !overflow-hidden flex flex-col":section==="gravacoes"||section==="fluxos"||section==="ramais"?"!pt-0":undefined} footer={!flowSyncing&&footerCount>0?<div ref={setFooterTarget} className="flex flex-wrap items-center justify-end gap-3"/>:undefined}
  minimizable={false} closable={!flowSyncing&&!blockClose} hideHeader={compactFlow} transitionKey={section==="fluxos"?(compactFlow?"flow-sync":"flow-content"):undefined} preparing={Boolean(authorized&&section&&preparing)}
  preparingKey={organizationKey+":"+section} preparingText="Preparando informações...">
  <PbxSettingsPreparation.Provider value={setPreparing}>
  <PbxSettingsHeaderContext.Provider value={headerTarget}>
  <PbxSettingsFooterContext.Provider value={{target:footerTarget,register}}>
   {authorized&&section?(
    section==="ramais"?<Extensions key={organizationKey} onBack={onClose}/>:
    section==="filas"?<Queues key={organizationKey} onBack={onClose}/>:
    section==="fluxos"?<Flows key={organizationKey} onBack={onClose} onSyncStateChange={setFlowSyncState} onCloseBlockedChange={setFlowEditBlocked}/>:
    section==="troncos"?<Trunks key={organizationKey} onBack={onClose} onOpenInbound={canManageInbound?()=>openSection("entrada"):undefined}/>:
    section==="entrada"?<><AdminSubsectionTabs<"lines"|"inbound"> ariaLabel="Troncos SIP" value="inbound" items={[{id:"lines",label:"Linhas SIP",Icon:PhoneCall,disabled:!canManage},{id:"inbound",label:"Entrada FVX",Icon:PhoneCall}]} onChange={value=>{if(value==="lines"&&canManage)openSection("troncos");}}/><Inbound key={organizationKey} onBack={()=>openSection("troncos")}/></>:
    section==="gravacoes"?<Recordings key={organizationKey} onBack={onClose} onRecordingsTabChange={setRecordingsTab}/>:
    section==="historico"?<History key={organizationKey} onBack={onClose}/>:
    section==="audios"?<PbxCompanyAudios key={organizationKey}/>:null
   ):<p className="text-sm text-muted-foreground">Sem permissão para acessar esta configuração.</p>}
  </PbxSettingsFooterContext.Provider>
  </PbxSettingsHeaderContext.Provider>
  </PbxSettingsPreparation.Provider>
 </AdminModalMenu>;
}

