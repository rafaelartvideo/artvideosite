import type { AccessInterval } from "./access-schedule.mjs";

export type AccessGuardResult = { allowed: boolean; unavailable: boolean; intervals: AccessInterval[] };
export type AccessGuardRpc = (userId: string, organizationId: string | null) => Promise<{ data?: any; error?: unknown }>;
export const ACCESS_GUARD_CACHE_MS: number;
export function createAccessGuard(options: { rpc: AccessGuardRpc; now?: () => number; ttlMs?: number }):
  (userId: string, organizationId?: string | null) => Promise<AccessGuardResult>;
export function accessGuardDenial(result: AccessGuardResult):
  { status: number; body: { error: string; code: string; today_intervals?: AccessInterval[] } } | null;
