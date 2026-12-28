// Voz do Uni, sem React: gravação, medição do sinal real e leitura em voz alta.
// O estado é sempre decidido aqui. Nenhum botão depende de o navegador disparar um evento:
// cada etapa tem prazo, e Parar/Cancelar funcionam mesmo que o navegador não responda.
// O ditado nativo (SpeechRecognition) não é usado: a API existir não garante que responda.

export const MAX_RECORDING_MS = 60_000;
export const VOICE_LIMITS = { permissionMs: 30_000, finalizeMs: 3_000, transcribeMs: 45_000, minMs: 600, silenceLevel: 0.012, sampleMs: 80 };

export function recordingMime(isSupported) {
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find(type => isSupported(type)) || "";
}

/** Voz escolhida pela pessoa; senão a local em pt-BR, para o texto não sair do aparelho. */
export function pickVoice(voices, preferred) {
  const list = Array.from(voices || []), lang = v => String(v.lang || "").toLowerCase().replace("_", "-");
  return (preferred && list.find(v => v.voiceURI === preferred))
    || list.find(v => v.localService && lang(v) === "pt-br") || list.find(v => v.localService && lang(v).startsWith("pt"))
    || list.find(v => lang(v) === "pt-br") || list.find(v => lang(v).startsWith("pt")) || null;
}

export function microphoneError(error) {
  const name = error?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return "Microfone bloqueado. Libere a permissão deste site no navegador e tente de novo.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "Nenhum microfone foi encontrado neste aparelho.";
  if (name === "NotReadableError" || name === "AbortError") return "O microfone está em uso por outro programa ou não respondeu.";
  return "Não foi possível acessar o microfone.";
}

/** Volume (0 a 1) a partir das amostras cruas do analisador. */
export function rmsLevel(samples) {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) { const v = (samples[i] - 128) / 128; sum += v * v; }
  return Math.sqrt(sum / (samples.length || 1));
}

/**
 * Máquina de estados da gravação: idle → requesting → recording → finalizing → transcribing → idle.
 * `env` recebe as APIs do navegador (injetadas para teste) e `transcribe(blob, signal)` devolve o texto.
 */
