// Chamada de voz com microfone, WebRTC e servidor simulados.
import test from "node:test";
import assert from "node:assert/strict";
import { createVoiceCall, VOICE_END_MESSAGES } from "./uni-realtime.mjs";
import { releaseUniContext } from "./uni-context-release.mjs";

const flush = () => new Promise(resolve => setImmediate(resolve));

function setup({ permission = true, answer, startError = "", heartbeat } = {}) {
  let clock = 0, ids = 0;
  const timers = new Map(), tracks = [], peers = [], stops = [], states = [], rounds = [];
  class Peer {
    constructor() { this.channel = { readyState: "open", close() {} }; this.connectionState = "new"; peers.push(this); }
    addTrack() {}
    createDataChannel() { return this.channel; }
    async createOffer() { return { sdp: "v=0 offer" }; }
    async setLocalDescription(value) { this.localDescription = value; }
    async setRemoteDescription(value) { this.remote = value; }
    close() { this.closed = true; }
  }
  const stream = () => {
    const track = { enabled: true, stopped: false, stop() { this.stopped = true; } };
    tracks.push(track);
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  };
  const env = {
    getUserMedia: async () => { if (!permission) throw Error("NotAllowedError"); return stream(); }, RTCPeerConnection: Peer, AbortController,
    Audio: class { play() { return Promise.resolve(); } }, microphoneError: () => "Microfone bloqueado.", now: () => clock,
    setTimeout: (fn, ms) => { const id = ++ids; timers.set(id, { fn, at: clock + ms }); return id; },
    setInterval: (fn, ms) => { const id = ++ids; timers.set(id, { fn, at: clock + ms, every: ms }); return id; },
    clearTimeout: id => timers.delete(id), clearInterval: id => timers.delete(id),
  };
  const advance = ms => {
    const until = clock + ms;
    for (;;) {
      const next = [...timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      const [id, timer] = next; clock = timer.at;
      if (timer.every) timer.at += timer.every; else timers.delete(id);
      timer.fn();
    }
    clock = until;
  };
  const call = createVoiceCall({
    env, heartbeat,
    start: answer || (async sdp => { if (startError) throw Error(startError); assert.equal(sdp, "v=0 offer"); return { sdp: "v=0 answer", session_id: "s1", thread_id: "th", max_seconds: 120 }; }),
    stop: async id => stops.push(id), onChange: state => states.push(state), onToolRound: id => rounds.push(id),
  });
  const event = value => peers[0].channel.onmessage({ data: JSON.stringify(value) });
  return { call, peers, tracks, stops, states, rounds, event, advance, timers, open: () => peers[0].channel.onopen() };
}

test("estados seguem os eventos reais e o microfone é solto ao encerrar", async () => {
  const s = setup();
  assert.equal(await s.call.start(), true);
  s.open();
  assert.equal(s.call.state.phase, "listening");
  s.event({ type: "input_audio_buffer.speech_stopped" });
  assert.equal(s.call.state.phase, "thinking");
  s.event({ type: "output_audio_buffer.started" });
  s.event({ type: "response.output_audio_transcript.delta", delta: "Dez " });
  s.event({ type: "response.output_audio_transcript.done", transcript: "Dez reais." });
  assert.equal(s.call.state.phase, "speaking");
  assert.deepEqual(s.call.state.captions, ["Dez reais."]);
  // Interrupção: a pessoa fala por cima.
  s.event({ type: "input_audio_buffer.speech_started" });
  assert.equal(s.call.state.interrupted, true); assert.equal(s.call.state.phase, "listening");
  s.advance(2000);
  assert.equal(s.call.state.interrupted, false);
  s.call.setMuted(true);
  assert.equal(s.tracks[0].enabled, false);
  s.call.end();
  assert.equal(s.tracks[0].stopped, true); assert.equal(s.peers[0].closed, true);
  assert.deepEqual(s.stops, ["s1"]);
  assert.equal(s.call.state.message, VOICE_END_MESSAGES.user);
  assert.equal(s.timers.size, 0, "nenhum temporizador fica para trás");
});

test("consulta ao CRM aparece como consultando e atualiza os cartões na resposta seguinte", async () => {
  const s = setup();
  await s.call.start(); s.open();
  s.event({ type: "response.function_call_arguments.done" });
  assert.equal(s.call.state.phase, "consulting");
  assert.deepEqual(s.rounds, []);
  s.event({ type: "response.created" });
  assert.deepEqual(s.rounds, ["th"]);
});

test("limite de tempo, canal fechado e queda de rede encerram e desligam no servidor", async () => {
  const limited = setup();
  await limited.call.start(); limited.open(); limited.advance(121_000);
  assert.equal(limited.call.state.message, VOICE_END_MESSAGES.limit);
  const closed = setup();
  await closed.call.start(); closed.open(); closed.peers[0].channel.onclose();
  assert.equal(closed.call.state.message, VOICE_END_MESSAGES.server);
  const network = setup();
  await network.call.start(); network.open();
  const peer = network.peers[0];
  peer.connectionState = "disconnected"; peer.onconnectionstatechange();
  assert.equal(network.call.state.phase, "reconnecting");
  peer.connectionState = "connected"; peer.onconnectionstatechange();
  assert.equal(network.call.state.phase, "listening");
  peer.connectionState = "disconnected"; peer.onconnectionstatechange(); network.advance(11_000);
  assert.equal(network.call.state.message, VOICE_END_MESSAGES.network);
  assert.deepEqual(network.stops, ["s1"]);
});

test("permissão negada ou recusa do servidor não deixam microfone aberto", async () => {
  const denied = setup({ permission: false });
  assert.equal(await denied.call.start(), false);
  assert.equal(denied.call.state.message, "Microfone bloqueado.");
  const refused = setup({ startError: "Limite mensal de minutos de voz atingido" });
  await refused.call.start();
  assert.equal(refused.call.state.phase, "ended");
  assert.equal(refused.call.state.message, "Limite mensal de minutos de voz atingido");
  assert.equal(refused.tracks[0].stopped, true); assert.deepEqual(refused.stops, []);
});

test("encerrar enquanto o servidor abre a chamada desliga a sessão criada e não duplica", async () => {
  let release;
  const s = setup({ answer: () => new Promise(resolve => { release = resolve; }) });
  const pending = s.call.start();
  assert.equal(await s.call.start(), false, "segunda chamada é ignorada");
  await flush();
  s.call.end();
  release({ sdp: "v=0", session_id: "late", max_seconds: 60 });
  assert.equal(await pending, false);
  assert.deepEqual(s.stops, ["late"]);
  assert.equal(s.tracks[0].stopped, true);
  assert.equal(s.peers.length, 1);
});

test("o sinal de presença encerra a chamada quando o servidor a fecha ou deixa de responder", async () => {
  for (const [beat, expected, turns] of [
    [async () => ({ active: false, reason: "budget" }), VOICE_END_MESSAGES.budget, 1],
    [async () => { throw Error("sem rede"); }, VOICE_END_MESSAGES.unreachable, 3],
  ]) {
    const s = setup({ heartbeat: beat });
    await s.call.start(); s.open();
    for (let i = 0; i < turns; i++) {
      assert.notEqual(s.call.state.phase, "ended");
      s.advance(10_000); await flush();
    }
    assert.equal(s.call.state.phase, "ended");
    assert.equal(s.call.state.message, expected);
    assert.equal(s.timers.size, 0, "nenhum temporizador fica para trás");
  }
  const beats = [], alive = setup({ heartbeat: async id => { beats.push(id); return { active: true }; } });
  await alive.call.start(); alive.open();
  alive.advance(30_000); await flush();
  assert.ok(beats.length >= 1 && beats.every(id => id === "s1"));
  assert.notEqual(alive.call.state.phase, "ended");
});

test("a própria fala aparece na legenda quando o servidor a transcreve", async () => {
  const s = setup();
  await s.call.start(); s.open();
  s.event({ type: "conversation.item.input_audio_transcription.completed", transcript: "Qual o saldo?" });
  assert.deepEqual(s.call.state.captions, ["Você: Qual o saldo?"]);
});

test("trocar de empresa avisa o servidor uma vez, sobre a empresa deixada", async () => {
  const target = new EventTarget(), released = [];
  const stop = releaseUniContext(target, ["novo", "legado"], async id => { released.push(id); });
  const change = (previousOrganizationId, organizationId) => ["novo", "legado"].forEach(name =>
    target.dispatchEvent(Object.assign(new Event(name), { detail: { previousOrganizationId, organizationId } })));
  change("a", "b");
  await flush();
  change("b", "a");
  change("a", null);
  assert.deepEqual(released, ["a", "b"]);
  stop(); change("a", "b");
  assert.equal(released.length, 2);
});
