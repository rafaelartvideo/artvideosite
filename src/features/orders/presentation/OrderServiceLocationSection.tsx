import type { Dispatch, SetStateAction } from "react";
import { useAuth } from "@/lib/auth";
import { useCompanySettingsQuery } from "@/features/settings/presentation/useCompanySettingsQuery";
import { classifyOrderRegion } from "../domain/order-automatic-flow.mjs";
import { formatZipCode } from "@/lib/address";
import { FInput, FSelect } from "@/shared/ui/admin/AdminFormControls";
import { Section } from "@/shared/ui/admin/AdminLayout";
import { OrderAddressSelect } from "./OrderFormControls";
import { Checkbox } from "@/shared/ui/primitives/checkbox";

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
  const changeMode = (value:string) => {
    const needsReceipt = value==="pickup" || value==="dropoff";
    setForm(current=>({...current, order_intake_mode:value, pickup_window_start:"",pickup_window_end:"",equipment_provisional_fields: needsReceipt ? [...new Set([...(current.equipment_provisional_fields||[]),"receipt"])] : (current.equipment_provisional_fields||[]).filter((field:string)=>field!=="receipt")}));
  };
  return (
<Section title="Posse do equipamento">
              <div className="space-y-4">
                <FSelect label="Posse" required disabled={fixedIntake} value={form.order_type} onChange={(e: any) => {
                  const orderType = e.target.value as OrderType;
                  upF("order_type", orderType);
                  changeMode(orderType==="internal"?"store":"onsite");
                  setServiceAddressMessage("");
                  if (orderType === "internal") { setServiceUseCustomerAddress(false); setServiceCustomerAddressOverride(false); clearServiceAddress(); }
                  else if (selectedServiceAddress) { setServiceUseCustomerAddress(true); setServiceCustomerAddressOverride(true); copyCustomerAddressToForm(selectedServiceAddress); }
                  else { setServiceUseCustomerAddress(false); setServiceAddressMessage("Este cliente não possui endereço cadastrado. Preencha o local do atendimento."); clearServiceAddress(); }
                }} options={[{ value: "internal", label: "Interna — na assistência" }, { value: "external", label: "Externa — com o cliente" }]} />
                {form.order_type === "external" && <>
                  <FSelect label="Forma de atendimento" disabled={fixedIntake} value={mode || "onsite"} onChange={(e:any)=>changeMode(e.target.value)} options={[{value:"onsite",label:"Atendimento em domicílio"},{value:"pickup",label:"Coleta do equipamento"},{value:"dropoff",label:"Cliente levará à assistência"}]}/>
                  {!editing && mode==="pickup" && hasPermission("field_tracking.manage") && <div className="grid gap-3 sm:grid-cols-2"><FInput type="datetime-local" label="Coleta a partir de (opcional)" value={form.pickup_window_start || ""} onChange={(e:any)=>upF("pickup_window_start",e.target.value)}/><FInput type="datetime-local" label="Até" value={form.pickup_window_end || ""} onChange={(e:any)=>upF("pickup_window_end",e.target.value)}/></div>}
                  {mode==="pickup" && !editing && hasPermission("field_tracking.manage") && <p className="text-xs text-muted-foreground">Sem período, a OS ficará aguardando coleta para programação pela Logística.</p>}
                  {mode==="pickup" && region && <p className="text-xs font-semibold text-muted-foreground">Região de coleta: {region==="capital"?"Capital":"Interior"}</p>}
                  <label className="flex items-center gap-2 text-sm font-semibold text-[#0d1b2e]">
                    <Checkbox checked={serviceUseCustomerAddress} onCheckedChange={checked => {
                      if (checked === true && selectedServiceAddress) { setServiceUseCustomerAddress(true); setServiceCustomerAddressOverride(true); setServiceAddressMessage(""); copyCustomerAddressToForm(selectedServiceAddress); }
                      else if (checked === true) { setServiceUseCustomerAddress(false); setServiceAddressMessage("Este cliente não possui endereço cadastrado. Preencha o local do atendimento."); }
                      else { setServiceUseCustomerAddress(false); setServiceCustomerAddressOverride(false); setServiceAddressMessage(""); clearServiceAddress(); }
                    }} />
                    Usar endereço cadastrado do cliente
                  </label>
                  {serviceAddressMessage && <p className="text-xs text-[#5a6a82]">{serviceAddressMessage}</p>}
                  {serviceUseCustomerAddress && serviceAddressPreview ? <div className="rounded-lg border border-border bg-muted p-3 text-xs text-[#5a6a82]">
                    <p className="mb-1 font-bold text-[#0d1b2e]">Endereço que será usado</p>
                    <p>{[serviceAddressPreview.zip_code, [serviceAddressPreview.street, serviceAddressPreview.number].filter(Boolean).join(", "), serviceAddressPreview.complement, serviceAddressPreview.neighborhood, [serviceAddressPreview.city, serviceAddressPreview.state].filter(Boolean).join(" - ")].filter(Boolean).join(" · ")}</p>
                  </div> : <div className="grid sm:grid-cols-2 gap-4">
                    <div>
                      <FInput label="CEP" required loading={serviceZipLoading} value={form.service_zip_code} onChange={(e: any) => { const value = formatZipCode(String(e?.target?.value ?? "")); setForm(current => ({ ...current, service_zip_code: value })); }} />
                      {serviceAddressMessage && <p className="mt-1 text-xs text-red-600">{serviceAddressMessage}</p>}
                      {!form.service_zip_code.trim() && <p className="mt-1 text-xs text-red-600">Informe o CEP.</p>}
                    </div>
                    <div>
                      <OrderAddressSelect label="Estado" value={form.service_state} loading={ibgeStatesLoading} onChange={value => { upF("service_state", value); upF("service_city", ""); void loadIbgeCities(value); }} placeholder="Selecionar estado..." options={ibgeStates.map(state => ({ value: state.sigla, label: `${state.sigla} — ${state.nome}` }))} />
                      {!form.service_state.trim() && <p className="mt-1 text-xs text-red-600">Informe o estado.</p>}
                    </div>
                    <div>
                      {form.service_state && !ibgeCitiesLoading && ibgeCities.length===0
                        ? <FInput label="Cidade" required value={form.service_city} onChange={(e:any)=>upF("service_city",e.target.value)} />
                        : <OrderAddressSelect label="Cidade" value={form.service_city} loading={ibgeCitiesLoading} disabled={!form.service_state} onChange={value => upF("service_city", value)} placeholder={!form.service_state ? "Selecione o estado primeiro" : "Selecionar cidade..."} options={[
                          ...(form.service_city&&!ibgeCities.some(city=>city.nome===form.service_city)?[{value:form.service_city,label:form.service_city}]:[]),
                          ...ibgeCities.map(city => ({ value: city.nome, label: city.nome })),
                        ]} />}
                      {!form.service_city.trim() && <p className="mt-1 text-xs text-red-600">Informe a cidade.</p>}
                    </div>
                    <FInput label="Bairro" value={form.service_neighborhood} onChange={(e: any) => upF("service_neighborhood", e.target.value)} />
                    <div className="sm:col-span-2 grid sm:grid-cols-[1fr_10rem] gap-4">
                      <div><FInput label="Rua" required value={form.service_street} onChange={(e: any) => upF("service_street", e.target.value)} />{!form.service_street.trim() && <p className="mt-1 text-xs text-red-600">Informe a rua.</p>}</div>
                      <div><FInput label="Número" required value={form.service_number} onChange={(e: any) => upF("service_number", e.target.value)} />{!form.service_number.trim() && <p className="mt-1 text-xs text-red-600">Informe o número.</p>}</div>
                    </div>
                    <div className="sm:col-span-2"><FInput label="Complemento" value={form.service_complement} onChange={(e: any) => upF("service_complement", e.target.value)} /></div>
                  </div>}
                </>}
              </div>
            </Section>
  );
}
