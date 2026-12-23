import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const read = path => readFileSync(`src/features/workstations/${path}`, "utf8");
const viewer = read("infrastructure/live-viewer.ts");
const gateway = read("infrastructure/screens.gateway.ts");
const page = read("presentation/WorkstationsPage.tsx");
const live = read("presentation/LiveTab.tsx");
const captures = read("presentation/CapturesTab.tsx");
const settings = read("presentation/ScreenSettings.tsx");

test("o visualizador usa canal privado só para sinalização e WebRTC para os quadros", () => {
  assert.ok(viewer.includes("private: true"));
  assert.ok(viewer.includes('event: "offer"') && viewer.includes('event: "ice"') && viewer.includes("RTCPeerConnection"));
  assert.ok(viewer.includes('createDataChannel("uw"'));
  assert.ok(!/service_role|SERVICE_ROLE/.test(viewer + gateway));
  // os quadros nunca passam pelo Realtime
  assert.ok(!/broadcast[^;]*frame/i.test(viewer));
});

test("a sessão é sempre encerrada no banco e reportada periodicamente", () => {
  assert.ok(viewer.includes("endLive(session, reason)") && viewer.includes("reportLive(this.sessionId"));
  assert.ok(viewer.includes("MAX_RECONNECTS"));
  assert.ok(live.includes('addEventListener("pagehide"') && live.includes("void viewer.stop()"));
});

test("a tela ao vivo identifica o caminho e avisa quando o TURN não está configurado", () => {
  assert.ok(viewer.includes('"relay"') && viewer.includes('"direct"'));
  assert.ok(live.includes("O servidor TURN não está configurado"));
  assert.ok(settings.includes("Testar conectividade") && settings.includes("srflx") && settings.includes("relay"));
});

test("as abas e ações respeitam as permissões específicas", () => {
  for (const permission of ["workstations.screens.live", "workstations.captures.view", "workstations.captures.delete", "workstations.stream.manage", "workstations.updates.manage"]) {
    assert.ok(page.includes(`"${permission}"`), permission);
  }
  assert.ok(page.includes("canLive ?") && page.includes("canCaptures ?") && page.includes("canDeleteCaptures"));
  assert.ok(captures.includes("canDelete &&"));
});

test("capturas abrem só por URL temporária e a tela não promete o que não existe", () => {
  assert.ok(captures.includes("viewCaptures") && !captures.includes("getPublicUrl"));
  assert.ok(!page.includes("A captura de tela não existe"));
  assert.ok(page.includes("PrivacySection") && settings.includes("Não existe captura de teclado"));
});
