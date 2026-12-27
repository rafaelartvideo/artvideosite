import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { transformWithEsbuild } from "vite";

// Executa a trava real com um React mínimo: o que se testa é a decisão e a ordem das respostas.
const source = readFileSync("src/features/customers/application/useUnvalidatedWhatsAppGate.ts", "utf8");
const { code } = await transformWithEsbuild(source, "gate.ts", { loader: "ts" });
const rules = pathToFileURL(resolve("src/features/customers/domain/whatsapp-validation.mjs")).href;
const stub = (body) => "data:text/javascript," + encodeURIComponent(body);
const hooks = stub(`const h = globalThis.__gateHooks;
export const useState = (v) => h.useState(v); export const useRef = (v) => h.useRef(v); export const useEffect = (f, d) => h.useEffect(f, d);`);
const compiled = code
  .replace(/from "react"/, `from "${hooks}"`)
  .replace(/from "@tanstack\/react-query"/, `from "${stub("export const useQueryClient = () => globalThis.__gateClient;")}"`)
  .replace(/from "\.\.\/domain\/whatsapp-validation\.mjs"/, `from "${rules}"`)
  .replace(/from "\.\.\/infrastructure\/customer-whatsapp-validation\.repository"/,
    `from "${stub("export const whatsAppValidationStatusQuery = (...args) => ({ args });")}"`);

const cells = [];
let cursor = 0;
globalThis.__gateHooks = {
  useState(initial) {
    const index = cursor++;
    cells[index] ??= { value: initial };
    return [cells[index].value, (value) => { cells[index].value = value; }];
  },
  useRef(initial) { const index = cursor++; cells[index] ??= { current: initial }; return cells[index]; },
  useEffect(effect, deps) {
    const index = cursor++;
    const previous = cells[index];
    if (previous && previous.deps.every((item, i) => Object.is(item, deps[i]))) return;
    previous?.cleanup?.();
    cells[index] = { deps, cleanup: effect() };
  },
};
let status;
let queries = 0;
globalThis.__gateClient = { fetchQuery: async () => { queries++; if (status instanceof Error) throw status; return status; } };

const { useUnvalidatedWhatsAppGate } = await import(stub(compiled));
const connected = { enabled: true, integration_configured: true, connected: true, validated: false };
const base = { organizationId: "org", customerRef: null, phone: "(79) 9 9999-8888" };
const render = (props = base) => { cursor = 0; return useUnvalidatedWhatsAppGate(props); };
const mount = (next = connected) => { cells.length = 0; queries = 0; status = next; return render(); };
const settled = () => new Promise((done) => setImmediate(done));

test("sem o que perguntar, a criação segue sem abrir o modal", async () => {
  for (const next of [{ ...connected, enabled: false }, { ...connected, integration_configured: false }, { ...connected, validated: true }, new Error("rede")]) {
    assert.equal(await mount(next).confirm(), "proceed");
    assert.equal(render().prompt, null);
  }
});

test("Sim, criar segue a criação uma única vez, mesmo com clique duplo", async () => {
  const gate = mount();
  const first = gate.confirm();
  assert.equal(await gate.confirm(), "cancel", "segundo clique não cria outro registro");
  await settled();
  assert.equal(render().prompt, "validate");
  render().createAnyway();
  assert.equal(await first, "dismissed");
  assert.equal(render().prompt, null);
  assert.equal(queries, 1);
});

test("Não, validar e fechar o modal cancelam a criação", async () => {
  globalThis.window = { setTimeout: (run) => run() };
  let opened = 0;
  for (const action of ["goToNumber", "dismiss"]) {
    cells.length = 0;
    status = connected;
    const props = { ...base, onGoToNumber: () => { opened++; } };
    const answer = render(props).confirm();
    await settled();
    render(props)[action]();
    assert.equal(await answer, "cancel");
    assert.equal(render(props).prompt, null);
  }
  assert.equal(opened, 1, "só Não, validar leva ao campo");
  delete globalThis.window;
});

test("WhatsApp desconectado avisa e ainda permite criar", async () => {
  const answer = mount({ ...connected, connected: false }).confirm();
  await settled();
  assert.equal(render().prompt, "unavailable");
  render().createAnyway();
  assert.equal(await answer, "dismissed");
});

test("número alterado durante o cadastro invalida a pergunta e a consulta em andamento", async () => {
  const open = mount().confirm();
  await settled();
  assert.equal(render({ ...base, phone: "79999997777" }).prompt, "validate");
  assert.equal(await open, "cancel");
  assert.equal(render({ ...base, phone: "79999997777" }).prompt, null);

  const pending = mount().confirm();
  render({ ...base, phone: "79999997777" });
  assert.equal(await pending, "cancel");
});
