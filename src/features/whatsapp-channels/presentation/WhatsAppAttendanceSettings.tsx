import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowLeft, Building2, CircleHelp, Link2, ListFilter, MessageSquareText,
  Plus, Settings2, ShieldCheck, UsersRound, CalendarClock,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { WhatsAppHistoryImports } from "./WhatsAppHistoryImports";
import { Database } from "lucide-react";
import { WhatsAppChannelsPage } from "./WhatsAppChannelsPage";
import { WhatsAppOperationsSettings } from "./WhatsAppOperationsSettings";
import { WhatsAppRolePermissions } from "./WhatsAppRolePermissions";
import { WhatsAppQuickRepliesSettings } from "./WhatsAppQuickRepliesSettings";
import { WhatsAppBusinessCalendarSettings } from "./WhatsAppBusinessCalendarSettings";
import type { WhatsAppSettingsInlinePane, WhatsAppSettingsInlinePaneChange } from "./WhatsAppSettingsInlinePane";

// Dedicated route: /admin/tools/union-whatsapp/configuracoes.
// The gear opens this menu over the existing Atendimentos conversation.
// Every option is a modal, never a redirect to Canais de Atendimento.
export type AttendanceSettingsSection =
  "configuration"|"connections"|"departments"|"queues"|"operators"|"permissions"|"quick-replies"|"hours"|"history-imports";

const sections = [
  {id:"configuration",title:"Configuração do canal",description:"Ativação, conexão e recebimento em etapas.",icon:Settings2},
  {id:"connections",title:"Conexões",description:"Números, sessões e QR Code do WhatsApp.",icon:Link2},
  {id:"departments",title:"Departamentos",description:"Organize equipes e setores.",icon:Building2},
  {id:"queues",title:"Filas",description:"Entrada, distribuição e prioridades.",icon:ListFilter},
  {id:"hours",title:"Horário de atendimento",description:"Expediente, feriados, escalas e SLA.",icon:CalendarClock},
  {id:"operators",title:"Operadores",description:"Vínculos e funções de cada funcionário.",icon:UsersRound},
  {id:"permissions",title:"Perfis e permissões",description:"Ações autorizadas em cada perfil de atendimento.",icon:ShieldCheck},
  {id:"quick-replies",title:"Mensagens rápidas",description:"Respostas com variáveis e saudações automáticas.",icon:MessageSquareText},
  {id:"history-imports",title:"Importações de histórico",description:"Pacotes privados, contas e progresso.",icon:Database},
] as const;

const isSection=(value:string|null):value is AttendanceSettingsSection=>
  Boolean(value && sections.some(item=>item.id===value));

