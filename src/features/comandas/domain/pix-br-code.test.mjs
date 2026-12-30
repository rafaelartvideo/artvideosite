import assert from "node:assert/strict";
import test from "node:test";
import { buildPixBrCode, crc16 } from "./pix-br-code.mjs";

// Exemplo da seção 2.2 do "Manual do BR Code" do Banco Central (conferido no PDF oficial).
const MANUAL = "00020104141234567890123426580014BR.GOV.BCB.PIX0136123e4567-e12b-12d1-a456-42665544000027300012BR.COM.OUTRO011001234567895204000053039865406123.455802BR5917NOME DO RECEBEDOR6008BRASILIA61087007490062190515RP12345678-201980390012BR.COM.OUTRO01190123.ABCD.3456.WXYZ6304AD38";

test("o código verificador bate com o exemplo do Banco Central", () => {
  assert.equal(crc16(MANUAL.slice(0, -4)), "AD38");
});

test("monta os campos na ordem do padrão", () => {
  const code = buildPixBrCode({ key: "123e4567-e12b-12d1-a456-426655440000", merchantName: "Fulano de Tal", city: "BRASILIA" });
  assert.equal(code.slice(0, -4), "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***6304");
  assert.equal(code.slice(-4), crc16(code.slice(0, -4)));
});

test("inclui o valor, tira acentos e fecha com o CRC do próprio conteúdo", () => {
  const code = buildPixBrCode({ key: "chave@exemplo.com", merchantName: "Restaurante São João da Praça Central", city: "Maceió", amountCents: 3105, txid: "comanda 001" });
  assert.match(code, /540531\.05/);
  assert.match(code, /5925Restaurante Sao Joao da P/);
  assert.match(code, /6006Maceio/);
  assert.match(code, /0510comanda001/);
  assert.equal(code.slice(-4), crc16(code.slice(0, -4)));
});

test("recusa dados incompletos ou valor inválido", () => {
  assert.equal(buildPixBrCode({ key: "", merchantName: "A", city: "B" }), null);
  assert.equal(buildPixBrCode({ key: "k", merchantName: "", city: "B" }), null);
  assert.equal(buildPixBrCode({ key: "k", merchantName: "A", city: "B", amountCents: 0 }), null);
  assert.equal(buildPixBrCode({ key: "k", merchantName: "A", city: "B", amountCents: 10.5 }), null);
});
