type ForegroundPollingOptions = {
  canRun?: () => boolean;
  document?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
  setInterval?: typeof globalThis.setInterval;
  clearInterval?: typeof globalThis.clearInterval;
};

/** Runs a fallback read while visible, with one request in flight and scoped cleanup. */
export function startForegroundPolling(
  intervalMs: number,
  read: (signal: AbortSignal) => Promise<void>,
  options: ForegroundPollingOptions = {},
) {
  const page = options.document ?? document;
  const startTimer = options.setInterval ?? ((callback, delay) => setInterval(callback, delay));
  const stopTimer = options.clearInterval ?? (timer => clearInterval(timer));
  const controller = new AbortController();
  let pending = false;

  const tick = async () => {
    if (controller.signal.aborted || pending || page.visibilityState !== 'visible' || options.canRun?.() === false) return;
    pending = true;
    try {
      await read(controller.signal);
    } catch {
      // Keep the last successful snapshot. The next eligible tick retries.
    } finally {
      pending = false;
    }
  };

  const timer = startTimer(tick, intervalMs);
  page.addEventListener('visibilitychange', tick);
  return () => {
    controller.abort();
    stopTimer(timer);
    page.removeEventListener('visibilitychange', tick);
  };
}
