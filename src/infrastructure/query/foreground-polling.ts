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

  let timer: ReturnType<typeof globalThis.setInterval> | undefined;
  const pause = () => {
    if (timer === undefined) return;
    stopTimer(timer);
    timer = undefined;
  };
  const synchronizeVisibility = () => {
    if (controller.signal.aborted) return;
    if (page.visibilityState !== 'visible') {
      pause();
    } else if (timer === undefined) {
      timer = startTimer(tick, intervalMs);
      void tick();
    }
  };
  if (page.visibilityState === 'visible') timer = startTimer(tick, intervalMs);
  page.addEventListener('visibilitychange', synchronizeVisibility);
  return () => {
    controller.abort();
    pause();
    page.removeEventListener('visibilitychange', synchronizeVisibility);
  };
}
