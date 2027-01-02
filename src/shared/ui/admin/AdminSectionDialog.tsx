import { useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ExternalLink, PanelTop, X } from "lucide-react";
import { AdminButton, AdminDialog, AdminIconButton } from "./AdminLayout";
import { useDetachedAdminWindow } from "./useDetachedAdminWindow";
import { PortalContainerProvider } from "../primitives/portal-container";

/** Internal sections share a header, body and footer; opt in to intrinsic height for compact editors. */
export function AdminSectionDialog({title,rootTitle,children,footer,actions,onBack,onClose,extra,detachable=true,busy=false,fitContent=false}:{title:string;rootTitle:string;children:ReactNode;footer?:ReactNode;actions?:ReactNode;onBack?:()=>void;onClose:()=>void;extra?:ReactNode;detachable?:boolean;busy?:boolean;fitContent?:boolean}){
 const {detached,detach,reintegrate,error}=useDetachedAdminWindow(rootTitle);
 const body=useRef<HTMLDivElement>(null);
 const back=onBack?<AdminIconButton variant="ghost" ariaLabel="Voltar" disabled={busy} onClick={()=>{onBack();body.current?.scrollTo({top:0});}}><ArrowLeft size={17}/></AdminIconButton>:null;
 const heading=<span className="flex min-w-0 items-center gap-2">{back}{title}</span>;
 const toggle=detachable?<AdminButton variant="secondary" size="sm" className={detached?"":"admin-desktop-window-control hidden md:inline-flex"} disabled={busy} onClick={detached?reintegrate:detach}>{detached?<PanelTop size={16}/>:<ExternalLink size={16}/>}<span>{detached?"Reintegrar ao CRM":"Destacar janela"}</span></AdminButton>:null;
 const headerActions=<>{actions}{toggle}</>;
 const content=<>{error&&<p role="alert" className="mb-3 text-xs text-destructive">{error}</p>}{children}</>;
 if(detached)return createPortal(<PortalContainerProvider container={detached.host.ownerDocument.body}><div className="admin-crm flex h-dvh min-h-0 flex-col overflow-hidden bg-card text-foreground" role="dialog" aria-label={title}><div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-4"><div className="min-w-0 font-bold">{heading}</div><div className="flex shrink-0 items-center gap-1">{headerActions}<AdminIconButton ariaLabel="Fechar" variant="ghost" disabled={busy} onClick={onClose}><X size={15}/></AdminIconButton></div></div><div ref={body} className="min-h-0 flex-1 overflow-y-auto p-5">{content}</div>{footer&&<div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border bg-muted/60 px-5 py-4">{footer}</div>}{extra}</div></PortalContainerProvider>,detached.host);
 return <><AdminDialog open onClose={()=>{if(!busy)onClose();}} title={heading} minimizedTitle={rootTitle} closable={!busy} className={fitContent?"!max-w-[1040px] h-auto":"!max-w-[1040px] h-[min(820px,calc(100dvh-1.5rem))]"} bodyRef={body} bodyClassName={fitContent?"!p-4 sm:!p-5 !flex-auto":"!p-4 sm:!p-5"} headerActions={headerActions} footer={footer}>{content}</AdminDialog>{extra}</>;
}
