import { useCallback, useEffect, useState } from "react";
import { fetchCentralProgress } from "./pbx-central";
import { isJobActive, nextProgressDelayMs, type CentralProgress } from "../domain/central-status";

/**
 * Estado real da central. Consulta uma vez ao abrir e só continua consultando
 * enquanto houver operação em andamento, com cadência adaptativa e pausa em aba oculta.
 */
export function useCentralProgress(organizationId: string | null, enabled = true) {
  const [progress, setProgress] = useState<CentralProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(value => value + 1), []);

  useEffect(() => { setProgress(null); setError(null); setLoading(true); }, [organizationId]);

  useEffect(() => {
    if (!organizationId || !enabled) { setLoading(false); return; }
    let cancelled = false;
    let polls = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const run = async () => {
      let result: Awaited<ReturnType<typeof fetchCentralProgress>>;
      try { result = await fetchCentralProgress(organizationId, { signal: controller.signal }); }
      catch { if (cancelled) return; result = { progress: null, error: "Consulta cancelada ou sem resposta." }; }
      if (cancelled) return;
      setLoading(false);
      if (result.error) {
        setError(result.error);
        // Uma consulta perdida não interrompe o acompanhamento de uma operação já iniciada.
        timer = setTimeout(run, 8_000);
        return;
      }
      setError(null);
      setProgress(result.progress);
      const p = result.progress;
      const active = Boolean(p && (isJobActive(p.job) || p.status === "pending" || p.status === "provisioning"));
      const delay = nextProgressDelayMs(polls++, active, typeof document !== "undefined" && document.hidden);
      if (delay !== null) timer = setTimeout(run, delay);
    };
    void run();
    return () => { cancelled = true; if (timer) clearTimeout(timer); controller.abort(); };
  }, [organizationId, enabled, revision]);

  return { progress, error, loading, refresh };
}
