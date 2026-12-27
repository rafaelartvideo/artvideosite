import { INPUT, RequiredFieldLabel } from "@/shared/ui/admin/AdminFormControls";
import { AddressFields } from "@/shared/ui/address/AddressFields";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { MapPin, UserPlus } from "lucide-react";
import { emptyAddress, normalizeSharedMapUrl, validateCustomerAddress, type Address } from "@/lib/address";
import { isValidCnpj, isValidCpf, isValidEmail } from "@/shared/domain/formatters";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import {
  createSalesQuickCustomer,type QuickSalesCustomer,
} from "../infrastructure/sales-operations.repository";
import { useUnvalidatedWhatsAppGate } from "@/features/customers/application/useUnvalidatedWhatsAppGate";
import { CUSTOMER_CREATION_PROMPT, UnvalidatedWhatsAppPrompt } from "@/features/customers/presentation/UnvalidatedWhatsAppPrompt";
import { VerifiedWhatsAppPhoneInput } from "@/features/whatsapp-channels/presentation/WhatsAppNumberVerification";

export function SalesQuickCustomerDialog({organizationId,onClose,onSaved}:{
  organizationId:string;onClose:()=>void;onSaved:(customer:QuickSalesCustomer)=>void;
}) {
  const [type,setType]=useState<"PF"|"PJ">("PF");
  const [name,setName]=useState("");
  const [document,setDocument]=useState("");
  const [whatsapp,setWhatsapp]=useState("");
  const [email,setEmail]=useState("");
  const [address,setAddress]=useState<Address>({...emptyAddress});
  const [error,setError]=useState<string|null>(null);
  const validation=validateCustomerAddress(address);
  const invalid=Boolean(name.trim().length<3 ||
    (type==="PF"?!isValidCpf(document):!isValidCnpj(document)) ||
    whatsapp.replace(/\D/g,"").length<10||
    (email.trim()&&!isValidEmail(email))||
    Object.keys(validation).length>0);
  const mutation=useMutation({
    mutationFn:()=>createSalesQuickCustomer(organizationId,{
      type,name:name.trim(),document,whatsapp,email:email.trim(),
      address:{
        zip_code:address.zip_code||"",
        street:address.street||"",
        number:address.number||"",
        neighborhood:address.neighborhood||"",
        city:address.city||"",
        state:address.state||"",
        complement:address.complement||"",
        reference:address.reference||"",
        shared_map_url:normalizeSharedMapUrl(address.shared_map_url),
      },
    }),
    onSuccess:onSaved,
    onError:e=>setError(systemErrorMessage(e,"Não foi possível cadastrar o cliente.")),
  });
  const whatsAppGate=useUnvalidatedWhatsAppGate({organizationId,customerRef:null,phone:whatsapp});
  const submit=async()=>{
    setError(null);
    if((await whatsAppGate.confirm())!=="cancel")mutation.mutate();
  };

  return <AdminDialog open onClose={()=>!mutation.isPending&&onClose()}
    title="Cadastro rápido de cliente"
    description="Cadastre sem sair da venda. CPF/CNPJ, WhatsApp e endereço são obrigatórios."
    className="w-[calc(100vw-1.25rem)] max-w-2xl"
    bodyClassName="max-h-[min(74dvh,690px)] overflow-y-auto"
    footer={<div className="flex w-full justify-end gap-2">
      <AdminButton variant="secondary" size="sm" disabled={mutation.isPending} onClick={onClose}>Fechar</AdminButton>
      <AdminButton size="sm" disabled={invalid||mutation.isPending}
        loading={mutation.isPending} onClick={()=>void submit()}>
        <UserPlus size={15}/> Cadastrar e selecionar
      </AdminButton>
    </div>}>
    <div className="space-y-4" ref={whatsAppGate.scopeRef}>
      <div className="grid grid-cols-2 gap-2">
        {(["PF","PJ"] as const).map(item=><button type="button" key={item}
          onClick={()=>{setType(item);setDocument("");}}
          className={"rounded-lg border p-2.5 text-xs font-semibold "+
            (item===type?"border-primary bg-primary/5 text-primary":"border-border")}>
          {item==="PF"?"Pessoa física":"Pessoa jurídica"}
        </button>)}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-xs font-semibold">
          <span><RequiredFieldLabel label={type==="PF"?"Nome completo":"Nome da empresa"} required/></span>
          <input value={name} maxLength={180} onChange={e=>setName(e.target.value)}
            className={INPUT+" h-[42px] md:h-9 md:py-1.5 md:text-xs"}/>
        </label>
        <label className="space-y-1 text-xs font-semibold">
          <span><RequiredFieldLabel label={type==="PF"?"CPF":"CNPJ"} required/></span>
          <input value={document} inputMode="numeric" maxLength={18}
            onChange={e=>setDocument(e.target.value)}
            className={INPUT+" h-[42px] md:h-9 md:py-1.5 md:text-xs"}/>
        </label>
        <VerifiedWhatsAppPhoneInput label="WhatsApp com DDD" required mobile customerValidation={{}}
          value={whatsapp} onChange={event=>setWhatsapp(event.target.value)}
          className="h-[42px] md:h-9 md:py-1.5 md:text-xs"/>
        <label className="space-y-1 text-xs font-semibold">
          <span>E-mail (opcional)</span>
          <input value={email} type="email" maxLength={160}
            onChange={e=>setEmail(e.target.value)}
            className={INPUT+" h-[42px] md:h-9 md:py-1.5 md:text-xs"}/>
        </label>
      </div>
      <div className="space-y-3 border-t border-border pt-4">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><MapPin size={15}/> Endereço</h3>
        <AddressFields value={address} onChange={setAddress} required disabled={mutation.isPending} inputClassName={INPUT} showMapLink showReference/>

      </div>
      
      {error&&<p role="alert" className="rounded-lg border border-destructive/20 p-3 text-xs text-destructive">
        {error}
      </p>}
      {invalid&&!error&&<p className="text-xs text-muted-foreground">
        Preencha os campos obrigatórios para cadastrar e selecionar o cliente automaticamente.
      </p>}
    </div>
    <UnvalidatedWhatsAppPrompt gate={whatsAppGate} {...CUSTOMER_CREATION_PROMPT}/>
  </AdminDialog>;
}
