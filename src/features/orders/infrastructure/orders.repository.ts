import { supabase } from "@/lib/supabase";

export type ServiceOrderWorkspaceBootstrap = {
  current_order: Record<string, unknown>;
  history: any[];
  history_notes: any[];
  media: any[];
  used_items: any[];
  technical_values: any[];
  part_requests: any[];
  situation_documents: any[];
  situation_visits: any[];
};

export async function getServiceOrderWorkspace(
  organizationId: string,
  serviceOrderId: string,
): Promise<ServiceOrderWorkspaceBootstrap> {
  const { data, error } = await supabase.rpc("get_service_order_workspace_v1", {
    p_organization_id: organizationId,
    p_service_order_id: serviceOrderId,
  });
  if (error) throw error;
  if (!data) throw new Error("OS não encontrada nesta empresa ou sem acesso.");
  return data as unknown as ServiceOrderWorkspaceBootstrap;
}

export const getServiceOrderDetail = (serviceOrderId: string) =>
  supabase
    .from("service_orders")
    .select("is_solved,solved_at,completed_at,completed_by,closure_outcome,situation_started_at,service_price,parts_total,warranty_amount,subtotal,discount_type,discount_percentage,discount_amount,final_total,commercial_pricing_enabled,cannot_be_solved,cannot_be_solved_reason,assigned_profile:profiles!assigned_to(id,full_name),technician_links:service_order_technicians(employee_id,employee:employees(id,full_name,function_name,is_active)),seller_links:service_order_sellers(employee_id,employee:employees(id,full_name,function_name,is_active))")
    .eq("id", serviceOrderId)
    .maybeSingle();

export const listServiceOrderStatusHistory = (serviceOrderId: string) =>
  supabase
    .from("service_order_status_history")
    .select("*, order_status:order_statuses(name)")
    .eq("service_order_id", serviceOrderId)
    .order("created_at", { ascending: false });

export const listServiceOrderHistoryNotes = (serviceOrderId: string) =>
  supabase
    .from("service_order_history_notes")
    .select("id,service_order_id,author_id,content,created_at,entry_source")
    .eq("entry_source", "manual")
    .eq("service_order_id", serviceOrderId)
    .order("created_at", { ascending: false });

export const createServiceOrderHistoryNote = ({
  serviceOrderId,
  authorId,
  content,
}: {
  serviceOrderId: string;
  authorId: string;
  content: string;
}) =>
  supabase
    .from("service_order_history_notes")
    .insert({ service_order_id: serviceOrderId, author_id: authorId, content, entry_source: "manual" })
    .select("id,service_order_id,author_id,content,created_at")
    .single();

export const listServiceOrderMedia = (serviceOrderId: string) =>
  supabase
    .from("service_order_media")
    .select("id,media_id,sort_order,media:media(id,file_name,bucket_id,storage_path,mime_type)")
    .eq("service_order_id", serviceOrderId)
    .order("sort_order");

export const listServiceOrderUsedItems = (serviceOrderId: string) =>
  supabase
    .from("service_order_used_items")
    .select("*, inventory_item:inventory_items(id,name,sku,unit)")
    .eq("service_order_id", serviceOrderId)
    .order("created_at", { ascending: false });

export const getServiceOrderResolutionState = (serviceOrderId: string) =>
  supabase
    .from("service_orders")
    .select("organization_id,completed_at,cancelled_at,is_solved,return_root_id,diagnosis,solution,cannot_be_solved,cannot_be_solved_reason,order_rules_snapshot,custom_field_values,equipment_provisional_fields,equipment_received_at,serial_number")
    .eq("id", serviceOrderId)
    .maybeSingle();

export const markServiceOrderSolvable = (serviceOrderId: string) =>
  supabase
    .from("service_orders")
    .update({ cannot_be_solved: false, cannot_be_solved_reason: null })
    .eq("id", serviceOrderId);

export const markServiceOrderUnsolvable = (
  serviceOrderId: string,
  reason: string,
) =>
  supabase
    .from("service_orders")
    .update({ cannot_be_solved: true, cannot_be_solved_reason: reason })
    .eq("id", serviceOrderId);

