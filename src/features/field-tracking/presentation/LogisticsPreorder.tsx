import {useState,useEffect,useRef} from "react";
import {Plus,X,ExternalLink,PanelTop} from "lucide-react";
import {createPortal} from "react-dom";
import {PortalContainerProvider} from "@/shared/ui/primitives/portal-container";
import {useDetachedOrderEditor} from "@/features/orders/presentation/useDetachedOrderEditor";
import {FInput,FSelect,FPhoneInput,INPUT} from "@/shared/ui/admin/AdminFormControls";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {notifyAdmin,LoadingSpinner} from "@/shared/ui/admin/AdminFeedback";
import {CatalogCombobox} from "@/shared/ui/admin/CatalogCombobox";
import {AdminButton,AdminDialog,AdminIconButton,Section} from "@/shared/ui/admin/AdminLayout";
import {useAuth} from "@/lib/auth";
import {loadEquipmentCatalog} from "@/features/equipment/infrastructure/equipment.repository";
import {QuickEquipmentModal} from "@/features/orders/presentation/OrderQuickCreateModals";
import {emptyAddress,validateCustomerAddress,type Address} from "@/lib/address";
import {AddressFields} from "@/shared/ui/address/AddressFields";
import {formatCpf,formatCnpj,formatPhone,isValidCpf,isValidCnpj,isValidBrazilianPhone} from "@/shared/domain/formatters";
import {VerifiedWhatsAppPhoneInput} from "@/features/whatsapp-channels/presentation/WhatsAppNumberVerification";
import {canonicalWhatsapp} from "@/features/customers/domain/whatsapp-validation.mjs";
import {QuickCustomerModal} from "@/features/orders/presentation/QuickCustomerModal";
import {getCustomer} from "@/features/customers/infrastructure/customers.repository";
import {findRequestCustomers,requestCustomerName} from "@/features/customer-requests/infrastructure/customer-requests.repository";
import {systemErrorMessage} from "@/shared/domain/error-message";
import {requestPreorderPickup,findPickupOrder,linkPickupOrder,jobReference,type LogisticsJob} from "../infrastructure/logistics-jobs.repository";
const field="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm";
type PickupCustomer=NonNullable<Awaited<ReturnType<typeof getCustomer>>>;
const digits=(s:string)=>s.replace(/\D/g,"");
const localPhone=(s:string)=>{const n=digits(s);return n.length>=12&&n.startsWith("55")?n.slice(2):n;};
export function NewPreorderPickup({org}:{org:string}){
 const {hasPermission,activeOrganizationId}=useAuth();
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const {detached,detach,reintegrate}=useDetachedOrderEditor("Nova coleta sem OS");
 const [search,setSearch]=useState(""),[term,setTerm]=useState(""),[customer,setCustomer]=useState<PickupCustomer|null>(null),[creating,setCreating]=useState(false),[selecting,setSelecting]=useState(false);
 const [phone,setPhone]=useState(""),[whatsapp,setWhatsapp]=useState(""),[equipmentType,setEquipmentType]=useState(""),[brand,setBrand]=useState(""),[model,setModel]=useState(""),[creatingEquipment,setCreatingEquipment]=useState(false),[address,setAddress]=useState<Address>({...emptyAddress}),[addressId,setAddressId]=useState(""),[day,setDay]=useState(""),[hour,setHour]=useState("");
 const version=useRef(0);const qc=useQueryClient();
 const canCreateEquipment=activeOrganizationId===org&&hasPermission("equipment.create");
 const canCreate=activeOrganizationId===org&&hasPermission("customers.create");
 useEffect(()=>{const t=setTimeout(()=>setTerm(search.trim()),300);return()=>clearTimeout(t);},[search]);
 const matches=useQuery({queryKey:["logistics-pickup-customers",org,term],queryFn:()=>findRequestCustomers(org,term),enabled:open&&!customer&&term.length>=2,retry:false,staleTime:15000});
 const catalog=useQuery({queryKey:["logistics-equipment-catalog",org],queryFn:loadEquipmentCatalog,enabled:open&&activeOrganizationId===org,retry:false,staleTime:60000});
 const types=(catalog.data?.types??[]).filter(x=>x.is_active);
 const brands=(catalog.data?.brands??[]).filter(x=>x.is_active);
 const models=(catalog.data?.models??[]).filter(x=>x.is_active);
 const brandOptions=brands.filter(x=>x.equipment_type_id===equipmentType);
 const modelOptions=models.filter(x=>x.equipment_brand_id===brand);
 const selectedBrand=brandOptions.find(x=>x.id===brand);
 const selectedModel=modelOptions.find(x=>x.id===model);
 const customerLoading=!customer&&(selecting||(search.trim().length>=2&&(term!==search.trim()||matches.isFetching)));
 const addresses=(customer?.addresses??[]) as Address[];
 const useAddress=(a?:Address)=>{setAddress({...emptyAddress,...a,zip_code:a?.zip_code??"",street:a?.street??"",number:a?.number??"",complement:a?.complement??"",neighborhood:a?.neighborhood??"",city:a?.city??"",state:a?.state??""});setAddressId(a?.id??"");};
 const populate=(c:PickupCustomer)=>{setCustomer(c);setPhone(formatPhone(c.phone??""));setWhatsapp(formatPhone(c.whatsapp??""));const list=(c.addresses??[]) as Address[];useAddress(list.find(a=>a.is_default)||list[0]);setSearch("");setError("");};
 const choose=async(id:string)=>{const n=++version.current;setSelecting(true);setError("");try{const c=await getCustomer(org,id);if(n!==version.current)return;if(!c)throw Error("Cliente indisponível.");populate(c);}catch(e){if(n===version.current)setError(systemErrorMessage(e));}finally{if(n===version.current)setSelecting(false);}};
 const clearCustomer=()=>{version.current++;setSelecting(false);setCustomer(null);setPhone("");setWhatsapp("");useAddress();setSearch("");};
 const reset=()=>{clearCustomer();setEquipmentType("");setBrand("");setModel("");setCreatingEquipment(false);setDay("");setHour("");setError("");setCreating(false);};
 const close=()=>{if(!busy){reset();setOpen(false);if(detached)reintegrate();}};
 const cpf=customer?.customer_type==="PJ"?formatCnpj(customer.cnpj??""):formatCpf(customer?.document??"");
 const validDoc=Boolean(customer&&(customer.customer_type==="PJ"?isValidCnpj(customer.cnpj??""):isValidCpf(customer.document??"")));
 const selectedType=types.find(e=>e.id===equipmentType);
 const start=day&&hour?new Date(day+"T"+hour):null;
 const valid=Boolean(customer&&validDoc&&isValidBrazilianPhone(phone)&&(!whatsapp.trim()||isValidBrazilianPhone(whatsapp))&&selectedType&&(!brand||selectedBrand)&&(!model||selectedModel)&&Object.keys(validateCustomerAddress(address)).length===0&&start&&Number.isFinite(start.getTime())&&start.getTime()>Date.now());
 const save=async()=>{if(!valid||!customer||!selectedType||!start||busy)return;setBusy(true);setError("");try{
 const structured={zip_code:address.zip_code.trim(),street:address.street.trim(),number:address.number.trim(),complement:address.complement.trim(),neighborhood:address.neighborhood.trim(),city:address.city.trim(),state:address.state.trim().toUpperCase(),reference:address.reference?.trim()??""};
 const destination=[structured.street,structured.number,structured.complement,structured.neighborhood,structured.city,structured.state,structured.zip_code,structured.reference].filter(Boolean).join(", ");
 await requestPreorderPickup(org,{pickup_customer_id:customer.id,pickup_contact:requestCustomerName(customer),pickup_phone:localPhone(phone),pickup_whatsapp:localPhone(whatsapp)||null,pickup_equipment_type_id:selectedType.id,pickup_equipment:[selectedType.name,selectedBrand?.name,selectedModel?.name].filter(Boolean).join(" · ").slice(0,500),pickup_address:structured,address:destination,window_start:start.toISOString(),window_end:new Date(start.getTime()+3600000).toISOString()});
 reset();setOpen(false);if(detached)reintegrate();notifyAdmin("Coleta registrada com sucesso.","success");await qc.invalidateQueries({queryKey:["logistics-jobs",org]});
 }catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 const footer=<div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={close}>Fechar</AdminButton><AdminButton type="submit" form="preorder-pickup-form" disabled={busy||!valid||selecting} loading={busy}>Registrar</AdminButton></div>;
 const formContent=
 <form id="preorder-pickup-form" className="space-y-4" onSubmit={e=>{e.preventDefault();void save();}}>
 <Section title="Cliente">
 {customer?<div className="flex items-center justify-between gap-2 rounded-lg border border-border p-3"><div className="min-w-0"><strong className="text-sm">{requestCustomerName(customer)}</strong><p className="text-xs text-muted-foreground">{customer.customer_type==="PJ"?"CNPJ":"CPF"}: {cpf||"Não cadastrado"}</p>{!validDoc&&<p className="text-xs text-red-600">Atualize o documento válido no cadastro do cliente antes de registrar a coleta.</p>}</div><button type="button" disabled={busy} aria-label="Alterar cliente" onClick={clearCustomer}><X size={17}/></button></div>:<><div className="flex items-end gap-2"><div className="min-w-0 flex-1"><FInput label="Buscar cliente" required value={search} onChange={(e:any)=>setSearch(e.target.value)} placeholder="Nome, CPF, CNPJ ou telefone" disabled={busy||selecting} aria-busy={customerLoading} rightAction={customerLoading?<span className="mr-2 inline-flex" role="status" aria-label="Consultando clientes"><LoadingSpinner size="sm"/></span>:undefined}/></div>{canCreate&&<AdminButton type="button" variant="primary" className="h-[42px] w-[42px] shrink-0 justify-center !p-0" aria-label="Criar cliente" title="Criar cliente" disabled={busy||selecting} onClick={()=>setCreating(true)}><Plus size={22}/></AdminButton>}</div>{term.length>=2&&!customerLoading&&<div className="mt-2 max-h-40 overflow-y-auto rounded-lg border border-border">{matches.isError?<p className="p-3 text-xs text-red-600">Não foi possível consultar clientes.</p>:!matches.data?.length?<p className="p-3 text-xs text-muted-foreground">Nenhum cliente encontrado.</p>:matches.data.map(c=><button type="button" key={c.id} onClick={()=>void choose(c.id)} className="block w-full border-b border-border p-2 text-left text-sm last:border-0 hover:bg-muted">{requestCustomerName(c)}<span className="block text-xs text-muted-foreground">{formatPhone(c.phone??c.whatsapp??"")}</span></button>)}</div>}</>}
 <div className="mt-3 grid gap-3 sm:grid-cols-2"><FPhoneInput label="Telefone" required value={phone} disabled={busy} copyFromWhatsapp={whatsapp} onCopyWhatsapp={setPhone} onChange={(e:any)=>setPhone(e.target.value)}/><VerifiedWhatsAppPhoneInput verificationMode={customer?"edit":"create"} label="WhatsApp" mobile customerValidation={customer && canonicalWhatsapp(whatsapp) === canonicalWhatsapp(customer.whatsapp) ? { customerRef: customer.id } : undefined} value={whatsapp} disabled={busy} copyFromPhone={phone} onCopyPhone={setWhatsapp} onChange={(e:any)=>setWhatsapp(e.target.value)}/></div>
 </Section>
 <Section title="Equipamento"><div className="space-y-3"><div className="flex min-w-0 items-end gap-2"><div className="min-w-0 flex-1"><CatalogCombobox label="Tipo de equipamento" required selectionOnly allowCreate={false} value={selectedType?.name??""} selectedId={equipmentType} options={types} disabled={busy||catalog.isPending||catalog.isError} placeholder="Digite ou selecione o equipamento..." emptyText="Nenhum equipamento encontrado." onChange={()=>{}} onSelect={option=>{setEquipmentType(option?.id??"");setBrand("");setModel("");}}/></div>{canCreateEquipment&&<AdminButton type="button" variant="primary" className="h-[42px] w-[42px] shrink-0 justify-center !p-0" title="Criar equipamento" aria-label="Criar equipamento" disabled={busy||!catalog.data} onClick={()=>setCreatingEquipment(true)}><Plus size={22}/></AdminButton>}</div><div className="grid min-w-0 grid-cols-2 gap-3"><CatalogCombobox key={equipmentType||"no-type"} label="Marca" selectionOnly allowCreate={false} value={selectedBrand?.name??""} selectedId={brand} options={brandOptions} disabled={busy||!equipmentType} placeholder={equipmentType?"Digite ou selecione a marca...":"Selecione o tipo primeiro"} emptyText="Nenhuma marca encontrada." onChange={()=>{}} onSelect={option=>{setBrand(option?.id??"");setModel("");}}/><CatalogCombobox key={brand||"no-brand"} label="Modelo" selectionOnly allowCreate={false} value={selectedModel?.name??""} selectedId={model} options={modelOptions} disabled={busy||!brand} placeholder={brand?"Digite ou selecione o modelo...":"Selecione a marca primeiro"} emptyText="Nenhum modelo encontrado." onChange={()=>{}} onSelect={option=>setModel(option?.id??"")}/></div>{catalog.isError&&<p className="text-xs text-red-600">Não foi possível carregar os equipamentos.</p>}</div></Section>
 <Section title="Endereço da coleta"><div className="space-y-3">{addresses.length>0&&<FSelect label="Endereço cadastrado" value={addressId} options={[{value:"",label:"Outro endereço"},...addresses.filter(a=>a.id).map(a=>({value:a.id!,label:[a.street,a.number,a.neighborhood,a.city].filter(Boolean).join(", ")}))]} onChange={(e:any)=>useAddress(addresses.find(a=>a.id===e.target.value))} disabled={busy}/>}<AddressFields key={customer?.id+":"+addressId} value={address} onChange={setAddress} required disabled={busy} inputClassName={INPUT} lookupInitialZip={false}/></div></Section>
 <Section title="Agendamento"><div className="grid grid-cols-2 gap-3"><FInput label="Data" required type="date" value={day} onChange={(e:any)=>setDay(e.target.value)} disabled={busy}/><FInput label="Horário" required type="time" value={hour} onChange={(e:any)=>setHour(e.target.value)} disabled={busy}/></div></Section>
 {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}</form>;
 const childDialogs=<>
 {creatingEquipment&&canCreateEquipment&&catalog.data&&<QuickEquipmentModal onClose={()=>setCreatingEquipment(false)} technicalFields={catalog.data.technicalFields} technicalFieldLinks={catalog.data.technicalFieldLinks} equipmentTypes={types} equipmentBrands={brands} equipmentModels={models} initialTypeId={equipmentType} initialBrandId={brand} onSaved={({type,brand:createdBrand,model:createdModel})=>{qc.setQueryData<typeof catalog.data>(["logistics-equipment-catalog",org],old=>{if(!old)return old;const add=(rows:any[],item:any)=>item?[...rows.filter(x=>x.id!==item.id),item]:rows;return {...old,types:add(old.types,type),brands:add(old.brands,createdBrand),models:add(old.models,createdModel)};});setEquipmentType(type.id);setBrand(createdBrand?.id??"");setModel(createdModel?.id??"");setCreatingEquipment(false);void qc.invalidateQueries({queryKey:["logistics-equipment-catalog",org]});}}/>}
 {creating&&canCreate&&<QuickCustomerModal onClose={()=>setCreating(false)} onSaved={c=>{populate(c as PickupCustomer);setCreating(false);}} initialValues={{phone,whatsapp,...(isValidCpf(search)?{document:formatCpf(search)}:{})}} description="Cadastre o cliente para solicitar a coleta."/>}</>;
 const childOpen=creating||creatingEquipment;
 return <><AdminButton variant="primary" onClick={()=>{if(open){detached?.popup.focus();return;}reset();setOpen(true);}}><Plus size={16}/> Nova coleta sem OS</AdminButton>
 {open&&(detached?createPortal(<PortalContainerProvider container={detached.host.ownerDocument.body}>
 <section className="flex h-dvh min-h-0 flex-col bg-background text-foreground">
 <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-4"><h1 className="text-base font-bold">Nova coleta sem OS</h1><div className="flex items-center gap-2"><AdminButton variant="secondary" size="sm" disabled={busy||childOpen} onClick={reintegrate}><PanelTop size={15}/> Reintegrar ao CRM</AdminButton><AdminIconButton ariaLabel="Fechar" disabled={busy||childOpen} onClick={close} variant="ghost"><X size={16}/></AdminIconButton></div></header>
 <div className="min-h-0 flex-1 overflow-y-auto p-5">{formContent}</div><div className="shrink-0 border-t border-border bg-muted/60 p-4">{footer}</div>
 </section>{childDialogs}</PortalContainerProvider>,detached.host):<>
 <AdminDialog open={open} onClose={()=>{if(!childOpen)close();}} title="Nova coleta sem OS" draggable floating minimizable={!busy&&!childOpen} className="max-w-3xl h-[min(720px,calc(100dvh-2rem))]" bodyClassName="overflow-y-auto" headerActions={<AdminButton variant="secondary" size="sm" aria-label="Destacar janela" title="Destacar janela" className="admin-desktop-window-control hidden md:inline-flex" disabled={busy||childOpen} onClick={detach}><ExternalLink size={15}/> Destacar janela</AdminButton>} footer={footer}>{formContent}</AdminDialog>
 {childDialogs}</>)}</>;
}
export function LinkPreorderPickup({org,job}:{org:string;job:LogisticsJob}){
 const [open,setOpen]=useState(false),[number,setNumber]=useState(""),[found,setFound]=useState<{id:string;os_number:string}|null>(null),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const qc=useQueryClient();
 // Operação manual não tem OS: não é uma pré-OS para vincular.
 if(job.order_id||job.is_manual||job.status!=="received")return null;
 const find=async()=>{if(!number.trim()||busy)return;setBusy(true);setError("");setFound(null);setConfirmed(false);try{const result=await findPickupOrder(org,number);if(job.pickup_customer_id&&result.customer_id!==job.pickup_customer_id)throw Error("A OS pertence a outro cliente.");setFound(result);}catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 const link=async()=>{if(!found||!confirmed||busy)return;setBusy(true);setError("");try{await linkPickupOrder(org,job.id,found.id);setOpen(false);notifyAdmin("Coleta vinculada à OS com sucesso.","success");await qc.invalidateQueries({queryKey:["logistics-jobs",org]});}catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 return <><AdminButton variant="primary" onClick={()=>{setOpen(true);setError("");setFound(null);setNumber("");setConfirmed(false);}}>Vincular OS</AdminButton><AdminDialog open={open} onClose={()=>{if(!busy)setOpen(false);}} title={"Vincular OS · "+jobReference(job)} className="max-w-md h-[min(440px,calc(100dvh-2rem))]"><div className="space-y-3"><p className="text-sm">{job.pickup_contact} · {job.pickup_equipment}</p><label className="block text-xs">Número exato da OS já aberta<input className={field} value={number} onChange={e=>{setNumber(e.target.value);setFound(null);setConfirmed(false);}}/></label><AdminButton variant="secondary" disabled={!number.trim()||busy} onClick={()=>void find()}>Consultar OS</AdminButton>
 {found&&<><p className="text-sm">OS {found.os_number} localizada. Confira o cliente e o equipamento nos detalhes da OS antes de vincular.</p><label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>Conferi a OS e confirmo que corresponde ao equipamento coletado.</label><AdminButton variant="primary" disabled={!confirmed||busy} onClick={()=>void link()}>Confirmar vínculo definitivo</AdminButton></>}{error&&<p role="alert" className="text-sm text-red-600">{error}</p>}</div></AdminDialog></>;
}
