import test from "node:test";
import assert from "node:assert/strict";
import { parseBrazilianPhone, phoneMatchKeys, samePhone, pbxPhoneFor } from "./br-phone.mjs";
import { contactCardsFromMessage, encodeContactCards, decodeContactCards, parseVCard } from "./whatsapp-contact-card.mjs";

test("celular com e sem o nono dígito é o mesmo contato", () => {
  assert.ok(samePhone("5582988887777", "558288887777"));
  assert.ok(samePhone("(82) 98888-7777", "+55 82 8888-7777"));
  assert.equal(parseBrazilianPhone("82988887777").canonical, "5582988887777");
  assert.equal(parseBrazilianPhone("8288887777").canonical, "5582988887777");
  assert.deepEqual(phoneMatchKeys("558288887777"), ["5582988887777", "558288887777"]);
});

test("fixo e estrangeiro nunca ganham o nono dígito", () => {
  assert.equal(parseBrazilianPhone("8232221234").kind, "landline");
  assert.equal(pbxPhoneFor("8232221234"), "558232221234");
  assert.equal(pbxPhoneFor("+1 415 555 2671"), "14155552671");
  assert.notEqual(parseBrazilianPhone("14155552671").kind, "mobile");
  assert.equal(pbxPhoneFor("351912345678"), "351912345678");
  assert.ok(!samePhone("8232221234", "82932221234"));
  assert.equal(pbxPhoneFor("82988887777"), "5582988887777");
});

const vcard = (name, tel) => `BEGIN:VCARD\nVERSION:3.0\nN:;${name};;;\nFN:${name}\nTEL;type=CELL;type=VOICE;waid=${tel}:+55 82 8888-7777\nEND:VCARD`;

test("vCard do WhatsApp usa o waid como identificador exato", () => {
  const card = parseVCard(vcard("Enoque Leite", "558288887777"));
  assert.equal(card.name, "Enoque Leite");
  assert.equal(card.phones[0].digits, "558288887777");
  assert.equal(card.phones[0].canonical, "5582988887777");
});

test("mensagem com um ou vários contatos vira cartões e volta do corpo gravado", () => {
  const one = contactCardsFromMessage({ contactMessage: { displayName: "A", vcard: vcard("Ana", "5582999990000") } });
  assert.equal(one.length, 1);
  const many = contactCardsFromMessage({ ContactsArrayMessage: { Contacts: [{ DisplayName: "B", Vcard: vcard("Bia", "5511988880000") }, { displayName: "Sem fone", vcard: "BEGIN:VCARD\nFN:Sem fone\nEND:VCARD" }] } });
  assert.equal(many.length, 2);
  assert.equal(decodeContactCards(encodeContactCards(many)).length, 2);
  assert.equal(decodeContactCards("texto comum"), null);
});

test("PABX: o mesmo contato casa com e sem o nono dígito e a lista consulta as duas variantes", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync("supabase/functions/union-pbx-contact-cards/index.ts", "utf8");
  assert.ok(source.includes('from "../_shared/br-phone.mjs"'));
  assert.ok(source.includes("phoneMatchKeys(key)"), "consulta todas as variantes");
  assert.ok(source.includes("phoneMatchKeys(keyFor(row)).map(key=>identities.get(key))"), "resolve o nome por qualquer variante");
  assert.ok(phoneMatchKeys("5579988776655").includes("557988776655"));
  assert.deepEqual(phoneMatchKeys("557932221111"), ["557932221111"], "fixo nunca ganha o nono dígito");
});

test("cartões do PABX gravam celular com nono dígito e reaproveitam a variante antiga", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../union-pbx-contact-cards/index.ts", import.meta.url), "utf8");
  assert.match(source, /pbxPhoneFor\(typed\)/);
  assert.match(source, /\.in\("phone_key",variants\)/);
  assert.match(source, /p_numbers:variants/);
  assert.match(source, /find\(row=>row.phone_key===normalized\)/);
  assert.match(source, /contactValues=\{phone:normalized/);
  assert.match(source, /\.update\(contactValues\)\.eq\("organization_id",organization_id\)\.eq\("id",existing.id\)/);
});
