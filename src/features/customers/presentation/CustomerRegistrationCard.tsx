import { CalendarPlus, ClipboardPlus, Ellipsis, Phone, ShoppingCart } from "lucide-react";
import { useNavigate } from "react-router";
import { useAuth } from "@/lib/auth";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/primitives/dropdown-menu";
import { WhatsAppContactAction } from "@/features/whatsapp-channels/presentation/WhatsAppContactAction";
import { WhatsAppBrandIcon } from "@/shared/ui/icons/WhatsAppBrandIcon";
import { normalizeBrazilPhone, notifyPhoneCallIntegration } from "@/features/orders/domain/order-contact-actions";
import { formatPhone, formatCpf, formatCnpj } from "@/shared/domain/formatters";
import type { Registration } from "@/features/registrations/infrastructure/registrations.repository";

const actionClass="flex min-w-0 flex-col items-center justify-center gap-1.5 rounded-lg px-1 py-2 text-[11px] font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-40 disabled:cursor-not-allowed";
const iconClass="grid size-9 place-items-center rounded-xl border border-border bg-background/50 text-foreground";
function initials(name:string){return name.trim().split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]?.toUpperCase()).join("")||"?"}
function since(date:string){const d=new Date(date);return Number.isFinite(d.getTime())?d.toLocaleDateString("pt-BR",{month:"long",year:"numeric",timeZone:"America/Maceio"}):"data não informada"}

export function CustomerRegistrationCard({item,onOpen,onEdit}:{item:Registration;onOpen:()=>void;onEdit?:()=>void}){
  const {activeOrganizationId,hasPermission}=useAuth();
  const navigate=useNavigate();
  const scoped=activeOrganizationId===item.organization_id;
  const phone=normalizeBrazilPhone(item.phone||item.whatsapp);
  const validPhone=/^55[1-9]\d{9,10}$/.test(phone);
  const customerId=item.legacy_customer_id;
  const canOrder=scoped&&!!customerId&&hasPermission("orders.create");
  const canSale=scoped&&!!customerId&&hasPermission("sales.view")&&hasPermission("sales.create");
  const canAgenda=scoped&&!!customerId&&hasPermission("agenda.view")&&hasPermission("agenda.create");
  const go=(path:string)=>{if(scoped&&customerId)navigate(path+"?"+new URLSearchParams({customer:customerId,organization:item.organization_id}).toString())};
  return <article className="min-w-0 rounded-xl border border-border bg-card p-3.5 sm:p-4">
    <div className="flex min-w-0 items-start gap-3">
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-start gap-3 rounded-lg text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
        <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-full bg-muted text-base font-bold text-foreground">{initials(item.name)}</span>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-sm font-bold text-foreground sm:text-base">{item.name}</span>
          <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">Cliente desde {since(item.created_at)} · {item.person_type==="PJ"?"Pessoa jurídica":"Pessoa física"}</span>
          <span className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px]">
            <span className={item.is_active?"text-emerald-700 dark:text-emerald-400":"text-muted-foreground"}>● Cliente {item.is_active?"ativo":"inativo"}</span>
            {item.registration_source==="site"&&<span className="text-muted-foreground">Site</span>}
          </span>
        </span>
      </button>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild><button type="button" aria-label={"Ações de "+item.name} className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted"><Ellipsis size={18}/></button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="border-border bg-popover text-popover-foreground">
          <DropdownMenuItem onSelect={onOpen}>Abrir ficha do cliente</DropdownMenuItem>
          {onEdit&&<DropdownMenuItem onSelect={onEdit}>Editar cadastro</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
    <div className="mt-2 grid grid-cols-5 gap-1">
      <button type="button" className={actionClass} disabled={!scoped||!validPhone} onClick={()=>{if(!notifyPhoneCallIntegration(phone,undefined,item.organization_id))window.location.href="tel:+"+phone}} title={validPhone?"Ligar para o cliente":"Telefone indisponível"}><span className={iconClass}><Phone size={16}/></span>Ligar</button>
      <div className="min-w-0 flex justify-center">{hasPermission("whatsapp.inbox.view")&&scoped?<WhatsAppContactAction className={actionClass+" w-full"} phone={item.whatsapp||item.phone} name={item.name} organizationId={item.organization_id} entityId={item.id}><span className={iconClass}><WhatsAppBrandIcon size={16}/></span>WhatsApp</WhatsAppContactAction>:<span className={actionClass+" opacity-40"}><span className={iconClass}><WhatsAppBrandIcon size={16}/></span>WhatsApp</span>}</div>
      <button type="button" disabled={!canOrder} className={actionClass} onClick={()=>go("/admin/orders/new")}><span className={iconClass}><ClipboardPlus size={16}/></span>Nova OS</button>
      <button type="button" disabled={!canSale} className={actionClass} onClick={()=>go("/admin/sales")}><span className={iconClass}><ShoppingCart size={16}/></span>Nova venda</button>
      <button type="button" disabled={!canAgenda} className={actionClass} onClick={()=>go("/admin/agenda")}><span className={iconClass}><CalendarPlus size={16}/></span>Agendar</button>
    </div>
    <div className="mt-2 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border pt-2.5 text-xs text-muted-foreground">
      <span>{item.document?(item.person_type==="PJ"?formatCnpj(item.document):formatCpf(item.document)):"Documento não informado"}</span>
      <span>{formatPhone(item.phone||item.whatsapp)||"Telefone não informado"}</span>
    </div>
  </article>;
}
