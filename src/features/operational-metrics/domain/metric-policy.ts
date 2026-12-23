// Política de métricas operacionais por empresa e processo. Espelha as validações do banco
// (os_opening_metrics_policy_save_v1); o servidor continua sendo a autoridade.

export type OperationalMetricPolicy = {
  enabled: boolean;
  idle_threshold_seconds: number;
  abandon_after_seconds: number;
  count_background: boolean;
  track_steps: boolean;
  record_abandoned: boolean;
  goal_total_seconds: number | null;
  goal_active_seconds: number | null;
  retention_days: number;
  version: number;
};

export const OPENING_POLICY_DEFAULTS: OperationalMetricPolicy = {
  enabled: true,
  idle_threshold_seconds: 60,
  abandon_after_seconds: 1800,
  count_background: true,
  track_steps: true,
  record_abandoned: true,
  goal_total_seconds: null,
  goal_active_seconds: null,
  retention_days: 90,
  version: 0,
};

export const OPENING_POLICY_LIMITS = {
  idle_threshold_seconds: { min: 10, max: 600 },
  abandon_after_seconds: { min: 300, max: 86400 },
  goal_seconds: { min: 30, max: 7200 },
  retention_days: { min: 7, max: 365 },
} as const;

const toInt = (value: unknown, fallback: number) => {
  const number = typeof value === "string" && value.trim() === "" ? NaN : Number(value);
  return Number.isFinite(number) ? Math.floor(number) : fallback;
};
const toGoal = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? Math.floor(number) : null;
};

export function normalizePolicy(raw: unknown): OperationalMetricPolicy {
  const source = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const flag = (key: keyof OperationalMetricPolicy) => typeof source[key] === "boolean" ? source[key] as boolean : OPENING_POLICY_DEFAULTS[key] as boolean;
  return {
    enabled: flag("enabled"),
    idle_threshold_seconds: toInt(source.idle_threshold_seconds, OPENING_POLICY_DEFAULTS.idle_threshold_seconds),
    abandon_after_seconds: toInt(source.abandon_after_seconds, OPENING_POLICY_DEFAULTS.abandon_after_seconds),
    count_background: flag("count_background"),
    track_steps: flag("track_steps"),
    record_abandoned: flag("record_abandoned"),
    goal_total_seconds: toGoal(source.goal_total_seconds),
    goal_active_seconds: toGoal(source.goal_active_seconds),
    retention_days: toInt(source.retention_days, OPENING_POLICY_DEFAULTS.retention_days),
    version: toInt(source.version, 0),
  };
}

export function validatePolicy(policy: OperationalMetricPolicy): string | null {
  const L = OPENING_POLICY_LIMITS;
  if (policy.idle_threshold_seconds < L.idle_threshold_seconds.min || policy.idle_threshold_seconds > L.idle_threshold_seconds.max)
    return "O tempo de inatividade deve ficar entre 10 e 600 segundos.";
  if (policy.abandon_after_seconds < L.abandon_after_seconds.min || policy.abandon_after_seconds > L.abandon_after_seconds.max)
    return "O prazo de abandono deve ficar entre 5 minutos e 24 horas.";
  if (policy.retention_days < L.retention_days.min || policy.retention_days > L.retention_days.max)
    return "A retenção deve ficar entre 7 e 365 dias.";
  for (const [value, label] of [[policy.goal_total_seconds, "tempo total"], [policy.goal_active_seconds, "tempo ativo"]] as const) {
    if (value !== null && (value < L.goal_seconds.min || value > L.goal_seconds.max))
      return `A meta de ${label} deve ficar entre 30 segundos e 2 horas.`;
  }
  if (policy.goal_total_seconds !== null && policy.goal_active_seconds !== null && policy.goal_active_seconds > policy.goal_total_seconds)
    return "A meta de tempo ativo não pode superar a meta de tempo total.";
  return null;
}

export function policyPayload(policy: OperationalMetricPolicy) {
  const { version: _version, ...rest } = policy;
  return rest;
}

export function policyChanged(a: OperationalMetricPolicy, b: OperationalMetricPolicy) {
  return JSON.stringify(policyPayload(a)) !== JSON.stringify(policyPayload(b));
}