export const listOrderStatusOptions = (organizationId: string) =>
  supabase.from("order_statuses").select("id,name,sort_order").eq("organization_id", organizationId).order("sort_order");

export const updateServiceOrderStatus = (
  organizationId: string,
  serviceOrderId: string,
  statusId: string,
) =>
  supabase.from("service_orders").update({ status_id: statusId }).eq("organization_id", organizationId).eq("id", serviceOrderId);

export const insertServiceOrderStatusHistory = (
  serviceOrderId: string,
  statusId: string,
  createdBy: string | null,
) =>
  supabase.from("service_order_status_history").insert({
    service_order_id: serviceOrderId,
    status_id: statusId,
    notes: null,
    is_visible_to_customer: false,
    created_by: createdBy,
  });

export const updateServiceOrderSituation = (
  organizationId: string,
  serviceOrderId: string,
  situationId: string | null,
) =>
  supabase
    .from("service_orders")
    .update({ situation_id: situationId })
    .eq("organization_id", organizationId)
    .eq("id", serviceOrderId)
    .select("situation_id")
    .maybeSingle();

export const createServiceOrder = (organizationId: string, payload: Record<string, unknown>) =>
  supabase
    .from("service_orders")
    .insert({ ...payload, organization_id: organizationId })
    .select("id,os_number,external_os_number")
    .single();

export const createServiceOrderAtomic = ({
  orderId,
  organizationId,
  payload,
  technicianIds,
  sellerIds,
  technicalValues,
  mediaLinks,
}: {
  orderId: string;
  organizationId: string;
  payload: Record<string, unknown>;
  technicianIds: string[];
  sellerIds: string[];
  technicalValues: Array<Record<string, unknown>>;
  mediaLinks: Array<{ media_id: string; sort_order: number }>;
}) => supabase.rpc("create_service_order_atomic", {
  p_order_id: orderId,
  p_organization_id: organizationId,
  p_payload: payload,
  p_technician_ids: technicianIds,
  p_seller_ids: sellerIds,
  p_technical_values: technicalValues,
  p_media_links: mediaLinks,
});

export const listEquipmentTypeTechnicalFields = (equipmentTypeId: string) =>
  supabase
    .from("equipment_type_technical_fields")
    .select("equipment_type_id,technical_field_id,required,sort_order,technical_field:technical_fields(id,field_key,label,field_type,is_active,sort_order)")
    .eq("equipment_type_id", equipmentTypeId)
    .order("sort_order");

export const listServiceOrderTechnicalValues = (serviceOrderId: string) =>
  supabase
    .from("service_order_technical_values")
    .select("*")
    .eq("service_order_id", serviceOrderId)
    .order("created_at");

export const saveServiceOrderTechnicalValues = (
  serviceOrderId: string,
  values: Array<Record<string, unknown>>,
) => values.length
  ? supabase.from("service_order_technical_values").upsert(
      values.map(value => ({ service_order_id: serviceOrderId, ...value })),
      { onConflict: "service_order_id,technical_field_id" },
    )
  : Promise.resolve({ data: null, error: null });

export const updateServiceOrder = (
  organizationId: string,
  serviceOrderId: string,
  payload: Record<string, unknown>,
) => supabase.from("service_orders").update(payload).eq("organization_id", organizationId).eq("id", serviceOrderId);

export const confirmOrderEquipmentReceipt = (organizationId: string, serviceOrderId: string) =>
  supabase.from("service_orders").update({ equipment_received_at: new Date().toISOString() }).eq("organization_id", organizationId).eq("id", serviceOrderId).is("equipment_received_at", null).select("equipment_received_at,equipment_received_by").single();

export const clearServiceOrderTechnicians = (serviceOrderId: string) =>
  supabase
    .from("service_order_technicians")
    .delete()
    .eq("service_order_id", serviceOrderId);

