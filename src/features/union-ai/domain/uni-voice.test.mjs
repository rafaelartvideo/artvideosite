// Voz do Uni com o navegador simulado (relógio, microfone, gravador e sintetizador falsos).
import test from "node:test";
import assert from "node:assert/strict";
import { createRecorder, createSpeaker, speechChunks, microphoneError, recordingMime, MAX_RECORDING_MS, VOICE_LIMITS } from "./uni-voice.mjs";

const flush = () => new Promise(resolve => setImmediate(resolve));

function browser({ permission = "granted", stopEvent = true, data = true, amplitude = 40, meter = true, startThrows = false } = {}) {
  let now = 0, ids = 0;
  const timers = new Map(), tracks = [], contexts = [], recorders = [];
  const add = (fn, ms, repeat) => { const id = ++ids; timers.set(id, { fn, at: now + ms, ms, repeat }); return id; };
  const advance = ms => {
    const end = now + ms;
    for (;;) {
      const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      const [id, timer] = next; now = timer.at;
      if (timer.repeat) timer.at += timer.ms; else timers.delete(id);
      timer.fn();
    }
    now = end;
  };
  let grant;
  class Recorder {
    static isTypeSupported(type) { return type.startsWith("audio/webm"); }
    constructor(stream, options) { this.stream = stream; this.mimeType = options.mimeType; this.state = "inactive"; this.stops = 0; recorders.push(this); }
    start(slice) { if (startThrows) throw Error("no"); this.state = "recording"; this.slice = slice; if (data) this.ondataavailable?.({ data: { size: 100 } }); }
    stop() { this.stops++; this.state = "inactive"; if (stopEvent) this.onstop?.(); }
  }
  class Context {
    constructor() { this.state = "running"; this.closed = false; contexts.push(this); }
    resume() { return Promise.resolve(); }
    close() { this.closed = true; return Promise.resolve(); }
    createMediaStreamSource() { return { connect() {} }; }
    createAnalyser() { return { getByteTimeDomainData: samples => samples.forEach((_, i) => samples[i] = 128 + (i % 2 ? amplitude : -amplitude)) }; }
  }
  const stream = () => { const track = { stopped: false, stop() { this.stopped = true; } }; tracks.push(track); return { getTracks: () => [track] }; };
  const env = {
    getUserMedia: async () => {
      if (permission === "granted") return stream();
      if (permission === "pending") return new Promise(resolve => { grant = () => resolve(stream()); });
      throw Object.assign(Error("x"), { name: permission });
    },
    MediaRecorder: Recorder, AudioContext: meter ? Context : undefined, AbortController,
    Blob: class { constructor(parts, { type }) { this.size = parts.length; this.type = type; } },
    now: () => now,
    setTimeout: (fn, ms) => add(fn, ms, false), clearTimeout: id => timers.delete(id),
    setInterval: (fn, ms) => add(fn, ms, true), clearInterval: id => timers.delete(id),
  };
  return { env, advance, tracks, contexts, recorders, timers, grant: () => grant() };
}

function harness(options, transcribe) {
  const sim = browser(options), events = { texts: [], errors: [], states: [], sent: [] };
  const recorder = createRecorder({
    env: sim.env,
    transcribe: transcribe || (async blob => { events.sent.push(blob); return "registrar despesa"; }),
    onChange: state => events.states.push(state),
    onText: text => events.texts.push(text),
    onError: message => events.errors.push(message),
  });
  return { sim, events, recorder };
}
const released = sim => assert.ok(sim.tracks.every(t => t.stopped) && sim.contexts.every(c => c.closed) && sim.timers.size === 0, "microfone, medidor e prazos liberados");

test("grava, mede o sinal real, transcreve e libera tudo", async () => {
  const { sim, events, recorder } = harness();
  await recorder.start();
  assert.equal(recorder.phase, "recording");
  sim.advance(1500);
  const last = events.states.at(-1);
  assert.ok(last.level > 0.3 && last.elapsedMs >= 1400, "nível vem do analisador");
  recorder.finish();
  await flush();
  assert.deepEqual(events.texts, ["registrar despesa"]);
  assert.equal(recorder.phase, "idle");
  assert.deepEqual(events.errors, []);
  released(sim);
});

