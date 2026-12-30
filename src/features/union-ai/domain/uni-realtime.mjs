// Chamada de voz no navegador, sem React: WebRTC com o provedor, sinalização pelo servidor do CRM.
// O microfone só existe entre o toque em iniciar e o encerramento. Limites e consumo são do servidor.
import { rmsLevel } from "./uni-voice.mjs";

export const VOICE_END_MESSAGES = {
  user: "Conversa encerrada.",
  limit: "Tempo máximo desta conversa atingido.",
  server: "A conversa foi encerrada pelo servidor: silêncio, tempo, limite ou acesso.",
  network: "A conexão de áudio caiu.",
  budget: "O orçamento de IA da empresa para este mês foi atingido.",
  revoked: "O seu acesso à conversa por voz foi encerrado.",
  idle: "Conversa encerrada por silêncio.",
  company_changed: "Conversa encerrada pela troca de empresa.",
  supervision_lost: "O servidor perdeu a supervisão e encerrou a conversa por segurança.",
  unreachable: "Sem contato com o servidor: a conversa foi encerrada.",
};
export const VOICE_IDLE = Object.freeze({ phase: "idle", muted: false, outputMuted: false, interrupted: false, elapsed: 0, maxSeconds: 0, level: 0, captions: [], partial: "", message: "", threadId: null });
const RECONNECT_MS = 10_000;
// Três sinais de presença sem resposta: o servidor já não sabe desta chamada.
const MAX_MISSED_BEATS = 3;

/**
 * idle → requesting → connecting → listening ⇄ thinking/consulting ⇄ speaking → ended.
 * `start(sdp, signal)` abre a sessão no servidor; `stop(sessionId)` pede o desligamento;
 * `heartbeat(sessionId)` mantém a chamada supervisionada e avisa quando o servidor a encerrou.
 */
