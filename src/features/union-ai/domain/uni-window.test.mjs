import test from "node:test";
import assert from "node:assert/strict";
import { createUniWindowGuest, createUniWindowHost, isCrmPath, uniContextKey, uniWindowUrl } from "./uni-window.mjs";

const ORIGIN = "https://unionworld.test";
const context = { userId: "u1", organizationId: "org-a", orderId: "os-1", technicianContext: false, guided: false };
const key = uniContextKey(context);

/** Duas "janelas" ligadas por postMessage, com relógio controlado pelo teste. */
function setup({ blocked = false } = {}) {
  const timers = new Map();
  let nextTimer = 0;
  const clock = {
    setTimeout: (fn) => { timers.set(++nextTimer, { fn }); return nextTimer; },
    setInterval: (fn) => { timers.set(++nextTimer, { fn, repeat: true }); return nextTimer; },
    clearTimeout: (id) => timers.delete(id),
    clearInterval: (id) => timers.delete(id),
  };
  const tick = () => { for (const [id, timer] of [...timers]) { if (!timer.repeat) timers.delete(id); timer.fn(); } };
  const hostListeners = new Set(), guestListeners = new Set(), opened = [], calls = { focus: 0, returned: 0, navigated: [] };
  const popup = {
    closed: false, focus() {}, close() { this.closed = true; },
    postMessage: (data, origin) => { assert.equal(origin, ORIGIN); guestListeners.forEach((fn) => fn({ data, origin: ORIGIN, source: opener })); },
  };
  const opener = { closed: false, postMessage: (data, origin) => { assert.equal(origin, ORIGIN); hostListeners.forEach((fn) => fn({ data, origin: ORIGIN, source: popup })); } };
  const listen = (set) => (fn) => { set.add(fn); return () => set.delete(fn); };
  const host = createUniWindowHost({
    ...clock, origin: ORIGIN, focus: () => { calls.focus++; }, listen: listen(hostListeners),
    open: (url, name) => { opened.push({ url, name }); return blocked ? null : popup; },
  });
  const guest = createUniWindowGuest({ ...clock, origin: ORIGIN, opener, listen: listen(guestListeners) });
  const handlers = { onReturn: () => { calls.returned++; }, navigate: (path) => calls.navigated.push(path) };
  return { host, guest, popup, opener, opened, calls, tick, handlers, hostListeners, guestListeners };
}

test("a URL da janela leva só empresa, OS e modo", () => {
  const url = uniWindowUrl({ ...context, technicianContext: true, guided: true });
  assert.equal(url, "/admin/uni-janela?empresa=org-a&os=os-1&tecnico=1&guiado=1");
  assert.doesNotMatch(url, /token|thread|draft|u1/);
});

test("a conversa passa para a janela e volta com o que mudou nela", () => {
  const s = setup();
  assert.equal(s.host.detach(context, { threadId: "t1", draft: "rascunho" }, s.handlers), true);
  assert.deepEqual(s.host.snapshot(), { open: true, organizationId: "org-a" });
  assert.equal(s.opened[0].name, "union-uni");
  let received;
  s.guest.start((state) => { received = state; });
  assert.deepEqual(received, { threadId: "t1", draft: "rascunho" });
  assert.equal(s.host.peek(key), null, "com a janela aberta o CRM não retoma a conversa");
  s.guest.save({ threadId: "t1", draft: "novo" });
  s.tick();
  assert.equal(s.guest.goBack(), true);
  assert.equal(s.popup.closed, true);
  assert.equal(s.calls.returned, 1);
  assert.deepEqual(s.host.snapshot(), { open: false, organizationId: null });
  assert.deepEqual(s.host.peek(key), { threadId: "t1", draft: "novo" });
  assert.equal(s.host.peek(uniContextKey({ ...context, organizationId: "org-b" })), null);
  s.host.forget(key);
  assert.equal(s.host.peek(key), null);
});

test("trazer para cá pede o estado atual à janela", () => {
  const s = setup();
  s.host.detach(context, { draft: "a" }, s.handlers);
  s.guest.start(() => {});
  s.guest.save({ draft: "b" });
  s.host.bringBack();
  assert.equal(s.popup.closed, true);
  assert.deepEqual(s.host.peek(key), { draft: "b" });
});

test("fechar a janela pelo navegador libera o CRM com o último estado recebido", () => {
  const s = setup();
  s.host.detach(context, { draft: "a" }, s.handlers);
  s.guest.start(() => {});
  s.guest.save({ draft: "c" });
  s.tick();
  s.popup.closed = true;
  s.tick();
  assert.equal(s.host.snapshot().open, false);
  assert.equal(s.calls.returned, 0, "fechar não reabre o modal sozinho");
  assert.deepEqual(s.host.peek(key), { draft: "c" });
  assert.equal(s.hostListeners.size, 0);
});

test("janela bloqueada pelo navegador mantém a conversa no CRM", () => {
  const s = setup({ blocked: true });
  assert.equal(s.host.detach(context, { draft: "a" }, s.handlers), false);
  assert.equal(s.host.snapshot().open, false);
  assert.equal(s.hostListeners.size, 0);
});

test("mensagens de outra origem ou janela são ignoradas, e só caminhos do CRM abrem", () => {
  const s = setup();
  s.host.detach(context, { draft: "a" }, s.handlers);
  for (const fn of s.hostListeners) {
    fn({ origin: "https://outro.test", source: s.popup, data: { type: "uni-window:return" } });
    fn({ origin: ORIGIN, source: {}, data: { type: "uni-window:return" } });
  }
  assert.equal(s.host.snapshot().open, true);
  assert.equal(s.guest.navigate("https://malicioso.test"), false);
  assert.equal(s.guest.navigate("/admin/finance"), true);
  assert.deepEqual(s.calls.navigated, ["/admin/finance"]);
  assert.equal(isCrmPath("//malicioso.test/admin"), false);
  assert.equal(isCrmPath("/administrador"), false);
  assert.equal(isCrmPath("/admin/uni-janela?empresa=x"), false);
});

test("sem a janela principal, a janela destacada começa uma conversa nova", () => {
  const s = setup();
  s.opener.closed = true;
  let received = "nada";
  s.guest.start((state) => { received = state; });
  assert.equal(received, "nada");
  s.tick();
  assert.equal(received, null);
  assert.equal(s.guest.goBack(), false);
});
