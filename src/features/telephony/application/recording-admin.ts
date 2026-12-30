// Administração dos limites de gravação (Union). Toda autorização é do banco.
import { supabase } from "@/lib/supabase";
import type { RecordingUsage } from "./recordings";

export type RecordingSettings = {
  recording_allowed: boolean; storage_source: "custom" | "plan"; retention_max_days: number; retention_unlimited: boolean;
  storage_max_bytes: number; storage_unlimited: boolean; max_duration_seconds: number; alert_percent: number;
};
export const DEFAULT_RECORDING_SETTINGS: RecordingSettings = {
  recording_allowed: true, storage_source: "custom", retention_max_days: 90, retention_unlimited: false,
  storage_max_bytes: 10737418240, storage_unlimited: false, max_duration_seconds: 7200, alert_percent: 80,
};
export type RecordingCompany = {
  id: string; name: string; settings: Partial<RecordingSettings> | null; plan_bytes: number | null; enabled: boolean;
  usage: Omit<RecordingUsage, "last_cleanup_at" | "last_cleanup_failure_at">;
};
export type RecordingAdmin = {
  companies: RecordingCompany[];
  platform: { ceiling_bytes: number; used_bytes: number };
  cleanup: { last_run_at: string | null; last_deleted_at: string | null; deleted_total: number; last_failure_at: string | null };
  orphan_objects: number; stale_uploads: number; stale_purges: number;
};

async function call<T>(name: string, args: Record<string, unknown>, fallback: string, signal?: AbortSignal) {
  const request = supabase.rpc(name, args);
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (!error) return { data: data as T, error: null };
  return { data: null, error: error.code === "23514" || error.code === "42501" ? error.message || fallback : fallback };
}
export const fetchRecordingAdmin = (signal?: AbortSignal) => call<RecordingAdmin>("pbx_recording_admin", {}, "Não foi possível carregar os limites.", signal);
export const setRecordingLimits = (organizationId: string, settings: RecordingSettings) =>
  call<null>("pbx_recording_set_limits", { p_org: organizationId, p_limits: settings }, "Não foi possível salvar os limites.");
export const setRecordingCeiling = (bytes: number) => call<null>("pbx_recording_set_ceiling", { p_bytes: bytes }, "Não foi possível salvar o teto.");
