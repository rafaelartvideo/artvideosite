// Sessão de métrica operacional no navegador.
//
// Leveza: nenhum estado React (sem re-render do formulário), cronometragem local com relógio monotônico,
// listeners passivos que só gravam o instante da última interação e checkpoints espaçados com totais cumulativos.
// Falhas de telemetria nunca chegam ao usuário nem bloqueiam o fluxo: todo erro é engolido aqui.
import { useCallback, useEffect, useMemo, useRef } from "react";
import { createIntervalMeter, nextCheckpointDelayMs, type IntervalMeter } from "../domain/interval-meter";
import { OPENING_POLICY_DEFAULTS, type OperationalMetricPolicy } from "../domain/metric-policy";
import {
  checkpointOpeningSession, checkpointOpeningSessionKeepalive, finishOpeningSession, refreshMetricsAccessToken,
  startOpeningSession, type FinishArgs, type SessionPayload,
} from "../infrastructure/operational-metrics.gateway";
import {
  clearStoredSession, enqueuePendingFinish, pendingFinishesFor, readStoredSession, resolvePendingFinish, writeStoredSession,
} from "../infrastructure/metric-session-store";

export type MetricSessionOptions = {
  processKey: "os_opening";
  organizationId: string | null | undefined;
  userId: string | null | undefined;
  /** Verdadeiro enquanto o formulário medido estiver aberto e visível. */
  active: boolean;
  steps: { initial: string; known: readonly string[] };
  source?: "manual" | "intake";
};

export type MetricSessionController = {
  /** Identificador do dono dos elementos marcados com data-metric-step. */
  ownerId: string;
  /** Atributos para marcar uma região do formulário como etapa. */
  stepProps: (step: string) => { "data-metric-step": string; "data-metric-owner": string };
  /** Chaves de operações do sistema em andamento (consulta, upload, salvamento). */
  setBusy: (keys: readonly string[]) => void;
  /** Contexto auxiliar (modal aberto a partir do formulário): interações em qualquer ponto contam nesta etapa. */
  setAuxStep: (step: string | null) => void;
  noteValidationError: () => void;
  noteSaveError: () => void;
  /** Chamar somente depois que o servidor confirmou a criação da OS. */
  complete: (serviceOrderId: string) => Promise<void>;
  cancel: () => void;
};

export const NOOP_METRIC_CONTROLLER: MetricSessionController = {
  ownerId: "", stepProps: step => ({ "data-metric-step": step, "data-metric-owner": "" }),
  setBusy: () => undefined, setAuxStep: () => undefined, noteValidationError: () => undefined, noteSaveError: () => undefined,
  complete: async () => undefined, cancel: () => undefined,
};

type Runtime = {
  meter: IntervalMeter;
  sessionId: string;
  seq: number;
  policy: OperationalMetricPolicy;
  registered: boolean;
  disabled: boolean;
  finished: boolean;
  starting: Promise<void> | null;
  sentCount: number;
  lastSentTotal: number;
  failures: number;
  validationErrors: number;
  saveErrors: number;
  timer: ReturnType<typeof setTimeout> | null;
  startTimer: ReturnType<typeof setTimeout> | null;
  t0: number;
  auxStep: string | null;
  org: string;
  user: string;
};

const nowMs = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
const newId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID()
  : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, char => { const r = Math.random() * 16 | 0; return (char === "x" ? r : (r & 3) | 8).toString(16); }));

