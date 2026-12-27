const DAY = 86_400_000;
const HISTORY_TTL = 30 * DAY;
export const MAX_WARM_MODULES = 3;

// Conservative subset of ordinary tenant routes; settings and detail pages
// must never mount their effects just because the user logged in.
const modules = {
  orders: ['/admin/orders', ['orders'], ['orders.view']],
  whatsapp: ['/admin/tools/union-whatsapp', ['whatsapp'], ['whatsapp.inbox.view', 'whatsapp.inbox.menu.view']],
  pbx: ['/admin/tools/union-pbx', ['pbx'], ['pbx.view']],
  customers: ['/admin/customers', ['customers', 'employees'], ['customers.view', 'customers.menu.view']],
  agenda: ['/admin/agenda', ['agenda'], ['agenda.view', 'agenda.menu.view']],
  dashboard: ['/admin/dashboard', ['dashboard'], ['dashboard.view']],
  technicianPanel: ['/admin/technician-panel', ['orders'], ['technician_panel.view']],
  inventory: ['/admin/inventory', ['inventory', 'products'], ['inventory.view']],
  sales: ['/admin/sales', ['sales'], ['sales.view']],
  pdv: ['/admin/pdv', ['pdv'], ['pdv.view']],
  finance: ['/admin/finance', ['finance'], ['finance.view']],
  fiscal: ['/admin/fiscal', ['fiscal'], ['fiscal.documents.view']],
  customerRequests: ['/admin/customer-requests', ['customer_requests'], ['customer_requests.view']],
  workItems: ['/admin/work-items', ['work_items'], ['work_items.view']],
  fieldTracking: ['/admin/field-map', ['field_tracking'], ['field_tracking.view']],
};

export function permittedWarmModules(hasModule, hasPermission) {
  return Object.entries(modules).filter(([key, [, flags, permissions]]) =>
    flags.some(hasModule) &&
    (key !== 'inventory' ? permissions.every(hasPermission) : hasPermission('inventory.view') || hasPermission('products.view'))
  ).map(([key]) => key);
}

export function moduleAtPath(path) {
  return Object.entries(modules).find(([, [base]]) => path === base || path.startsWith(base + '/'))?.[0] ?? null;
}

export function canPrefetchCode(env) {
  const connection = env?.navigator?.connection;
  return Boolean(env) && !env.document?.hidden && env.navigator?.onLine !== false && !connection?.saveData &&
    !['slow-2g', '2g', '3g'].includes(connection?.effectiveType);
}

export function usageStorageKey(userId, organizationId) {
  return 'union:admin-module-usage:v1:' + encodeURIComponent(userId) + ':' + encodeURIComponent(organizationId);
}

function recentScore(entry, now) {
  if (!entry || !Number.isFinite(entry.score) || !Number.isFinite(entry.at) || entry.score <= 0 ||
      entry.at > now || now - entry.at > HISTORY_TTL) return 0;
  return Math.min(20, entry.score) * 2 ** (-(now - entry.at) / (7 * DAY));
}

export function readUsage(env, scope, now = Date.now()) {
  try {
    const raw = JSON.parse(env.localStorage.getItem(scope) || '{}');
    return Object.fromEntries(Object.keys(modules).filter(key => recentScore(raw?.[key], now) > 0).map(key => [key, raw[key]]));
  } catch { return {}; }
}

export function recordModuleVisit(env, scope, key, now = Date.now()) {
  if (!Object.hasOwn(modules, key)) return;
  const history = readUsage(env, scope, now);
  history[key] = { score: Math.min(20, recentScore(history[key], now) + 1), at: now };
  try { env.localStorage.setItem(scope, JSON.stringify(history)); } catch { /* Optional optimization. */ }
}

export function rankWarmModules(history, allowed, now = Date.now()) {
  const ranked = allowed.map(key => ({ key, score: recentScore(history[key], now) }))
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score || history[b.key].at - history[a.key].at);
  // Start conservatively on a new device instead of guessing three modules.
  return ranked.length ? ranked.slice(0, MAX_WARM_MODULES) : allowed.slice(0, 1).map(key => ({ key, score: 0 }));
}

/**
 * One optional idle job at a time. No login await, no polling of the database.
 * Wait briefly for foreground queries/first render, then stop trying for this
 * visit. Cleanup prevents further work after navigation or access changes.
 */
export function scheduleAdaptiveWarmup({ eligible, candidates, state, isBusy, isHomeReady, preload, warmData }, env) {
  if (!eligible || !candidates.length || !canPrefetchCode(env)) return () => {};
  let cancelled = false, timer, idle;
  const stopAt = Date.now() + 12_000;
  const later = (delay = 350) => {
    if (!cancelled && Date.now() < stopAt) timer = env.setTimeout(schedule, delay);
  };
  function schedule() {
    if (cancelled || Date.now() >= stopAt || !canPrefetchCode(env)) return;
    if (isBusy() || env.navigator?.scheduling?.isInputPending?.()) return later();
    // Safari/older browsers: defer until Home is already painted.
    if (typeof env.requestIdleCallback !== 'function') {
      if (!isHomeReady()) return later();
      timer = env.setTimeout(() => void run(), 150);
      return;
    }
    idle = env.requestIdleCallback(deadline => {
      if (deadline.timeRemaining() < 8) return later();
      void run();
    });
  }
  async function run() {
    if (cancelled || Date.now() >= stopAt || !canPrefetchCode(env)) return;
    if (isBusy() || env.navigator?.scheduling?.isInputPending?.() || state.inFlight) return later();
    const ready = isHomeReady();
    const next = state.attempted.size < MAX_WARM_MODULES && candidates.find(entry => !state.attempted.has(entry.key));
    // At most one learned chunk while the shell is opening. Never compete
    // with Home's live requests; cold-start fallback waits for Home.
    if (next && !ready && (state.attempted.size > 0 || next.score < 1.5)) return later();
    if (next) {
      state.attempted.add(next.key);
      state.inFlight = true;
      try { await preload(next.key); } catch { /* Foreground import can retry. */ }
      finally { state.inFlight = false; }
      return later();
    }
    // Only the most-used module may prefetch a bounded first page, and only
    // after real repeated use. Never prefetch an entire workspace/history.
    const first = candidates[0];
    if (!state.dataStarted && first.score >= 1.5 && typeof warmData === 'function') {
      if (!ready) return later();
      state.dataStarted = true;
      state.inFlight = true;
      try { await warmData(first.key, () => !cancelled && canPrefetchCode(env) && !isBusy()); }
      catch { /* Foreground queries own error handling. */ }
      finally { state.inFlight = false; }
    }
  }
  later(200);
  return () => {
    cancelled = true;
    env.clearTimeout(timer);
    env.cancelIdleCallback?.(idle);
  };
}

// Compatibility for the original single-code warmup helper and its tests.
export function scheduleOrderCodeWarmup(eligible, preload, env) {
  if (!eligible || !canPrefetchCode(env) || !env.requestIdleCallback) return () => {};
  let cancelled = false;
  const id = env.requestIdleCallback(deadline => {
    if (cancelled || !canPrefetchCode(env) || deadline.timeRemaining() < 8) return;
    try { void Promise.resolve(preload()).catch(() => {}); } catch { /* Hover can retry. */ }
  });
  return () => { cancelled = true; env.cancelIdleCallback?.(id); };
}
