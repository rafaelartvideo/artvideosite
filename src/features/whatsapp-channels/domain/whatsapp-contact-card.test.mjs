import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";
const read = path => readFileSync(path, "utf8");

test("cartão de contato: webhook grava vCards, tela desenha e ação exige permissão de nova conversa", async () => {
  const webhook = read("supabase/functions/union-whatsapp-webhook/index.ts");
  assert.ok(webhook.includes("hasContactMessage(message)"));
  assert.ok(webhook.includes("contactCardsFromMessage(message)"));
  assert.ok(webhook.includes('typeHint==="contact" ? contactBody'));
  const page = read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  assert.ok(page.includes('onStartContactConversation={canAction("start_new_conversation")?startConversationFromCard:undefined}'));
  assert.ok(page.includes('if(!canAction("start_new_conversation")||newStartGate.current)return;'));
  const cards = read("src/features/whatsapp-channels/presentation/WhatsAppContactCards.tsx");
  assert.ok(cards.includes("onStartConversation &&"), "sem o callback não há botão de conversa");
  assert.ok(!/createProtocol|operateUnionWhatsAppInbox|supabase/i.test(cards), "o cartão nunca cria protocolo");
  const { code } = await transformWithEsbuild(cards, "cards.tsx", { loader: "tsx" });
  assert.ok(code.includes("UNION_CONTACTS_V1"));
});

test("o prefixo do cartão é o mesmo no servidor e no cliente", () => {
  const prefix = /CONTACT_CARD_PREFIX = "([^"]+)"/;
  assert.equal(read("supabase/functions/_shared/whatsapp-contact-card.mjs").match(prefix)[1], read("src/features/whatsapp-channels/presentation/WhatsAppContactCards.tsx").match(prefix)[1]);
});
