import { supabase, supabaseUrl } from "@/lib/supabase";
import { publicAnonKey } from "../../../../utils/supabase/info";
import type { MeterTotals } from "../domain/interval-meter";
import { normalizePolicy, policyPayload, type OperationalMetricPolicy } from "../domain/metric-policy";

export type MetricResult<T> = { ok: true; data: T } | { ok: false; code: string; message: string; transient: boolean };

export type SessionPayload = Partial<MeterTotals> & { validation_errors?: number; save_errors?: number; source?: "manual" | "intake" };
export type StartResponse =
  | { enabled: false }
  | { enabled: true; closed: true; status: string }
  | { enabled: true; closed: false; resumed: boolean; session_id: string; policy: OperationalMetricPolicy; accumulated: Partial<MeterTotals> & { seq?: number; validation_errors?: number; save_errors?: number } };
export type FinishOutcome = "completed" | "cancelled";
export type FinishArgs = {
  sessionId: string; outcome: FinishOutcome; seq: number; payload: SessionPayload;
  serviceOrderId?: string | null; reason?: "saved" | "user_cancel" | "navigation" | "company_switch" | null;
};

const rpc = (supabase as any).rpc.bind(supabase) as (name: string, args?: Record<string, unknown>) => Promise<{ data: any; error: any }>;

function classify(error: any): MetricResult<never> {
  const code = String(error?.code || "");
  const message = String(error?.message || "");
  // Rede, 5xx e token expirado são transitórios; negações do servidor (42501, 22023, 23505, 55000) não se repetem.
  const transient = !code || code.startsWith("PGRST3") || /fetch|network|timeout|jwt/i.test(message) || (/^5\d\d$/.test(code));
  return { ok: false, code, message, transient };
}

async function call<T>(name: string, args: Record<string, unknown>): Promise<MetricResult<T>> {
  try {
    const { data, error } = await rpc(name, args);
    if (error) return classify(error);
    return { ok: true, data: data as T };
  } catch (error) {
    return classify(error);
  }
}

export const startOpeningSession = (args: { organizationId: string; sessionId: string; elapsedMs: number; source: "manual" | "intake" }) =>
  call<StartResponse>("os_opening_metrics_start_v1", {
    p_organization_id: args.organizationId, p_session_id: args.sessionId,
    p_elapsed_ms: Math.max(0, Math.min(10_000, Math.round(args.elapsedMs))), p_source: args.source,
  }).then(result => result.ok && (result.data as any)?.policy ? { ...result, data: { ...(result.data as any), policy: normalizePolicy((result.data as any).policy) } as StartResponse } : result);

export const checkpointOpeningSession = (sessionId: string, seq: number, payload: SessionPayload) =>
  call<{ ok: boolean; status: string }>("os_opening_metrics_checkpoint_v1", { p_session_id: sessionId, p_seq: seq, p_payload: payload });

export const finishOpeningSession = (args: FinishArgs) =>
  call<{ ok: boolean; status: string }>("os_opening_metrics_finish_v1", {
    p_session_id: args.sessionId, p_outcome: args.outcome, p_seq: args.seq, p_payload: args.payload,
    p_service_order_id: args.serviceOrderId ?? null, p_reason: args.reason ?? null,
  });

// Última tentativa ao descarregar a página: fetch com keepalive e o token já conhecido (sem await no fechamento).
let cachedAccessToken: string | null = null;
export async function refreshMetricsAccessToken() {
  try {
    const { data } = await supabase.auth.getSession();
    cachedAccessToken = data.session?.access_token ?? null;
  } catch { cachedAccessToken = null; }
}
export function checkpointOpeningSessionKeepalive(sessionId: string, seq: number, payload: SessionPayload) {
  if (!cachedAccessToken) return;
  try {
    void fetch(`${supabaseUrl}/rest/v1/rpc/os_opening_metrics_checkpoint_v1`, {
      method: "POST", keepalive: true,
      headers: { "Content-Type": "application/json", apikey: publicAnonKey, Authorization: `Bearer ${cachedAccessToken}` },
      body: JSON.stringify({ p_session_id: sessionId, p_seq: seq, p_payload: payload }),
    }).catch(() => undefined);
  } catch { /* melhor esforço */ }
}

