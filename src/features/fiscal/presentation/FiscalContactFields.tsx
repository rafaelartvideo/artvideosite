import {useId,useState} from "react";
import {FInput} from "@/shared/ui/admin/AdminFormControls";
import {formatPhone} from "@/shared/domain/formatters";
import {CONTACT_EMAIL_MAX,contactPhoneDigits,normalizeContactEmail,normalizeContactPhone} from "../../../../supabase/functions/_shared/fiscal/customer-contacts.mjs";

export type FiscalContacts={email?:string;phone?:string};
export const contactsValid=(value:FiscalContacts)=>normalizeContactEmail(value.email)!==null&&normalizeContactPhone(value.phone)!==null;
// Contatos opcionais do tomador de NFS-e, válidos somente para esta nota.
export function FiscalContactFields({value,onChange,disabled}:{value:FiscalContacts;onChange:(patch:FiscalContacts)=>void;disabled?:boolean}){
 const id=useId(),[touched,setTouched]=useState<{email?:boolean;phone?:boolean}>({});
 return <div className="grid items-start gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
  <div className="min-w-0"><FInput id={id+"email"} label="E-mail (opcional)" type="email" autoComplete="off" maxLength={CONTACT_EMAIL_MAX} value={value.email??""} disabled={disabled}
   error={touched.email&&normalizeContactEmail(value.email)===null?"Informe um único e-mail válido, ou deixe em branco.":undefined}
   onBlur={()=>setTouched(t=>({...t,email:true}))} onChange={(e:{target:{value:string}})=>onChange({email:e.target.value})}/></div>
  <FInput id={id+"phone"} label="Telefone (opcional)" inputMode="tel" autoComplete="off" placeholder="(00) 0 0000-0000" value={formatPhone(value.phone??"")} disabled={disabled}
   error={touched.phone&&normalizeContactPhone(value.phone)===null?"Informe o telefone com DDD, ou deixe em branco.":undefined}
   onBlur={()=>setTouched(t=>({...t,phone:true}))} onChange={(e:{target:{value:string}})=>onChange({phone:formatPhone(contactPhoneDigits(e.target.value,value.phone))})}/>
 </div>;
}
