import { useEffect, useMemo, useState, type MouseEvent } from "react";
import { useAuth } from "@/lib/auth";
import { ACTIVE_ORGANIZATION_STORAGE_PREFIX } from "@/lib/platform-identifiers";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { LoadingState } from "@/shared/ui/admin/AdminFeedback";
import { createUniWindowGuest } from "../domain/uni-window.mjs";
import { UniChatPanel, type UniHandoff } from "./UniChatPanel";

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Uni numa janela própria do navegador, com a mesma sessão, empresa e permissões do CRM. */
export function UniWindowPage({pendingTerms=0}:{pendingTerms?:number}){
 const {user,activeOrganizationId,hasModule,hasPermission}=useAuth();
 const params=useMemo(()=>new URLSearchParams(window.location.search),[]);
 const organizationId=params.get("empresa")||"",orderId=uuid.test(params.get("os")||"")?params.get("os")!:undefined;
 const guest=useMemo(()=>createUniWindowGuest({
  opener:window.opener,origin:window.location.origin,
  listen:(handler:(event:MessageEvent)=>void)=>{window.addEventListener("message",handler);return ()=>window.removeEventListener("message",handler);},
  setTimeout:(fn:()=>void,ms:number)=>window.setTimeout(fn,ms),clearTimeout:(id:number)=>window.clearTimeout(id),
 }),[]);
 const [handoff,setHandoff]=useState<{state:UniHandoff|null}|null>(null);
 const [companyChanged,setCompanyChanged]=useState(false);
 const [dark,setDark]=useState(()=>window.localStorage.getItem("unionworld.admin.theme")==="dark");

 useEffect(()=>{document.title="Uni — Union World";},[]);
 useEffect(()=>guest.start((state:UniHandoff|null)=>setHandoff({state})),[guest]);
 useEffect(()=>{window.addEventListener("pagehide",guest.flush);return ()=>window.removeEventListener("pagehide",guest.flush);},[guest]);
 // A empresa escolhida na janela principal vale aqui também: ao mudar, a conversa desta janela termina.
 useEffect(()=>{
  const key=`${ACTIVE_ORGANIZATION_STORAGE_PREFIX}:${user?.id}`;
  const check=()=>{const stored=window.localStorage.getItem(key);if(stored&&stored!==organizationId)setCompanyChanged(true);};
  const update=(event:StorageEvent)=>{if(event.key===key)check();if(event.key==="unionworld.admin.theme")setDark(event.newValue==="dark");};
  check();window.addEventListener("storage",update);
  return ()=>window.removeEventListener("storage",update);
 },[user?.id,organizationId]);
 useEffect(()=>{
  document.documentElement.classList.toggle("dark",dark);
  document.documentElement.dataset.adminTheme=dark?"dark":"light";
  return ()=>{document.documentElement.classList.remove("dark");delete document.documentElement.dataset.adminTheme;};
 },[dark]);
 // Os links do CRM abrem na janela principal; esta continua sendo só o Uni.
 const openInCrm=(event:MouseEvent<HTMLElement>)=>{
  const link=(event.target as HTMLElement).closest<HTMLAnchorElement>("a[href]");
  if(!link||link.target==="_blank")return;
  const path=link.getAttribute("href")||"";
  if(!path.startsWith("/admin"))return;
  event.preventDefault();
  if(!guest.navigate(path))window.open(path,"_blank","noopener,noreferrer");
 };

 const blocked=companyChanged||activeOrganizationId!==organizationId?"A empresa ativa mudou. Esta conversa foi encerrada; abra o Uni novamente pelo CRM."
  :pendingTerms?"Há termos pendentes de aceite. Abra o CRM na janela principal."
  :!hasModule("uni")||!hasPermission("uni.use")?"Seu acesso ao Uni não está disponível nesta empresa.":"";
 return <main className={`admin-crm ${dark?"dark":""} flex h-dvh flex-col overflow-hidden bg-background text-foreground`} onClickCapture={openInCrm}>
  {blocked?<div className="flex h-full items-center justify-center p-5"><div role="alert" className="max-w-sm space-y-3 rounded-xl border border-border bg-card p-6 text-center text-sm">
     <p>{blocked}</p><AdminButton onClick={()=>window.close()}>Fechar janela</AdminButton></div></div>
   :!handoff?<div className="flex h-full items-center justify-center"><LoadingState text="Abrindo o Uni..."/></div>
   :<UniChatPanel key={organizationId+":"+(orderId||"")} organizationId={organizationId} orderId={orderId}
     technicianContext={params.get("tecnico")==="1"} guided={params.get("guiado")==="1"} screen={handoff.state?.screen}
     detached={{initial:handoff.state,onState:guest.save,onReturn:()=>{if(!guest.goBack())window.location.assign("/admin/tools/uni");}}}/>}
 </main>;
}
