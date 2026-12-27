import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../../../supabase/functions/whatsapp-channels/index.ts", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const block = source.match(/    const verifiedPhone = [^\n]+;\n    const samePairing = [\s\S]*?patch\.last_connected_at = new Date\(\)\.toISOString\(\);\n    }/);
assert.ok(block, "pairing boundary block must exist");
const evaluate = new Function("loggedIn", "phone", "channel", "previous", "patch", block[0] + "\nreturn patch.last_connected_at;");
const phone = "5511999999999";
const existing = { phone, webhook_ready: true, last_connected_at: "2026-10-01T00:00:00Z" };

test("same-account transport reconnect preserves pairing boundary", () => {
  for (const state of ["disconnected", "connecting", "connected", "error"]) {
    assert.equal(evaluate(true, phone, existing, state, {}), undefined);
  }
});
test("different account or new pairing resets boundary", () => {
  assert.ok(evaluate(true, "5511888888888", existing, "disconnected", {}));
  assert.ok(evaluate(true, phone, { ...existing, webhook_ready: false }, "connecting", {}));
  assert.ok(evaluate(true, phone, { phone: null, webhook_ready: false, last_connected_at: null }, "connecting", {}));
});
test("unverified phone or offline response does not move boundary", () => {
  assert.equal(evaluate(true, "", existing, "connecting", {}), undefined);
  assert.equal(evaluate(false, phone, existing, "disconnected", {}), undefined);
});
