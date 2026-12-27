import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Phone, LockKeyhole, LoaderCircle } from "lucide-react";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { adminPath } from "@/features/admin-shell/admin-routes";
import { checkOrderCallQuoteGate, orderCallQuoteFeedback, type OrderCallQuoteGate } from "../infrastructure/order-call-quote-gate.repository";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { formatPhone } from "@/shared/domain/formatters";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/shared/ui/primitives/dropdown-menu";
import { customerCallRecipients, notifyPhoneCallIntegration, orderCallChoices, type OrderCallCustomer, type OrderCallRecipient } from "../domain/order-contact-actions";

type Props={customer?:OrderCallCustomer|null;orderId:string;organizationId:string;className:string;labelClassName?:string;onOpenQuote?:()=>void};

export function OrderCallAction({customer,orderId,organizationId,className,labelClassName,onOpenQuote}:Props){
 const {user,activeOrganizationId}=useAuth();
 const [open,setOpen]=useState(false);
 const [checking,setChecking]=useState(false);
 const [blocked,setBlocked]=useState<Exclude<OrderCallQuoteGate,"allowed">|"error"|null>(null);
 const requestRef=useRef<object|null>(null);
 useEffect(()=>{setChecking(false);setBlocked(null);return()=>{requestRef.current=null;};},[user?.id,activeOrganizationId,organizationId,orderId]);
 const scoped=Boolean(user?.id&&orderId&&organizationId&&activeOrganizationId===organizationId);
 const query=useQuery({
  queryKey:["order-call-recipients",user?.id,organizationId,orderId],
  enabled:scoped,
  staleTime:15_000,
  retry:false,
  queryFn:async({signal})=>{
   const {data,error}=await supabase.rpc("order_call_recipients_v1",{p_org:organizationId,p_order:orderId}).abortSignal(signal);
   if(error)throw error;
   if(!Array.isArray(data))throw new Error("Resposta inválida.");
   return data as OrderCallRecipient[];
  },
 });
 const ready=!scoped||query.isSuccess;
 const choices=orderCallChoices(scoped&&query.isSuccess?query.data:customerCallRecipients(customer));
 const dial=async(phone:string)=>{
  if(requestRef.current)return;
  setOpen(false);
  if(!scoped){setBlocked("error");return;}
  const request={};requestRef.current=request;setChecking(true);
  try{
   const state=await checkOrderCallQuoteGate(organizationId,orderId);
   if(requestRef.current!==request)return;
   if(state!=="allowed"){setBlocked(state);return;}
   if(!notifyPhoneCallIntegration(phone,orderId,organizationId))window.location.href="tel:+"+phone;
  }catch{if(requestRef.current===request)setBlocked("error");}
  finally{if(requestRef.current===request){requestRef.current=null;setChecking(false);}}
 };
 const content=<>{checking?<LoaderCircle size={14} className="animate-spin"/>:<Phone size={14}/>}<span className={labelClassName}>Ligar</span></>;
 const feedback=blocked&&<AdminDialog open onClose={()=>setBlocked(null)} title="Ligação bloqueada" className="max-w-sm" footer={<div className="flex justify-end gap-2"><AdminButton variant="secondary" onClick={()=>setBlocked(null)}>Fechar</AdminButton>{blocked!=="error"&&<AdminButton onClick={()=>{setBlocked(null);if(onOpenQuote)onOpenQuote();else window.open(adminPath("orders",orderId),"_blank","noopener,noreferrer");}}>{blocked==="fill"?"Preencher orçamento":blocked==="resend"?"Reencaminhar orçamento":"Encaminhar orçamento"}</AdminButton>}</div>}><div className="flex items-start gap-3"><LockKeyhole size={20} className="shrink-0 text-amber-500"/><p className="text-sm">{blocked==="error"?"Não foi possível verificar o orçamento. Tente ligar novamente.":orderCallQuoteFeedback(blocked)}</p></div></AdminDialog>;
 if(!open&&ready&&choices.length===1)return <><button type="button" aria-label="Ligar para o cliente" title="Ligar para o cliente" className={className} disabled={checking} onClick={()=>void dial(choices[0].phone)}>{content}</button>{feedback}</>;
 if(!open&&ready&&choices.length===0)return <button type="button" disabled aria-label="Telefone não disponível" title="Telefone não disponível" className={className+" cursor-not-allowed opacity-50"}>{content}</button>;
 return <><DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
  <DropdownMenuTrigger asChild><button type="button" aria-label="Ligar para o cliente" title="Escolher número para ligar" disabled={checking} className={className}>{content}<ChevronDown size={12} className="hidden shrink-0 sm:block"/></button></DropdownMenuTrigger>
  <DropdownMenuContent align="end" className="z-[270] min-w-[220px] max-w-[calc(100vw-2rem)] border-border bg-popover text-popover-foreground">
   <DropdownMenuLabel className="text-xs text-muted-foreground">Ligar para</DropdownMenuLabel>
   {scoped&&query.isPending?<DropdownMenuItem disabled>Consultando números…</DropdownMenuItem>:<>
    {scoped&&query.isError&&<><DropdownMenuLabel className="max-w-[260px] whitespace-normal text-xs font-normal text-muted-foreground">Não foi possível consultar todos os contatos.</DropdownMenuLabel><DropdownMenuItem onSelect={event=>{event.preventDefault();void query.refetch();}}>Tentar novamente</DropdownMenuItem></>}
    {choices.map(choice=><DropdownMenuItem key={choice.phone} onSelect={()=>void dial(choice.phone)} className="cursor-pointer gap-2 py-2">
     <Phone size={14} className="shrink-0 text-primary"/>
     {choice.name&&<span className="max-w-[96px] truncate font-medium">{choice.name}</span>}
     <span className="ml-auto whitespace-nowrap tabular-nums">{formatPhone(choice.phone.slice(2))}</span>
    </DropdownMenuItem>)}
    {ready&&!choices.length&&<DropdownMenuItem disabled>Nenhum telefone disponível</DropdownMenuItem>}
   </>}
  </DropdownMenuContent>
 </DropdownMenu>{feedback}</>;
}
