// Guarda central do horário de acesso para Edge Functions que operam com
// service role em nome de um usuário autenticado. Pura e sem dependências:
// recebe a chamada da RPC `employee_crm_access_guard_v1` por injeção, o que a
// torna testável em Node e reutilizável em Deno (ver access-hours-guard.ts).
import { outsideHoursMessage, mergeAccessIntervals } from "./access-schedule.mjs";

// Resultados "permitido" são reaproveitados por poucos segundos para não
// consultar o banco a cada requisição. Negações e falhas nunca são guardadas.
export const ACCESS_GUARD_CACHE_MS = 10_000;
const CACHE_LIMIT = 500;

export function createAccessGuard({ rpc, now = Date.now, ttlMs = ACCESS_GUARD_CACHE_MS }) {
  const cache = new Map();
  return async function checkAccess(userId, organizationId = null) {
    const user = String(userId ?? "");
    if (!user) return { allowed: false, unavailable: false, intervals: [] };
    const key = user + "|" + (organizationId ?? "");
    const cached = cache.get(key);
    if (cached && cached > now()) return { allowed: true, unavailable: false, intervals: [] };
    let answer;
    try {
      answer = await rpc(user, organizationId ?? null);
    } catch {
      return { allowed: false, unavailable: true, intervals: [] };
    }
    if (answer?.error || !answer?.data || typeof answer.data.allowed !== "boolean") {
      // Fail-closed: sem resposta confiável, a operação não segue.
      return { allowed: false, unavailable: true, intervals: [] };
    }
    if (answer.data.allowed) {
      if (cache.size >= CACHE_LIMIT) cache.clear();
      cache.set(key, now() + ttlMs);
      return { allowed: true, unavailable: false, intervals: [] };
    }
    cache.delete(key);
    return { allowed: false, unavailable: false, intervals: mergeAccessIntervals(answer.data.today_intervals) };
  };
}

/** Status HTTP e corpo JSON da recusa (ou null quando liberado). */
export function accessGuardDenial(result) {
  if (result.allowed) return null;
  if (result.unavailable) {
    return { status: 503, body: { error: "Não foi possível verificar seu expediente. Tente novamente.", code: "schedule_unavailable" } };
  }
  return {
    status: 403,
    body: { error: outsideHoursMessage(result.intervals), code: "outside_hours", today_intervals: result.intervals },
  };
}
