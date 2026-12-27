// Medidor de intervalos do navegador (puro, sem DOM e sem relógio próprio).
//
// Todo intervalo entre dois eventos pertence a UMA categoria e a UMA etapa:
//   background  — a aba/janela estava oculta (ou é descartada quando a política não conta segundo plano);
//   processing  — o sistema estava ocupado (consulta, upload, salvamento): espera do sistema, não do usuário;
//   active      — o usuário interagiu há menos de `idleThresholdMs`;
//   idle        — o usuário não interagiu há mais de `idleThresholdMs`.
// Precedência: segundo plano > processamento > ativo/inativo. Assim nunca há dupla contagem.
//
// O chamador injeta `now` (relógio monotônico, ex.: performance.now()). Nada aqui guarda conteúdo digitado:
// apenas o instante da última interação e totais acumulados.

export type MeterStepTotals = { a: number; i: number; b: number; p: number };
export type MeterTotals = {
  active_ms: number;
  idle_ms: number;
  background_ms: number;
  processing_ms: number;
  excluded_ms: number;
  steps: Record<string, MeterStepTotals>;
};
export type MeterOptions = {
  now: number;
  idleThresholdMs: number;
  countBackground: boolean;
  trackSteps: boolean;
  initialStep: string;
  initial?: Partial<MeterTotals> | null;
};
export type IntervalMeter = {
  interact(now: number): void;
  setStep(step: string, now: number): void;
  setVisible(visible: boolean, now: number): void;
  beginBusy(key: string, now: number): void;
  endBusy(key: string, now: number): void;
  setBusyKeys(keys: readonly string[], now: number): void;
  configure(settings: Partial<Pick<MeterOptions, "idleThresholdMs" | "countBackground" | "trackSteps">>, now: number): void;
  absorb(previous: Partial<MeterTotals>): void;
  snapshot(now: number): MeterTotals & { total_ms: number };
  currentStep(): string;
};

const emptyStep = (): MeterStepTotals => ({ a: 0, i: 0, b: 0, p: 0 });

export function createIntervalMeter(options: MeterOptions): IntervalMeter {
  let idleThresholdMs = Math.max(1000, options.idleThresholdMs);
  let countBackground = options.countBackground;
  let trackSteps = options.trackSteps;
  let lastTick = options.now;
  let lastInteraction = options.now;
  let visible = true;
  let step = options.initialStep;
  const busy = new Set<string>();
  const totals = { active: 0, idle: 0, background: 0, processing: 0, excluded: 0 };
  const steps = new Map<string, MeterStepTotals>();
  const addTotals = (previous: Partial<MeterTotals> | null | undefined) => {
    if (!previous) return;
    totals.active += Math.max(0, Number(previous.active_ms) || 0);
    totals.idle += Math.max(0, Number(previous.idle_ms) || 0);
    totals.background += Math.max(0, Number(previous.background_ms) || 0);
    totals.processing += Math.max(0, Number(previous.processing_ms) || 0);
    totals.excluded += Math.max(0, Number(previous.excluded_ms) || 0);
    for (const [key, value] of Object.entries(previous.steps || {})) {
      const bucket = steps.get(key) || emptyStep();
      bucket.a += Number(value?.a) || 0; bucket.i += Number(value?.i) || 0;
      bucket.b += Number(value?.b) || 0; bucket.p += Number(value?.p) || 0;
      steps.set(key, bucket);
    }
  };
  addTotals(options.initial);

  const stepBucket = () => {
    let bucket = steps.get(step);
    if (!bucket) { bucket = emptyStep(); steps.set(step, bucket); }
    return bucket;
  };

  const advance = (now: number) => {
    // Relógio monotônico nunca regride; se regredir (valor inválido), o intervalo é ignorado.
    if (!Number.isFinite(now) || now <= lastTick) { if (Number.isFinite(now) && now < lastTick) lastTick = now; return; }
    const dt = now - lastTick;
    const bucket = trackSteps ? stepBucket() : null;
    if (!visible) {
      if (countBackground) { totals.background += dt; if (bucket) bucket.b += dt; }
      else totals.excluded += dt;
    } else if (busy.size > 0) {
      totals.processing += dt; if (bucket) bucket.p += dt;
    } else {
      const idleStart = lastInteraction + idleThresholdMs;
      const activePart = Math.max(0, Math.min(now, idleStart) - lastTick);
      const idlePart = dt - activePart;
      totals.active += activePart; totals.idle += idlePart;
      if (bucket) { bucket.a += activePart; bucket.i += idlePart; }
    }
    lastTick = now;
  };

  return {
    interact(now) { advance(now); lastInteraction = Math.max(lastInteraction, Math.min(now, lastTick)); },
    setStep(next, now) { if (next === step) return; advance(now); step = next; },
    setVisible(next, now) {
      if (next === visible) return;
      advance(now); visible = next;
      if (next) lastInteraction = lastTick; // voltar à aba conta como presença
    },
    beginBusy(key, now) { if (busy.has(key)) return; advance(now); busy.add(key); },
    endBusy(key, now) {
      if (!busy.has(key)) return;
      advance(now); busy.delete(key);
      if (busy.size === 0) lastInteraction = lastTick; // o sistema devolveu o controle ao usuário
    },
    setBusyKeys(keys, now) {
      const next = new Set(keys);
      if (next.size === busy.size && [...next].every(key => busy.has(key))) return;
      advance(now);
      busy.clear(); next.forEach(key => busy.add(key));
      if (busy.size === 0) lastInteraction = lastTick;
    },
    configure(settings, now) {
      advance(now);
      if (typeof settings.idleThresholdMs === "number") idleThresholdMs = Math.max(1000, settings.idleThresholdMs);
      if (typeof settings.countBackground === "boolean") countBackground = settings.countBackground;
      if (typeof settings.trackSteps === "boolean") trackSteps = settings.trackSteps;
    },
    absorb(previous) { addTotals(previous); },
    snapshot(now) {
      advance(now);
      const out: Record<string, MeterStepTotals> = {};
      steps.forEach((value, key) => {
        const rounded = { a: Math.round(value.a), i: Math.round(value.i), b: Math.round(value.b), p: Math.round(value.p) };
        if (rounded.a + rounded.i + rounded.b + rounded.p > 0) out[key] = rounded;
      });
      const active_ms = Math.round(totals.active), idle_ms = Math.round(totals.idle);
      const background_ms = Math.round(totals.background), processing_ms = Math.round(totals.processing);
      return {
        active_ms, idle_ms, background_ms, processing_ms, excluded_ms: Math.round(totals.excluded), steps: out,
        total_ms: active_ms + idle_ms + background_ms + processing_ms,
      };
    },
    currentStep() { return step; },
  };
}

// Checkpoints adaptativos: poucos no início (captura sessões curtas), espaçados depois,
// e ainda mais raros com a aba oculta. Nunca há requisição por segundo, clique ou tecla.
export function nextCheckpointDelayMs(sentCount: number, hidden: boolean) {
  if (hidden) return 300_000;
  const schedule = [15_000, 30_000, 60_000, 120_000];
  return schedule[Math.min(Math.max(0, sentCount), schedule.length - 1)];
}

export function totalsChanged(previous: { total_ms?: number } | null, next: { total_ms: number }) {
  return !previous || (previous.total_ms ?? -1) !== next.total_ms;
}
