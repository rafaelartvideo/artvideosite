import { useState } from "react";
import type { ServiceOrderTechnicalValue } from "@/features/equipment/domain/equipment";
import type { DeviceUnlockType } from "../infrastructure/order-device-unlock.repository";
import type { InvoiceDraft } from "../domain/invoice-draft";

import { readProvisionalFields, type ProvisionalField } from "../domain/order-provisional-equipment";
import { createCreationDismissal } from "@/features/customers/domain/whatsapp-validation.mjs";

type OrderType = "internal" | "external";

// O modal compartilhado trabalha com horário local de Brasília.
// Converter timestamps do banco evita apresentar UTC como se fosse horário da OS.
function orderScheduleLocalDateTime(value: string | null | undefined) {
  if (!value) return "";
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return value.slice(0, 16);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 16);
  const formatted = new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const read = (key: string) => formatted.find(part => part.type === key)?.value || "";
  return read("year") + "-" + read("month") + "-" + read("day") + "T" + read("hour") + ":" + read("minute");
}

const createEmptyOrderForm = () => ({
  service_id: "",
  general_service_id: "",
  service_type_id: "",
  disposal_partner_id: "",
  seller_id: "",
  estimated_price: "",
  status_id: "",
  situation_id: "",
  customer_id: "",
  technician_id: "",
  brand_id: "",
  product_id: "",
  model: "",
  equipment_provisional_fields: [] as ProvisionalField[],
  equipment_received_at: "",
  confirm_equipment_receipt: false,
  equipment_type_id: "",
  equipment_brand_id: "",
  equipment_model_id: "",
  equipment_type_search: "",
  equipment_brand_search: "",
  equipment_model_search: "",
  serial_number: "",
  serial_number_original: "",
  accessories: "",
  equipment_condition: "",
  priority: "normal",
  scheduled_at: "",
  scheduled_end_at: "",
  started_at: "",
  completed_at: "",
  internal_notes: "",
  customer_notes: "",
  order_type: "internal" as OrderType,
  order_intake_mode: "store" as "" | "store" | "pickup" | "dropoff" | "onsite",
  pickup_start_date: "",
  pickup_start_time: "",
  pickup_end_date: "",
  pickup_end_time: "",
  service_state: "",
  service_city: "",
  service_street: "",
  service_zip_code: "",
  service_neighborhood: "",
  service_number: "",
  service_complement: "",
  service_customer_address_id: "",
  external_os_number: "",
  queue_reservation_id: "",
  queue_ticket_number: "",
  queue_override_reason: "",
  custom_field_values: {} as Record<string, string | boolean>,
  technicalValues: {} as Record<string, string>,
  technicalHistory: [] as ServiceOrderTechnicalValue[],
  unlock_type: "none" as DeviceUnlockType,
  unlock_value: "",
  unlock_dirty: false,
  unlock_has_existing: false,
});

