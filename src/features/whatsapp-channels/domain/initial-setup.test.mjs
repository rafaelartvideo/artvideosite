import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { transformWithEsbuild } from "vite";

const source = readFileSync("src/features/whatsapp-channels/domain/initial-setup.ts", "utf8");
const { code } = await transformWithEsbuild(source, "initial-setup.ts", { loader: "ts" });
const { emptyChannelMode, INITIAL_SETUP_STEPS } = await import("data:text/javascript," + encodeURIComponent(code));

test("sem permissão de configurar só mostra o aviso, sem botão nem assistente", () => {
  assert.equal(emptyChannelMode({ canConfigure: false, connectionCount: 0 }), "somente-aviso");
});

test("enquanto não sabe se existe conexão, não mostra botão nem assistente", () => {
  assert.equal(emptyChannelMode({ canConfigure: true, connectionCount: null }), "consultando");
});

test("nenhuma conexão cadastrada abre o assistente inicial", () => {
  assert.equal(emptyChannelMode({ canConfigure: true, connectionCount: 0 }), "assistente");
});

test("conexão cadastrada mas desconectada mostra Reconectar", () => {
  assert.equal(emptyChannelMode({ canConfigure: true, connectionCount: 2 }), "reconectar");
});

test("só a conexão é etapa obrigatória", () => {
  assert.deepEqual(INITIAL_SETUP_STEPS.filter(step => step.required).map(step => step.id), ["connect"]);
});

test("tela de Atendimentos: Reconectar só no modo reconectar e assistente só fora do embutido", () => {
  const page = readFileSync("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx", "utf8");
  assert.ok(page.includes('emptyMode === "reconectar"'));
  assert.ok(page.includes('!embedded && emptyMode === "assistente"'));
  assert.ok(page.includes('onOpenSection("connections")'));
  assert.ok(page.includes('onOpenSection("configuration")'));
});