test("Parar funciona mesmo quando o navegador não dispara onstop", async () => {
  const { sim, events, recorder } = harness({ stopEvent: false });
  await recorder.start();
  sim.advance(1000);
  recorder.finish();
  assert.equal(recorder.phase, "finalizing");
  sim.advance(VOICE_LIMITS.finalizeMs);
  await flush();
  assert.equal(recorder.phase, "idle");
  assert.equal(events.texts.length, 1);
  released(sim);
});

test("Cancelar não envia o áudio", async () => {
  const { sim, events, recorder } = harness();
  await recorder.start();
  sim.advance(2000);
  assert.equal(recorder.cancel(), true);
  await flush();
  assert.equal(recorder.phase, "idle");
  assert.equal(events.sent.length, 0);
  released(sim);
});

test("permissão negada, sem microfone e microfone ocupado têm mensagem própria", async () => {
  for (const [name, pattern] of [["NotAllowedError", /bloqueado/], ["NotFoundError", /Nenhum microfone/], ["NotReadableError", /em uso/]]) {
    const { events, recorder, sim } = harness({ permission: name });
    await recorder.start();
    assert.equal(recorder.phase, "idle");
    assert.match(events.errors[0], pattern);
    released(sim);
  }
  assert.match(microphoneError({}), /acessar/);
});

test("pedido de permissão sem resposta não trava; concessão tardia solta o microfone", async () => {
  const { sim, events, recorder } = harness({ permission: "pending" });
  const started = recorder.start();
  assert.equal(recorder.phase, "requesting");
  sim.advance(VOICE_LIMITS.permissionMs);
  assert.equal(recorder.phase, "idle");
  assert.match(events.errors[0], /não respondeu/);
  sim.grant();
  assert.equal(await started, false);
  released(sim);
});

test("silêncio e gravação curta não consomem transcrição", async () => {
  for (const [options, ms, pattern] of [[{ amplitude: 0 }, 2000, /Não captei/], [{}, 200, /curta demais/], [{ data: false }, 2000, /curta demais/]]) {
    const { sim, events, recorder } = harness(options);
    await recorder.start();
    sim.advance(ms);
    recorder.finish();
    await flush();
    assert.match(events.errors[0], pattern);
    assert.equal(events.sent.length, 0);
    released(sim);
  }
});

test("sem medidor de áudio, a gravação ainda é enviada", async () => {
  const { sim, events, recorder } = harness({ meter: false });
  await recorder.start();
  sim.advance(2000);
  recorder.finish();
  await flush();
  assert.equal(events.texts.length, 1);
});

test("limite de 60 s encerra sozinho e microfone desconectado aproveita o gravado", async () => {
  const limit = harness();
  await limit.recorder.start();
  limit.sim.advance(MAX_RECORDING_MS);
  await flush();
  assert.equal(limit.events.texts.length, 1);
  released(limit.sim);
  const unplugged = harness();
  await unplugged.recorder.start();
  unplugged.sim.advance(1500);
  unplugged.sim.tracks[0].onended();
  await flush();
  assert.equal(unplugged.events.texts.length, 1);
});

test("falha de rede guarda o áudio para tentar de novo, sem gravar outra vez", async () => {
  let calls = 0;
  const { sim, events, recorder } = harness({}, async () => { if (!calls++) throw Error("Falha de rede."); return "ok"; });
  await recorder.start();
  sim.advance(1500);
  recorder.finish();
  await flush();
  assert.deepEqual(events.errors, ["Falha de rede."]);
  assert.equal(events.states.at(-1).canRetry, true);
  recorder.retry();
  await flush();
  assert.deepEqual(events.texts, ["ok"]);
  assert.equal(sim.tracks.length, 1);
});

