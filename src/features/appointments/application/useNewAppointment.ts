import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/infrastructure/query/query-keys";
import { fetchAddressByZipCode, formatZipCode, type Address } from "@/lib/address";
import type { AppointmentSituation } from "@/lib/database.types";
import { isValidIsoDate } from "@/shared/domain/formatters";
import { supabaseErrorMessage } from "@/shared/infrastructure/media.repository";
import {
  createAppointment,
  listCustomerServiceOrders,
  searchAppointmentCustomers,
} from "../infrastructure/appointments.repository";
import { dayKey, type AppointmentWithRelations } from "./agenda-calendar";
import { createAppointmentForm } from "./appointment-form";
import { assertEmployeeScheduleAvailable } from "../infrastructure/employee-agenda.repository";

type Technician = { id: string; full_name: string };
type ToastType = "success" | "error";
type AppointmentSubmodal = "address" | null;
type AppointmentFieldErrors = Partial<Record<"customer_id" | "appointment_date" | "start_time" | "end_time" | "situation_id", string>>;

type Options = {
  organizationId: string;
  userId: string | null;
  cursor: Date;
  situations: AppointmentSituation[];
  situationsLoading: boolean;
  technicians: Technician[];
  onCreated: (appointment: AppointmentWithRelations) => void;
  onToast: (message: string, type: ToastType) => void;
};

