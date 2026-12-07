import { ContactPhotoPreview } from "@/shared/ui/admin/ContactPhotoPreview";
import { useState } from "react";
import { CalendarPlus, ClipboardPlus, Phone, ShoppingCart } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { WhatsAppContactAction } from "@/features/whatsapp-channels/presentation/WhatsAppContactAction";
import { WhatsAppBrandIcon } from "@/shared/ui/icons/WhatsAppBrandIcon";
import { normalizeBrazilPhone, notifyPhoneCallIntegration } from "@/features/orders/domain/order-contact-actions";
import { CustomerActionDialogs, type CustomerActionKind } from "./CustomerActionDialogs";
import type { Registration } from "@/features/registrations/infrastructure/registrations.repository";

const actionClass="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-foreground transition-colors hover:border-primary/50 hover:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-40 disabled:cursor-not-allowed";
function initials(name:string){return name.trim().split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]?.toUpperCase()).join("")||"?"}

export function CustomerRegistrationAvatar({name,photoUrl}:{name:string;photoUrl?:string}){
  const [failedUrl,setFailedUrl]=useState<string|null>(null);
  return <ContactPhotoPreview url={photoUrl&&failedUrl!==photoUrl?photoUrl:null} name={name} className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-full bg-muted text-xs font-bold text-foreground">
    {photoUrl&&failedUrl!==photoUrl?<img src={photoUrl} alt="" loading="lazy" decoding="async" className="size-full object-cover" onError={()=>setFailedUrl(photoUrl)}/>:initials(name)}
  </ContactPhotoPreview>;
}

export function CustomerRegistrationActions({item}:{item:Registration}){
  const {activeOrganizationId,hasPermission}=useAuth();
  const [action,setAction]=useState<CustomerActionKind|null>(null);
  const scoped=activeOrganizationId===item.organization_id;
  const phone=normalizeBrazilPhone(item.phone||item.whatsapp);
  const validPhone=/^55[1-9]\d{9,10}$/.test(phone);
  const customerId=item.legacy_customer_id;
  const canOrder=scoped&&!!customerId&&hasPermission("orders.create");
  const canSale=scoped&&!!customerId&&hasPermission("sales.view")&&hasPermission("sales.create");
  const canAgenda=scoped&&!!customerId&&hasPermission("agenda.view")&&hasPermission("agenda.create");
  const launch=(kind:CustomerActionKind)=>{if(scoped&&customerId)setAction(kind);};
  return <div className="inline-flex items-center gap-1" onClick={event=>event.stopPropagation()} aria-label="Ações do cliente">
    <button type="button" className={actionClass+" !text-primary !border-primary/25 !bg-primary/5"} disabled={!scoped||!validPhone} onClick={()=>{if(!notifyPhoneCallIntegration(phone,undefined,item.organization_id))window.location.href="tel:+"+phone}} title={validPhone?"Ligar":"Telefone indisponível"} aria-label="Ligar"><Phone size={15}/></button>
    {hasPermission("whatsapp.inbox.view")&&scoped?<WhatsAppContactAction className={actionClass+" !text-emerald-700 dark:!text-emerald-400 !border-emerald-500/30 !bg-emerald-500/5"} phone={item.whatsapp||item.phone} name={item.name} organizationId={item.organization_id} entityId={item.id} title="WhatsApp"><WhatsAppBrandIcon size={15}/></WhatsAppContactAction>:<button type="button" className={actionClass} disabled title="WhatsApp indisponível" aria-label="WhatsApp"><WhatsAppBrandIcon size={15}/></button>}
    <button type="button" disabled={!canOrder} className={actionClass} title={canOrder?"Nova OS":!customerId?"Cadastro sem vínculo de cliente":"Sem permissão para criar OS"} aria-label="Nova OS" onClick={()=>launch("order")}><ClipboardPlus size={15}/></button>
    <button type="button" disabled={!canSale} className={actionClass} title={canSale?"Nova venda":!customerId?"Cadastro sem vínculo de cliente":"Sem permissão para criar venda"} aria-label="Nova venda" onClick={()=>launch("sale")}><ShoppingCart size={15}/></button>
    <button type="button" disabled={!canAgenda} className={actionClass} title={canAgenda?"Agendar":!customerId?"Cadastro sem vínculo de cliente":"Sem permissão para agendar"} aria-label="Agendar" onClick={()=>launch("appointment")}><CalendarPlus size={15}/></button>
    {action&&scoped&&customerId&&<CustomerActionDialogs key={item.organization_id+":"+customerId+":"+action} kind={action} organizationId={item.organization_id} customerId={customerId} entityId={item.id} name={item.name} onClose={()=>setAction(null)}/>}
  </div>;
}
