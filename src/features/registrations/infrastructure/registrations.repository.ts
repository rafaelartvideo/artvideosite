import { applyPendingWhatsAppValidation } from "@/features/customers/infrastructure/customer-whatsapp-validation.repository";
import { supabase } from "@/lib/supabase";
import { findCustomerWhatsappConflict, duplicateWhatsappMessage } from "@/shared/infrastructure/customer-whatsapp.repository";
import { supabaseErrorMessage } from "@/shared/infrastructure/media.repository";

import type { PartnerModality } from "../domain/registration-form";

export type RegistrationRole = "customer" | "employee" | "supplier" | "partner";

export type SupplierInventoryItem = {
  id: string;
  name: string;
  sku: string | null;
  is_active: boolean;
};

export type Registration = {
  id: string;
  organization_id: string;
  person_type: "PF" | "PJ";
  name: string;
  legal_name: string | null;
  trade_name: string | null;
  document: string | null;
  state_registration: string | null;
  municipal_registration: string | null;
  birth_date: string | null;
  gender: "M" | "F" | "I" | null;
  foundation_date: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  is_active: boolean;
  legacy_customer_id: string | null;
  legacy_employee_id: string | null;
  created_by: string | null;
  created_by_profile?: { full_name: string | null } | null;
  created_at: string;
  updated_at: string;
  partner_modalities?: PartnerModality[];
  warranty_auto_account?: boolean;
  registration_source?: "crm" | "site" | "import" | "test";
  roles?: Array<{ role: RegistrationRole; is_active: boolean }> | null;
  employee_details?: Array<{
    job_title: string | null;
    team_name: string | null;
    admission_date: string | null;
    profile_id: string | null;
    role_id: string | null;
  }> | null;
  legacy_employee?: {
    id: string;
    profile_id: string | null;
    is_active: boolean;
    field_tracking_prompt_on_login: boolean;
    disable_inactivity_logout?: boolean;
  } | null;
  addresses?: Array<{
    id: string;
    type: string;
    zip_code: string | null;
    state: string | null;
    city: string | null;
    neighborhood: string | null;
    street: string | null;
    number: string | null;
    complement: string | null;
    reference: string | null;
    location_url: string | null;
    is_primary: boolean;
    is_active: boolean;
  }> | null;
};

const REGISTRATION_LIST_SELECT = `
  id,organization_id,person_type,name,legal_name,trade_name,document,phone,whatsapp,is_active,
  legacy_employee_id,registration_source,created_at,updated_at,
  roles:entity_roles(role,is_active),
  employee_details:entity_employee_details(profile_id),
  legacy_employee:employees!entities_legacy_employee_id_fkey(id,profile_id,is_active,field_tracking_prompt_on_login)
`;

const REGISTRATION_SELECT = `
  id,organization_id,person_type,name,legal_name,trade_name,document,state_registration,municipal_registration,
  birth_date,gender,foundation_date,phone,whatsapp,email,is_active,legacy_customer_id,legacy_employee_id,
  created_by,registration_source,created_at,updated_at,partner_modalities,warranty_auto_account,
  created_by_profile:profiles!entities_created_by_fkey(full_name),
  roles:entity_roles(role,is_active),
  employee_details:entity_employee_details(job_title,team_name,admission_date,profile_id,role_id),
  legacy_employee:employees!entities_legacy_employee_id_fkey(id,profile_id,is_active,field_tracking_prompt_on_login),
  addresses:entity_addresses!entity_addresses_entity_organization_fkey(id,type,zip_code,state,city,neighborhood,street,number,complement,reference,location_url,is_primary,is_active)
`;

function normalizeRegistration<T extends Record<string, any> | null>(row: T): T {
  if (!row) return row;
  const employeeDetails = row.employee_details;
  if (employeeDetails && !Array.isArray(employeeDetails)) row.employee_details = [employeeDetails];
  return row;
}

function normalizeError(error: unknown) {
  if (!error) return null;
  return error instanceof Error ? error : new Error(supabaseErrorMessage(error));
}

export type RegistrationListPageInput = {
  organizationId: string;
  page: number;
  pageSize: number;
  nameSearch?: string;
  documentSearch?: string;
  role?: "all" | RegistrationRole;
  status?: "all" | "active" | "inactive";
  sort?: "" | "name_asc" | "name_desc" | "newest" | "oldest";
  employeeOnly?: boolean;
  creatorFilter?: string;
  createdDate?: string;
};

