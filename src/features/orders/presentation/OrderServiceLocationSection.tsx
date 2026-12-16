import type { Dispatch, ReactNode, SetStateAction } from "react";
import { MapPin } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useCompanySettingsQuery } from "@/features/settings/presentation/useCompanySettingsQuery";
import { classifyOrderRegion, completeServiceAddress, orderNeedsServiceAddress } from "../domain/order-automatic-flow.mjs";
import { formatZipCode, getAddressMapUrl } from "@/lib/address";
import { FInput, FSelect, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { Section } from "@/shared/ui/admin/AdminLayout";
import { CrmHelp } from "@/features/customers/presentation/CrmUi";

type OrderType = "internal" | "external";

export function OrderServiceLocationSection({
  form,
  editing = false,
  setForm,
  serviceUseCustomerAddress,
  setServiceUseCustomerAddress,
  setServiceCustomerAddressOverride,
  selectedServiceAddress,
  serviceAddressPreview,
  serviceAddressMessage,
  setServiceAddressMessage,
  ibgeStates,
  ibgeCities,
  ibgeStatesLoading,
  ibgeCitiesLoading,
  serviceZipLoading,
  onFieldChange,
  clearServiceAddress,
  copyCustomerAddressToForm,
  loadIbgeCities,
  children,
}: {
  form: any;
  children?: ReactNode;
  editing?: boolean;
  setForm: Dispatch<SetStateAction<any>>;
  serviceUseCustomerAddress: boolean;
  setServiceUseCustomerAddress: Dispatch<SetStateAction<boolean>>;
  setServiceCustomerAddressOverride: Dispatch<SetStateAction<boolean>>;
  selectedServiceAddress: any;
  serviceAddressPreview: any;
  serviceAddressMessage: string;
  setServiceAddressMessage: Dispatch<SetStateAction<string>>;
  ibgeStates: Array<{ sigla: string; nome: string }>;
  ibgeCities: Array<{ nome: string }>;
  ibgeStatesLoading: boolean;
  ibgeCitiesLoading: boolean;
  serviceZipLoading: boolean;
  onFieldChange: (field: string, value: any) => void;
  clearServiceAddress: () => void;
  copyCustomerAddressToForm: (address: any) => void;
  loadIbgeCities: (state: string, preferredCity?: string) => Promise<any[]>;
}) {
  const upF = onFieldChange;
  const { activeOrganizationId, hasPermission } = useAuth();
  const company = useCompanySettingsQuery(activeOrganizationId);
  const region = classifyOrderRegion(form.service_city,form.service_state,company.data?.capital_municipalities || [],company.data?.company_city,company.data?.company_state);
  const mode = form.order_intake_mode;
  const fixedIntake = editing && Boolean(mode);
  const validCustomerAddress = completeServiceAddress(selectedServiceAddress);
  const needsAddress = orderNeedsServiceAddress(form) && (editing || Boolean(mode));
  const previewAddress = serviceUseCustomerAddress ? serviceAddressPreview : null;
  const previewMapUrl = previewAddress ? getAddressMapUrl(previewAddress) : "";
  const toggleAddress = (enabled:boolean) => {
    if (enabled && validCustomerAddress) {
      setServiceUseCustomerAddress(true); setServiceCustomerAddressOverride(true);
      setServiceAddressMessage(""); copyCustomerAddressToForm(selectedServiceAddress);
    } else {
      setServiceUseCustomerAddress(false); setServiceCustomerAddressOverride(false);
      setServiceAddressMessage(""); clearServiceAddress();
    }
  };
  const changeMode = (value:string) => {
    const needsReceipt = value==="pickup" || value==="dropoff";
    setForm(current=>({...current, order_intake_mode:value, pickup_start_date:"",pickup_start_time:"",pickup_end_date:"",pickup_end_time:"",
      equipment_provisional_fields: editing ? current.equipment_provisional_fields : needsReceipt ? [...new Set([...(current.equipment_provisional_fields||[]),"receipt"])] : []}));
    if (value==="pickup" || value==="onsite") toggleAddress(validCustomerAddress);
    else toggleAddress(false);
  };
  return (
<Section title={<span className="inline-flex items-center gap-1">Posse do equipamento<CrmHelp label="Posse do equipamento"><div className="space-y-2 normal-case font-normal tracking-normal">
  <p>Indica onde o equipamento está no momento da abertura da OS.</p>
  <p><strong>Interna:</strong> o aparelho já está na assistência.</p>
  <p><strong>Externa:</strong> o aparelho está com o cliente. Selecione a forma de atendimento:</p>
  <p><strong>Coleta do equipamento:</strong> a assistência buscará o aparelho no endereço informado.</p>
  <p><strong>Cliente levará à assistência:</strong> aguarda a entrada do equipamento, sem endereço de atendimento.</p>
  <p><strong>Atendimento em domicílio:</strong> o técnico atende no endereço do cliente, sem necessidade de entrada na loja.</p>
  <p>Quando a automação estiver ativa, a situação será definida pelo sistema conforme essas informações.</p>
</div></CrmHelp></span>}>
              <div className="space-y-4">
                <div className={form.order_type === "external" ? "grid gap-3 sm:grid-cols-2" : "grid gap-3"}>
                <FSelect label="Posse" required disabled={fixedIntake} value={form.order_type} onChange={(e: any) => {
                  const orderType = e.target.value as OrderType;
                  upF("order_type", orderType);
                  changeMode(orderType==="internal"?"store":editing?"onsite":"");
                }} options={[{ value: "internal", label: "Interna — na assistência" }, { value: "external", label: "Externa — com o cliente" }]} />
                {form.order_type === "external" && <FSelect label="Forma de atendimento" required disabled={editing} value={mode || (editing?"onsite":"")} onChange={(e:any)=>changeMode(e.target.value)} options={[{value:"",label:"Selecionar forma..."},{value:"onsite",label:"Atendimento em domicílio"},{value:"pickup",label:"Coleta do equipamento"},{value:"dropoff",label:"Cliente levará à assistência"}]}/>}
                </div>
                {!editing && mode==="pickup" && hasPermission("field_tracking.manage") && <div className="grid gap-3 sm:grid-cols-2">
                  <div><div className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)] gap-2"><FInput type="date" label="Coleta a partir de (data)" value={form.pickup_start_date || ""} onChange={(e:any)=>upF("pickup_start_date",e.target.value)}/><FInput type="time" label="Hora" value={form.pickup_start_time || ""} onChange={(e:any)=>upF("pickup_start_time",e.target.value)}/></div></div>
                  <div><div className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)] gap-2"><FInput type="date" label="Até (data)" min={form.pickup_start_date || undefined} value={form.pickup_end_date || ""} onChange={(e:any)=>upF("pickup_end_date",e.target.value)}/><FInput type="time" label="Hora" value={form.pickup_end_time || ""} onChange={(e:any)=>upF("pickup_end_time",e.target.value)}/></div></div>
                </div>}
                {needsAddress && <>
                  {mode==="pickup" && !editing && hasPermission("field_tracking.manage") && <p className="text-xs text-muted-foreground">Sem período, a coleta ficará pendente de agendamento na Logística.</p>}
                  {mode==="pickup" && region && <p className="text-xs font-semibold text-muted-foreground">Região de coleta: {region==="capital"?"Capital":"Interior"}</p>}
                  <div className={previewAddress ? "grid min-w-0 items-center gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]" : "min-w-0"}>
                    <FToggle label="Usar endereço cadastrado do cliente" checked={serviceUseCustomerAddress} disabled={!serviceUseCustomerAddress && !validCustomerAddress} onChange={toggleAddress}/>
                    {previewAddress && <div className="flex min-w-0 items-center gap-3 rounded-lg border border-border bg-muted/20 px-3 py-2.5 text-xs">
                      <div className="min-w-0 flex-1">
                        <p className="mb-1 font-bold text-foreground">Endereço que será usado</p>
                        <p className="break-words text-muted-foreground">{[formatZipCode(String(previewAddress.zip_code||"")), [previewAddress.street, previewAddress.number].filter(Boolean).join(", "), previewAddress.complement, previewAddress.neighborhood, [previewAddress.city, previewAddress.state].filter(Boolean).join(" - ")].filter(Boolean).join(" · ")}</p>
                      </div>
                      {previewMapUrl && <a href={previewMapUrl} target="_blank" rel="noopener noreferrer" aria-label="Abrir endereço no mapa" title="Abrir endereço no mapa" className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><MapPin size={17}/></a>}
                    </div>}
                  </div>
                  {serviceAddressMessage && <p role="status" className="text-xs text-muted-foreground">{serviceAddressMessage}</p>}
                  {!previewAddress && <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-3">
                    <FInput label="CEP" required loading={serviceZipLoading} value={form.service_zip_code} onChange={(e:any)=>{const value=formatZipCode(String(e?.target?.value??""));setForm(current=>({...current,service_zip_code:value}));}}/>
                    <FInput label="Número" required value={form.service_number} onChange={(e:any)=>upF("service_number",e.target.value)}/>
                    <FSelect label="Estado" required value={form.service_state} loading={ibgeStatesLoading} onChange={(e:any)=>{const value=e.target.value;upF("service_state",value);upF("service_city","");void loadIbgeCities(value);}} options={[{value:"",label:"Selecionar estado..."},...ibgeStates.map(state=>({value:state.sigla,label:state.sigla+" — "+state.nome}))]}/>
                    {form.service_state && !ibgeCitiesLoading && ibgeCities.length===0
                      ? <FInput label="Cidade" required value={form.service_city} onChange={(e:any)=>upF("service_city",e.target.value)}/>
                      : <FSelect label="Cidade" required value={form.service_city} loading={ibgeCitiesLoading} disabled={!form.service_state} onChange={(e:any)=>upF("service_city",e.target.value)} options={[{value:"",label:form.service_state?"Selecionar cidade...":"Selecione o estado primeiro"},...(form.service_city&&!ibgeCities.some(city=>city.nome===form.service_city)?[{value:form.service_city,label:form.service_city}]:[]),...ibgeCities.map(city=>({value:city.nome,label:city.nome}))]}/>}
                    <FInput label="Bairro" value={form.service_neighborhood} onChange={(e:any)=>upF("service_neighborhood",e.target.value)}/>
                    <FInput label="Rua" required value={form.service_street} onChange={(e:any)=>upF("service_street",e.target.value)}/>
                    <div className="sm:col-span-3"><FInput label="Complemento" value={form.service_complement} onChange={(e:any)=>upF("service_complement",e.target.value)}/></div>
                  </div>}
                </>}
                {children}
              </div>
            </Section>
  );
}
