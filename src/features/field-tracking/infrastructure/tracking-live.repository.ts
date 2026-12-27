import { supabase } from "@/lib/supabase";

export type LiveJourney = {
  shift_id: string; unit_id: string; started_at: string; driver_name: string; vehicle_name: string; plate: string;
  latitude: number | null; longitude: number | null; accuracy_m: number | null; speed_mps: number | null;
  battery_level: number | null; charging: boolean | null; last_seen_at: string | null; last_recorded_at: string | null;
  gps_enabled: boolean | null; location_permission: boolean | null; background_permission: boolean | null;
  battery_unrestricted: boolean | null; notifications: boolean | null; tracking_running: boolean | null;
  pending_count: number | null; app_version: string | null; reported_at: string | null;
  total_jobs: number; done_jobs: number; next_address: string | null;
};
export type LiveJourneys = { rows: LiveJourney[]; stale_after_s: number; signal_alerts: boolean; server_time: string };
export type TrackingSettings = {
  moving_interval_s: number; stationary_interval_s: number; distance_m: number; accuracy: "highest" | "high" | "medium";
  max_fix_accuracy_m: number; stale_after_s: number; retention_days: number; signal_alerts: boolean;
};

export type AppNotificationRow = {
  id: string; category: string; title: string; body: string; status: "pending" | "sending" | "sent" | "failed" | "skipped";
  attempts: number; last_error: string | null; created_at: string; sent_at: string | null; recipient: string;
};
export type DriverDevices = { driver_id: string; driver_name: string; devices: number; last_seen_at: string | null };
export type AppNotificationHistory = { rows: AppNotificationRow[]; drivers: DriverDevices[] };

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name as never, args as never);
  if (error) throw error;
  return data as T;
}

export const listLiveJourneys = (org: string) => rpc<LiveJourneys>("logistics_live_journeys_v1", { p_org: org });
export const getNotificationHistory = (org: string) => rpc<AppNotificationHistory>("app_push_history_v1", { p_org: org });
export const sendDriverNotice = (org: string, driverId: string, message: string) =>
  rpc<null>("logistics_send_driver_notice_v1", { p_org: org, p_driver: driverId, p_message: message });
export const getTrackingSettings = (org: string) => rpc<TrackingSettings>("logistics_tracking_settings_v1", { p_org: org });
export const saveTrackingSettings = (org: string, settings: TrackingSettings) =>
  rpc<TrackingSettings>("save_logistics_tracking_settings_v1", { p_org: org, p_settings: settings });
