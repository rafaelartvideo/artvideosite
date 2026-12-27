// One budget for all Presence publishers using the browser's shared Supabase client.
// Supabase limits track/untrack to five calls per connection per 30 seconds.
// Ten-second spacing leaves headroom for reconnects and other protocol activity.
export const PRESENCE_MIN_INTERVAL_MS = 10_000;

type Clock = {
  now: () => number;
  set: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>;
  clear: (timer: ReturnType<typeof setTimeout>) => void;
};
export function createPresenceBudget(clock: Clock = {
  now: () => performance.now(),
  set: (callback, delay) => setTimeout(callback, delay),
  clear: timer => clearTimeout(timer),
}) {
  const pending = new Map<symbol, () => void>();
  let lastSent = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function flush() {
    if (timer !== undefined || !pending.size) return;
    const delay = Math.max(0, PRESENCE_MIN_INTERVAL_MS - (clock.now() - lastSent));
    if (delay > 0) {
      timer = clock.set(() => { timer = undefined; flush(); }, delay);
      return;
    }
    const next = pending.entries().next().value;
    if (!next) return;
    const [key, send] = next;
    pending.delete(key);
    lastSent = clock.now();
    try { send(); } finally { flush(); }
  }
  return {
    enqueue(key: symbol, send: () => void) { pending.set(key, send); flush(); },
    cancel(key: symbol) {
      pending.delete(key);
      if (!pending.size && timer !== undefined) { clock.clear(timer); timer = undefined; }
    },
  };
}
const sharedPresenceBudget = createPresenceBudget();

// Only the most recent state is sent. Rejoins advertise again, subject to the
// same budget. No periodic heartbeat/polling or database writes are added.
export function createPresencePublisher<T extends string>(
  send: (value: T) => PromiseLike<string>,
  budget = sharedPresenceBudget,
) {
  const key = Symbol("presence");
  let desired: T | undefined;
  let sent: T | undefined;
  let ready = false;
  let disposed = false;
  let generation = 0;
  let retried = false;
  function schedule() {
    if (disposed || !ready || desired === undefined || desired === sent) {
      budget.cancel(key);
      return;
    }
    budget.enqueue(key, () => {
      if (disposed || !ready || desired === undefined || desired === sent) return;
      const value = desired;
      const revision = generation;
      sent = value;
      const failed = () => {
        if (disposed || !ready || generation !== revision || desired !== value || sent !== value || retried) return;
        retried = true;
        sent = undefined;
        schedule();
      };
      try {
        void Promise.resolve(send(value)).then(result => { if (result !== "ok") failed(); }, failed);
      } catch { failed(); }
    });
  }
  return {
    update(value: T) {
      if (disposed || desired === value) return;
      desired = value;
      retried = false;
      schedule();
    },
    setReady(next: boolean) {
      if (disposed || next === ready) return;
      ready = next;
      generation++;
      sent = undefined;
      retried = false;
      schedule();
    },
    dispose() {
      disposed = true;
      generation++;
      budget.cancel(key);
    },
  };
}
