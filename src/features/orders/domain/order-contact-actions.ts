export const PHONE_CALL_EVENT = "artvideo:phone-call";

export function normalizeBrazilPhone(value?: string | null) {
  const digits = String(value || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }
  return digits;
}

export function phoneContactLinks(value?: string | null) {
  const phone = normalizeBrazilPhone(value);
  return {
    phone,
    tel: phone ? `tel:+${phone}` : "",
    whatsapp: phone ? `https://wa.me/${phone}` : "",
  };
}

/**
 * Integration point for the ArtVideo telephony layer and optional desktop
 * softphones/extensions. Returning true means a listener accepted the call
 * action and the regular tel: navigation should be cancelled.
 */
export function notifyPhoneCallIntegration(phone: string, serviceOrderId?: string, organizationId?: string | null) {
  if (typeof window === "undefined" || !phone) return false;
  const event = new CustomEvent(PHONE_CALL_EVENT, {
    cancelable: true,
    detail: {
      phone: `+${phone}`,
      serviceOrderId: serviceOrderId || null,
      organizationId: organizationId || null,
      source: "service-order-customer",
    },
  });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

export type OrderCallRecipient={name?:string|null;phone?:string|null;field?:string};
export type OrderCallCustomer={full_name?:string|null;trade_name?:string|null;legal_name?:string|null;phone?:string|null;whatsapp?:string|null};
export function customerCallRecipients(customer?:OrderCallCustomer|null):OrderCallRecipient[]{
 const name=customer?.full_name||customer?.trade_name||customer?.legal_name||'';
 return [{name,phone:customer?.phone,field:'phone'},{name,phone:customer?.whatsapp,field:'whatsapp'}];
}
export function orderCallChoices(rows:OrderCallRecipient[]){
 const choices=new Map<string,{phone:string;name:string;field:string}>();
 for(const row of rows){
  const raw=String(row.phone||'').trim();
  if(!/^[+0-9 ()-]+$/.test(raw))continue;
  const phone=normalizeBrazilPhone(raw);
  if(!/^55[1-9]\d{9,10}$/.test(phone))continue;
  const name=String(row.name||'').trim().split(/\s+/)[0]||'';
  const previous=choices.get(phone);
  if(!previous)choices.set(phone,{phone,name,field:row.field||''});
  else if(!previous.name&&name)previous.name=name;
 }
 return [...choices.values()];
}
