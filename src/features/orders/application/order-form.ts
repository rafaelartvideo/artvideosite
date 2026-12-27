import { orderNeedsServiceAddress } from "../domain/order-automatic-flow.mjs";
import type { Address } from "@/lib/address";
import type { EquipmentTypeTechnicalField } from "@/features/equipment/domain/equipment";

type OrderForm = Record<string, any>;

export type PreparedOrderForm = {
  customerId: string;
  selectedAddress: Address | null;
  serviceAddress: {
    zipCode: string;
    state: string;
    city: string;
    neighborhood: string;
    street: string;
    number: string;
    complement: string;
  };
};

export function prepareOrderForm({
  form,
  editingOrder,
  receiptOnly = false,
  userId,
  selectedCustomerId,
  serviceUseCustomerAddress,
  serviceCustomerAddressOverride,
  selectedServiceAddress,
  needsScheduling,
  equipmentBrands,
  equipmentModels,
  technicalFields,
  technicalValues,
}: {
  form: OrderForm;
  editingOrder: any;
  receiptOnly?: boolean;
  userId?: string;
  selectedCustomerId?: string;
  serviceUseCustomerAddress: boolean;
  serviceCustomerAddressOverride: boolean;
  selectedServiceAddress: Address | null;
  needsScheduling: boolean;
  equipmentBrands: any[];
  equipmentModels: any[];
  technicalFields: EquipmentTypeTechnicalField[];
  technicalValues: Record<string, string>;
}): { error: string } | { prepared: PreparedOrderForm } {
  if (!editingOrder && !userId) {
    return { error: "Não foi possível identificar o responsável pela OS." };
  }
  if (editingOrder?.is_solved) {
    return { error: "Esta OS está solucionada e é somente leitura." };
  }

  if (!editingOrder && !form.service_type_id) {
    return { error: "Selecione o tipo de atendimento da OS." };
  }

  if (!receiptOnly && !String(form.situation_id || "").trim() && !(!editingOrder && form.automatic_initial_situation === true)) {
    return { error: "Selecione a situação da OS." };
  }

  if (!editingOrder && form.order_type === "external" && !["pickup","dropoff","onsite"].includes(form.order_intake_mode)) return {error:"Selecione a forma de atendimento."};
  if (form.equipment_type_search?.trim()) return {error:"Selecione o equipamento cadastrado ou use Cadastrar equipamento no campo para registrar o nome sugerido pela nota fiscal."};
  if (form.equipment_brand_search?.trim() || form.equipment_model_search?.trim()) return {error:"Selecione a marca e o modelo cadastrados ou clique em Criar equipamento para cadastrar os nomes digitados."};
  const customerId = selectedCustomerId || form.customer_id;
  if (!customerId) return { error: "Selecione um cliente." };

  const historicalCustomerAddress: Address = {
    id: form.service_customer_address_id || undefined,
    zip_code: form.service_zip_code,
    state: form.service_state,
    city: form.service_city,
    neighborhood: form.service_neighborhood,
    street: form.service_street,
    number: form.service_number,
    complement: form.service_complement,
  };
  const selectedAddress = serviceUseCustomerAddress
    ? serviceCustomerAddressOverride
      ? selectedServiceAddress
      : historicalCustomerAddress
    : null;
  const address = selectedAddress || historicalCustomerAddress;
  const serviceAddress = {
    zipCode: String(address.zip_code ?? "").trim(),
    state: String(address.state ?? "").trim(),
    city: String(address.city ?? "").trim(),
    neighborhood: String(address.neighborhood ?? "").trim(),
    street: String(address.street ?? "").trim(),
    number: String(address.number ?? "").trim(),
    complement: String(address.complement ?? "").trim(),
  };

  if (
    !receiptOnly && orderNeedsServiceAddress(form) &&
    serviceUseCustomerAddress &&
    !selectedAddress
  ) {
    return {
      error: "Selecione um endereço cadastrado ou informe um endereço personalizado.",
    };
  }
  if (
    !receiptOnly && orderNeedsServiceAddress(form) &&
    (
      !serviceAddress.zipCode ||
      !serviceAddress.state ||
      !serviceAddress.city ||
      !serviceAddress.street ||
      !serviceAddress.number
    )
  ) {
    return {
      error: "Informe CEP, estado, cidade, rua e número para uma OS externa.",
    };
  }
  if (needsScheduling && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(form.scheduled_at || ""))
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(form.scheduled_end_at || ""))
    || form.scheduled_end_at.slice(0, 10) !== form.scheduled_at.slice(0, 10)
    || form.scheduled_end_at <= form.scheduled_at)) {
    return {
      error: "Escolha o horário de início e depois o término da OS, no mesmo dia.",
    };
  }
  if (
    form.equipment_brand_id &&
    !equipmentBrands.some(brand =>
      brand.id === form.equipment_brand_id &&
      brand.equipment_type_id === form.equipment_type_id
    )
  ) {
    return { error: "A marca selecionada não pertence ao equipamento." };
  }
  if (
    form.equipment_model_id &&
    !equipmentModels.some(model =>
      model.id === form.equipment_model_id &&
      model.equipment_brand_id === form.equipment_brand_id
    )
  ) {
    return { error: "O modelo selecionado não pertence à marca." };
  }

  for (const relation of technicalFields) {
    const field = relation.technical_field;
    if (!field || field.is_active === false) continue;
    const value = String(field.field_key === "numero_serie" ? form.serial_number ?? "" : technicalValues[relation.technical_field_id] ?? "").trim();
    const deferred = !editingOrder && Array.isArray(form.equipment_provisional_fields) && (form.equipment_provisional_fields.includes("technical:"+relation.technical_field_id) || (field?.field_key === "numero_serie" && form.equipment_provisional_fields.includes("serial_number")));
    if (relation.required && !value && !deferred && !(editingOrder?.equipment_provisional_fields?.length && !editingOrder.equipment_received_at && !form.confirm_equipment_receipt)) {
      return { error: `Informe ${field?.label || "o campo técnico"}.` };
    }
  }

  return {
    prepared: {
      customerId,
      selectedAddress,
      serviceAddress,
    },
  };
}

