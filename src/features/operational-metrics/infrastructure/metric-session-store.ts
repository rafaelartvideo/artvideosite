// Persistência local mínima da medição: id da sessão (por aba, sobrevive à atualização da página)
// e fila de encerramentos pendentes (sobrevive à perda de conexão). Nunca guarda conteúdo do formulário.
import type { FinishArgs } from "./operational-metrics.gateway";

const SESSION_PREFIX = "uw:opmetrics:session:";
const OUTBOX_KEY = "uw:opmetrics:outbox:v1";
const OUTBOX_MAX = 8;
const OUTBOX_MAX_AGE_MS = 7 * 24 * 3600 * 1000;
const OUTBOX_MAX_ATTEMPTS = 8;

export type StoredSession = { sessionId: string; seq: number; savedAt: number };
export type PendingFinish = { userId: string; organizationId: string; args: FinishArgs; createdAt: number; attempts: number };

const sessionKey = (processKey: string, organizationId: string, userId: string) => `${SESSION_PREFIX}${processKey}:${organizationId}:${userId}`;

export function readStoredSession(processKey: string, organizationId: string, userId: string): StoredSession | null {
  try {
    const raw = window.sessionStorage.getItem(sessionKey(processKey, organizationId, userId));
    if (!raw) return null;
    const value = JSON.parse(raw);
    if (typeof value?.sessionId !== "string" || !/^[0-9a-f-]{36}$/i.test(value.sessionId)) return null;
    return { sessionId: value.sessionId, seq: Math.max(0, Number(value.seq) || 0), savedAt: Number(value.savedAt) || 0 };
  } catch { return null; }
}
export function writeStoredSession(processKey: string, organizationId: string, userId: string, value: StoredSession) {
  try { window.sessionStorage.setItem(sessionKey(processKey, organizationId, userId), JSON.stringify(value)); } catch { /* armazenamento indisponível */ }
}
export function clearStoredSession(processKey: string, organizationId: string, userId: string) {
  try { window.sessionStorage.removeItem(sessionKey(processKey, organizationId, userId)); } catch { /* ignore */ }
}

function readOutbox(): PendingFinish[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(OUTBOX_KEY) || "[]");
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed.filter((item: PendingFinish) => item && item.args?.sessionId && now - Number(item.createdAt) < OUTBOX_MAX_AGE_MS && Number(item.attempts) < OUTBOX_MAX_ATTEMPTS);
  } catch { return []; }
}
function writeOutbox(items: PendingFinish[]) {
  try {
    if (!items.length) window.localStorage.removeItem(OUTBOX_KEY);
    else window.localStorage.setItem(OUTBOX_KEY, JSON.stringify(items.slice(-OUTBOX_MAX)));
  } catch { /* ignore */ }
}
export function enqueuePendingFinish(item: Omit<PendingFinish, "createdAt" | "attempts">) {
  const items = readOutbox().filter(existing => existing.args.sessionId !== item.args.sessionId);
  items.push({ ...item, createdAt: Date.now(), attempts: 0 });
  writeOutbox(items);
}
export function pendingFinishesFor(userId: string) { return readOutbox().filter(item => item.userId === userId); }
export function resolvePendingFinish(sessionId: string, retry: boolean) {
  const items = readOutbox();
  const next = items.flatMap(item => {
    if (item.args.sessionId !== sessionId) return [item];
    return retry ? [{ ...item, attempts: item.attempts + 1 }] : [];
  });
  writeOutbox(next);
}
