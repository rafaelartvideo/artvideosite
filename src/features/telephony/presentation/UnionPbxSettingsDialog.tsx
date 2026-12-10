import { useState, useCallback } from "react";
import { AdminDialog } from "@/shared/ui/admin/AdminLayout";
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
const descriptions:Partial<Record<UnionPbxSection,string>>={
 ramais:"Cadastre ramais e vincule funcionários.",filas:"Distribua chamadas entre ramais.",fluxos:"Configure menus, horários e avisos de atendimento.",troncos:"Gerencie conexões SIP, capacidade e roteamento.",entrada:"Configure o destino das chamadas recebidas.",historico:"Consulte as chamadas registradas pela central.",gravacoes:"Gravação automática por empresa, com acesso e retenção controlados.",
};
export function UnionPbxSettingsDialog({section,onClose,canManage,canRecordings,canManageInbound,organizationKey}:{
 section:UnionPbxSection|null;onClose:()=>void;canManage:boolean;canRecordings:boolean;canManageInbound:boolean;organizationKey:string;
}){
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
 return <AdminDialog open={Boolean(section)} onClose={()=>{if(!flowSyncing&&!blockClose)onClose();}}
  title={section?sectionTitles[section]:"Configurações PABX"} description={section?descriptions[section]:undefined}
  className={compactFlow?"!w-[calc(100vw-1.5rem)] !max-w-[460px]":section==="gravacoes"?(fixedRecordings?"!w-[calc(100vw-1.5rem)] !max-w-[1100px] !h-[min(740px,calc(100dvh_-_var(--admin-shell-header-height,4rem)_-_var(--admin-browser-bottom-inset,0px)_-_3rem))]":"!w-[calc(100vw-1.5rem)] !max-w-[1100px]"):section==="historico"?"!w-[calc(100vw-1.5rem)] !max-w-[1100px]":"!w-[calc(100vw-1.5rem)] !max-w-[900px]"}
  bodyClassName={fixedRecordings?"!pt-0 !overflow-hidden flex flex-col":section==="gravacoes"||section==="fluxos"||section==="ramais"?"!pt-0":undefined} footer={!flowSyncing&&footerCount>0?<div ref={setFooterTarget} className="flex flex-wrap items-center justify-end gap-3"/>:undefined}
  minimizable={false} closable={!flowSyncing&&!blockClose} hideHeader={compactFlow} transitionKey={section==="fluxos"?(compactFlow?"flow-sync":"flow-content"):undefined} preparing={Boolean(authorized&&section&&preparing)}
  preparingKey={organizationKey+":"+section} preparingText="Preparando informações...">
  <PbxSettingsPreparation.Provider value={setPreparing}>
  <PbxSettingsFooterContext.Provider value={{target:footerTarget,register}}>
   {authorized&&section?(
    section==="ramais"?<Extensions key={organizationKey} onBack={onClose}/>:
    section==="filas"?<Queues key={organizationKey} onBack={onClose}/>:
    section==="fluxos"?<Flows key={organizationKey} onBack={onClose} onSyncStateChange={setFlowSyncState} onCloseBlockedChange={setFlowEditBlocked}/>:
    section==="troncos"?<Trunks key={organizationKey} onBack={onClose}/>:
    section==="entrada"?<Inbound key={organizationKey} onBack={onClose}/>:
    section==="gravacoes"?<Recordings key={organizationKey} onBack={onClose} onRecordingsTabChange={setRecordingsTab}/>:
    section==="historico"?<History key={organizationKey} onBack={onClose}/>:null
   ):<p className="text-sm text-muted-foreground">Sem permissão para acessar esta configuração.</p>}
  </PbxSettingsFooterContext.Provider>
  </PbxSettingsPreparation.Provider>
 </AdminDialog>;
}
