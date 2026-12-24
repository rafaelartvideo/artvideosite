import { supabase } from "@/lib/supabase";
import type { AgentKey, WorkstationPolicy, WorkstationRow } from "../domain/workstation-format";

const rpc = (supabase as any).rpc.bind(supabase) as (name: string, args?: Record<string, unknown>) => Promise<{ data: any; error: { message?: string } | null }>;

async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await rpc(name, args);
  if (error) throw new Error(error.message || "Falha ao consultar as estações de trabalho.");
  return data as T;
}

export type WorkstationList = { policy: WorkstationPolicy; pending_codes: number; workstations: WorkstationRow[] };
export type WorkstationEvent = {
  id: number; workstation_id: string | null; workstation_name: string | null; event_type: string;
  occurred_at: string; detail: Record<string, unknown>; actor_name: string | null;
};
export type PresenceSummary = {
  workstation_id: string; name: string; online_seconds: number; active_seconds: number; idle_seconds: number; locked_seconds: number; days: number;
};
export type EnrollmentCode = { code: string; expires_at: string };
/** Código ainda não usado: o valor nunca é devolvido, só o suficiente para reconhecer e revogar. */
export type PendingCode = { id: string; label: string | null; created_at: string; expires_at: string; created_by_name: string | null };

export const listWorkstations = (organizationId: string) =>
  call<WorkstationList>("workstations_list_v1", { p_organization_id: organizationId });
export const createEnrollmentCode = (organizationId: string, label: string | null) =>
  call<EnrollmentCode>("workstations_create_code_v1", { p_organization_id: organizationId, p_label: label });
export const listPendingCodes = (organizationId: string) => call<PendingCode[]>("workstations_pending_codes_v1", { p_organization_id: organizationId });
export const revokePendingCode = (codeId: string) => call<null>("workstations_revoke_code_v1", { p_code_id: codeId });
export const renameWorkstation = (id: string, name: string) => call<null>("workstations_rename_v1", { p_workstation_id: id, p_name: name });
/** Revoga pela Edge Function: além de marcar a estação, desativa a identidade do computador no Auth. */
export async function revokeWorkstation(id: string, reason: string | null): Promise<void> {
  const { data, error } = await (supabase as any).functions.invoke("workstation-revoke", { body: { workstationId: id, reason } });
  if (error) {
    let message = "Não foi possível revogar o computador.";
    try { const body = await error.context?.json?.(); if (body?.error) message = String(body.error); } catch { /* mantém a mensagem padrão */ }
    throw new Error(message);
  }
  if (!data?.identityDisabled) throw new Error("Computador revogado, mas a identidade não foi desativada. Tente novamente.");
}
export const setWorkstationAgent = (id: string, agent: AgentKey, enabled: boolean) =>
  call<null>("workstations_set_agent_v1", { p_workstation_id: id, p_agent_key: agent, p_enabled: enabled });
export const saveWorkstationPolicy = (organizationId: string, policy: Partial<WorkstationPolicy>) =>
  call<WorkstationPolicy>("workstations_policy_save_v1", { p_organization_id: organizationId, p_policy: policy });
export const listWorkstationActivity = (organizationId: string, workstationId: string | null = null) =>
  call<WorkstationEvent[]>("workstations_activity_v1", { p_organization_id: organizationId, p_workstation_id: workstationId, p_limit: 100 });
export const listPresence = (organizationId: string, from: string, to: string) =>
  call<PresenceSummary[]>("workstations_presence_v1", { p_organization_id: organizationId, p_from: from, p_to: to });
export const getWorkstationInventory = (id: string) =>
  call<{ available: boolean; data?: Record<string, unknown>; updated_at?: string }>("workstations_inventory_v1", { p_workstation_id: id });
