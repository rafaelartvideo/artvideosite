import { WhatsAppValidatedMark } from "@/features/customers/presentation/WhatsAppValidatedMark";
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { VerifiedWhatsAppPhoneInput } from "@/features/whatsapp-channels/presentation/WhatsAppNumberVerification";
import { Link2, LoaderCircle, MapPin, Pencil, Plus, RefreshCcw, Search } from "lucide-react";
import { AddressFields } from "@/shared/ui/address/AddressFields";
import { formatZipCode, getAddressMapUrl, type Address } from "@/lib/address";
import { BtnPrimary, BtnSecondary, Section } from "@/shared/ui/admin/AdminLayout";
import {
  cn,
  formatCnpj,
  formatCpf,
  formatFoundationDate,
  formatPhone,
  todayDateOnly,
} from "@/shared/domain/formatters";
import { CustomerTypeToggle, FGenderRadio, FInput, FPhoneInput, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { type CustomerFieldErrors, type CustomerForm } from "@/features/customers/domain/customer-form";
import { RadioGroup, RadioGroupItem } from "@/shared/ui/primitives/radio-group";
import { InfoRow } from "./OrderDetailsContent";
import { CustomerWhatsAppReadField } from "@/features/customers/presentation/CustomerWhatsAppReadField";

function formatAddress(address: Address) {
  const street = [address.street, address.number].filter(Boolean).join(", ");
  const complement = address.complement ? `, ${address.complement}` : "";
  const neighborhood = address.neighborhood ? ` - ${address.neighborhood}` : "";
  const cityState = [address.city, address.state].filter(Boolean).join(" - ");
  const locality = cityState ? `${street || complement || neighborhood ? ", " : ""}${cityState}` : "";
  const zip = address.zip_code ? `${street || complement || neighborhood || locality ? ", " : ""}CEP ${formatZipCode(address.zip_code)}` : "";
  return `${street}${complement}${neighborhood}${locality}${zip}`.trim() || "Endereço sem dados informados";
}

export function OrderCustomerSection({
  hideAddress = false,
  orderId=null,
  selectedCustomer,
  editingCustomer,
  customerDraft,
  customerAddressDraft,
  customerFieldErrors,
  clearCustomerFieldError,
  saving,
  editingOrder,
  addressExpanded,
  customerSearch,
  customerResults,
  customerSearchLoading,
  customerSearchError,
  selectingCustomer,
  customerSelectionError,
  cancelSearchSelection,
  retryCustomerSearch,
  hasPermission,
  serviceCustomerAddresses,
  selectedServiceAddress,
  setCustomerDraft,
  setCustomerAddressDraft,
  setEditingCustomer,
  setAddressExpanded,
  saveCustomer,
  searchCustomers,
  selectCustomer,
  selectServiceAddress,
  onClearCustomer,
  onCreateCustomer,
}: {
  hideAddress?: boolean;
  orderId?: string | null;
  selectedCustomer: any;
  editingCustomer: boolean;
  customerDraft: CustomerForm;
  customerAddressDraft: Address;
  customerFieldErrors: CustomerFieldErrors;
  clearCustomerFieldError: (field: keyof CustomerForm) => void;
  saving: boolean;
  editingOrder: boolean;
  addressExpanded: boolean;
  customerSearch: string;
  customerResults: any[];
  customerSearchLoading: boolean;
  customerSearchError: boolean;
  selectingCustomer: boolean;
  customerSelectionError: boolean;
  cancelSearchSelection: () => void;
  retryCustomerSearch: () => void;
  hasPermission: (permission: string) => boolean;
  serviceCustomerAddresses: Address[];
  selectedServiceAddress: Address | null;
  setCustomerDraft: Dispatch<SetStateAction<CustomerForm>>;
  setCustomerAddressDraft: Dispatch<SetStateAction<Address>>;
  setEditingCustomer: Dispatch<SetStateAction<boolean>>;
  setAddressExpanded: Dispatch<SetStateAction<boolean>>;
  saveCustomer: () => Promise<boolean>;
  searchCustomers: (query: string) => void;
  selectCustomer: (customer: any) => void;
  selectServiceAddress: (address: Address) => void;
  onClearCustomer: () => void;
  onCreateCustomer: () => void;
}) {
  useEffect(() => () => cancelSearchSelection(), [cancelSearchSelection]);
  const editingOS = editingOrder;
  const [sharedAddressOpen, setSharedAddressOpen] = useState(false);
  const selectedAddress = selectedServiceAddress
    || (selectedCustomer?.addresses || []).find((item: Address) => item.is_default)
    || selectedCustomer?.addresses?.[0]
    || customerAddressDraft;
  const mapUrl = hideAddress ? null : getAddressMapUrl(selectedAddress);
  const setQuickCustomer = (open: boolean) => { if (open) { cancelSearchSelection(); onCreateCustomer(); } };
  const compactActionClass = "h-11 w-11 shrink-0 justify-center !p-0 sm:h-auto sm:w-auto sm:!px-4 sm:!py-2.5";
  const compactHeaderLinkClass = "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-[#0057e7]/25 bg-white p-0 text-xs font-bold text-[#0057e7] hover:bg-[#0057e7]/5 sm:h-auto sm:w-auto sm:gap-1.5 sm:px-3 sm:py-2";
  const mobileHiddenLabel = "hidden sm:inline";
  const actionIconClass = "h-5 w-5 shrink-0";

  const saveAddressLink = async () => {
    const saved = await saveCustomer();
    if (saved) setSharedAddressOpen(false);
  };

  return (
    <Section
      title="Cliente"
      actions={selectedCustomer && !editingCustomer ? <>
        {mapUrl && <a href={mapUrl} target="_blank" rel="noreferrer" aria-label="Abrir mapa" title="Abrir mapa" className={compactHeaderLinkClass}><MapPin className={actionIconClass} /><span className={mobileHiddenLabel}>Abrir mapa</span></a>}
        {!hideAddress && hasPermission("customers.edit") && <BtnSecondary onClick={() => setSharedAddressOpen(value => !value)} disabled={saving} aria-label={selectedAddress?.shared_map_url ? "Alterar vínculo" : "Vincular endereço"} title={selectedAddress?.shared_map_url ? "Alterar vínculo" : "Vincular endereço"} className={compactActionClass}><Link2 className={actionIconClass} /><span className={mobileHiddenLabel}>{selectedAddress?.shared_map_url ? "Alterar vínculo" : "Vincular endereço"}</span></BtnSecondary>}
      </> : undefined}
    >
      {selectedCustomer ? (
        <div className="space-y-4">
          {editingCustomer ? (
            <div className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-3">
                <CustomerTypeToggle value={customerDraft.customerType} disabled onChange={customerType => setCustomerDraft({ ...customerDraft, customerType })} />
                {customerDraft.customerType === "PF" ? <>
                  <FInput label="Nome completo" required disabled={saving} error={customerFieldErrors.full_name} value={customerDraft.full_name} onChange={(e: any) => { clearCustomerFieldError("full_name"); setCustomerDraft({ ...customerDraft, full_name: e.target.value }); }} />
                  <FInput label="CPF" error={customerFieldErrors.document} value={formatCpf(customerDraft.document || "")} disabled />
                  <FInput label="Data de nascimento" type="date" required disabled={saving} error={customerFieldErrors.birth_date} value={customerDraft.birth_date} max={todayDateOnly()} onChange={(e: any) => { clearCustomerFieldError("birth_date"); setCustomerDraft({ ...customerDraft, birth_date: e.target.value }); }} />
                </> : <>
                  <FInput label="Nome fantasia" required disabled={saving} error={customerFieldErrors.trade_name} value={customerDraft.trade_name} onChange={(e: any) => { clearCustomerFieldError("trade_name"); setCustomerDraft({ ...customerDraft, trade_name: e.target.value }); }} />
                  <FInput label="CNPJ" required error={customerFieldErrors.cnpj} value={formatCnpj(customerDraft.cnpj || "")} disabled />
                  <FInput label="Razão social" disabled={saving} value={customerDraft.legal_name} onChange={(e: any) => setCustomerDraft({ ...customerDraft, legal_name: e.target.value })} />
                  <FInput label="Inscrição estadual" disabled={saving} value={customerDraft.state_registration} hint="Deixe em branco se não for contribuinte · ISENTO se isento" onChange={(e: any) => setCustomerDraft({ ...customerDraft, state_registration: e.target.value })} />
                  <FInput label="Fundação" disabled={saving} error={customerFieldErrors.foundation_date} value={customerDraft.foundation_date} placeholder="dd/mm/aaaa" maxLength={10} onChange={(e: any) => { clearCustomerFieldError("foundation_date"); setCustomerDraft({ ...customerDraft, foundation_date: formatFoundationDate(e.target.value) }); }} />
                </>}
                {customerDraft.customerType === "PF" && <FGenderRadio value={customerDraft.gender} onChange={gender => setCustomerDraft(current => ({ ...current, gender }))} disabled={saving}/>}
                  <VerifiedWhatsAppPhoneInput verificationMode="edit" label="WhatsApp" mobile customerValidation={{ customerRef: selectedCustomer?.id, orderId }} copyFromPhone={customerDraft.phone} onCopyPhone={phone => { clearCustomerFieldError("whatsapp"); setCustomerDraft(current => ({...current, whatsapp: phone})); }} disabled={saving} error={customerFieldErrors.whatsapp} value={customerDraft.whatsapp} onChange={(e: any) => { clearCustomerFieldError("whatsapp"); setCustomerDraft({ ...customerDraft, whatsapp: e.target.value }); }} />
                <FPhoneInput label="Telefone" disabled={saving} copyFromWhatsapp={customerDraft.whatsapp} onCopyWhatsapp={phone => { clearCustomerFieldError("phone"); setCustomerDraft(current => ({ ...current, phone })); }} error={customerFieldErrors.phone} value={customerDraft.phone} onChange={(e: any) => { clearCustomerFieldError("phone"); clearCustomerFieldError("whatsapp"); setCustomerDraft({ ...customerDraft, phone: e.target.value }); }} />
                <div className="sm:col-span-2"><FInput label="E-mail" type="email" disabled={saving} error={customerFieldErrors.email} value={customerDraft.email} onChange={(e: any) => { clearCustomerFieldError("email"); setCustomerDraft({ ...customerDraft, email: e.target.value }); }} /></div>
              </div>
              {!hideAddress && <Section title="Endereço do cliente">
                <AddressFields value={customerAddressDraft} onChange={setCustomerAddressDraft} inputClassName={INPUT} showMapLink disabled={saving} lookupInitialZip={false} />
              </Section>}
              {hasPermission("customers.edit") && <BtnPrimary onClick={saveCustomer} loading={saving} loadingText="Salvando...">Salvar dados</BtnPrimary>}
            </div>
          ) : (
            <>
              {sharedAddressOpen && (
                <div className="rounded-xl border border-[#0057e7]/15 bg-[#f8fbff] p-4">
                  <label htmlFor="order-customer-location-link" className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Link compartilhado do endereço</label>
                  <div className="flex min-w-0 items-center gap-2">
                    <input id="order-customer-location-link" type="url" placeholder="Cole o link enviado pelo cliente"
                      value={customerAddressDraft.shared_map_url || ""} disabled={saving}
                      onChange={(e: any) => setCustomerAddressDraft({ ...customerAddressDraft, shared_map_url: e.target.value })}
                      className={INPUT + " h-9 min-w-0 flex-1"} />
                    <BtnSecondary className="shrink-0" onClick={() => setSharedAddressOpen(false)} disabled={saving}>Cancelar</BtnSecondary>
                    <BtnPrimary className="shrink-0" onClick={saveAddressLink} loading={saving} loadingText="Salvando...">Salvar</BtnPrimary>
                  </div>
                  <p className="mt-1.5 text-[10px] text-muted-foreground">Ao salvar, este link substituirá o vínculo anterior.</p>
                </div>
              )}
              <div className="grid sm:grid-cols-3 gap-3">
                <InfoRow label="Nome" value={selectedCustomer.full_name} />
                <InfoRow label="Telefone" value={formatPhone(selectedCustomer.phone)} />
                <CustomerWhatsAppReadField className="sm:col-span-2" key={selectedCustomer.id} customerRef={selectedCustomer.id} orderId={orderId} whatsapp={selectedCustomer.whatsapp} fallback={<InfoRow label="WhatsApp" value={formatPhone(selectedCustomer.whatsapp) || "—"} />} />
                <InfoRow label="E-mail" value={selectedCustomer.email} />
                <InfoRow label="Documento" value={selectedCustomer.customer_type === "PJ" ? formatCnpj(String(selectedCustomer.cnpj || selectedCustomer.document || "")) : String(selectedCustomer.document || selectedCustomer.cnpj || "").replace(/\D/g, "").length === 14 ? formatCnpj(String(selectedCustomer.document || selectedCustomer.cnpj || "")) : formatCpf(String(selectedCustomer.document || ""))} />
              </div>

              {!hideAddress && serviceCustomerAddresses.length > 1 && <div className="border-t border-[#0d1b2e]/8 pt-4">
                <p className="mb-2 text-[10px] font-black uppercase tracking-wider text-[#5a6a82]">Endereço da OS</p>
                <RadioGroup value={selectedServiceAddress?.id || ""} onValueChange={addressId => {
                  const address = serviceCustomerAddresses.find(item => item.id === addressId);
                  if (address) selectServiceAddress(address);
                }} className="divide-y divide-[#0d1b2e]/8 border-y border-[#0d1b2e]/8">
                  {serviceCustomerAddresses.map((address, index) => <label key={address.id || `customer-address-${index}`} className="flex cursor-pointer items-start gap-3 py-3">
                    <RadioGroupItem value={address.id || `customer-address-${index}`} className="mt-0.5 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2 text-sm font-bold text-[#0d1b2e]">
                        {formatAddress(address)}
                        {address.is_default && <span className="text-[9px] font-black uppercase tracking-wide text-[#0057e7]">Principal</span>}
                      </span>
                    </span>
                  </label>)}
                </RadioGroup>
              </div>}

              {!hideAddress && <button type="button" disabled={saving} onClick={() => setAddressExpanded(value => !value)} className="text-xs font-bold text-[#0057e7] hover:underline disabled:opacity-50">{addressExpanded ? "Ocultar endereço ▲" : "Mostrar endereço ▼"}</button>}
              {!hideAddress && addressExpanded && <div className="border-t border-[#0d1b2e]/8 pt-4"><p className="text-[10px] font-bold text-[#5a6a82] uppercase mb-2">Endereço selecionado</p><div className="grid sm:grid-cols-3 gap-3">{(() => { const address = selectedAddress; const labels: Record<string, string> = { zip_code: "CEP", street: "Rua", number: "Número", complement: "Complemento", neighborhood: "Bairro", city: "Cidade", state: "Estado" }; return (["zip_code", "street", "number", "complement", "neighborhood", "city", "state"] as const).map(key => address?.[key] ? <InfoRow key={key} label={labels[key]} value={address[key]} /> : null); })()}</div></div>}
              <div className="flex min-w-0 flex-wrap gap-2">{!editingOS && <BtnSecondary onClick={onClearCustomer} disabled={saving} aria-label="Trocar cliente" title="Trocar cliente" className={compactActionClass}><RefreshCcw size={20} className={actionIconClass} /><span className={mobileHiddenLabel}>Trocar cliente</span></BtnSecondary>}{hasPermission("customers.edit") && <BtnSecondary onClick={() => setEditingCustomer(true)} disabled={saving} aria-label="Editar dados" title="Editar dados" className={compactActionClass}><Pencil size={20} className={actionIconClass} /><span className={mobileHiddenLabel}>Editar</span></BtnSecondary>}</div>
            </>
          )}
          {editingCustomer && <button type="button" disabled={saving} onClick={() => setEditingCustomer(false)} className="text-xs text-[#5a6a82] hover:underline disabled:opacity-50">Cancelar edição</button>}
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex min-w-0 items-end gap-2">
            <div className="relative min-w-0 flex-1">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5a6a82]" />
              <input disabled={saving} value={customerSearch} onChange={e => searchCustomers(e.target.value)} aria-label="Buscar cliente" aria-busy={customerSearchLoading || selectingCustomer} placeholder="Buscar cliente por nome, CPF ou WhatsApp..." className={cn(INPUT, "min-w-0 pl-9 pr-10")} />
              {(customerSearchLoading || selectingCustomer) && <span role="status" aria-label="Buscando clientes..." className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-primary"><LoaderCircle size={16} className="animate-spin" /></span>}
            </div>
            {hasPermission("customers.create") && <BtnPrimary onClick={() => setQuickCustomer(true)} disabled={saving} aria-label="Criar cliente" title="Criar cliente" className={compactActionClass}><Plus size={20} className={actionIconClass} /><span className={mobileHiddenLabel}>Criar cliente</span></BtnPrimary>}
          </div>
          {customerSearch.trim().length >= 2 && !customerSearchLoading && !selectingCustomer && (customerSearchError || customerSelectionError || customerResults.length === 0) && <div aria-live="polite" className="text-xs text-muted-foreground">
            {customerSelectionError ? "Não foi possível carregar o cliente. Selecione-o novamente." : customerSearchError ? <>
              Não foi possível buscar clientes. <button type="button" disabled={saving} onClick={retryCustomerSearch} className="font-semibold text-primary hover:underline">Tentar novamente</button>
            </> : customerResults.length === 0 ? "Nenhum cliente encontrado." : null}
          </div>}
          {customerSearch.trim().length >= 2 && customerResults.length > 0 && (
            <div className="border border-[#0d1b2e]/10 rounded-lg overflow-hidden">
              {customerResults.map(c => (
                <button type="button" disabled={saving || selectingCustomer} key={c.id} onClick={() => selectCustomer(c)} className="w-full border-b border-[#0d1b2e]/5 px-3 py-2 text-left transition-colors last:border-b-0 hover:bg-muted disabled:opacity-50">
                  <p className="font-semibold text-sm text-[#0d1b2e]">{c.full_name || c.trade_name || c.legal_name}</p>
                  <p className="text-xs text-[#5a6a82]">{c.customer_type === "PJ" ? formatCnpj(c.cnpj || "") : formatCpf(c.document || "")} {c.whatsapp && `· ${formatPhone(c.whatsapp)}`}<WhatsAppValidatedMark customerRef={c.id} whatsapp={c.whatsapp} /></p>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </Section>
  );
}

