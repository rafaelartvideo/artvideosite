import { ChevronRight, PhoneCall, Headset, UsersRound, Network, Mic, Clock3 } from "lucide-react";
import { AdminSubsectionTabs } from "@/shared/ui/admin/AdminSubsectionTabs";
import { useState, useCallback } from "react";
import { AdminModalMenu } from "@/shared/ui/admin/AdminLayout";
import type { UnionPbxSection } from "./UnionPbxSectionTabs";
import { PbxSettingsPreparation, PbxSettingsFooterContext } from "./PbxSettingsPreparation";
import { UnionPbxExtensionsPage as Extensions } from "./UnionPbxExtensionsPage";
import { UnionPbxQueuesPage as Queues } from "./UnionPbxQueuesPage";
import { UnionPbxFlowsPage as Flows, type FlowSyncState } from "./UnionPbxFlowsPage";
import { UnionPbxInboundPage as Inbound } from "./UnionPbxInboundPage";
import { UnionPbxTrunksPage as Trunks } from "./UnionPbxTrunksPage";
import { UnionPbxRecordingsPage as Recordings } from "./UnionPbxRecordingsPage";
import { UnionPbxHistoryPage as History } from "./UnionPbxHistoryPage";
const sectionTitles:Record<UnionPbxSection,string>={
 telefone:"Chamadas",ramais:"Ramais",filas:"Filas",fluxos:"URA e Horários",troncos:"Troncos SIP",entrada:"Entrada de chamadas",historico:"Histórico de chamadas",gravacoes:"Gravações",
};
export function UnionPbxSettingsDialog({section:initialSection,onClose,canManage,canRecordings,canManageInbound,organizationKey}:{
 section:UnionPbxSection|null;onClose:()=>void;canManage:boolean;canRecordings:boolean;canManageInbound:boolean;organizationKey:string;
}){
 const [section,setSection]=useState<UnionPbxSection|null>(initialSection);
 const [menu,setMenu]=useState(false);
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
 const register=useCallback((delta:number)=>setFooterCount(count=>Math.max(0,count+delta)),[]);
 const authorized=section==="historico"||section==="gravacoes"&&canRecordings||
 (section==="entrada"?canManageInbound:section==="ramais"||section==="filas"||section==="fluxos"||section==="troncos")&&canManage;
 const openSection=(next:UnionPbxSection)=>{setPreparing(true);setRecordingsTab(false);setFlowSyncState(null);setFlowEditBlocked(false);setSection(next);setMenu(false);};
 const returnToMenu=()=>{setMenu(true);setPreparing(false);setRecordingsTab(false);};
 const settingsItems=[
  ...(canManage?[{id:"troncos" as const,label:"Troncos SIP",Icon:PhoneCall},{id:"ramais" as const,label:"Ramais",Icon:Headset},{id:"filas" as const,label:"Filas de atendimento",Icon:UsersRound},{id:"fluxos" as const,label:"URA e horários",Icon:Network}]:[]),
  ...(canManageInbound&&!canManage?[{id:"entrada" as const,label:"Troncos SIP",Icon:PhoneCall}]:[]),
  ...(canRecordings?[{id:"gravacoes" as const,label:"Gravações",Icon:Mic}]:[]),
  ...(canManage||initialSection==="historico"?[{id:"historico" as const,label:"Histórico de chamadas",Icon:Clock3}]:[]),
 ];
 return <AdminModalMenu viewKey={menu?"menu":section??"menu"} onBack={menu||compactFlow?undefined:returnToMenu} navigationBusy={flowSyncing||blockClose} open={Boolean(initialSection)} onClose={()=>{if(!flowSyncing&&!blockClose)onClose();}}
  title={menu?"Configurações do PABX":section==="entrada"?"Troncos SIP":section?sectionTitles[section]:"Configurações do PABX"}
  className={menu?"!w-[calc(100vw-1.5rem)] !max-w-[520px]":compactFlow?"!w-[calc(100vw-1.5rem)] !max-w-[460px]":section==="gravacoes"?(fixedRecordings?"!w-[calc(100vw-1.5rem)] !max-w-[1100px] !h-[min(740px,calc(100dvh_-_var(--admin-shell-header-height,4rem)_-_var(--admin-browser-bottom-inset,0px)_-_3rem))]":"!w-[calc(100vw-1.5rem)] !max-w-[1100px]"):section==="historico"?"!w-[calc(100vw-1.5rem)] !max-w-[1100px]":"!w-[calc(100vw-1.5rem)] !max-w-[900px]"}
  bodyClassName={fixedRecordings?"!pt-0 !overflow-hidden flex flex-col":section==="gravacoes"||section==="fluxos"||section==="ramais"?"!pt-0":undefined} footer={!flowSyncing&&footerCount>0?<div ref={setFooterTarget} className="flex flex-wrap items-center justify-end gap-3"/>:undefined}
  minimizable={false} closable={!flowSyncing&&!blockClose} hideHeader={compactFlow} transitionKey={section==="fluxos"?(compactFlow?"flow-sync":"flow-content"):undefined} preparing={Boolean(!menu&&authorized&&section&&preparing)}
  preparingKey={organizationKey+":"+section} preparingText="Preparando informações...">
  <PbxSettingsPreparation.Provider value={setPreparing}>
  <PbxSettingsFooterContext.Provider value={{target:footerTarget,register}}>
   {menu?<nav aria-label="Configurações do PABX" className="divide-y divide-border rounded-lg border border-border">{settingsItems.map(({id,label,Icon})=><button key={id} type="button" className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm font-medium hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" onClick={()=>openSection(id)}><Icon size={18} className="text-muted-foreground"/><span className="flex-1">{label}</span><ChevronRight size={16} className="text-muted-foreground"/></button>)}</nav>:authorized&&section?(
    section==="ramais"?<Extensions key={organizationKey} onBack={onClose}/>:
    section==="filas"?<Queues key={organizationKey} onBack={onClose}/>:
    section==="fluxos"?<Flows key={organizationKey} onBack={onClose} onSyncStateChange={setFlowSyncState} onCloseBlockedChange={setFlowEditBlocked}/>:
    section==="troncos"?<Trunks key={organizationKey} onBack={returnToMenu} onOpenInbound={canManageInbound?()=>openSection("entrada"):undefined}/>:
    section==="entrada"?<><AdminSubsectionTabs<"lines"|"inbound"> ariaLabel="Troncos SIP" value="inbound" items={[{id:"lines",label:"Linhas SIP",Icon:PhoneCall,disabled:!canManage},{id:"inbound",label:"Entrada FVX",Icon:PhoneCall}]} onChange={value=>{if(value==="lines"&&canManage)openSection("troncos");}}/><Inbound key={organizationKey} onBack={()=>openSection("troncos")}/></>:
    section==="gravacoes"?<Recordings key={organizationKey} onBack={onClose} onRecordingsTabChange={setRecordingsTab}/>:
    section==="historico"?<History key={organizationKey} onBack={onClose}/>:null
   ):<p className="text-sm text-muted-foreground">Sem permissão para acessar esta configuração.</p>}
  </PbxSettingsFooterContext.Provider>
  </PbxSettingsPreparation.Provider>
 </AdminModalMenu>;
}

