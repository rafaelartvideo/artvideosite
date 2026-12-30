// Janela destacada do Uni. A janela principal guarda o estado em memória e o entrega por
// postMessage (mesma origem): a URL leva só empresa, OS e modo, nunca token nem conversa.
export const UNI_WINDOW_PATH = "/admin/uni-janela";
export const UNI_WINDOW_NAME = "union-uni";
const PREFIX = "uni-window:";

export function uniWindowUrl({ organizationId, orderId, technicianContext, guided }) {
  const params = new URLSearchParams({ empresa: organizationId });
  if (orderId) params.set("os", orderId);
  if (technicianContext) params.set("tecnico", "1");
  if (guided) params.set("guiado", "1");
  return `${UNI_WINDOW_PATH}?${params}`;
}

/** O estado só volta para quem tem o mesmo usuário, empresa, OS e modo. */
export const uniContextKey = ({ userId, organizationId, orderId, technicianContext, guided }) =>
  [userId || "", organizationId, orderId || "", technicianContext ? "t" : "", guided ? "g" : ""].join(":");

/** Só caminhos internos do CRM podem ser abertos a pedido da janela destacada. */
export const isCrmPath = (path) => typeof path === "string" && /^\/admin(\/|\?|$)/.test(path) && !path.startsWith(UNI_WINDOW_PATH);

export function createUniWindowHost(env) {
  let popup = null, context = null, entry = null, handlers = {}, watch = null, recall = null, unlisten = null;
  let snapshot = { open: false, organizationId: null };
  const listeners = new Set();
  const emit = () => {
    snapshot = popup ? { open: true, organizationId: context.organizationId } : { open: false, organizationId: null };
    listeners.forEach((listener) => listener());
  };
  const post = (type, data) => popup?.postMessage({ type: PREFIX + type, ...data }, env.origin);
  const release = ({ returned }) => {
    if (!popup) return;
    const closing = popup, after = handlers;
    env.clearInterval(watch);
    env.clearTimeout(recall);
    unlisten?.();
    popup = null; context = null; handlers = {}; unlisten = null;
    if (!closing.closed) closing.close();
    emit();
    if (returned) after.onReturn?.();
  };
  const onMessage = (event) => {
    if (event.origin !== env.origin || event.source !== popup) return;
    const type = String(event.data?.type || "");
    if (type === PREFIX + "ready") post("handoff", { state: entry?.state ?? null });
    else if (type === PREFIX + "state" && entry) entry = { ...entry, state: event.data.state };
    else if (type === PREFIX + "return") {
      if (entry && event.data.state) entry = { ...entry, state: event.data.state };
      release({ returned: true });
      env.focus();
    } else if (type === PREFIX + "navigate" && isCrmPath(event.data.path)) {
      env.focus();
      handlers.navigate?.(event.data.path);
    }
  };
  return {
    /** Deve ser chamado dentro do clique, para o navegador não bloquear a janela. */
    detach(next, state, on = {}) {
      const opened = env.open(uniWindowUrl(next), UNI_WINDOW_NAME, "popup=yes,width=460,height=780");
      if (!opened) return false;
      if (popup) { env.clearInterval(watch); unlisten?.(); }
      popup = opened; context = next; entry = { key: uniContextKey(next), state }; handlers = on;
      unlisten = env.listen(onMessage);
      watch = env.setInterval(() => { if (popup?.closed) release({ returned: false }); }, 700);
      popup.focus?.();
      emit();
      return true;
    },
    focus: () => popup?.focus?.(),
    /** Pede o estado atual à janela; sem resposta, fecha com o último estado recebido. */
    bringBack() {
      if (!popup) return;
      post("recall", {});
      recall = env.setTimeout(() => release({ returned: true }), 800);
    },
    peek: (key) => (entry?.key === key && !popup ? entry.state : null),
    forget: (key) => { if (entry?.key === key && !popup) entry = null; },
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    snapshot: () => snapshot,
  };
}

export function createUniWindowGuest(env) {
  let latest = null, timer = null, unlisten = null;
  const opener = () => (env.opener && !env.opener.closed ? env.opener : null);
  const post = (type, data) => opener()?.postMessage({ type: PREFIX + type, ...data }, env.origin);
  return {
    connected: () => Boolean(opener()),
    /** Pede o estado à janela principal; sem resposta, começa uma conversa nova. */
    start(onHandoff) {
      let delivered = false, fallback = null;
      const deliver = (state) => {
        if (delivered) return;
        delivered = true;
        env.clearTimeout(fallback);
        latest = state;
        onHandoff(state);
      };
      unlisten = env.listen((event) => {
        if (event.origin !== env.origin || event.source !== env.opener) return;
        const type = String(event.data?.type || "");
        if (type === PREFIX + "handoff") deliver(event.data.state || null);
        else if (type === PREFIX + "recall") post("return", { state: latest });
      });
      fallback = env.setTimeout(() => deliver(null), opener() ? 2000 : 0);
      post("ready", {});
      return () => { env.clearTimeout(fallback); env.clearTimeout(timer); unlisten?.(); };
    },
    save(state) {
      latest = state;
      env.clearTimeout(timer);
      timer = env.setTimeout(() => post("state", { state: latest }), 300);
    },
    flush: () => { if (latest) post("state", { state: latest }); },
    goBack: () => { if (!opener()) return false; post("return", { state: latest }); return true; },
    navigate: (path) => { if (!opener() || !isCrmPath(path)) return false; post("navigate", { path }); return true; },
  };
}
