import { CustomerSavedAvatar } from "@/features/customers/presentation/CustomerSavedAvatar";
import { Check } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { TechnicianAvailabilityCalendar } from "./TechnicianAvailabilityCalendar";
import type { AppointmentPeriod } from "@/lib/database.types";
import type { NewAppointmentController } from "../application/useNewAppointment";
import { formatCnpj, formatCpf, formatPhone } from "@/shared/domain/formatters";
import { AdminButton, AdminDialog, BtnPrimary, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { FInput, FSelect, FTextarea } from "@/shared/ui/admin/AdminFormControls";
import { Checkbox } from "@/shared/ui/primitives/checkbox";
import { AppointmentAddressDialog } from "./AppointmentAddressDialog";

type Props = { controller: NewAppointmentController; allowedTechnicianId?: string | null };

export function NewAppointmentDialog({ controller, allowedTechnicianId }: Props) {
  const { activeOrganizationId, hasPermission } = useAuth();
  const {
    open,
    setOpen,
    fieldErrors: appointmentFieldErrors,
    setFieldErrors: setAppointmentFieldErrors,
    saving: appointmentSaving,
    form: appointmentForm,
    setForm: setAppointmentForm,
    customer: appointmentCustomer,
    setCustomer: setAppointmentCustomer,
    changingCustomer: changingAppointmentCustomer,
    setChangingCustomer: setChangingAppointmentCustomer,
    customerSearch: appointmentCustomerSearch,
    setCustomerSearch: setAppointmentCustomerSearch,
    customerSearchLoading: appointmentCustomerSearchLoading,
    customers: appointmentCustomers,
    setCustomers: setAppointmentCustomers,
    searchCustomers: searchAppointmentCustomers,
    selectCustomer: selectAppointmentCustomer,
    orders: appointmentOrders,
    setOrders: setAppointmentOrders,
    situations: appointmentSituations,
    situationsLoading: appointmentSituationsLoading,
    technicians: appointmentTechnicians,
    selectedTechnicianIds: selectedAppointmentTechnicians,
    setSelectedTechnicianIds: setSelectedAppointmentTechnicians,
    submodal: appointmentSubmodal,
    setSubmodal: setAppointmentSubmodal,
    lookupZip: lookupAppointmentZip,
    save: saveAppointment,
  } = controller;
  const onClose = () => setOpen(false);

  const appointmentCustomerName = appointmentCustomer?.customer_type === "PJ"
    ? (appointmentCustomer?.trade_name || appointmentCustomer?.legal_name || appointmentCustomer?.full_name)
    : appointmentCustomer?.full_name;
  const minimizedDescription = [
    appointmentCustomerName,
    appointmentForm.appointment_date,
    appointmentForm.period === "custom"
      ? [appointmentForm.start_time, appointmentForm.end_time].filter(Boolean).join("–")
      : appointmentForm.period === "morning" ? "Manhã"
        : appointmentForm.period === "afternoon" ? "Tarde"
          : appointmentForm.period === "evening" ? "Noite"
            : appointmentForm.period === "no_time" ? "Sem horário" : "",
  ].filter(Boolean).join(" · ") || "Agendamento em preenchimento";

  return <AdminDialog
    open={open}
    onClose={() => { if (!appointmentSaving && !appointmentSubmodal) onClose(); }}
    title="Novo agendamento"
    description="Cadastre o atendimento sem sair da Agenda."
    minimizedDescription={minimizedDescription}
    minimizable={!appointmentSaving}
    className="max-w-6xl"
    footer={<div className="flex justify-end gap-2">
      <BtnSecondary onClick={() => onClose()} disabled={appointmentSaving}>Cancelar</BtnSecondary>
      <BtnPrimary onClick={() => void saveAppointment()} disabled={appointmentSaving || appointmentSituationsLoading}>{appointmentSaving ? "Agendando..." : <><Check size={15} /> Agendar</>}</BtnPrimary>
    </div>}
  >
    <div className="space-y-4">
      {appointmentCustomer && !changingAppointmentCustomer ? (
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-start gap-3">
            <CustomerSavedAvatar organizationId={activeOrganizationId} customerId={appointmentCustomer.id} name={appointmentCustomer.trade_name||appointmentCustomer.full_name||""}/>
            <div className="min-w-[200px] flex-1 space-y-1">
              <p className="break-words font-bold text-foreground">
                {appointmentCustomer.customer_type === "PJ"
                  ? (appointmentCustomer.trade_name || appointmentCustomer.legal_name || appointmentCustomer.full_name)
                  : appointmentCustomer.full_name}
              </p>
              <p className="text-xs font-semibold text-muted-foreground">
                {appointmentCustomer.customer_type === "PJ" ? "Pessoa jurídica" : "Pessoa física"}
              </p>
              <p className="text-xs text-muted-foreground">
                {appointmentCustomer.customer_type === "PJ"
                  ? `CNPJ: ${formatCnpj(appointmentCustomer.cnpj || "")}`
                  : `CPF: ${formatCpf(appointmentCustomer.document || "")}`}
              </p>
              {(appointmentCustomer.whatsapp || appointmentCustomer.phone) && (
                <p className="text-xs text-muted-foreground">
                  {appointmentCustomer.whatsapp
                    ? `WhatsApp: ${formatPhone(appointmentCustomer.whatsapp)}`
                    : `Telefone: ${formatPhone(appointmentCustomer.phone)}`}
                </p>
              )}
              {appointmentCustomer.email && <p className="text-xs text-muted-foreground">E-mail: {appointmentCustomer.email}</p>}
            </div>
            <div className="ml-auto flex w-[132px] shrink-0 flex-col items-stretch gap-2">
              <AdminButton variant="secondary" size="sm" className="w-full justify-center"
                onClick={() => {
                  setChangingAppointmentCustomer(true);
                  setAppointmentCustomerSearch("");
                  setAppointmentCustomers([]);
                }}>
                Trocar cliente
              </AdminButton>
              <AdminButton variant="secondary" size="sm" className="w-full justify-center text-red-600 hover:text-red-700"
                onClick={() => {
                  setAppointmentCustomer(null);
                  setAppointmentOrders([]);
                  setAppointmentCustomers([]);
                  setAppointmentCustomerSearch("");
                  setAppointmentForm(current => ({
                    ...current, customer_id: "", service_order_id: "", address_source: null,
                    customer_address_id: "", zip_code: "", street: "", number: "",
                    complement: "", neighborhood: "", city: "", state: "",
                  }));
                  setChangingAppointmentCustomer(false);
                }}>
                Remover
              </AdminButton>
            </div>
          </div>
        </div>
      ) : <div className="relative"><FInput label="Cliente" required loading={appointmentCustomerSearchLoading} error={appointmentFieldErrors.customer_id} value={appointmentCustomerSearch} placeholder="Buscar por nome, CPF, CNPJ ou telefone" onChange={event => { setAppointmentFieldErrors(current => ({ ...current, customer_id: undefined })); void searchAppointmentCustomers(event.target.value); }} />{appointmentCustomer && <button type="button" onClick={() => { setChangingAppointmentCustomer(false); setAppointmentCustomerSearch(""); setAppointmentCustomers([]); }} className="mt-1 text-xs font-bold text-[#5a6a82] hover:text-primary">Cancelar troca</button>}{!appointmentCustomerSearchLoading && appointmentCustomerSearch.trim().length >= 2 && appointmentCustomers.length === 0 && <p className="mt-1 text-xs text-[#5a6a82]">Nenhum cliente encontrado.</p>}{!appointmentCustomerSearchLoading && appointmentCustomers.length > 0 && <div className="absolute left-0 right-0 top-[4.5rem] z-10 overflow-hidden rounded-lg border border-[#0d1b2e]/10 bg-white shadow-lg">{appointmentCustomers.map(customer => <button type="button" key={customer.id} onClick={() => void selectAppointmentCustomer(customer)} className="block w-full border-b border-[#0d1b2e]/5 px-3 py-2 text-left hover:bg-primary-soft"><p className="text-sm font-bold text-[#0d1b2e]">{customer.full_name || customer.trade_name}</p><p className="text-xs text-[#5a6a82]">{customer.customer_type === "PJ" ? formatCnpj(customer.cnpj || "") : formatCpf(customer.document || "")} · {formatPhone(customer.phone || customer.whatsapp)}</p></button>)}</div>}</div>}
          <FSelect label="OS relacionada (opcional)" disabled={!appointmentCustomer} value={appointmentForm.service_order_id} onChange={event => setAppointmentForm(current => ({ ...current, service_order_id: event.target.value }))} options={[{ value: "", label: appointmentCustomer ? "Nenhuma OS relacionada" : "Selecione um cliente primeiro" }, ...appointmentOrders.map(order => ({ value: order.id, label: `OS ${order.os_number || order.id.slice(0, 8)} — ${(order.service as any)?.title || (order.general_service as any)?.name || order.model || "Atendimento"}` }))]} />
          <div className="grid gap-3 sm:grid-cols-2"><FInput label="Data" required type="date" error={appointmentFieldErrors.appointment_date} value={appointmentForm.appointment_date} onChange={event => { setAppointmentFieldErrors(current => ({ ...current, appointment_date: undefined })); setAppointmentForm(current => ({ ...current, appointment_date: event.target.value })); }} /><FSelect label="Horário/Período" value={appointmentForm.period} onChange={event => { setAppointmentFieldErrors(current => ({ ...current, start_time: undefined, end_time: undefined })); setAppointmentForm(current => ({ ...current, period: event.target.value as AppointmentPeriod })); }} options={[{ value: "no_time", label: "Sem horário" }, { value: "morning", label: "Manhã" }, { value: "afternoon", label: "Tarde" }, { value: "evening", label: "Noite" }, { value: "custom", label: "Horário personalizado" }]} />{appointmentForm.period === "custom" && <><FInput label="Hora inicial" required type="time" error={appointmentFieldErrors.start_time} value={appointmentForm.start_time} onChange={event => { setAppointmentFieldErrors(current => ({ ...current, start_time: undefined, end_time: undefined })); setAppointmentForm(current => ({ ...current, start_time: event.target.value })); }} /><FInput label="Hora final" required type="time" error={appointmentFieldErrors.end_time} value={appointmentForm.end_time} onChange={event => { setAppointmentFieldErrors(current => ({ ...current, end_time: undefined })); setAppointmentForm(current => ({ ...current, end_time: event.target.value })); }} /></>}</div>
          <div className="flex flex-wrap items-center gap-2"><button type="button" disabled={!appointmentCustomer} onClick={() => setAppointmentSubmodal("address")} className="rounded-lg border border-primary/30 px-3 py-2 text-xs font-bold text-primary disabled:opacity-50">{appointmentForm.address_source ? "Editar endereço" : "Adicionar endereço"}</button>{appointmentForm.address_source && <span className="text-xs text-[#5a6a82]">{[appointmentForm.street, appointmentForm.number, appointmentForm.city, appointmentForm.state].filter(Boolean).join(", ")}</span>}</div>
          {activeOrganizationId && <TechnicianAvailabilityCalendar
            organizationId={activeOrganizationId}
            technicians={hasPermission("agenda.view_others") ? appointmentTechnicians : appointmentTechnicians.filter(item => item.id === allowedTechnicianId)}
            date={appointmentForm.appointment_date}
            selectedStart={appointmentForm.period === "custom" ? appointmentForm.start_time : ""}
            selectedEnd={appointmentForm.period === "custom" ? appointmentForm.end_time : ""}
            selectedTechnicianId={selectedAppointmentTechnicians[0] || ""}
            onChooseStart={(date, time, employeeId) => {
              setSelectedAppointmentTechnicians([employeeId]);
              setAppointmentFieldErrors(current => ({ ...current, appointment_date: undefined, start_time: undefined, end_time: undefined }));
              setAppointmentForm(current => ({ ...current, appointment_date: date, period: "custom", start_time: time, end_time: "" }));
            }}
            onChooseEnd={(date, time) => {
              setAppointmentFieldErrors(current => ({ ...current, end_time: undefined }));
              setAppointmentForm(current => ({ ...current, appointment_date: date, end_time: time }));
            }}
          />}
          <div className="grid gap-3 sm:grid-cols-2"><FInput label="Setor/Local" placeholder="Ex.: Sala 5" value={appointmentForm.sector_location} onChange={event => setAppointmentForm(current => ({ ...current, sector_location: event.target.value }))} /><FSelect label="Situação" required disabled={appointmentSituationsLoading} error={appointmentFieldErrors.situation_id} value={appointmentForm.situation_id} onChange={event => { setAppointmentFieldErrors(current => ({ ...current, situation_id: undefined })); setAppointmentForm(current => ({ ...current, situation_id: event.target.value })); }} options={appointmentSituations.map(situation => ({ value: situation.id, label: situation.name }))} /></div>
          <FTextarea label="Descrição" placeholder="O que será feito neste atendimento..." value={appointmentForm.description} onChange={event => setAppointmentForm(current => ({ ...current, description: event.target.value }))} rows={4} /><label className="flex items-center gap-2 text-sm font-semibold text-[#0d1b2e]"><Checkbox checked={appointmentForm.is_return} onCheckedChange={checked => setAppointmentForm(current => ({ ...current, is_return: checked === true }))} /> É retorno</label>
    </div>
    {appointmentSubmodal === "address" && <AppointmentAddressDialog
          form={appointmentForm}
          customer={appointmentCustomer}
          setForm={setAppointmentForm}
          onClose={() => setAppointmentSubmodal(null)}
          onZipBlur={() => void lookupAppointmentZip()}
        />}

  </AdminDialog>;
}