export function useMetricSession(options: MetricSessionOptions): MetricSessionController {
  const { processKey, organizationId, userId, active, steps, source = "manual" } = options;
  const runtimeRef = useRef<Runtime | null>(null);
  const ownerId = useMemo(newId, []);
  const latestRef = useRef({ active, organizationId, userId, source });
  latestRef.current = { active, organizationId, userId, source };

  const payloadOf = (runtime: Runtime): SessionPayload => {
    const snapshot = runtime.meter.snapshot(nowMs());
    return {
      active_ms: snapshot.active_ms, idle_ms: snapshot.idle_ms, background_ms: snapshot.background_ms,
      processing_ms: snapshot.processing_ms, excluded_ms: snapshot.excluded_ms, steps: snapshot.steps,
      validation_errors: runtime.validationErrors, save_errors: runtime.saveErrors, source: latestRef.current.source,
    };
  };

  const register = useCallback((runtime: Runtime): Promise<void> => {
    if (runtime.registered || runtime.disabled || runtime.finished) return Promise.resolve();
    if (runtime.starting) return runtime.starting;
    runtime.starting = (async () => {
      try {
        await refreshMetricsAccessToken();
        const attempt = async () => startOpeningSession({
          organizationId: runtime.org, sessionId: runtime.sessionId, elapsedMs: nowMs() - runtime.t0, source: latestRef.current.source,
        });
        let result = await attempt();
        if (result.ok && result.data.enabled && result.data.closed) {
          runtime.sessionId = newId(); runtime.seq = 0; // sessão anterior encerrada: nova medição, sem perder o tempo local
          result = await attempt();
        }
        if (!result.ok) { runtime.failures++; return; }
        const data = result.data;
        if (!data.enabled) { runtime.disabled = true; clearStoredSession(processKey, runtime.org, runtime.user); return; }
        if (data.closed) { runtime.failures++; return; }
        runtime.registered = true; runtime.failures = 0;
        runtime.policy = data.policy;
        runtime.seq = Math.max(runtime.seq, Number(data.accumulated?.seq) || 0);
        runtime.meter.configure({
          idleThresholdMs: data.policy.idle_threshold_seconds * 1000,
          countBackground: data.policy.count_background, trackSteps: data.policy.track_steps,
        }, nowMs());
        if (data.resumed) {
          runtime.meter.absorb(data.accumulated);
          runtime.validationErrors += Number(data.accumulated?.validation_errors) || 0;
          runtime.saveErrors += Number(data.accumulated?.save_errors) || 0;
        }
        writeStoredSession(processKey, runtime.org, runtime.user, { sessionId: runtime.sessionId, seq: runtime.seq, savedAt: Date.now() });
      } catch { runtime.failures++; } finally { runtime.starting = null; }
    })();
    return runtime.starting;
  }, [processKey]);

  const sendCheckpoint = useCallback(async (runtime: Runtime, force = false) => {
    if (runtime.disabled || runtime.finished) return;
    if (!runtime.registered) { await register(runtime); if (!runtime.registered) return; }
    const payload = payloadOf(runtime);
    const total = (payload.active_ms || 0) + (payload.idle_ms || 0) + (payload.background_ms || 0) + (payload.processing_ms || 0);
    if (!force && total === runtime.lastSentTotal) return;
    runtime.seq += 1;
    void refreshMetricsAccessToken(); // mantém o token do envio de saída (keepalive) atualizado
    const result = await checkpointOpeningSession(runtime.sessionId, runtime.seq, payload);
    if (result.ok) {
      runtime.lastSentTotal = total; runtime.sentCount++; runtime.failures = 0;
      writeStoredSession(processKey, runtime.org, runtime.user, { sessionId: runtime.sessionId, seq: runtime.seq, savedAt: Date.now() });
    } else {
      runtime.failures++;
      if (!result.transient) runtime.disabled = true; // negado/incoerente: para de medir, não insiste
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [processKey, register]);

  const scheduleNext = useCallback((runtime: Runtime) => {
    if (runtime.timer) clearTimeout(runtime.timer);
    if (runtime.disabled || runtime.finished) return;
    const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
    const base = nextCheckpointDelayMs(runtime.sentCount, hidden);
    // Backoff exponencial em falhas (até 10 min) para nunca martelar o servidor.
    const delay = Math.min(600_000, base * Math.pow(2, Math.min(runtime.failures, 5)));
    runtime.timer = setTimeout(async () => {
      await sendCheckpoint(runtime);
      scheduleNext(runtime);
    }, delay);
  }, [sendCheckpoint]);

  const closeRuntime = useCallback((runtime: Runtime) => {
    if (runtime.timer) clearTimeout(runtime.timer);
    if (runtime.startTimer) clearTimeout(runtime.startTimer);
    runtime.timer = null; runtime.startTimer = null;
  }, []);

  // Reenvia encerramentos que falharam por conexão (sobrevivem à atualização da página).
  useEffect(() => {
    if (!userId) return;
    const flush = async () => {
      for (const item of pendingFinishesFor(userId)) {
        const result = await finishOpeningSession(item.args);
        resolvePendingFinish(item.args.sessionId, !result.ok && result.transient);
      }
    };
    void flush();
    window.addEventListener("online", flush);
    return () => window.removeEventListener("online", flush);
  }, [userId]);

  useEffect(() => {
    if (!active || !organizationId || !userId) return;
    const org = organizationId, user = userId;
    const t0 = nowMs();
    const stored = readStoredSession(processKey, org, user);
    const meter = createIntervalMeter({
      now: t0, idleThresholdMs: OPENING_POLICY_DEFAULTS.idle_threshold_seconds * 1000,
      countBackground: OPENING_POLICY_DEFAULTS.count_background, trackSteps: OPENING_POLICY_DEFAULTS.track_steps,
      initialStep: steps.initial,
    });
    const runtime: Runtime = {
      meter, sessionId: stored?.sessionId || newId(), seq: stored?.seq || 0, policy: OPENING_POLICY_DEFAULTS,
      registered: false, disabled: false, finished: false, starting: null, sentCount: 0, lastSentTotal: -1, failures: 0,
      validationErrors: 0, saveErrors: 0, timer: null, startTimer: null, t0, auxStep: null, org, user,
    };
    runtimeRef.current = runtime;

    const known = new Set(steps.known);
    let lastMoveAt = 0;
    const stepOf = (target: EventTarget | null) => {
      const element = (target as Element | null)?.closest?.("[data-metric-step]") as HTMLElement | null;
      if (!element || element.getAttribute("data-metric-owner") !== ownerId) return null;
      const step = element.getAttribute("data-metric-step") || "";
      return known.has(step) ? step : "other";
    };
    const onInteraction = (event: Event) => {
      if (runtime.finished) return;
      const step = stepOf(event.target) ?? runtime.auxStep;
      if (!step) return;
      const now = nowMs();
      runtime.meter.interact(now);
      if (event.type !== "wheel" && event.type !== "pointermove") runtime.meter.setStep(step, now);
    };
    const onMove = (event: Event) => {
      const now = nowMs();
      if (now - lastMoveAt < 500) return; // no máximo 2 verificações por segundo, só grava um instante
      lastMoveAt = now; onInteraction(event);
    };
    const onVisibility = () => {
      const hidden = document.visibilityState === "hidden";
      runtime.meter.setVisible(!hidden, nowMs());
      if (hidden) { void sendCheckpoint(runtime, true); } // um envio ao ocultar; depois cadência de 5 min
      scheduleNext(runtime);
    };
    const onPageHide = () => {
      if (runtime.finished || runtime.disabled || !runtime.registered) return;
      runtime.seq += 1;
      checkpointOpeningSessionKeepalive(runtime.sessionId, runtime.seq, payloadOf(runtime));
      writeStoredSession(processKey, org, user, { sessionId: runtime.sessionId, seq: runtime.seq, savedAt: Date.now() });
    };
    const opts: AddEventListenerOptions = { capture: true, passive: true };
    for (const type of ["pointerdown", "keydown", "focusin", "input", "touchstart"]) document.addEventListener(type, onInteraction, opts);
    document.addEventListener("wheel", onInteraction, opts);
    document.addEventListener("pointermove", onMove, opts);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);

    // Registro inicial adiado em 2 s: abrir e fechar na hora não gera registro. O tempo local já corre desde t0.
    runtime.startTimer = setTimeout(() => {
      void register(runtime).then(() => { void sendCheckpoint(runtime); scheduleNext(runtime); });
    }, 2000);

    return () => {
      for (const type of ["pointerdown", "keydown", "focusin", "input", "touchstart"]) document.removeEventListener(type, onInteraction, opts);
      document.removeEventListener("wheel", onInteraction, opts);
      document.removeEventListener("pointermove", onMove, opts);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      const wasRunning = !runtime.finished;
      closeRuntime(runtime);
      if (runtimeRef.current === runtime) runtimeRef.current = null;
      if (!wasRunning || runtime.disabled || !runtime.registered) return;
      const latest = latestRef.current;
      const switched = latest.active && (latest.organizationId !== org || latest.userId !== user);
      if (switched) {
        // Troca de empresa/usuário: encerra a medição anterior sem deixar sessão pendente.
        runtime.finished = true;
        clearStoredSession(processKey, org, user);
        void finishOpeningSession({ sessionId: runtime.sessionId, outcome: "cancelled", seq: runtime.seq + 1, payload: payloadOf(runtime), reason: "company_switch" });
      } else {
        // Saiu sem concluir nem cancelar: pausa. A sessão pode ser retomada até o prazo da política.
        runtime.seq += 1;
        checkpointOpeningSessionKeepalive(runtime.sessionId, runtime.seq, payloadOf(runtime));
        writeStoredSession(processKey, org, user, { sessionId: runtime.sessionId, seq: runtime.seq, savedAt: Date.now() });
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, organizationId, userId, processKey, ownerId]);

  const finish = useCallback(async (args: Omit<FinishArgs, "sessionId" | "seq" | "payload">) => {
    const runtime = runtimeRef.current;
    if (!runtime || runtime.finished || runtime.disabled) return;
    runtime.finished = true; closeRuntime(runtime);
    try {
      await register(runtime);
      if (!runtime.registered && !runtime.disabled) {
        await new Promise(resolve => setTimeout(resolve, 1500)); // uma segunda chance ao registro inicial
        await register(runtime);
      }
      if (!runtime.registered) return; // sem registro não há o que consolidar
      const full: FinishArgs = { ...args, sessionId: runtime.sessionId, seq: runtime.seq + 1, payload: payloadOf(runtime) };
      clearStoredSession(processKey, runtime.org, runtime.user);
      const result = await finishOpeningSession(full);
      if (!result.ok && result.transient) enqueuePendingFinish({ userId: runtime.user, organizationId: runtime.org, args: full });
    } catch { /* telemetria nunca interrompe a OS */ }
  }, [closeRuntime, processKey, register]);

  return useMemo<MetricSessionController>(() => ({
    ownerId,
    stepProps: step => ({ "data-metric-step": step, "data-metric-owner": ownerId }),
    setBusy: keys => { runtimeRef.current?.meter.setBusyKeys(keys, nowMs()); },
    setAuxStep: step => { const runtime = runtimeRef.current; if (runtime) { runtime.auxStep = step; if (step) { runtime.meter.interact(nowMs()); runtime.meter.setStep(step, nowMs()); } } },
    noteValidationError: () => { const runtime = runtimeRef.current; if (runtime) runtime.validationErrors++; },
    noteSaveError: () => { const runtime = runtimeRef.current; if (runtime) runtime.saveErrors++; },
    complete: serviceOrderId => finish({ outcome: "completed", serviceOrderId, reason: "saved" }),
    cancel: () => { void finish({ outcome: "cancelled", reason: "user_cancel" }); },
  }), [finish, ownerId]);
}