export function WhatsAppAttendanceSettings({
  open,onClose,initialSection,
}: {
  open:boolean;onClose:()=>void;initialSection?:string|null;
}) {
  const {activeOrganizationId,hasPermission}=useAuth();
  const canManage=hasPermission("settings.channels.manage");
  const canViewImports=hasPermission("whatsapp.history_import.view");
  const canView=hasPermission("settings.channels.view") || canManage ||
    hasPermission("settings.channels.delete");
  const [section,setSection]=useState<AttendanceSettingsSection|null>(
    isSection(initialSection||null)?initialSection as AttendanceSettingsSection:null,
  );
  // Opening connections from channel configuration must return to that step,
  // while opening connections directly from the gear returns to the menu.
  const [sectionTrail,setSectionTrail]=useState<AttendanceSettingsSection[]>([]);
  const [historyRetry,setHistoryRetry]=useState(0);
  const historyKey=String(activeOrganizationId||"")+":"+historyRetry;
  const [historyPreparation,setHistoryPreparation]=useState<{key:string;error:string|null}|null>(null);
  const onHistoryPreparation=useCallback((error:string|null)=>setHistoryPreparation(previous=>previous?.key===historyKey&&previous.error===error?previous:{key:historyKey,error}),[historyKey]);
  const historyReady=historyPreparation?.key===historyKey;
  const preparingHistory=section==="history-imports"&&canViewImports&&!historyReady;
  const historyError=section==="history-imports"&&canViewImports&&historyReady?historyPreparation?.error??null:null;
  const [createRequest,setCreateRequest]=useState(0);
  const [canCreateConnection,setCanCreateConnection]=useState(false);
  const [canCreateDepartment,setCanCreateDepartment]=useState(false);
  const [footerTarget,setFooterTarget]=useState<HTMLDivElement|null>(null);
  const [inlinePane,setInlinePane]=useState<WhatsAppSettingsInlinePane|null>(null);
  const inlineBackRef=useRef<(()=>void)|null>(null);
  const onInlinePaneChange=useCallback<WhatsAppSettingsInlinePaneChange>((next,back)=>{
    inlineBackRef.current=back||null;
    setInlinePane(previous=>previous?.key===next?.key &&
      previous?.title===next?.title && previous?.description===next?.description &&
      previous?.compact===next?.compact && previous?.blocked===next?.blocked ? previous : next);
  },[]);
  const menuRef=useRef<HTMLDivElement>(null);
  const [menuPosition,setMenuPosition]=useState({top:80,left:12,width:300});

  const openSection=(next:AttendanceSettingsSection)=>{
    if(section===next)return;
    inlineBackRef.current=null;
    setInlinePane(null);
    setSectionTrail(current=>section?[...current,section]:[]);
    setCanCreateConnection(false);
    setCanCreateDepartment(false);
    if(next==="history-imports")setHistoryRetry(value=>value+1);
    setSection(next);
  };
  const backToPrevious=()=>{
    if(inlinePane?.blocked)return;
    if(inlinePane){
      inlineBackRef.current?.();
      return;
    }
    inlineBackRef.current=null;
    setInlinePane(null);
    setCanCreateConnection(false);
    setCanCreateDepartment(false);
    if(sectionTrail.length){
      setSection(sectionTrail[sectionTrail.length-1]);
      setSectionTrail(previous=>previous.slice(0,-1));
    }else{
      setSection(null);
    }
  };
  useEffect(()=>{
    if(open){
      setHistoryRetry(value=>value+1);
      setSection(isSection(initialSection||null)?initialSection as AttendanceSettingsSection:null);
      setSectionTrail([]);
      inlineBackRef.current=null;
      setInlinePane(null);
    }
  },[activeOrganizationId,open,initialSection]);

  // Keep the dropdown physically aligned with the settings button on the inbox.
  // It is not a dialog: clicking outside or pressing Escape closes it entirely.
  useLayoutEffect(()=>{
    if(!open || section || !canView)return;
    const place=()=>{
      const anchor=document.querySelector<HTMLElement>("[data-whatsapp-attendance-settings-trigger]");
      const rect=anchor?.getBoundingClientRect();
      const width=Math.min(320,Math.max(200,window.innerWidth-24));
      const left=rect
        ? Math.max(12,Math.min(rect.right-width,window.innerWidth-width-12))
        : Math.max(12,window.innerWidth-width-20);
      const below=rect ? window.innerHeight-rect.bottom : window.innerHeight-80;
      const top=rect
        ? (below<332 && rect.top>below ? Math.max(12,rect.top-324) : rect.bottom+8)
        : 80;
      setMenuPosition(previous=>previous.top===top && previous.left===left && previous.width===width
        ? previous : {top,left,width});
    };
    place();
    window.addEventListener("resize",place);
    window.addEventListener("scroll",place,true);
    return()=>{
      window.removeEventListener("resize",place);
      window.removeEventListener("scroll",place,true);
    };
  },[open,section,canView]);

  useEffect(()=>{
    if(!open || section || !canView)return;
    const onPointerDown=(event:PointerEvent)=>{
      const target=event.target as Node;
      if(menuRef.current?.contains(target))return;
      const anchor=document.querySelector<HTMLElement>("[data-whatsapp-attendance-settings-trigger]");
      // The gear toggles its own route; do not race that click.
      if(anchor?.contains(target))return;
      onClose();
    };
    const onKeyDown=(event:KeyboardEvent)=>{
      if(event.key==="Escape"){event.preventDefault();onClose();}
    };
    document.addEventListener("pointerdown",onPointerDown,true);
    document.addEventListener("keydown",onKeyDown);
    menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus({preventScroll:true});
    return()=>{
      document.removeEventListener("pointerdown",onPointerDown,true);
      document.removeEventListener("keydown",onKeyDown);
    };
  },[open,section,canView,onClose]);

  if(!open)return null;
  if(!canView)return <AdminDialog open onClose={onClose} title="Configurações dos Atendimentos">
    <p className="p-4 text-sm text-muted-foreground">Seu perfil não possui permissão para configurar os atendimentos desta empresa.</p>
  </AdminDialog>;

  const available=sections.filter(item=>item.id==="history-imports"?canViewImports:(canManage ||
    item.id==="configuration"||item.id==="connections"||item.id==="quick-replies"));
  const active=sections.find(item=>item.id===section);

  return <>
    {!section && <div ref={menuRef} role="menu" aria-label="Configurações dos Atendimentos"
      className="admin-crm fixed z-[200] overflow-y-auto rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl"
      style={{top:menuPosition.top,left:menuPosition.left,width:menuPosition.width,
        maxHeight:"calc(100dvh - " + (menuPosition.top+12) + "px)"}}>
      {available.map((item,index)=><div key={item.id}>
        {index===5 && <div className="mx-2 my-1 h-px bg-border"/>}
        <button type="button" role="menuitem" onClick={()=>openSection(item.id)}
          className="flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium text-foreground outline-none transition-colors hover:bg-muted focus-visible:bg-muted">
          <item.icon size={17} className="shrink-0 text-muted-foreground"/>
          <span className="min-w-0 flex-1">{item.title}</span>
        </button>
      </div>)}
      {!canManage && <p className="mx-2 mt-1 flex gap-2 border-t border-border px-1 py-2 text-[11px] leading-4 text-muted-foreground">
        <CircleHelp size={14} className="shrink-0"/>
        Outras opções exigem permissão para configurar atendimentos.
      </p>}
    </div>}

    <AdminDialog open={Boolean(section)} onClose={()=>{if(!inlinePane?.blocked)onClose();}}
      closable={!inlinePane?.blocked}
      title={section==="history-imports"?<span className="flex items-center gap-2.5"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Database size={21}/></span>Importações de histórico</span>:inlinePane?.title||active?.title||"Configurações"}
      minimizedTitle={section==="history-imports"?"Importações de histórico":undefined}
      preparing={preparingHistory}
      preparingKey={section==="history-imports"?section+":"+historyKey:section}
      preparingText="Preparando importação..."
      preparingError={historyError}
      onRetryPreparing={()=>setHistoryRetry(value=>value+1)}
      description={inlinePane?.description??active?.description}
      transitionKey={section ? section+":"+(inlinePane?.key||"list") : null}
      className={inlinePane?.compact ? "w-full max-w-xl" : section==="history-imports"?"w-full max-w-6xl":"w-full max-w-5xl"}
      bodyClassName="min-h-0 max-h-[76dvh] overflow-y-auto"
      footer={<div className="flex w-full flex-wrap items-center justify-end gap-2">
        <div className="flex flex-wrap items-center justify-end gap-2">
          <AdminButton variant="secondary" disabled={Boolean(inlinePane?.blocked)} onClick={backToPrevious}>
            <ArrowLeft size={16}/> Voltar
          </AdminButton>
          {!inlinePane && section==="connections" && canManage && <AdminButton
            disabled={!canCreateConnection} onClick={()=>setCreateRequest(value=>value+1)}>
            <Plus size={16}/> Nova conexão
          </AdminButton>}
          {!inlinePane && (section==="departments" || section==="queues") && canManage && <AdminButton
            disabled={!canCreateDepartment} onClick={()=>setCreateRequest(value=>value+1)}>
            <Plus size={16}/> Novo departamento
          </AdminButton>}
          {!inlinePane && section==="quick-replies" && canManage && <AdminButton
            onClick={()=>setCreateRequest(value=>value+1)}>
            <Plus size={16}/> Nova mensagem
          </AdminButton>}
        </div>
        <div ref={setFooterTarget} className="flex flex-wrap items-center justify-end gap-2"/>
      </div>}>
      {section && <div className="min-w-0 space-y-4">
        {(section==="configuration"||section==="connections") ?
          <WhatsAppChannelsPage
            key={activeOrganizationId+":"+section}
            initialSection={section} embeddedSection={section}
            createConnectionRequest={createRequest}
            onCanCreateChange={setCanCreateConnection}
            footerTarget={footerTarget} onInlinePaneChange={onInlinePaneChange}
            onSectionChange={next=>{if(isSection(next))openSection(next);}}
            onBack={backToPrevious}/>
          : section==="departments" || section==="queues" || section==="operators"
            ? <WhatsAppOperationsSettings key={activeOrganizationId+":"+section} section={section}
                createRequest={createRequest} onCanCreateChange={setCanCreateDepartment}
                footerTarget={footerTarget} embedded onInlinePaneChange={onInlinePaneChange}/>
            : section==="permissions" ? <WhatsAppRolePermissions footerTarget={footerTarget} footerInParent/>
            : section==="hours" ? <WhatsAppBusinessCalendarSettings footerTarget={footerTarget} footerInParent/>
            : section==="history-imports" ? <WhatsAppHistoryImports key={historyKey} onPreparationChange={onHistoryPreparation}/>
            : <WhatsAppQuickRepliesSettings createRequest={createRequest} embedded
                footerTarget={footerTarget} onInlinePaneChange={onInlinePaneChange}/>}
      </div>}
    </AdminDialog>
  </>;
}
