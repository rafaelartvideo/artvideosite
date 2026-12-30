// Atualização da VPS pelo CRM. O banco autoriza (somente administração da Union) e só existem operações fixas.
import { supabase } from "@/lib/supabase";
import type { UpdateState } from "../domain/pbx-releases";

export type PbxRelease = { id: string; sequence: number; version: string; notes: string[]; commit_sha: string | null; published_at: string; withdrawn: boolean };
export type PbxUpdateHost = {
  id: string; name: string; auto_update: boolean; last_seen_at: string | null; installed_version: string | null; drift: string[];
  active: { id: string; action: "install" | "rollback"; state: UpdateState; detail: string | null; scheduled_for: string; automatic: boolean; cancel_requested: boolean; updated_at: string; version: string | null } | null;
};
export type PbxUpdateEntry = { id: string; name: string; action: "install" | "rollback"; state: UpdateState; detail: string | null; automatic: boolean; created_at: string; finished_at: string | null; version: string | null };
export type ReleaseOverview = { releases: PbxRelease[]; hosts: PbxUpdateHost[]; history: PbxUpdateEntry[] };

async function call<T>(name: string, args: Record<string, unknown>, fallback: string, signal?: AbortSignal) {
  const request = supabase.rpc(name, args);
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (!error) return { data: data as T, error: null };
  return { data: null, error: error.code === "23514" || error.code === "42501" ? error.message || fallback : fallback };
}
export const fetchReleaseOverview = (signal?: AbortSignal) => call<ReleaseOverview>("pbx_release_overview", {}, "Não foi possível consultar as atualizações.", signal);
export const requestVpsUpdate = (vps: string, release: string, scheduledFor: string | null) =>
  call<string>("pbx_request_vps_update", { p_vps: vps, p_release: release, p_scheduled_for: scheduledFor }, "Não foi possível pedir a atualização.");
export const requestVpsRollback = (vps: string) => call<string>("pbx_request_vps_rollback", { p_vps: vps }, "Não foi possível pedir a reversão.");
export const cancelVpsUpdate = (update: string) => call<null>("pbx_cancel_vps_update", { p_update: update }, "Não foi possível cancelar.");
export const setVpsAutoUpdate = (vps: string, enabled: boolean) => call<null>("pbx_set_vps_auto_update", { p_vps: vps, p_enabled: enabled }, "Não foi possível alterar a atualização automática.");
export const withdrawRelease = (release: string) => call<null>("pbx_withdraw_release", { p_release: release }, "Não foi possível retirar a versão.");