export type RegistrationListPage = {
  items: Registration[];
  total: number;
};

export type RegistrationCreator = { id: string; name: string };

export async function listRegistrationCreators(organizationId: string): Promise<RegistrationCreator[]> {
  const { data, error } = await supabase.rpc("list_registration_creators_v1", { p_organization_id: organizationId });
  if (error) throw normalizeError(error);
  return Array.isArray(data) ? data.filter((item): item is RegistrationCreator =>
    Boolean(item && typeof item.id === "string" && typeof item.name === "string")) : [];
}

function createdDateBounds(value: string): { from: string | null; to: string | null } {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!parts) return { from: null, to: null };
  const year = Number(parts[1]);
  const month = Number(parts[2]);
  const day = Number(parts[3]);
  const from = new Date(year, month - 1, day);
  if (from.getFullYear() !== year || from.getMonth() !== month - 1 || from.getDate() !== day) {
    return { from: null, to: null };
  }
  const to = new Date(year, month - 1, day + 1);
  return { from: from.toISOString(), to: to.toISOString() };
}

export async function listRegistrationsPage({
  organizationId,
  page,
  pageSize,
  nameSearch = "",
  documentSearch = "",
  role = "all",
  status = "all",
  sort = "",
  employeeOnly = false,
  creatorFilter = "all",
  createdDate = "",
}: RegistrationListPageInput): Promise<RegistrationListPage> {
  const dateBounds = createdDateBounds(createdDate);
  const { data, error } = await supabase.rpc(
    "search_registration_page_v3",
    {
      p_organization_id: organizationId,
      p_page: Math.max(1, page),
      p_page_size: Math.max(1, pageSize),
      p_name_search: nameSearch,
      p_document_search: documentSearch,
      p_role: role,
      p_status: status,
      p_sort: sort,
      p_employee_only: employeeOnly,
      p_created_by: creatorFilter !== "all" && creatorFilter !== "system" ? creatorFilter : null,
      p_system_only: creatorFilter === "system",
      p_created_from: dateBounds.from,
      p_created_to: dateBounds.to,
    },
  );
  if (error) throw normalizeError(error);

  const pageData = (data || {}) as Record<string, unknown>;
  const items = (Array.isArray(pageData.items) ? pageData.items : [])
    .map(row => normalizeRegistration(row as Record<string, any>));

  return {
    items: items as Registration[],
    total: Number(pageData.total || 0),
  };
}

export async function getRegistration(organizationId: string, id: string) {
  const result = await supabase
    .from("entities")
    .select(REGISTRATION_SELECT)
    .eq("organization_id", organizationId)
    .eq("id", id)
    .maybeSingle();
  const registration = normalizeRegistration(result.data) as Registration | null;
  if (result.error || !registration?.legacy_employee_id || !registration.legacy_employee) {
    return { ...result, data: registration };
  }

  // Compatibilidade até a migração ser aplicada no banco real do CRM.
  const setting = await supabase
    .from("employees")
    .select("disable_inactivity_logout")
    .eq("organization_id", organizationId)
    .eq("id", registration.legacy_employee_id)
    .maybeSingle();
  if (!setting.error && setting.data) {
    registration.legacy_employee.disable_inactivity_logout = setting.data.disable_inactivity_logout === true;
  }
  return { ...result, data: registration };
}

export async function findRegistrationByDocument(
  organizationId: string,
  document: string,
  excludeRegistrationId?: string | null,
) {
  const digits = document.replace(/\D/g, "");
  if (!digits) return { data: null, error: null };
  let query = supabase
    .from("entities")
    .select("id,name,person_type,document")
    .eq("organization_id", organizationId)
    .eq("document", digits);
  if (excludeRegistrationId) query = query.neq("id", excludeRegistrationId);
  const result = await query.maybeSingle();
  return result.error ? { ...result, error: normalizeError(result.error) } : result;
}

export type SaveRegistrationInput = {
  id?: string | null;
  organizationId: string;
  entity: {
    person_type: "PF" | "PJ";
    partner_modalities?: PartnerModality[];
    warranty_auto_account?: boolean;
    name: string;
    legal_name?: string;
    trade_name?: string;
    document?: string;
    state_registration?: string;
    municipal_registration?: string;
    birth_date?: string;
    foundation_date?: string;
    phone?: string;
    whatsapp?: string;
    email?: string;
    is_active: boolean;
  };
  roles: RegistrationRole[];
  employee?: {
    job_title?: string;
    team_name?: string;
    admission_date?: string;
  };
};