export function buildOrderPayload({
  form,
  editingOrder,
  userId,
  statusId,
  prepared,
  selectedTechnicianIds,
  selectedSellerIds,
  needsScheduling,
  serviceUseCustomerAddress,
  canCorrectSerial = false,
}: {
  form: OrderForm;
  editingOrder: any;
  userId?: string;
  statusId: string;
  prepared: PreparedOrderForm;
  selectedTechnicianIds: string[];
  selectedSellerIds: string[];
  needsScheduling: boolean;
  serviceUseCustomerAddress: boolean;
  canCorrectSerial?: boolean;
}) {
  const external = orderNeedsServiceAddress(form);
  return {
    service_id: editingOrder ? form.service_id || null : null,
    general_service_id: form.general_service_id || null,
    service_type_id: form.service_type_id || null,
    disposal_partner_id: String(form.disposal_partner_id || "").trim() || null,
    seller_id: selectedSellerIds[0] || null,
    estimated_price: form.estimated_price
      ? Number(form.estimated_price)
      : null,
    status_id: statusId,
    situation_id: form.situation_id || null,
    customer_id: prepared.customerId,
    ...(!editingOrder ? { assigned_to: userId } : {}),
    technician_id: selectedTechnicianIds[0] || null,
    equipment_type_id: form.equipment_type_id || null,
    equipment_brand_id: form.equipment_brand_id || null,
    equipment_model_id: form.equipment_model_id || null,
    brand_id: form.brand_id || null,
    product_id: form.product_id || null,
    model: form.model || null,
    ...(!editingOrder ? { equipment_provisional_fields: form.equipment_provisional_fields || [] } : {}),
    ...(!editingOrder || (canCorrectSerial && String(form.serial_number || "").trim() !== String(editingOrder.serial_number || "").trim()) || (editingOrder.equipment_provisional_fields?.length && !editingOrder.equipment_received_at && !editingOrder.serial_number) ? {
      serial_number: String(form.serial_number || "").trim() || null,
    } : {}),
    external_os_number: String(form.external_os_number || "").trim() || null,
    ...(!editingOrder ? {
      queue_reservation_id: String(form.queue_reservation_id || "").trim() || null,
      queue_override_reason: String(form.queue_override_reason || "").trim() || null,
    } : {}),
    accessories: form.accessories || null,
    equipment_condition: form.equipment_condition || null,
    priority: form.priority || "normal",
    scheduled_at: needsScheduling ? form.scheduled_at || null : null,
    scheduled_end_at: needsScheduling ? form.scheduled_end_at || null : null,
    started_at: form.started_at || null,
    completed_at: form.completed_at || null,
    internal_notes: form.internal_notes || null,
    customer_notes: form.customer_notes || null,
    custom_field_values: form.custom_field_values || {},
    order_type: form.order_type,
    ...(!editingOrder ? { order_intake_mode: form.order_intake_mode || null } : {}),
    service_zip_code: external ? prepared.serviceAddress.zipCode : null,
    service_state: external ? prepared.serviceAddress.state : null,
    service_city: external ? prepared.serviceAddress.city : null,
    service_neighborhood: external
      ? prepared.serviceAddress.neighborhood
      : null,
    service_street: external ? prepared.serviceAddress.street : null,
    service_number: external ? prepared.serviceAddress.number : null,
    service_complement: external
      ? prepared.serviceAddress.complement
      : null,
    service_address_source: external
      ? serviceUseCustomerAddress ? "customer" : "custom"
      : null,
    service_customer_address_id:
      external && serviceUseCustomerAddress
        ? prepared.selectedAddress?.id || null
        : null,
  };
}