export function useOrderFormState() {
  const [formOpen, setFormOpen] = useState(false);
  const [editingOS, setEditingOS] = useState<any>(null);
  const [pendingCreatedOrderId, setPendingCreatedOrderId] = useState<string | null>(null);
  const [selectedTechnicianIds, setSelectedTechnicianIds] = useState<string[]>([]);
  const [selectedSellerIds, setSelectedSellerIds] = useState<string[]>([]);
  const [quickEquipment, setQuickEquipment] = useState(false);
  const [quickCustomer, setQuickCustomer] = useState(false);
  // "Sim, criar" sem validar o WhatsApp: vale só para o formulário de OS aberto.
  const [whatsAppDismissal] = useState(createCreationDismissal);
  const [form, setForm] = useState(createEmptyOrderForm);
  const [needsScheduling, setNeedsScheduling] = useState(false);
  const [hasAccessories, setHasAccessories] = useState(false);
  // Nota fiscal escolhida na abertura da OS de garantia; o vínculo definitivo ocorre quando a OS é salva.
  const [invoiceDraft, setInvoiceDraft] = useState<InvoiceDraft | null>(null);

  const updateField = (key: string, value: any) => {
    setForm(current => ({ ...current, [key]: value }));
  };

  const openNewForm = () => {
    whatsAppDismissal.clear();
    setSelectedTechnicianIds([]);
    setSelectedSellerIds([]);
    setEditingOS(null);
    setPendingCreatedOrderId(null);
    setForm(createEmptyOrderForm());
    setNeedsScheduling(false);
    setHasAccessories(false);
    setInvoiceDraft(null);
    setFormOpen(true);
  };

  const hydrateOrderForm = (order: any, technicalValues: ServiceOrderTechnicalValue[] = []) => {
    setEditingOS(order);
    setPendingCreatedOrderId(null);
    setSelectedTechnicianIds(Array.from(new Set(
      (order.technician_links || [])
        .map((link: any) => link.employee_id)
        .filter(Boolean)
        .concat(order.technician_id ? [order.technician_id] : []),
    )));
    setSelectedSellerIds(Array.from(new Set(
      (order.seller_links || [])
        .map((link: any) => link.employee_id)
        .filter(Boolean)
        .concat(order.seller_id ? [order.seller_id] : []),
    )));
    setInvoiceDraft(null);
    setNeedsScheduling(Boolean(order.scheduled_at));
    setHasAccessories(Boolean(String(order.accessories || "").trim()) && order.accessories !== "Sem acessórios");
    setForm({
      ...createEmptyOrderForm(),
      service_id: order.service_id || "",
      general_service_id: order.general_service_id || "",
      service_type_id: order.service_type_id || "",
      disposal_partner_id: order.disposal_partner_id || "",
      seller_id: order.seller_id || "",
      estimated_price:
        order.estimated_price == null ? "" : String(order.estimated_price),
      status_id: order.status_id || "",
      situation_id: order.situation_id || "",
      customer_id: order.customer_id || "",
      technician_id: order.technician_id || "",
      brand_id: order.brand_id || "",
      product_id: order.product_id || "",
      model: order.model || "",
      equipment_provisional_fields: readProvisionalFields(order.equipment_provisional_fields),
      equipment_received_at: order.equipment_received_at || "",
      equipment_type_id: order.equipment_type_id || "",
      equipment_brand_id: order.equipment_brand_id || "",
      equipment_model_id: order.equipment_model_id || "",
      serial_number: order.serial_number || "",
      serial_number_original: order.serial_number || "",
      accessories: order.accessories || "",
      equipment_condition: order.equipment_condition || "",
      priority: order.priority || "normal",
      scheduled_at: orderScheduleLocalDateTime(order.scheduled_at),
      scheduled_end_at: order.scheduled_end_at
        ? orderScheduleLocalDateTime(order.scheduled_end_at)
        : order.scheduled_at
          ? orderScheduleLocalDateTime(new Date(new Date(order.scheduled_at).getTime() + 60 * 60_000).toISOString())
          : "",
      started_at: order.started_at ? order.started_at.slice(0, 16) : "",
      completed_at: order.completed_at ? order.completed_at.slice(0, 16) : "",
      internal_notes: order.internal_notes || "",
      customer_notes: order.customer_notes || "",
      order_type: order.order_type === "external" ? "external" : "internal",
      order_intake_mode: order.order_intake_mode || "",
      pickup_start_date: "", pickup_start_time: "", pickup_end_date: "", pickup_end_time: "",
      service_state:
        order.order_type === "external" ? order.service_state || "" : "",
      service_city:
        order.order_type === "external" ? order.service_city || "" : "",
      service_street:
        order.order_type === "external" ? order.service_street || "" : "",
      service_zip_code:
        order.order_type === "external" ? order.service_zip_code || "" : "",
      service_neighborhood:
        order.order_type === "external" ? order.service_neighborhood || "" : "",
      service_number:
        order.order_type === "external" ? order.service_number || "" : "",
      service_complement:
        order.order_type === "external" ? order.service_complement || "" : "",
      service_customer_address_id:
        order.order_type === "external"
          ? order.service_customer_address_id || ""
          : "",
      external_os_number: order.external_os_number || "",
      queue_reservation_id: order.queue_reservation_id || "",
      queue_ticket_number: order.queue_ticket_number || "",
      queue_override_reason: order.queue_override_reason || "",
      custom_field_values: order.custom_field_values || {},
      technicalValues: Object.fromEntries(technicalValues.map(value => [value.technical_field_id, value.value_text ?? (value.value_number == null ? "" : String(value.value_number))])),
      technicalHistory: technicalValues,
    });
    setFormOpen(true);
  };

  const closeOrderForm = () => {
    whatsAppDismissal.clear();
    setForm(current => ({ ...current, unlock_value: "", unlock_dirty: false }));
    setFormOpen(false);
    setInvoiceDraft(null);
    updateField("external_os_number", "");
  };

  return {
    formOpen,
    setFormOpen,
    editingOS,
    setEditingOS,
    pendingCreatedOrderId,
    setPendingCreatedOrderId,
    selectedTechnicianIds,
    setSelectedTechnicianIds,
    selectedSellerIds,
    setSelectedSellerIds,
    quickEquipment,
    setQuickEquipment,
    quickCustomer,
    setQuickCustomer,
    whatsAppDismissal,
    form,
    setForm,
    needsScheduling,
    setNeedsScheduling,
    hasAccessories,
    setHasAccessories,
    invoiceDraft,
    setInvoiceDraft,
    updateField,
    openNewForm,
    hydrateOrderForm,
    closeOrderForm,
  };
}
