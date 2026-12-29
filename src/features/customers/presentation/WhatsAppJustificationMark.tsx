import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/primitives/popover";
import { canonicalWhatsapp } from "../domain/whatsapp-validation.mjs";
import { onWhatsAppValidationChanged, whatsAppJustificationQuery, type WhatsAppJustification } from "../infrastructure/customer-whatsapp-validation.repository";

export function useWhatsAppJustification(organizationId:string|null|undefined, customerRef:string|null|undefined, whatsapp:unknown, orderId:string|null = null, enabled = true) {
  const phone=canonicalWhatsapp(String(whatsapp??""));
  const active=enabled&&Boolean(organizationId&&customerRef&&phone);
  const { data,refetch }=useQuery({...whatsAppJustificationQuery(organizationId||"",customerRef||"",phone,orderId),enabled:active,refetchOnMount:"always"});
  useEffect(()=>active?onWhatsAppValidationChanged(()=>{void refetch();}):undefined,[active,refetch]);
  return active?data:null;
}

export function WhatsAppJustificationMark({ justification }: { justification:WhatsAppJustification }) {
  return <Popover>
    <PopoverTrigger asChild>
      <button type="button" aria-label="Ver justificativa do WhatsApp não validado" title="WhatsApp não validado — ver justificativa"
        onClick={event=>event.stopPropagation()}
        className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-amber-700 hover:bg-amber-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 dark:text-amber-300">
        <AlertCircle size={16}/>
      </button>
    </PopoverTrigger>
    <PopoverContent align="start" onClick={event=>event.stopPropagation()} className="z-[310] w-[min(320px,calc(100vw-2rem))] space-y-2">
      <p className="text-sm font-semibold">WhatsApp não validado</p>
      <p className="max-h-56 overflow-y-auto whitespace-pre-wrap break-words text-xs leading-relaxed">{justification.reason}</p>
      <p className="text-xs text-muted-foreground">{new Date(justification.recorded_at).toLocaleString("pt-BR")}</p>
    </PopoverContent>
  </Popover>;
}
