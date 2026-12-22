import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transform } from "esbuild";

const root = "src/features/whatsapp-channels";
const source = readFileSync(root + "/domain/whatsapp-connection-health.ts", "utf8");
const { code } = await transform(source, { loader: "ts", format: "cjs" });
const mod = { exports: {} };
new Function("module", "exports", code)(mod, mod.exports);
const { disconnectedServiceChannel, serviceChannelToCheck } = mod.exports;
const row = (overrides = {}) => ({
  id: "service", organization_id: "org", purpose: "service", state: "disconnected",
  phone: "557930220040", last_connected_at: "2026-12-01T12:00:00Z", ...overrides,
});

test("avisa apenas sobre número de atendimento já conectado anteriormente", () => {
  assert.equal(disconnectedServiceChannel([row()]).id, "service");
  assert.equal(disconnectedServiceChannel([row({ phone: null })]), null);
  assert.equal(disconnectedServiceChannel([row({ last_connected_at: null })]), null);
  assert.equal(disconnectedServiceChannel([row({ purpose: "operational" })]), null);
  assert.equal(disconnectedServiceChannel([row(), row({ id: "other", state: "connected" })]), null);
  assert.equal(disconnectedServiceChannel([row(), row({ id: "other", state: "connecting" })]), null);
  assert.equal(disconnectedServiceChannel([row(), row({ id: "recent", state: "error", last_connected_at: "2026-12-02T12:00:00Z" })]).id, "recent");
});

test("verifica a sessão ativa apenas quando a consulta compartilhada expira", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  assert.equal(serviceChannelToCheck([row()], now), null);
  assert.equal(serviceChannelToCheck([row({ state: "connected", last_checked_at: new Date(now - 30_000).toISOString() })], now), null);
  assert.equal(serviceChannelToCheck([row({ state: "connected", last_checked_at: new Date(now - 120_000).toISOString() })], now).id, "service");
  assert.equal(serviceChannelToCheck([row({ state: "connecting", last_checked_at: null })], now), null);
});

test("ações permanecem na mesma linha e o alerta é global, isolado e sem spam", () => {
  const page = readFileSync(root + "/presentation/WhatsAppChannelsPage.tsx", "utf8");
  const notice = readFileSync(root + "/presentation/WhatsAppConnectionNotice.tsx", "utf8");
  const app = readFileSync("src/app/Admin.tsx", "utf8");
  assert.match(page, /w-px whitespace-nowrap"><div className="flex flex-nowrap items-center justify-end gap-2"/);
  assert.ok(app.indexOf("<WhatsAppConnectionNotice") < app.indexOf("<RetainedAdminWorkspace"));
  assert.match(app, /canViewWhatsAppChannels && user\?\.id && activeOrganizationId/);
  assert.match(notice, /notified\.current !== offline\.id/);
  assert.match(notice, /channel\.organization_id === organizationId/);
  assert.match(notice, /document\.removeEventListener\("visibilitychange", visibilityChanged\)/);
});
