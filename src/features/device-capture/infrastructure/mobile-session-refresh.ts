// Only explicit server revocation/expiry invalidates a mobile pairing.
export function isTerminalMobileSessionError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || "");
  return /conexão (?:expirou|foi encerrada)|sessão (?:móvel |de captura )?(?:inválida|expirada|não encontrada)|acesso.*(?:removido|não está mais disponível)|OS (?:já foi|está) encerrada|OS não pode mais ser editada|módulo de Ordens de Serviço não está disponível/i.test(message);
}

// Foreground only, one request at a time; resume immediately after camera/gallery.
export function startVisibleMobileRefresh(
  refresh: (isCancelled: () => boolean) => Promise<void>,
  intervalMs = 15000,
) {
  let cancelled = false;
  let busy = false;
  const run = async () => {
    if (cancelled || busy || document.visibilityState !== "visible") return;
    busy = true;
    try { await refresh(() => cancelled); }
    catch (error) { if (!cancelled) console.warn("[MOBILE SESSION] Refresh failed", error); }
    finally { busy = false; }
  };
  const wake = () => { void run(); };
  const interval = window.setInterval(wake, intervalMs);
  window.addEventListener("online", wake);
  document.addEventListener("visibilitychange", wake);
  wake();
  return () => {
    cancelled = true;
    window.clearInterval(interval);
    window.removeEventListener("online", wake);
    document.removeEventListener("visibilitychange", wake);
  };
}
