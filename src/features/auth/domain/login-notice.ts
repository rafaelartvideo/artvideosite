// Aviso exibido na tela de login após uma saída automática (ex.: fim do horário
// de acesso). Gravado também no localStorage para que a aba que recebe o
// SIGNED_OUT antes do próprio temporizador mostre o mesmo motivo.
export const LOGIN_NOTICE_KEY = "unionworld:login:notice";
const SHARED_NOTICE_TTL_MS = 2 * 60_000;

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function safeStorage(kind: "sessionStorage" | "localStorage"): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window[kind];
  } catch {
    return null; // Storage pode estar desabilitado.
  }
}

export function writeLoginNotice(message: string, now = Date.now()) {
  try { safeStorage("sessionStorage")?.setItem(LOGIN_NOTICE_KEY, message); } catch { /* opcional */ }
  try { safeStorage("localStorage")?.setItem(LOGIN_NOTICE_KEY, JSON.stringify({ message, at: now })); } catch { /* opcional */ }
}

/** Lê e consome o aviso (uma única exibição). */
export function takeLoginNotice(now = Date.now()): string {
  let message = "";
  try {
    const session = safeStorage("sessionStorage");
    message = session?.getItem(LOGIN_NOTICE_KEY) || "";
    session?.removeItem(LOGIN_NOTICE_KEY);
  } catch { /* opcional */ }
  try {
    const shared = safeStorage("localStorage");
    const raw = shared?.getItem(LOGIN_NOTICE_KEY);
    shared?.removeItem(LOGIN_NOTICE_KEY);
    if (!message && raw) {
      const parsed = JSON.parse(raw) as { message?: unknown; at?: unknown };
      if (typeof parsed.message === "string" && typeof parsed.at === "number"
        && now - parsed.at >= 0 && now - parsed.at <= SHARED_NOTICE_TTL_MS) {
        message = parsed.message;
      }
    }
  } catch { /* opcional */ }
  return message;
}