// The physical receipt must never overwrite general OS, scheduling or financial data.
export function buildEquipmentReceiptPayload(payload: Record<string, unknown>) {
  const equipmentKeys = ["equipment_type_id", "equipment_brand_id", "equipment_model_id",
    "serial_number", "accessories", "equipment_condition"];
  return Object.fromEntries(equipmentKeys.filter(key=>key in payload).map(key=>[key,payload[key]]));
}

// Durante a pendência, salvar somente campos gerais explicitamente permitidos.
export function buildPendingGeneralOrderPayload(payload: Record<string, unknown>) {
  const generalKeys = ["service_id", "general_service_id", "service_type_id", "seller_id", "estimated_price",
    "situation_id", "customer_id", "technician_id", "external_os_number", "priority",
    "scheduled_at", "scheduled_end_at", "internal_notes", "customer_notes", "custom_field_values", "order_type",
    "service_zip_code", "service_state", "service_city", "service_neighborhood", "service_street",
    "service_number", "service_complement", "service_address_source", "service_customer_address_id"];
  return Object.fromEntries(generalKeys.filter(key=>key in payload).map(key=>[key,payload[key]]));
}

export function buildTechnicalValuesPayload({
  serviceOrderId,
  technicalFields,
  technicalValues,
}: {
  serviceOrderId: string;
  technicalFields: EquipmentTypeTechnicalField[];
  technicalValues: Record<string, string>;
}) {
  return technicalFields
    .map(relation => {
      const field = relation.technical_field;
      const value = String(technicalValues[relation.technical_field_id] ?? "").trim();
      if (!field || (!value && !relation.required)) return null;
      return {
        service_order_id: serviceOrderId,
        technical_field_id: field.id,
        field_key_snapshot: field.field_key,
        label_snapshot: field.label,
        field_type_snapshot: "text",
        value_text: value || null,
        value_number: null,
      };
    })
    .filter(Boolean) as Array<Record<string, unknown>>;
}
