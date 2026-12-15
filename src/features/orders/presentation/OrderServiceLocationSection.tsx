import type { Dispatch, SetStateAction } from "react";
import { useAuth } from "@/lib/auth";
import { useCompanySettingsQuery } from "@/features/settings/presentation/useCompanySettingsQuery";
import { classifyOrderRegion, completeServiceAddress, orderNeedsServiceAddress } from "../domain/order-automatic-flow.mjs";
import { formatZipCode } from "@/lib/address";
import { FInput, FSelect } from "@/shared/ui/admin/AdminFormControls";
import { Section } from "@/shared/ui/admin/AdminLayout";
import { OrderAddressSelect } from "./OrderFormControls";
import { CrmHelp } from "@/features/customers/presentation/CrmUi";
import { AdminActiveStateButton } from "@/shared/ui/admin/AdminActiveStateButton";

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
}: {
  form: any;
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
                <div className="grid gap-3 sm:grid-cols-2">
                <FSelect label="Posse" required disabled={fixedIntake} value={form.order_type} onChange={(e: any) => {
                  const orderType = e.target.value as OrderType;
                  upF("order_type", orderType);
                  changeMode(orderType==="internal"?"store":editing?"onsite":"");
                }} options={[{ value: "internal", label: "Interna — na assistência" }, { value: "external", label: "Externa — com o cliente" }]} />
                {form.order_type === "external" && <FSelect label="Forma de atendimento" required disabled={editing} value={mode || (editing?"onsite":"")} onChange={(e:any)=>changeMode(e.target.value)} options={[{value:"",label:"Selecionar forma..."},{value:"onsite",label:"Atendimento em domicílio"},{value:"pickup",label:"Coleta do equipamento"},{value:"dropoff",label:"Cliente levará à assistência"}]}/>}
                </div>
                {!editing && mode==="pickup" && hasPermission("field_tracking.manage") && <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-2"><p className="text-xs font-semibold text-muted-foreground">Coleta a partir de (opcional)</p><div className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)] gap-2"><FInput type="date" label="Data" value={form.pickup_start_date || ""} onChange={(e:any)=>upF("pickup_start_date",e.target.value)}/><FInput type="time" label="Hora" value={form.pickup_start_time || ""} onChange={(e:any)=>upF("pickup_start_time",e.target.value)}/></div></div>
                  <div className="space-y-2"><p className="text-xs font-semibold text-muted-foreground">Até</p><div className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)] gap-2"><FInput type="date" label="Data" min={form.pickup_start_date || undefined} value={form.pickup_end_date || ""} onChange={(e:any)=>upF("pickup_end_date",e.target.value)}/><FInput type="time" label="Hora" value={form.pickup_end_time || ""} onChange={(e:any)=>upF("pickup_end_time",e.target.value)}/></div></div>
                </div>}
                {needsAddress && <>
                  {mode==="pickup" && !editing && hasPermission("field_tracking.manage") && <p className="text-xs text-muted-foreground">Sem período, a OS ficará aguardando coleta para programação pela Logística.</p>}
                  {mode==="pickup" && region && <p className="text-xs font-semibold text-muted-foreground">Região de coleta: {region==="capital"?"Capital":"Interior"}</p>}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-foreground">Usar endereço cadastrado do cliente</span>
                    <AdminActiveStateButton active={serviceUseCustomerAddress} disabled={!serviceUseCustomerAddress && !validCustomerAddress} entityLabel="uso do endereço cadastrado" onClick={()=>toggleAddress(!serviceUseCustomerAddress)}/>
                  </div>
                  {serviceAddressMessage && <p role="status" className="text-xs text-muted-foreground">{serviceAddressMessage}</p>}
                  {serviceUseCustomerAddress && serviceAddressPreview ? <div className="rounded-lg border border-border bg-muted p-3 text-xs text-[#5a6a82]">
                    <p className="mb-1 font-bold text-[#0d1b2e]">Endereço que será usado</p>
                    <p>{[serviceAddressPreview.zip_code, [serviceAddressPreview.street, serviceAddressPreview.number].filter(Boolean).join(", "), serviceAddressPreview.complement, serviceAddressPreview.neighborhood, [serviceAddressPreview.city, serviceAddressPreview.state].filter(Boolean).join(" - ")].filter(Boolean).join(" · ")}</p>
                  </div> : <div className="grid sm:grid-cols-2 gap-4">
                    <div>
                      <FInput label="CEP" required loading={serviceZipLoading} value={form.service_zip_code} onChange={(e: any) => { const value = formatZipCode(String(e?.target?.value ?? "")); setForm(current => ({ ...current, service_zip_code: value })); }} />
                      
                    </div>
                    <div>
                      <OrderAddressSelect label="Estado" value={form.service_state} loading={ibgeStatesLoading} onChange={value => { upF("service_state", value); upF("service_city", ""); void loadIbgeCities(value); }} placeholder="Selecionar estado..." options={ibgeStates.map(state => ({ value: state.sigla, label: `${state.sigla} — ${state.nome}` }))} />
                      
                    </div>
                    <div>
                      {form.service_state && !ibgeCitiesLoading && ibgeCities.length===0
                        ? <FInput label="Cidade" required value={form.service_city} onChange={(e:any)=>upF("service_city",e.target.value)} />
                        : <OrderAddressSelect label="Cidade" value={form.service_city} loading={ibgeCitiesLoading} disabled={!form.service_state} onChange={value => upF("service_city", value)} placeholder={!form.service_state ? "Selecione o estado primeiro" : "Selecionar cidade..."} options={[
                          ...(form.service_city&&!ibgeCities.some(city=>city.nome===form.service_city)?[{value:form.service_city,label:form.service_city}]:[]),
                          ...ibgeCities.map(city => ({ value: city.nome, label: city.nome })),
                        ]} />}
                      
                    </div>
                    <FInput label="Bairro" value={form.service_neighborhood} onChange={(e: any) => upF("service_neighborhood", e.target.value)} />
                    <div className="sm:col-span-2 grid sm:grid-cols-[1fr_10rem] gap-4">
                      <div><FInput label="Rua" required value={form.service_street} onChange={(e: any) => upF("service_street", e.target.value)} /></div>
                      <div><FInput label="Número" required value={form.service_number} onChange={(e: any) => upF("service_number", e.target.value)} /></div>
                    </div>
                    <div className="sm:col-span-2"><FInput label="Complemento" value={form.service_complement} onChange={(e: any) => upF("service_complement", e.target.value)} /></div>
                  </div>}
                </>}
              </div>
            </Section>
  );
}