test("transcrição sem resposta tem prazo e a resposta atrasada é ignorada", async () => {
  let answer, signal;
  const { sim, events, recorder } = harness({}, (_, s) => new Promise(resolve => { answer = resolve; signal = s; }));
  await recorder.start();
  sim.advance(1500);
  recorder.finish();
  sim.advance(VOICE_LIMITS.transcribeMs);
  assert.equal(recorder.phase, "idle");
  assert.match(events.errors[0], /demorou/);
  assert.ok(signal.aborted);
  answer("tarde demais");
  await flush();
  assert.deepEqual(events.texts, []);
});

test("fechar ou trocar de conversa durante a transcrição descarta o texto", async () => {
  let answer;
  const { sim, events, recorder } = harness({}, () => new Promise(resolve => { answer = resolve; }));
  await recorder.start();
  sim.advance(1500);
  recorder.finish();
  recorder.cancel();
  answer("não usar");
  await flush();
  assert.deepEqual(events.texts, []);
  released(sim);
});

test("uma gravação por vez, e várias seguidas não acumulam recursos", async () => {
  const { sim, events, recorder } = harness();
  await recorder.start();
  assert.equal(await recorder.start(), false);
  assert.equal(sim.tracks.length, 1);
  sim.advance(1000); recorder.finish(); await flush();
  for (let i = 0; i < 3; i++) { await recorder.start(); sim.advance(1000); recorder.finish(); await flush(); }
  assert.equal(events.texts.length, 4);
  released(sim);
});

test("navegador sem gravação ou que falha ao iniciar avisa e não trava", async () => {
  const broken = harness({ startThrows: true });
  await broken.recorder.start();
  assert.equal(broken.recorder.phase, "idle");
  released(broken.sim);
  const errors = [];
  const none = createRecorder({ env: {}, onError: m => errors.push(m) });
  assert.equal(await none.start(), false);
  assert.match(errors[0], /não permite gravar/);
});

test("formato de gravação segue o que o navegador suporta", () => {
  assert.equal(recordingMime(() => true), "audio/webm;codecs=opus");
  assert.equal(recordingMime(type => type === "audio/mp4"), "audio/mp4");
  assert.equal(recordingMime(() => false), "");
});

function synth(voices = [{ lang: "pt-BR", localService: true, voiceURI: "a" }]) {
  const spoken = [], log = [];
  return {
    spoken, log,
    env: {
      speechSynthesis: { getVoices: () => voices, speak: u => spoken.push(u), cancel: () => log.push("cancel"), pause: () => log.push("pause"), resume: () => log.push("resume"), addEventListener() {} },
      Utterance: class { constructor(text) { this.text = text; } },
      setTimeout: fn => { fn(); return 1; }, clearTimeout() {},
    },
  };
}

test("leitura: pausa, continua, troca de resposta, velocidade e parar imediato", async () => {
  const s = synth(), states = [], speaker = createSpeaker({ env: s.env, onChange: v => states.push(v) });
  await speaker.speak("Primeira resposta.", { id: "a", rate: 9 });
  assert.equal(states.at(-1).speakingId, "a");
  assert.equal(s.spoken[0].rate, 2);
  speaker.pause(); assert.equal(states.at(-1).state, "paused");
  speaker.resume(); assert.equal(states.at(-1).state, "speaking");
  await speaker.speak("Segunda resposta.", { id: "b" });
  assert.equal(states.at(-1).speakingId, "b");
  s.spoken[0].onend();
  assert.equal(states.at(-1).speakingId, "b", "o fim da fala antiga é ignorado");
  speaker.stop();
  assert.deepEqual(states.at(-1), { state: "idle", speakingId: null });
});

test("leitura sem voz em português avisa; textos longos são divididos", async () => {
  const errors = [], s = synth([{ lang: "en-US" }]);
  await createSpeaker({ env: s.env, onError: m => errors.push(m) }).speak("Oi.");
  assert.match(errors[0], /português/);
  assert.equal(s.spoken.length, 0);
  const chunks = speechChunks("Uma frase curta. ".repeat(40) + "x".repeat(500));
  assert.ok(chunks.length > 3 && chunks.every(c => c.length <= 220));
});