export function createRecorder({ env, transcribe, onChange, onText, onError, limits = VOICE_LIMITS }) {
  let session = 0, phase = "idle", capture = null, lastBlob = null, abort = null, level = 0, elapsedMs = 0;
  const timers = new Set();
  const emit = () => onChange?.({ phase, level, elapsedMs, canRetry: Boolean(lastBlob) && phase === "idle" });
  const later = (fn, ms) => { const id = env.setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); return id; };
  const clearTimers = () => { for (const id of timers) env.clearTimeout(id); timers.clear(); };

  // Solta microfone, medidor e prazos. Seguro chamar mais de uma vez.
  function release() {
    clearTimers();
    const current = capture; capture = null;
    if (!current) return;
    if (current.interval) env.clearInterval(current.interval);
    if (current.recorder) {
      current.recorder.ondataavailable = current.recorder.onstop = current.recorder.onerror = null;
      try { if (current.recorder.state !== "inactive") current.recorder.stop(); } catch { /* já parado */ }
    }
    current.stream?.getTracks().forEach(track => { track.onended = null; track.stop(); });
    try { current.context?.close()?.catch?.(() => {}); } catch { /* medidor já fechado */ }
  }
  function settle(message) {
    release(); abort = null; phase = "idle"; level = 0; elapsedMs = 0; emit();
    if (message) onError?.(message);
  }

  function startMeter(current) {
    const Context = env.AudioContext;
    if (!Context) return;
    try {
      current.context = new Context();
      current.context.resume?.()?.catch?.(() => {});
      const analyser = current.context.createAnalyser();
      analyser.fftSize = 1024;
      current.context.createMediaStreamSource(current.stream).connect(analyser);
      current.analyser = analyser;
      current.samples = new Uint8Array(1024);
    } catch { current.analyser = null; }
  }

  function tick(current) {
    elapsedMs = env.now() - current.startedAt;
    if (current.analyser && current.context?.state !== "suspended") {
      current.analyser.getByteTimeDomainData(current.samples);
      level = rmsLevel(current.samples);
      current.measured = true;
      current.peak = Math.max(current.peak, level);
    }
    emit();
  }

  async function send(blob, id) {
    phase = "transcribing"; lastBlob = blob; emit();
    abort = new env.AbortController();
    const controller = abort;
    later(() => {
      if (id !== session) return;
      session++; controller.abort();
      settle("A transcrição demorou demais. Toque em tentar novamente.");
    }, limits.transcribeMs);
    try {
      const text = await transcribe(blob, controller.signal);
      if (id !== session) return;
      lastBlob = null; settle(); onText?.(text);
    } catch (error) {
      if (id !== session) return;
      settle(error?.message || "Não foi possível transcrever. Confira a conexão e tente novamente.");
    }
  }

  // Fecha a gravação uma única vez, com o evento do navegador ou pelo prazo.
  function complete(id, current) {
    if (id !== session || capture !== current) return;
    const duration = current.duration ?? env.now() - current.startedAt, { chunks, measured, peak } = current;
    const type = current.recorder.mimeType || current.mime || "audio/webm";
    release(); level = 0;
    if (!chunks.length || duration < limits.minMs) return settle("A gravação ficou curta demais. Fale por mais tempo.");
    // Só descarta por silêncio quando o medidor realmente mediu o sinal.
    if (measured && peak < limits.silenceLevel) return settle("Não captei a sua voz. Confira o microfone escolhido no navegador.");
    void send(new env.Blob(chunks, { type }), id);
  }

  async function start() {
    if (phase !== "idle") return false;
    if (!env.getUserMedia || !env.MediaRecorder) { onError?.("Este navegador não permite gravar áudio."); return false; }
    const id = ++session;
    phase = "requesting"; lastBlob = null; elapsedMs = 0; emit();
    later(() => { if (id === session && phase === "requesting") { session++; settle("O navegador não respondeu ao pedido do microfone. Confira a permissão e tente de novo."); } }, limits.permissionMs);
    let stream;
    try { stream = await env.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch (error) { if (id === session) { session++; settle(microphoneError(error)); } return false; }
    // Permissão concedida depois de cancelar ou fechar: o microfone é solto na hora.
    if (id !== session) { stream.getTracks().forEach(track => track.stop()); return false; }
    clearTimers();
    const current = { stream, chunks: [], peak: 0, measured: false, startedAt: env.now() };
    capture = current;
    try {
      current.mime = recordingMime(type => env.MediaRecorder.isTypeSupported?.(type));
      current.recorder = new env.MediaRecorder(stream, { ...(current.mime ? { mimeType: current.mime } : {}), audioBitsPerSecond: 32_000 });
      current.recorder.ondataavailable = event => { if (event.data?.size) current.chunks.push(event.data); };
      current.recorder.onstop = () => complete(id, current);
      current.recorder.onerror = () => { if (id === session) { session++; settle("A gravação falhou. Tente novamente."); } };
      // Fatias de 250 ms: se o navegador não avisar o fim, o áudio já está aqui.
      current.recorder.start(250);
    } catch { session++; settle("Este navegador não conseguiu iniciar a gravação."); return false; }
    // Microfone desconectado no meio: aproveita o que foi gravado.
    stream.getTracks().forEach(track => { track.onended = () => finish(); });
    startMeter(current);
    current.interval = env.setInterval(() => tick(current), limits.sampleMs);
    later(() => finish(), MAX_RECORDING_MS);
    phase = "recording"; emit();
    return true;
  }

  function finish() {
    if (phase !== "recording" || !capture) return;
    const id = session, current = capture;
    current.duration = env.now() - current.startedAt;
    phase = "finalizing"; emit();
    clearTimers();
    if (current.interval) { env.clearInterval(current.interval); current.interval = 0; }
    later(() => complete(id, current), limits.finalizeMs);
    try { if (current.recorder.state === "inactive") complete(id, current); else current.recorder.stop(); }
    catch { complete(id, current); }
  }

  /** Descarta tudo sem enviar. Devolve true quando havia algo em andamento. */
  function cancel() {
    const active = phase !== "idle";
    session++; abort?.abort(); lastBlob = null; settle();
    return active;
  }
  function retry() {
    if (phase !== "idle" || !lastBlob) return;
    void send(lastBlob, ++session);
  }
  return { start, finish, cancel, retry, get phase() { return phase; } };
}