export const clearServiceOrderSellers = (serviceOrderId: string) =>
  supabase
    .from("service_order_sellers")
    .delete()
    .eq("service_order_id", serviceOrderId);

export const insertServiceOrderTechnicians = (
  serviceOrderId: string,
  employeeIds: string[],
) =>
  supabase.from("service_order_technicians").insert(
    employeeIds.map((employeeId) => ({
      service_order_id: serviceOrderId,
      employee_id: employeeId,
    })),
  );

export const insertServiceOrderSellers = (
  serviceOrderId: string,
  employeeIds: string[],
) =>
  supabase.from("service_order_sellers").insert(
    employeeIds.map((employeeId) => ({
      service_order_id: serviceOrderId,
      employee_id: employeeId,
    })),
  );

export const listServiceOrderMediaLinks = (serviceOrderId: string) =>
  supabase
    .from("service_order_media")
    .select("id,media_id,sort_order")
    .eq("service_order_id", serviceOrderId);

export const deleteServiceOrderMediaLink = (linkId: string) =>
  supabase.from("service_order_media").delete().eq("id", linkId);

export const updateServiceOrderMediaSortOrder = (
  linkId: string,
  sortOrder: number,
) =>
  supabase
    .from("service_order_media")
    .update({ sort_order: sortOrder })
    .eq("id", linkId);

export const insertServiceOrderMedia = (
  serviceOrderId: string,
  mediaId: string,
  sortOrder: number,
) =>
  supabase.from("service_order_media").insert({
    service_order_id: serviceOrderId,
    media_id: mediaId,
    sort_order: sortOrder,
  });

type ResolutionUsedItem = {
  inventory_item_id: string;
  quantity: number;
};

export const resolveServiceOrder = ({
  serviceOrderId,
  diagnosis,
  solution,
  usedItems,
}: {
  serviceOrderId: string;
  diagnosis: string;
  solution: string;
  usedItems: ResolutionUsedItem[];
}) =>
  supabase.rpc("resolve_service_order", {
    p_service_order_id: serviceOrderId,
    p_diagnosis: diagnosis,
    p_solution: solution,
    p_used_items: usedItems,
  });

export const getFullServiceOrder = (serviceOrderId: string) =>
  supabase
    .from("service_orders")
    .select("*, terminal_pending_kind, order_status:order_statuses(id,name,color), situation:os_situations(id,name,slug,color,hours), customer:customers(id,customer_type,full_name,phone,whatsapp,document,email,trade_name,legal_name,cnpj,state_registration,birth_date,addresses:customer_addresses(*)), service:services(id,title), assigned_profile:profiles!assigned_to(id,full_name), seller:employees!seller_id(id,full_name), technician:employees!technician_id(id,full_name), service_type:service_types(id,title,forecast_days,quote_workflow_enabled,generates_warranty,is_disposal,charge_customer), disposal_partner:entities!service_orders_disposal_partner_id_fkey(id,name), general_service:general_services(id,name,price,price_at_completion,max_discount_percentage,max_discount_amount), equipment_type:equipment_types(id,name), equipment_brand:equipment_brands(id,name), equipment_model:equipment_models(id,name)")
    .eq("id", serviceOrderId)
    .maybeSingle();

export const listApprovedResolutionPartRequests = (serviceOrderId: string) =>
  supabase
    .from("service_order_part_requests")
    .select("id,purpose,status,items:service_order_part_request_items(id,inventory_item_id,approved_quantity,source_test_item_id,inventory_item:inventory_items(id,name,sku,unit,quantity))")
    .eq("service_order_id", serviceOrderId)
    .eq("status", "APPROVED")
    .eq("purpose", "RESOLUTION");

export const completeServiceOrder = (
  serviceOrderId: string,
  servicePrice: number | null,
  discountType: "percentage" | "amount",
  discountValue: number,
) => supabase.rpc("complete_service_order_v2", {
  p_service_order_id: serviceOrderId,
  p_service_price: servicePrice,
  p_discount_type: discountType,
  p_discount_value: discountValue,
  p_finance_payload: {},
});
