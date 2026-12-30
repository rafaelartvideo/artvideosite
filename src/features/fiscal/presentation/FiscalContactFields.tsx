import {useId,useState} from "react";
import {FInput} from "@/shared/ui/admin/AdminFormControls";
import {formatPhone} from "@/shared/domain/formatters";
import {CONTACT_EMAIL_MAX,normalizeContactEmail,normalizeContactPhone} from "../../../../supabase/functions/_shared/fiscal/customer-contacts.mjs";

export type FiscalContacts={email?:string;phone?:string};
export const contactsValid=(value:FiscalContacts)=>normalizeContactEmail(value.email)!==null&&normalizeContactPhone(value.phone)!==null;
// Colar um número com +55 não pode cortar os últimos dígitos na máscara.
const phoneInput=(raw:string)=>{const digits=raw.replace(/\D/g,"");return formatPhone(digits.length>11&&digits.startsWith("55")?digits.slice(2):digits);};

// Contatos opcionais do tomador de NFS-e, válidos somente para esta nota.
export function FiscalContactFields({value,onChange,disabled}:{value:FiscalContacts;onChange:(patch:FiscalContacts)=>void;disabled?:boolean}){
 const id=useId(),[touched,setTouched]=useState<{email?:boolean;phone?:boolean}>({});
 return <div className="grid gap-3 sm:grid-cols-2">
  <div className="min-w-0 sm:col-span-2"><FInput id={id+"email"} label="E-mail (opcional)" type="email" autoComplete="off" maxLength={CONTACT_EMAIL_MAX} value={value.email??""} disabled={disabled}
   error={touched.email&&normalizeContactEmail(value.email)===null?"Informe um único e-mail válido, ou deixe em branco.":undefined}
   onBlur={()=>setTouched(t=>({...t,email:true}))} onChange={(e:{target:{value:string}})=>onChange({email:e.target.value})}/></div>
  <FInput id={id+"phone"} label="Telefone (opcional)" inputMode="tel" autoComplete="off" placeholder="(00) 0 0000-0000" value={formatPhone(value.phone??"")} disabled={disabled}
   error={touched.phone&&normalizeContactPhone(value.phone)===null?"Informe o telefone com DDD, ou deixe em branco.":undefined}
   onBlur={()=>setTouched(t=>({...t,phone:true}))} onChange={(e:{target:{value:string}})=>onChange({phone:phoneInput(e.target.value)})}/>
 </div>;
}
