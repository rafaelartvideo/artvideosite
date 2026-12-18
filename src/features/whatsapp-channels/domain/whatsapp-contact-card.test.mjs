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

test("cartão de contato: Vincular a uma OS só aparece com permissão de cadastro e salva pelo fluxo validado no servidor", () => {
  const page = read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  assert.ok(page.includes("onLinkContactToOrder={canLinkContactCard?linkContactCardToOrder:undefined}"));
  assert.ok(page.includes('hasPermission("registrations.contacts.manage")&&hasPermission("customers.view")&&hasPermission("orders.details.view")&&canAction("create_contacts")'));
  const cards = read("src/features/whatsapp-channels/presentation/WhatsAppContactCards.tsx");
  assert.ok(cards.includes("onLinkToOrder &&"), "sem o callback não há botão de vínculo");
  const link = read("src/features/whatsapp-channels/presentation/ContactCardOrderLinkDialog.tsx");
  assert.ok(!/createProtocol|"start"|send_text/.test(link), "vincular não abre conversa nem cria protocolo");
  const dialog = read("src/features/whatsapp-channels/presentation/CrmAdditionalContactDialog.tsx");
  assert.ok(dialog.includes('"crm_contact_save"'), "o salvamento passa pela ação validada no servidor");
  const backend = read("supabase/functions/union-whatsapp-inbox/index.ts");
  assert.ok(backend.includes('!permissions.has("registrations.contacts.manage") ||\n        !allowed("create_contacts")') || /action==="crm_contact_save"\)\{\s*if\(!canRead \|\| !permissions\.has\("customers\.view"\)/.test(backend));
});
