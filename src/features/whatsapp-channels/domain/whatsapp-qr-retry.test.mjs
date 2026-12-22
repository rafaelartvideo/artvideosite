import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transform } from "esbuild";

const page = readFileSync("src/features/whatsapp-channels/presentation/WhatsAppChannelsPage.tsx", "utf8");
const edge = readFileSync("supabase/functions/whatsapp-channels/index.ts", "utf8");

test("pareamento possui somente um loop, espera o status em voo e permite retomar sessão conectando", () => {
  assert.match(page, /if \(qrOpen \|\| !activeOrganizationId/);
  assert.match(page, /qrInFlight\.current \|\| statusInFlight\.current/);
  assert.match(page, /if \(await startConnection\(\) \|\| cancelled\) return/);
  assert.match(page, /item\.state==="connecting"\?"Continuar conexão"/);
  assert.doesNotMatch(page.slice(page.indexOf("const openQr ="), page.indexOf("const addConnection =")), /await operateWhatsAppChannel/);
});

test("falha de QR termina carregamento, mostra motivo e oferece nova tentativa nos dois modais", () => {
  assert.match(page, /now - \(lastQrAt \|\| startedAt\) >= 45000/);
  assert.match(page, /setQrError\(lastError \+/);
  assert.equal((page.match(/onClick=\{retryQr\}/g) || []).length, 2);
  assert.equal((page.match(/Não foi possível gerar o QR Code/g) || []).length, 2);
  const pairing = page.slice(page.indexOf("// Pairing uses one serialized loop"), page.indexOf("const perform ="));
  assert.match(pairing, /if \(status\.channel\?\.state === "connecting"\)/);
  assert.match(pairing, /"disconnect", id/);
  assert.doesNotMatch(pairing, /"logout"|"delete"/);
});

test("erro de QR indisponível não é apresentado como falha da comunicação com a VPS", () => {
  assert.match(edge, /bridge_pairing_qr_unavailable: \{ status: 409/);
  assert.match(edge, /bridge_pairing_provider_error: \{ status: 502/);
  assert.match(edge, /console.warn\("whatsapp-channels: pairing", action, reason\)/);
  assert.match(edge, /const samePairing = verifiedPhone && phone === channel.phone/);
});

test("TSX e Edge mantêm sintaxe válida", async () => {
  await transform(page, { loader: "tsx", jsx: "automatic" });
  await transform(edge, { loader: "ts" });
});
