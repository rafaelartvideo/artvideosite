import { useEffect,useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { findActiveEquipmentWarranty,identifiableSerial } from "../infrastructure/order-active-warranty.repository";
import { OrderReturnStartDialog } from "./OrderReturnStartDialog";

export function OrderActiveWarrantyNotice({organizationId,customerId,serialNumber,onStarted}:{organizationId:string;customerId:string;serialNumber:string;onStarted?:()=>void}) {
  const serial=identifiableSerial(serialNumber);
  const [debounced,setDebounced]=useState("");
  const [open,setOpen]=useState(false);
  useEffect(()=>{setOpen(false);const timer=window.setTimeout(()=>setDebounced(serial),350);return()=>window.clearTimeout(timer);},[serial,customerId,organizationId]);
  const enabled=Boolean(organizationId&&customerId&&serial&&serial===debounced);
  const query=useQuery({
    queryKey:["orders","active-equipment-warranty",organizationId,customerId,debounced],
    enabled,staleTime:0,retry:false,
    queryFn:()=>findActiveEquipmentWarranty(organizationId,customerId,debounced),
  });
  if(!serial||!customerId)return null;
  if(!enabled||query.isPending)return <p role="status" className="text-xs text-muted-foreground">Consultando garantia do equipamento...</p>;
  if(query.isError)return <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">Não foi possível consultar a garantia.<AdminButton size="sm" variant="secondary" onClick={()=>void query.refetch()}>Tentar novamente</AdminButton></div>;
  const match=query.data;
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