export function useNewAppointment({
  organizationId,
  userId,
  cursor,
  situations,
  situationsLoading,
  technicians,
  onCreated,
  onToast,
}: Options) {
  const queryClient = useQueryClient();
  const selectionSequence=useRef(0);
  const currentOrganization=useRef(organizationId);
  currentOrganization.current=organizationId;
  const [open, setOpen] = useState(false);
  const [submodal, setSubmodal] = useState<AppointmentSubmodal>(null);
  const [saving, setSaving] = useState(false);
  const [customerSearch, setCustomerSearch] = useState("");
  const [customers, setCustomers] = useState<any[]>([]);
  const [customer, setCustomer] = useState<any>(null);
  const [changingCustomer, setChangingCustomer] = useState(false);
  const [customerSearchLoading, setCustomerSearchLoading] = useState(false);
  const [orders, setOrders] = useState<any[]>([]);
  const [form, setForm] = useState(createAppointmentForm);
  const [fieldErrors, setFieldErrors] = useState<AppointmentFieldErrors>({});
  const [selectedTechnicianIds, setSelectedTechnicianIds] = useState<string[]>([]);

  useEffect(() => {
    if (!open || form.situation_id || situations.length === 0) return;
    const defaultSituation = situations.find(item => String(item.name).trim().toLowerCase() === "agendado") ?? situations[0];
    setForm(current => ({ ...current, situation_id: defaultSituation?.id ?? "" }));
  }, [open, situations, form.situation_id]);

  const openDialog = (date?: string, startTime?: string, technicianId?: string) => {
    selectionSequence.current++;
    const defaultSituation = situations.find(item => String(item.name).trim().toLowerCase() === "agendado") ?? situations[0];
    const next = createAppointmentForm(date || dayKey(cursor), defaultSituation?.id ?? "");
    if (startTime) {
      next.period = "custom";
      next.start_time = startTime;
      const [h, m] = startTime.split(":").map(Number);
      const endMinutes = h * 60 + m + 30;
      next.end_time = `${String(Math.floor(endMinutes / 60)).padStart(2, "0")}:${String(endMinutes % 60).padStart(2, "0")}`;
    }
    setForm(next);
    setFieldErrors({});
    setCustomer(null);
    setOrders([]);
    setSelectedTechnicianIds(technicianId ? [technicianId] : []);
    setCustomers([]);
    setCustomerSearch("");
    setChangingCustomer(false);
    setOpen(true);
  };

  const searchCustomers = async (value: string) => {
    setCustomerSearch(value);
    if (value.trim().length < 2) {
      setCustomers([]);
      return;
    }
    setCustomerSearchLoading(true);
    try {
      setCustomers(await searchAppointmentCustomers(organizationId, value.trim()));
    } catch (error) {
      console.error("[ADMIN] appointment customer search error:", error);
      setCustomers([]);
      onToast(`Erro ao buscar clientes: ${supabaseErrorMessage(error)}`, "error");
    } finally {
      setCustomerSearchLoading(false);
    }
  };

  const selectCustomer = async (selectedCustomer: any) => {
    const address = (selectedCustomer.addresses || []).find((item: Address) => item.is_default) || selectedCustomer.addresses?.[0];
    setCustomer(selectedCustomer);
    setFieldErrors(current => ({ ...current, customer_id: undefined }));
    setChangingCustomer(false);
    setCustomers([]);
    setCustomerSearch("");
    const request=++selectionSequence.current;
    setOrders([]);
    setForm(current => ({
      ...current,
      customer_id: selectedCustomer.id,
      service_order_id: "",
      address_source: address ? "customer" : "custom",
      customer_address_id: address?.id || "",
      zip_code: address?.zip_code || "",
      street: address?.street || "",
      number: address?.number || "",
      complement: address?.complement || "",
      neighborhood: address?.neighborhood || "",
      city: address?.city || "",
      state: address?.state || "",
    }));
    try {
      const rows=await listCustomerServiceOrders(organizationId, selectedCustomer.id);
      if(selectionSequence.current===request&&currentOrganization.current===organizationId)setOrders(rows);
    } catch (error) {
      if(selectionSequence.current!==request||currentOrganization.current!==organizationId)return;
      setOrders([]);
      onToast(`Erro ao carregar OS do cliente: ${supabaseErrorMessage(error)}`, "error");
    }
  };

  const lookupZip = async () => {
    const zipCode = formatZipCode(form.zip_code);
    if (zipCode.replace(/\D/g, "").length !== 8) return;
    const address = await fetchAddressByZipCode(zipCode);
    if (!address) return;
    setForm(current => formatZipCode(current.zip_code) !== zipCode ? current : ({
      ...current, ...address, zip_code: zipCode,
    }));
  };

  const save = async () => {
    const nextErrors: AppointmentFieldErrors = {};
    if (!form.customer_id || !customer) nextErrors.customer_id = "Selecione um cliente para o agendamento.";
    if (!form.appointment_date || !isValidIsoDate(form.appointment_date)) nextErrors.appointment_date = "Informe uma data de agendamento válida.";
    if (form.period === "custom") {
      if (!form.start_time) nextErrors.start_time = "Informe a hora inicial.";
      if (!form.end_time) nextErrors.end_time = "Informe a hora final.";
      else if (form.start_time && form.end_time <= form.start_time) nextErrors.end_time = "A hora final deve ser posterior à hora inicial.";
    }
    const selectedSituation = situations.find(item => item.id === form.situation_id);
    if (!selectedSituation) nextErrors.situation_id = "Selecione uma situação válida para o agendamento.";

    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setSaving(true);
    try {
      if (selectedTechnicianIds.length && form.period === "custom") {
        for (const employeeId of selectedTechnicianIds) {
          await assertEmployeeScheduleAvailable(organizationId, employeeId,
            `${form.appointment_date}T${form.start_time}`, `${form.appointment_date}T${form.end_time}`);
        }
      }
      const payload = {
        customer_id: form.customer_id,
        service_order_id: form.service_order_id || null,
        appointment_date: form.appointment_date,
        period: form.period,
        start_time: form.period === "custom" ? form.start_time : null,
        end_time: form.period === "custom" ? form.end_time : null,
        sector_location: form.sector_location.trim() || null,
        situation_id: selectedSituation.id,
        description: form.description.trim() || null,
        is_return: form.is_return,
        address_source: form.address_source,
        customer_address_id: form.address_source === "customer" ? form.customer_address_id || null : null,
        zip_code: form.zip_code || null,
        street: form.street || null,
        number: form.number || null,
        complement: form.complement || null,
        neighborhood: form.neighborhood || null,
        city: form.city || null,
        state: form.state || null,
        created_by: userId,
      };
      const data = await createAppointment(organizationId, payload, selectedTechnicianIds);
      onCreated({
        ...data,
        appointment_technicians: selectedTechnicianIds.map(employee_id => ({
          employee_id,
          employee: technicians.find(item => item.id === employee_id) || null,
        })),
      } as AppointmentWithRelations);
      setOpen(false);
      onToast("Agendamento criado.", "success");
      await queryClient.invalidateQueries({ queryKey: queryKeys.appointments.all });
    } catch (error) {
      console.error("[ADMIN] appointment save error:", error);
      onToast(`Erro ao criar agendamento: ${supabaseErrorMessage(error)}`, "error");
    } finally {
      setSaving(false);
    }
  };

  return {
    open,
    setOpen,
    fieldErrors,
    setFieldErrors,
    openDialog,
    submodal,
    setSubmodal,
    saving,
    form,
    setForm,
    customer,
    setCustomer,
    changingCustomer,
    setChangingCustomer,
    customerSearch,
    setCustomerSearch,
    customerSearchLoading,
    customers,
    setCustomers,
    searchCustomers,
    selectCustomer,
    orders,
    setOrders,
    situations,
    situationsLoading,
    technicians,
    selectedTechnicianIds,
    setSelectedTechnicianIds,
    lookupZip,
    save,
  };
}

export type NewAppointmentController = ReturnType<typeof useNewAppointment>;