export async function saveRegistration(input: SaveRegistrationInput) {
  const document = input.entity.document || "";
  if (document) {
    const existing = await findRegistrationByDocument(input.organizationId, document, input.id);
    if (existing.error) return { data: null, error: existing.error };
    if (existing.data) {
      return {
        data: null,
        error: new Error(`Cadastro já existente: ${existing.data.name}. Abra o cadastro existente para adicionar ou alterar vínculos.`),
      };
    }
  }

  // Consulta antecipada; o trigger do banco protege gravações concorrentes.
  // Na edição, o trigger compara o valor anterior e não bloqueia legados inalterados.
  if (!input.id && input.roles.includes("customer") && input.entity.whatsapp) {
    try {
      const conflict = await findCustomerWhatsappConflict(input.organizationId, input.entity.whatsapp);
      if (conflict) return { data: null, error: new Error(duplicateWhatsappMessage(conflict)) };
    } catch (error) {
      return { data: null, error: normalizeError(error) };
    }
  }
  const result = await supabase.rpc("save_registration", {
    p_registration_id: input.id || null,
    p_organization_id: input.organizationId,
    p_entity: input.entity,
    p_roles: input.roles,
    p_employee: input.employee || {},
    p_address: null,
  });
  if (!result.error && result.data && input.roles.includes("customer")) {
    await applyPendingWhatsAppValidation(input.organizationId, String(result.data), input.entity.whatsapp);
  }
  return result.error ? { ...result, error: normalizeError(result.error) } : result;
}

export async function setEmployeeFieldTrackingPrompt(
  organizationId: string,
  employeeId: string,
  required: boolean,
) {
  const result = await supabase.rpc("set_employee_field_tracking_prompt_v1", {
    p_organization_id: organizationId,
    p_employee_id: employeeId,
    p_prompt: required,
  });
  return result.error ? { ...result, error: normalizeError(result.error) } : result;
}

export async function setEmployeeInactivityLogoutDisabled(
  organizationId: string,
  employeeId: string,
  disabled: boolean,
) {
  const result = await supabase.rpc("set_employee_inactivity_logout_disabled_v1", {
    p_organization_id: organizationId,
    p_employee_id: employeeId,
    p_disabled: disabled,
  });
  return result.error ? { ...result, error: normalizeError(result.error) } : result;
}

export async function syncRegistrationAddresses(
  organizationId: string,
  registrationId: string,
  addresses: Array<Record<string, unknown>>,
) {
  const result = await supabase.rpc("sync_registration_addresses", {
    p_registration_id: registrationId,
    p_organization_id: organizationId,
    p_addresses: addresses,
  });
  return result.error ? { ...result, error: normalizeError(result.error) } : result;
}

export async function listSupplierInventoryItems(organizationId: string) {
  return supabase
    .from("inventory_items")
    .select("id,name,sku,is_active")
    .eq("organization_id", organizationId)
    .eq("is_active", true)
    .order("name", { ascending: true });
}

export async function getRegistrationSupplierItems(organizationId: string, registrationId: string) {
  const links = await supabase
    .from("entity_supplier_items")
    .select("inventory_item_id")
    .eq("organization_id", organizationId)
    .eq("entity_id", registrationId);
  if (links.error || !links.data?.length) {
    return { data: [] as SupplierInventoryItem[], error: links.error ? normalizeError(links.error) : null };
  }
  const ids = links.data.map(row => String(row.inventory_item_id));
  const items = await supabase
    .from("inventory_items")
    .select("id,name,sku,is_active")
    .eq("organization_id", organizationId)
    .in("id", ids)
    .order("name", { ascending: true });
  return { data: (items.data || []) as SupplierInventoryItem[], error: items.error ? normalizeError(items.error) : null };
}

export async function syncRegistrationSupplierItems(
  organizationId: string,
  registrationId: string,
  inventoryItemIds: string[],
) {
  const result = await supabase.rpc("sync_registration_supplier_items", {
    p_registration_id: registrationId,
    p_organization_id: organizationId,
    p_inventory_item_ids: inventoryItemIds,
  });
  return result.error ? { ...result, error: normalizeError(result.error) } : result;
}
