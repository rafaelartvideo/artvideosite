import { supabase } from "@/lib/supabase";
import type { PrintTemplateEditorValue } from "../domain/print-template";

/** Read only the employee belonging to the selected organization and signature role. */
export async function readSignatureEmployeeCpf(template: PrintTemplateEditorValue, order: any): Promise<string | null> {
  if (template.layout.show_employee_signature_cpf !== true || !template.selectedFields.has("signatures.employee") || !order?.organization_id) return null;
  const source = template.employee_signature_source;
  let query = supabase.from("employees").select("cpf").eq("organization_id", order.organization_id);
  const technicianIds = [...new Set<string>([
    order.technician_id,
    ...(order.technician_links || []).map((link: any) => link.employee_id || link.employee?.id),
  ].filter(Boolean))];
  if (source === "manual") return null; // No selected signer in the print context.
  if (source === "technician") {
    if (technicianIds.length !== 1) return null;
    query = query.eq("id", technicianIds[0]);
  } else if (source === "completed_by" || source === "responsible") {
    const profile = source === "completed_by" ? order.completed_by : order.assigned_to;
    if (!profile) return null;
    query = query.eq("profile_id", profile);
  } else if (order.assigned_to) {
    query = query.eq("profile_id", order.assigned_to);
  } else if (technicianIds.length === 1) {
    query = query.eq("id", technicianIds[0]);
  } else if (!technicianIds.length && order.completed_by) {
    query = query.eq("profile_id", order.completed_by);
  } else {
    return null;
  }
  const { data, error } = await query.maybeSingle();
  // Missing/ambiguous/unauthorized data must never substitute another employee.
  return error ? null : data?.cpf || null;
}
