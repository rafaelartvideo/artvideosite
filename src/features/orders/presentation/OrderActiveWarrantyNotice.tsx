import { useEffect,useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ShieldCheck } from "lucide-react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { findActiveEquipmentOrder,findActiveEquipmentWarranty,identifiableSerial,findConfiguredEquipmentMatches,type ConfiguredIdentifier } from "../infrastructure/order-active-warranty.repository";
import { useNavigate } from "react-router";
import { adminPath } from "@/features/admin-shell/admin-routes";
import { OrderReturnStartDialog } from "./OrderReturnStartDialog";

export function OrderActiveWarrantyNotice({organizationId,customerId,serialNumber,identifiers=[],onStarted}:{organizationId:string;customerId:string;serialNumber:string;identifiers?:ConfiguredIdentifier[];onStarted?:()=>void}) {
  const navigate=useNavigate();
  const serial=identifiableSerial(serialNumber);
  const identity=JSON.stringify({serial,identifiers});
  const [debounced,setDebounced]=useState("");
  const [open,setOpen]=useState(false);
  useEffect(()=>{setOpen(false);const timer=window.setTimeout(()=>setDebounced(identity),350);return()=>window.clearTimeout(timer);},[identity,customerId,organizationId]);
  const enabled=Boolean(organizationId&&customerId&&(serial||identifiers.length)&&identity===debounced);
  const query=useQuery({
    queryKey:["orders","active-equipment-warranty",organizationId,customerId,debounced],
    enabled,staleTime:0,retry:false,
    queryFn:async()=>{const active=await findActiveEquipmentOrder(organizationId,customerId,serial);if(active)return {active,warranty:null};const alternate=await findConfiguredEquipmentMatches(organizationId,customerId,identifiers);if(alternate.active)return alternate;return {active:null,warranty:await findActiveEquipmentWarranty(organizationId,customerId,serial)||alternate.warranty};},
  });
  if((!serial&&!identifiers.length)||!customerId)return null;
  if(!enabled||query.isPending)return <p role="status" className="text-xs text-muted-foreground">Consultando equipamento e garantia...</p>;
  if(query.isError)return <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">Não foi possível consultar o equipamento.<AdminButton size="sm" variant="secondary" onClick={()=>void query.refetch()}>Tentar novamente</AdminButton></div>;
  const active=query.data?.active;
  if(active)return <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
    <AlertTriangle size={21} className="shrink-0 text-amber-600"/>
    <div className="min-w-0 flex-1"><p className="text-sm font-semibold">Equipamento com atendimento aberto · OS {active.os_number}</p><p className="text-xs text-muted-foreground">Conclua o atendimento existente antes de abrir outra OS para este equipamento.</p></div>
    <AdminButton size="sm" onClick={()=>{onStarted?.();navigate(adminPath("orders",active.id));}}>Acessar OS existente</AdminButton>
  </div>;
  const match=query.data?.warranty;
  if(!match)return null;
  const expiration=match.expires_at.split("-").reverse().join("/");
  return <>
    <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-emerald-600/25 bg-emerald-600/5 p-3">
      <ShieldCheck size={21} className="shrink-0 text-emerald-700 dark:text-emerald-300"/>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-foreground">Equipamento dentro da garantia · OS {match.os_number}</p>
        <p className="mt-1 text-xs text-muted-foreground">Válida até {expiration}. Use o retorno da OS para avaliar a cobertura do novo defeito.</p>
      </div>
      <AdminButton size="sm" onClick={()=>setOpen(true)}>{match.active_order_id?"Consultar retorno existente":"Iniciar retorno"}</AdminButton>
    </div>
    {open&&<OrderReturnStartDialog order={match} open onClose={()=>setOpen(false)} onStarted={onStarted}/>}
  </>;
}
