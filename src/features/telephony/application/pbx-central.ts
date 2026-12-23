import { supabase } from "@/lib/supabase";
import { pbxRequest, pbxOperationError } from "./pbx-request";
import { friendlyCentralError, normalizeProgress, type CentralActionKind, type CentralProgress } from "../domain/central-status";

type Rpc = { data: unknown; error: { message?: string; code?: string } | null };
type Options = { signal?: AbortSignal };

async function call(name: string, args: Record<string, unknown>, stage: string, options: Options): Promise<Rpc> {
  return pbxRequest(signal => supabase.rpc(name, args).abortSignal(signal) as unknown as PromiseLike<Rpc>, stage, options)
    .catch(error => (error instanceof DOMException && error.name === "AbortError" ? Promise.reject(error) : pbxOperationError(error)));
}

export type RequestResult = { ok: true; jobId: string | null; reused: boolean; alreadyActive: boolean } | { ok: false; message: string };

/** Pede uma operação da central. A chave de idempotência evita duplicidade em cliques repetidos e novas tentativas de rede. */
export async function requestCentralAction(organizationId: string, kind: CentralActionKind, idempotencyKey: string, options: Options = {}): Promise<RequestResult> {
  const { data, error } = await call("pbx_central_request", { p_organization_id: organizationId, p_kind: kind, p_idempotency_key: idempotencyKey }, "Central PABX", options);
  if (error) return { ok: false, message: friendlyCentralError(error) };
  const value = (data ?? {}) as Record<string, unknown>;
  return { ok: true, jobId: typeof value.job_id === "string" ? value.job_id : null, reused: value.reused === true, alreadyActive: value.already_active === true };
}

export async function fetchCentralProgress(organizationId: string, options: Options = {}): Promise<{ progress: CentralProgress | null; error: string | null }> {
  const { data, error } = await call("pbx_central_progress", { p_organization_id: organizationId }, "Estado da central", options);
  if (error) return { progress: null, error: friendlyCentralError(error) };
  const progress = normalizeProgress(data);
  return progress ? { progress, error: null } : { progress: null, error: "Resposta inesperada do servidor." };
}

export async function completeCentralSetup(organizationId: string, options: Options = {}): Promise<boolean> {
  const { error } = await call("pbx_central_complete_setup", { p_organization_id: organizationId }, "Configuração inicial", options);
  return !error;
}

export type InfraHost = {
  id: string; name: string; enabled: boolean; revoked: boolean; enrolled: boolean; last_seen_at: string | null; online: boolean;
  agent_version: string | null; asterisk_version: string | null; metrics: Record<string, unknown>; max_centrals: number;
  centrals_total: number; centrals_active: number; centrals_suspended: number; centrals_failed: number;
};
export type InfraCentral = {
  organization_id: string; organization_name: string; vps_id: string | null; status: string; stored_status: string; source: "provisioned" | "adopted"; is_platform: boolean;
  error: string | null; activated_at: string | null; last_seen_at: string | null;
};
export type InfraJob = {
  id: string; organization_id: string; organization_name: string; kind: string; status: string; attempt: number; max_attempts: number;
  error: string | null; created_at: string; finished_at: string | null; steps: { key: string; status: string; detail: string | null }[];
};
export type Infrastructure = { hosts: InfraHost[]; centrals: InfraCentral[]; jobs: InfraJob[] };

export async function fetchInfrastructure(options: Options = {}): Promise<{ data: Infrastructure | null; error: string | null }> {
  const { data, error } = await call("pbx_platform_infrastructure", {}, "Infraestrutura PABX", options);
  if (error) return { data: null, error: friendlyCentralError(error) };
  const value = data as Partial<Infrastructure> | null;
  if (!value || !Array.isArray(value.hosts) || !Array.isArray(value.centrals) || !Array.isArray(value.jobs)) return { data: null, error: "Resposta inesperada do servidor." };
  return { data: value as Infrastructure, error: null };
}

/** O token de instalação aparece uma única vez e não é guardado em lugar nenhum além do estado da tela. */
export async function registerVps(name: string, options: Options = {}): Promise<{ token: string; vpsId: string; expiresAt: string } | { error: string }> {
  const { data, error } = await call("pbx_vps_register", { p_name: name }, "Cadastro de VPS", options);
  const value = data as Record<string, unknown> | null;
  if (error || !value || typeof value.enrollment_token !== "string") return { error: friendlyCentralError(error) };
  return { token: value.enrollment_token, vpsId: String(value.vps_id), expiresAt: String(value.expires_at) };
}

export async function renewVpsEnrollment(vpsId: string, options: Options = {}) {
  const { data, error } = await call("pbx_vps_new_enrollment", { p_vps_id: vpsId }, "Token da VPS", options);
  const value = data as Record<string, unknown> | null;
  if (error || !value || typeof value.enrollment_token !== "string") return { error: friendlyCentralError(error) };
  return { token: value.enrollment_token, vpsId, expiresAt: String(value.expires_at) };
}

export async function setVpsEnabled(vpsId: string, enabled: boolean, options: Options = {}) {
  const { error } = await call("pbx_vps_set_enabled", { p_vps_id: vpsId, p_enabled: enabled }, "VPS", options);
  return error ? friendlyCentralError(error) : null;
}

export async function revokeVps(vpsId: string, options: Options = {}) {
  const { error } = await call("pbx_vps_revoke", { p_vps_id: vpsId }, "VPS", options);
  return error ? friendlyCentralError(error) : null;
}