export const fetchOpeningPolicy = async (organizationId: string): Promise<MetricResult<OperationalMetricPolicy>> => {
  const result = await call<unknown>("os_opening_metrics_policy_get_v1", { p_organization_id: organizationId });
  return result.ok ? { ok: true, data: normalizePolicy(result.data) } : result;
};
export const saveOpeningPolicy = async (organizationId: string, policy: OperationalMetricPolicy): Promise<MetricResult<OperationalMetricPolicy>> => {
  const result = await call<unknown>("os_opening_metrics_policy_save_v1", { p_organization_id: organizationId, p_policy: policyPayload(policy) });
  return result.ok ? { ok: true, data: normalizePolicy(result.data) } : result;
};

export type OpeningFilters = { userId?: string | null; intakeMode?: string | null; customerKind?: string | null; equipmentState?: string | null; outcome?: string | null };
export type OpeningOverview = {
  policy: OperationalMetricPolicy;
  counts: { started: number; completed: number; cancelled: number; abandoned: number; interrupted: number; in_progress: number };
  durations: { n: number; suppressed?: boolean; avg_total_ms: number | null; avg_active_ms: number | null; avg_idle_ms: number | null; avg_background_ms: number | null; avg_processing_ms: number | null; min_total_ms: number | null; max_total_ms: number | null; median_total_ms: number | null; p75_total_ms: number | null; p90_total_ms: number | null; p95_total_ms: number | null; median_active_ms: number | null; p90_active_ms: number | null };
  goals: { total_n: number; total_ok: number; active_n: number; active_ok: number };
  steps: Array<{ key: string; avg_ms: number | null; avg_active_ms: number | null }>;
  by_kind: Array<{ order_type: string; intake_mode: string; completed: number; avg_total_ms: number | null; avg_active_ms: number | null; median_total_ms: number | null }>;
  by_user: Array<{ user_id: string; name: string | null; started: number; completed: number; cancelled: number; abandoned: number; avg_total_ms: number | null; avg_active_ms: number | null; median_total_ms: number | null }> | null;
  series: Array<{ bucket: string; started: number; completed: number; abandoned: number; avg_total_ms: number | null; avg_active_ms: number | null }>;
  users_visible: boolean;
};
export type OpeningSessionRow = {
  id: string; user_id: string; user_name: string | null; started_at: string; ended_at: string | null; status: string;
  total_ms: number; active_ms: number; order_type: string | null; intake_mode: string | null; customer_kind: string | null;
  equipment_state: string | null; service_order_id: string | null; os_number: string | null; source: string;
};
export type OrderOpeningMetrics = {
  available: boolean; session_id?: string; user_id?: string; user_name?: string | null; started_at?: string; ended_at?: string | null;
  total_ms?: number; active_ms?: number; idle_ms?: number; background_ms?: number; processing_ms?: number; excluded_ms?: number;
  interrupted_gap_ms?: number; steps?: Record<string, { a: number; i: number; b: number; p: number }>;
  validation_errors?: number; save_errors?: number; resume_count?: number; source?: string; order_type?: string | null;
  intake_mode?: string | null; customer_kind?: string | null; equipment_state?: string | null;
  goal_total_seconds?: number | null; goal_active_seconds?: number | null; track_steps?: boolean; count_background?: boolean;
};

export const fetchOpeningOverview = (args: { organizationId: string; from: string; to: string; granularity: "day" | "week" | "month"; filters: OpeningFilters }) =>
  call<OpeningOverview>("os_opening_metrics_overview_v1", {
    p_organization_id: args.organizationId, p_from: args.from, p_to: args.to, p_granularity: args.granularity,
    p_user_id: args.filters.userId || null, p_intake_mode: args.filters.intakeMode || null, p_customer_kind: args.filters.customerKind || null,
    p_equipment_state: args.filters.equipmentState || null, p_outcome: args.filters.outcome || null,
  });
export const fetchOpeningSessions = (args: { organizationId: string; from: string; to: string; filters: OpeningFilters; limit?: number; cursor?: { startedAt: string; id: string } | null }) =>
  call<{ items: OpeningSessionRow[]; has_more: boolean }>("os_opening_metrics_sessions_v1", {
    p_organization_id: args.organizationId, p_from: args.from, p_to: args.to,
    p_user_id: args.filters.userId || null, p_intake_mode: args.filters.intakeMode || null, p_customer_kind: args.filters.customerKind || null,
    p_equipment_state: args.filters.equipmentState || null, p_outcome: args.filters.outcome || null,
    p_limit: args.limit ?? 25, p_cursor_started_at: args.cursor?.startedAt ?? null, p_cursor_id: args.cursor?.id ?? null,
  });
export const fetchOrderOpeningMetrics = (orderId: string) => call<OrderOpeningMetrics>("os_opening_metrics_get_for_order_v1", { p_order_id: orderId });