/** Divide o texto em frases curtas: alguns navegadores cortam falas longas. */
export function speechChunks(text, max = 220) {
  const chunks = [];
  let current = "";
  for (const word of String(text || "").split(/\s+/).filter(Boolean)) {
    for (const piece of word.match(new RegExp(`.{1,${max}}`, "g"))) {
      if (current && current.length + piece.length + 1 > max) { chunks.push(current); current = ""; }
      current += (current ? " " : "") + piece;
      // Frase terminada e trecho já razoável: pausa natural.
      if (/[.!?]$/.test(piece) && current.length > max / 2) { chunks.push(current); current = ""; }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/** Leitura em voz alta: idle → speaking ⇄ paused. Parar vale na hora, com ou sem evento do navegador. */
export function createSpeaker({ env, onChange, onWord, onError }) {
  let session = 0, state = "idle", speakingId = null;
  const emit = () => onChange?.({ state, speakingId });
  const synth = env.speechSynthesis;
  function stop() { session++; synth?.cancel(); state = "idle"; speakingId = null; emit(); }
  // A lista de vozes chega depois da página em alguns navegadores.
  const voices = () => new Promise(resolve => {
    const now = synth.getVoices();
    if (now.length) return resolve(now);
    let timer = 0;
    const done = () => { env.clearTimeout(timer); synth.removeEventListener?.("voiceschanged", done); resolve(synth.getVoices()); };
    synth.addEventListener?.("voiceschanged", done);
    timer = env.setTimeout(done, 1500);
  });
  async function speak(text, { id = "answer", rate = 1, voiceURI = "" } = {}) {
    if (!synth || !env.Utterance) { onError?.("Leitura em voz alta indisponível neste navegador."); return; }
    stop();
    const current = ++session;
    state = "speaking"; speakingId = id; emit();
    const voice = pickVoice(await voices(), voiceURI);
    if (current !== session) return;
    if (!voice) { stop(); onError?.("Não há voz em português neste aparelho."); return; }
    const parts = speechChunks(text);
    const next = index => {
      if (current !== session) return;
      if (index >= parts.length) { state = "idle"; speakingId = null; emit(); return; }
      const utterance = new env.Utterance(parts[index]);
      utterance.voice = voice; utterance.lang = "pt-BR"; utterance.rate = Math.min(2, Math.max(0.5, Number(rate) || 1));
      utterance.onboundary = () => { if (current === session) onWord?.(); };
      utterance.onend = () => next(index + 1);
      utterance.onerror = () => { if (current === session) stop(); };
      synth.speak(utterance);
    };
    next(0);
  }
  function pause() { if (state !== "speaking") return; synth.pause(); state = "paused"; emit(); }
  function resume() { if (state !== "paused") return; synth.resume(); state = "speaking"; emit(); }
  return { speak, pause, resume, stop };
}

/**
 * Leitura com voz de IA: gera uma vez, guarda o áudio para repetir sem novo custo e toca no aparelho.
 * idle → loading → speaking ⇄ paused. `synthesize(text, signal)` devolve `{ audio: base64, mime }`.
 */
export function createAiSpeaker({ env, synthesize, onChange, onWord, onError, onBlocked, cacheSize = 8 }) {
  let session = 0, state = "idle", speakingId = null, player = null, abort = null, context = null, meter = 0;
  const cache = new Map();
  const emit = () => onChange?.({ state, speakingId });
  const set = next => { state = next; emit(); };

  function stopMeter() { if (meter) env.clearInterval(meter); meter = 0; }
  function stop() {
    session++; abort?.abort(); abort = null; stopMeter();
    if (player) { player.onended = player.onerror = null; player.pause(); player = null; }
    speakingId = null; set("idle");
  }
  // O pulso da boca vem do som que está tocando. Sem medidor disponível, o áudio toca do mesmo jeito.
  function startMeter(element) {
    try {
      if (!context || context.state !== "running") return;
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      context.createMediaElementSource(element).connect(analyser);
      analyser.connect(context.destination);
      const samples = new Uint8Array(512);
      let loud = false;
      meter = env.setInterval(() => {
        analyser.getByteTimeDomainData(samples);
        const now = rmsLevel(samples) > 0.05;
        if (now && !loud) onWord?.();
        loud = now;
      }, 90);
    } catch { /* medidor opcional */ }
  }
  async function play(current) {
    try { await player.play(); if (current === session) set("speaking"); }
    catch {
      // O navegador só toca depois de um toque: o áudio fica pronto, em pausa.
      if (current === session) { set("paused"); onBlocked?.(); }
    }
  }
  async function speak(text, { id = "answer", rate = 1 } = {}) {
    if (!text) return;
    stop();
    const current = ++session;
    speakingId = id; set("loading");
    // Criado ainda dentro do toque da pessoa, antes de qualquer espera.
    try { if (!context && env.AudioContext) context = new env.AudioContext(); context?.resume?.()?.catch?.(() => {}); } catch { context = null; }
    let url = cache.get(text);
    if (!url) {
      abort = new env.AbortController();
      try {
        const result = await synthesize(text, abort.signal);
        if (current !== session) return;
        const bytes = Uint8Array.from(env.atob(result.audio), char => char.charCodeAt(0));
        url = env.createObjectURL(new env.Blob([bytes], { type: result.mime }));
      } catch (error) {
        if (current !== session) return;
        stop(); onError?.(error?.message || "Não foi possível gerar a voz.");
        return;
      }
      cache.set(text, url);
      if (cache.size > cacheSize) { const [oldest, address] = cache.entries().next().value; cache.delete(oldest); env.revokeObjectURL(address); }
    }
    player = new env.Audio(url);
    player.playbackRate = Math.min(2, Math.max(0.5, Number(rate) || 1));
    player.onended = () => { if (current === session) stop(); };
    player.onerror = () => { if (current === session) { stop(); onError?.("Não foi possível reproduzir o áudio."); } };
    startMeter(player);
    await play(current);
  }
  function pause() { if (state !== "speaking") return; player.pause(); set("paused"); }
  function resume() { if (state !== "paused") return; context?.resume?.()?.catch?.(() => {}); void play(session); }
  /** Ao fechar o Uni: para o som e libera a memória dos áudios guardados. */
  function dispose() {
    stop();
    for (const url of cache.values()) env.revokeObjectURL(url);
    cache.clear();
    context?.close?.()?.catch?.(() => {}); context = null;
  }
  return { speak, pause, resume, stop, dispose };
}
