import type { StationDiagnostics, StationHealth } from "../domain/health-format";
import { supabase } from "@/lib/supabase";
import type { CaptureList, LiveSessionRow, Overview, RemoteGrants, RemotePolicy, ScreenConfig, ScreenPolicy, ScreensOverview, StreamSettings } from "../domain/screens-format";
import type { QualityProfile } from "../domain/frame-protocol";
import type { UpdatePolicy, UpdatesOverview } from "../domain/updates-format";

const rpc = (supabase as any).rpc.bind(supabase) as (name: string, args?: Record<string, unknown>) => Promise<{ data: any; error: { message?: string } | null }>;
async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await rpc(name, args);
  if (error) throw new Error(error.message || "Falha ao consultar as telas das estações.");
  return data as T;
}
async function invoke<T>(name: string, body: Record<string, unknown>, fallback: string): Promise<T> {
  const { data, error } = await (supabase as any).functions.invoke(name, { body });
  if (error) {
    let message = fallback;
    try { const parsed = await error.context?.json?.(); if (parsed?.error) message = String(parsed.error); } catch { /* mantém a mensagem padrão */ }
    throw new Error(message);
  }
  return data as T;
}

export const getScreenConfig = (organizationId: string) => call<ScreenConfig>("workstation_screen_policy_get_v1", { p_organization_id: organizationId });
export const saveScreenPolicy = (organizationId: string, policy: Partial<ScreenPolicy>) => call<ScreenPolicy>("workstation_screen_policy_save_v1", { p_organization_id: organizationId, p_policy: policy });
export const setStationScreens = (workstationId: string, live: boolean | null, capture: boolean | null) =>
  call<null>("workstation_screen_station_set_v1", { p_workstation_id: workstationId, p_live: live, p_capture: capture });
export const saveStreamSettings = (organizationId: string, settings: Partial<StreamSettings>) => call<StreamSettings>("workstation_stream_settings_save_v1", { p_organization_id: organizationId, p_settings: settings });
export const requestStationUpdate = (organizationId: string, ids: string[]) => call<number>("workstation_update_request_v1", { p_organization_id: organizationId, p_workstation_ids: ids });
export const getOverview = (organizationId: string) => call<Overview>("workstations_overview_v1", { p_organization_id: organizationId });
export const getScreensOverview = (organizationId: string) => call<ScreensOverview>("workstation_screens_overview_v1", { p_organization_id: organizationId });
export const listLiveSessions = (organizationId: string) => call<LiveSessionRow[]>("workstation_live_sessions_v1", { p_organization_id: organizationId, p_limit: 50 });

export type LiveRequest = {
  session: string; topic: string; expires_at: string; workstation: string; mode?: "view" | "support"; grants?: Partial<RemoteGrants>;
  settings: { max_fps: number; max_width: number; quality: number; max_kbps: number; v2?: { fps: number; width: number; kbps: number; codec: string; preset: string; hw: boolean; adaptive: boolean; notice_mode: string } };
};
export const requestLive = (workstationId: string, monitor: number, profile: QualityProfile) =>
  call<LiveRequest>("workstation_live_request_v1", { p_workstation_id: workstationId, p_monitor: monitor, p_profile: profile });
/** Suporte remoto: sessão separada da visualização, que só executa algo depois de a pessoa no computador aceitar. */
export const requestRemoteSupport = (workstationId: string, monitor: number, profile: QualityProfile) =>
  call<LiveRequest>("workstation_remote_request_v1", { p_workstation_id: workstationId, p_monitor: monitor, p_profile: profile });
export const getRemotePolicy = (organizationId: string) => call<RemotePolicy>("workstation_remote_policy_get_v1", { p_organization_id: organizationId });
export const saveRemotePolicy = (organizationId: string, policy: Partial<RemotePolicy>) =>
  call<RemotePolicy>("workstation_remote_policy_save_v1", { p_organization_id: organizationId, p_policy: policy });
export const setStationRemote = (workstationId: string, allowed: boolean) =>
  call<null>("workstation_remote_station_set_v1", { p_workstation_id: workstationId, p_allowed: allowed });
export const endLive = (sessionId: string, reason: string) => call<null>("workstation_live_end_v1", { p_session_id: sessionId, p_reason: reason });
export const reportLive = (sessionId: string, stats: Record<string, unknown>) =>
  call<{ status: string; reason?: string | null; mode?: "view" | "support"; consent?: "granted" | "denied" | null; grants?: Partial<RemoteGrants> }>("workstation_live_report_v1", { p_session_id: sessionId, p_stats: stats });

export type IceConfig = { iceServers: RTCIceServer[]; icePolicy: "all" | "relay"; turn: { enabled: boolean; configured: boolean; reason: string | null }; expiresAt: number | null };
export const getIceConfig = (target: { sessionId: string } | { organizationId: string }) => invoke<IceConfig>("workstation-live-ice", target, "Não foi possível obter as credenciais de conexão.");

export type CaptureFilters = { workstationId?: string | null; windowsUser?: string; from?: string | null; to?: string | null; timeFrom?: string | null; timeTo?: string | null; before?: string | null };
export const listCaptures = (organizationId: string, filters: CaptureFilters) => call<CaptureList>("workstation_captures_list_v1", {
  p_organization_id: organizationId, p_workstation_id: filters.workstationId ?? null, p_windows_user: filters.windowsUser?.trim() || null,
  p_from: filters.from ?? null, p_to: filters.to ?? null, p_time_from: filters.timeFrom || null, p_time_to: filters.timeTo || null, p_before: filters.before ?? null, p_limit: 48,
});
export const viewCaptures = (organizationId: string, ids: string[]) =>
  invoke<{ items: { id: string; url: string | null }[]; expiresInSeconds: number }>("workstation-capture-access", { organizationId, action: "view", ids }, "Não foi possível abrir as capturas.");
export const deleteCaptures = (organizationId: string, ids: string[]) =>
  invoke<{ deleted: number }>("workstation-capture-access", { organizationId, action: "delete", ids }, "Não foi possível excluir as capturas.");

// Atualizações do aplicativo Windows (política, versões publicadas e estado por estação).
export const getUpdatesOverview = (organizationId: string) => call<UpdatesOverview>("workstation_updates_overview_v1", { p_organization_id: organizationId });
export const saveUpdatePolicy = (organizationId: string, policy: Partial<UpdatePolicy>) =>
  call<UpdatePolicy>("workstation_update_policy_save_v1", { p_organization_id: organizationId, p_policy: policy });
export const requestStationUpdateCheck = (organizationId: string, ids: string[]) =>
  call<number>("workstation_update_check_request_v1", { p_organization_id: organizationId, p_workstation_ids: ids });
/** Atualiza o histórico de versões a partir do GitHub (a função confere a assinatura de cada versão e limita a consulta a 1 vez a cada 10 min). */
export const getStationHealth = (organizationId: string) => call<{ stations: StationHealth[] }>("workstation_health_overview_v1", { p_organization_id: organizationId });
export const getStationDiagnostics = (workstationId: string) => call<StationDiagnostics>("workstation_diagnostics_v1", { p_workstation_id: workstationId });
export const requestStationLog = (workstationId: string) => call<null>("workstation_log_request_v1", { p_workstation_id: workstationId });
export const setStationPilot = (workstationId: string, pilot: boolean) => call<null>("workstation_update_pilot_set_v1", { p_workstation_id: workstationId, p_pilot: pilot });
export const refreshAppReleases = () => invoke<{ refreshed: boolean; reason?: string; count?: number }>("workstation-app-releases", {}, "Não foi possível consultar as versões publicadas.");
