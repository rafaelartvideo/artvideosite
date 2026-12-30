import { supabase } from "@/lib/supabase";

export type FiscalRecipientLookup = "entity" | "legacy_customer";

export function searchFiscalRecipients(organizationId: string, query: string, signal?: AbortSignal) {
  const term = query.trim();
  const digits = term.replace(/\D/g, "");
  const numericOnly = /^[\d\s./()+-]+$/.test(term);
  const text = term.replace(/[%_(),]/g, " ").trim().replace(/\s+/g, "%");
  const conditions: string[] = [];
  if (text && !numericOnly) {
    conditions.push(`name.ilike.%${text}%`, `legal_name.ilike.%${text}%`, `trade_name.ilike.%${text}%`);
  }
  if (digits) {
    const pattern = `%${digits.split("").join("%")}%`;
    conditions.push(`document.ilike.${pattern}`, `phone.ilike.${pattern}`, `whatsapp.ilike.${pattern}`);
  }
  if (!conditions.length) return Promise.resolve({ data: [], error: null });
  const request = supabase
    .from("entities")
    .select("id,person_type,name,legal_name,trade_name,document")
    .eq("organization_id", organizationId)
    .eq("is_active", true)
    .or(conditions.join(","))
    .order("name")
    .limit(8);
  return signal ? request.abortSignal(signal) : request;
}

export function getFiscalRecipient(
  organizationId: string, id: string, lookup: FiscalRecipientLookup, signal?: AbortSignal,
) {
  // QuickCustomerModal returns the legacy customers ID; its database trigger
  // synchronizes the corresponding unified registration and addresses.
  const request = supabase
    .from("entities")
    .select("id,legacy_customer_id,person_type,name,legal_name,trade_name,document,email,phone,whatsapp,addresses:entity_addresses!entity_addresses_entity_organization_fkey(id,zip_code,street,number,neighborhood,city,state,is_primary,is_active)")
    .eq("organization_id", organizationId)
    .eq("is_active", true)
    .eq(lookup === "legacy_customer" ? "legacy_customer_id" : "id", id)
    .eq("addresses.is_active", true);
  return (signal ? request.abortSignal(signal) : request).maybeSingle();
}