export function createVoiceCall({ env, start, stop, heartbeat, onChange, onWord, onToolRound, onEnd }) {
  let state = { ...VOICE_IDLE }, run = 0, live = null;
  const emit = patch => { state = { ...state, ...patch }; onChange?.(state); };

  function release(current) {
    env.clearInterval(current.meter); env.clearInterval(current.clock); env.clearInterval(current.beat); env.clearTimeout(current.recover); env.clearTimeout(current.interrupt);
    current.abort?.abort();
    if (current.channel) { current.channel.onopen = current.channel.onmessage = current.channel.onclose = null; try { current.channel.close(); } catch { /* já fechado */ } }
    if (current.peer) { current.peer.ontrack = current.peer.onconnectionstatechange = null; try { current.peer.close(); } catch { /* já fechado */ } }
    // Parar as faixas apaga o indicador de microfone do navegador na hora.
    current.stream?.getTracks().forEach(track => track.stop());
    if (current.audio) { current.audio.srcObject = null; }
    try { current.context?.close()?.catch?.(() => {}); } catch { /* medidor já fechado */ }
  }
  function end(reason = "user", message = "") {
    const current = live;
    if (!current) return;
    live = null; run++;
    release(current);
    if (current.sessionId) Promise.resolve(stop(current.sessionId)).catch(() => {});
    emit({ phase: "ended", level: 0, partial: "", interrupted: false, message: message || VOICE_END_MESSAGES[reason] || "" });
    onEnd?.(reason, state.threadId);
  }

  function meter(current) {
    if (!current.context) return;
    const nodes = {};
    const attach = (name, stream) => {
      try {
        const analyser = current.context.createAnalyser(); analyser.fftSize = 512;
        current.context.createMediaStreamSource(stream).connect(analyser);
        nodes[name] = { analyser, samples: new Uint8Array(512), loud: false };
      } catch { /* sem medidor: os estados continuam */ }
    };
    attach("in", current.stream);
    current.attachOutput = stream => attach("out", stream);
    current.meter = env.setInterval(() => {
      const read = node => { if (!node) return 0; node.analyser.getByteTimeDomainData(node.samples); return rmsLevel(node.samples); };
      const input = state.muted ? 0 : read(nodes.in), output = read(nodes.out);
      // A boca do mascote segue o áudio que realmente está tocando.
      if (nodes.out) { const loud = output > 0.04; if (loud && !nodes.out.loud) onWord?.(); nodes.out.loud = loud; }
      emit({ level: state.phase === "speaking" ? output : input });
    }, 100);
  }

  function receive(current, raw) {
    let event;
    try { event = JSON.parse(raw); } catch { return; }
    switch (event.type) {
      case "input_audio_buffer.speech_started":
        if (state.phase === "speaking") {
          emit({ interrupted: true });
          current.interrupt = env.setTimeout(() => emit({ interrupted: false }), 1500);
        }
        emit({ phase: "listening", partial: "" });
        break;
      case "input_audio_buffer.speech_stopped": emit({ phase: "thinking" }); break;
      case "response.created":
        if (current.toolPending) { current.toolPending = false; onToolRound?.(state.threadId); }
        emit({ phase: state.phase === "speaking" ? "speaking" : "thinking" });
        break;
      case "response.function_call_arguments.done": current.toolPending = true; emit({ phase: "consulting" }); break;
      case "output_audio_buffer.started": emit({ phase: "speaking" }); break;
      case "output_audio_buffer.stopped":
      case "output_audio_buffer.cleared": emit({ phase: current.toolPending ? "consulting" : "listening" }); break;
      case "response.output_audio_transcript.delta":
        if (typeof event.delta === "string") emit({ partial: state.partial + event.delta });
        break;
      case "response.output_audio_transcript.done": {
        const text = String(event.transcript || state.partial).trim();
        emit({ partial: "", captions: text ? [...state.captions, text].slice(-6) : state.captions });
        break;
      }
      // Legenda da própria fala: só chega quando a pessoa pediu a conversa completa.
      case "conversation.item.input_audio_transcription.completed": {
        const said = String(event.transcript || "").trim();
        if (said) emit({ captions: [...state.captions, "Você: " + said].slice(-6) });
        break;
      }
      case "response.done":
        if (!current.toolPending && state.phase === "thinking") emit({ phase: "listening" });
        break;
    }
  }

  function keepAlive(current, seconds) {
    if (!heartbeat) return;
    current.missed = 0;
    current.beat = env.setInterval(async () => {
      if (current.beating || live !== current) return;
      current.beating = true;
      try {
        const result = await heartbeat(current.sessionId);
        current.missed = 0;
        if (live === current && result?.active === false) end(VOICE_END_MESSAGES[result.reason] ? result.reason : "server");
      } catch {
        if (live === current && ++current.missed >= MAX_MISSED_BEATS) end("unreachable");
      } finally { current.beating = false; }
    }, seconds * 1000);
  }

  async function begin() {
    if (live) return false;
    const id = ++run;
    const current = live = { abort: new env.AbortController() };
    state = { ...VOICE_IDLE, phase: "requesting" }; onChange?.(state);
    if (!env.getUserMedia || !env.RTCPeerConnection) { end("error", "Este navegador não permite conversa por voz."); return false; }
    // Criados ainda dentro do toque, para o navegador permitir o áudio.
    try { if (env.AudioContext) { current.context = new env.AudioContext(); current.context.resume?.()?.catch?.(() => {}); } } catch { current.context = null; }
    current.audio = new env.Audio(); current.audio.autoplay = true;
    let stream;
    try { stream = await env.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch (error) { if (id === run) end("error", env.microphoneError(error)); return false; }
    if (id !== run) { stream.getTracks().forEach(track => track.stop()); return false; }
    current.stream = stream;
    emit({ phase: "connecting" });
    try {
      const peer = current.peer = new env.RTCPeerConnection();
      peer.ontrack = event => { current.audio.srcObject = event.streams[0]; current.audio.play?.()?.catch?.(() => {}); current.attachOutput?.(event.streams[0]); };
      stream.getTracks().forEach(track => { peer.addTrack(track, stream); track.onended = () => end("error", "O microfone foi desconectado."); });
      const channel = current.channel = peer.createDataChannel("oai-events");
      channel.onopen = () => { if (id === run) emit({ phase: "listening" }); };
      channel.onmessage = event => { if (id === run) receive(current, event.data); };
      channel.onclose = () => { if (id === run) end(state.maxSeconds && state.elapsed >= state.maxSeconds - 3 ? "limit" : "server"); };
      peer.onconnectionstatechange = () => {
        if (id !== run) return;
        const status = peer.connectionState;
        if (status === "failed" || status === "closed") return end("network");
        if (status === "disconnected") {
          current.resumeTo = state.phase;
          emit({ phase: "reconnecting" });
          current.recover = env.setTimeout(() => { if (id === run) end("network"); }, RECONNECT_MS);
        }
        if (status === "connected" && state.phase === "reconnecting") { env.clearTimeout(current.recover); emit({ phase: "listening" }); }
      };
      meter(current);
      await peer.setLocalDescription(await peer.createOffer());
      const result = await start(peer.localDescription.sdp, current.abort.signal);
      // Encerrada enquanto o servidor abria a chamada: desliga o que acabou de abrir.
      if (id !== run) { Promise.resolve(stop(result.session_id)).catch(() => {}); return false; }
      current.sessionId = result.session_id;
      const startedAt = env.now();
      emit({ maxSeconds: result.max_seconds, threadId: result.thread_id || null });
      current.clock = env.setInterval(() => {
        const elapsed = Math.floor((env.now() - startedAt) / 1000);
        emit({ elapsed });
        if (elapsed >= result.max_seconds) end("limit");
      }, 1000);
      keepAlive(current, result.heartbeat_seconds || 10);
      await peer.setRemoteDescription({ type: "answer", sdp: result.sdp });
      return true;
    } catch (error) {
      if (id === run) end("error", error?.message || "Não foi possível iniciar a conversa por voz.");
      return false;
    }
  }
  return {
    start: begin,
    end: () => end("user"),
    setMuted(muted) { live?.stream?.getAudioTracks().forEach(track => { track.enabled = !muted; }); emit({ muted }); },
    setOutputMuted(muted) { if (live?.audio) live.audio.muted = muted; emit({ outputMuted: muted }); },
    reset() { end("user"); state = { ...VOICE_IDLE }; onChange?.(state); },
    get state() { return state; },
  };
}
