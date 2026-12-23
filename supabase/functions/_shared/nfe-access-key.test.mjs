import assert from "node:assert/strict";
import test from "node:test";
import {
  accessKeyCheckDigit, compactAccessKey, fiscalScanErrorMessage, formatAccessKey, isOfficialFiscalUrl,
  parseAccessKey, parseFiscalScan, findAccessKeysInText,
} from "./nfe-access-key.mjs";

// Implementação independente do módulo 11 (pesos 2..9 da direita para a esquerda) para cruzar o resultado.
function referenceDigit(body) {
  const weights = [];
  for (let i = 0; i < body.length; i += 1) weights.push((i % 8) + 2);
  const sum = [...body].reverse().reduce((total, char, i) => total + (char.charCodeAt(0) - 48) * weights[i], 0);
  const rest = sum % 11;
  return rest < 2 ? 0 : 11 - rest;
}
function buildKey({ uf = "35", ym = "2612", cnpj = "11222333000181", model = "55", serie = "001", number = "000001234", emission = "1", code = "12345678" }) {
  const body = `${uf}${ym}${cnpj}${model}${serie}${number}${emission}${code}`;
  return body + referenceDigit(body);
}

const NFE = buildKey({});
const NFCE = buildKey({ uf: "41", model: "65", cnpj: "45543915000181", number: "000000077" });

test("dígito verificador confere com a implementação de referência", () => {
  for (const key of [NFE, NFCE, buildKey({ uf: "53", code: "00000001" }), buildKey({ cnpj: "12ABC34501DE35" })]) {
    assert.equal(accessKeyCheckDigit(key.slice(0, 43)), Number(key[43]));
  }
});

test("NF-e modelo 55 é identificada com UF, CNPJ, série e número", () => {
  const parsed = parseAccessKey(NFE);
  assert.equal(parsed.valid, true);
  assert.equal(parsed.model, "55");
  assert.equal(parsed.documentKind, "nfe");
  assert.equal(parsed.uf, "SP");
  assert.equal(parsed.emitterCnpj, "11222333000181");
  assert.equal(parsed.number, "1234");
  assert.equal(parsed.series, "1");
  assert.equal(parsed.issueYear, 2026);
  assert.equal(parsed.issueMonth, 12);
});

test("NFC-e modelo 65 é identificada e não é confundida com NF-e", () => {
  const parsed = parseAccessKey(NFCE);
  assert.equal(parsed.valid, true);
  assert.equal(parsed.documentKind, "nfce");
  assert.equal(parsed.uf, "PR");
});

test("CNPJ alfanumérico é aceito nas posições 7 a 18", () => {
  const key = buildKey({ cnpj: "12ABC34501DE35" });
  const parsed = parseAccessKey(key);
  assert.equal(parsed.valid, true);
  assert.equal(parsed.emitterCnpj, "12ABC34501DE35");
  assert.equal(parseAccessKey(`${key.slice(0, 22)}AB1${key.slice(25)}`).reason, "format", "letras fora do CNPJ não são aceitas");
});

test("rejeita tamanho, formato, UF, modelo e dígito verificador inválidos", () => {
  assert.equal(parseAccessKey("123").reason, "length");
  assert.equal(parseAccessKey(NFE.slice(0, 43) + "!").reason, "length");
  assert.equal(parseAccessKey("99" + NFE.slice(2)).reason, "uf");
  const wrongModel = buildKey({ model: "57" });
  assert.equal(parseAccessKey(wrongModel).reason, "model");
  const wrongDigit = NFE.slice(0, 43) + String((Number(NFE[43]) + 1) % 10);
  assert.equal(parseAccessKey(wrongDigit).reason, "check_digit");
  assert.equal(parseAccessKey(`${NFE.slice(0, 20)}ZZ${NFE.slice(22)}`).valid, false);
});

test("chave digitada com espaços, pontos e quebras de linha é normalizada", () => {
  assert.equal(compactAccessKey(formatAccessKey(NFE)), NFE);
  assert.equal(parseFiscalScan(`  ${formatAccessKey(NFE)}\r\n`).key, NFE);
  assert.equal(parseFiscalScan(NFE.toLowerCase()).ok, true);
});

test("leitor USB que adiciona sufixo é interpretado", () => {
  assert.equal(parseFiscalScan(`${NFE}\n`).key, NFE);
});

test("URL de QR Code da NFC-e extrai a chave do parâmetro p e preserva o endereço oficial", () => {
  const url = `https://www.fazenda.pr.gov.br/nfce/qrcode?p=${NFCE}|2|1|1|ABCDEF0123456789`;
  const scan = parseFiscalScan(url);
  assert.equal(scan.ok, true);
  assert.equal(scan.source, "url");
  assert.equal(scan.key, NFCE);
  assert.equal(scan.documentKind, "nfce");
  assert.equal(scan.officialUrl, url);
});

test("URL com chNFe é aceita; domínio de terceiros nunca vira URL oficial", () => {
  const official = parseFiscalScan(`https://nfe.sefaz.go.gov.br/nfeweb/sites/nfce/danfeNFCe?chNFe=${NFCE}`);
  assert.equal(official.ok, true);
  assert.ok(official.officialUrl.startsWith("https://nfe.sefaz.go.gov.br/"));
  const third = parseFiscalScan(`https://consulta-notas.example.com/?p=${NFCE}|2|1|1|X`);
  assert.equal(third.ok, true);
  assert.equal(third.officialUrl, "");
});

test("isOfficialFiscalUrl só aceita http(s) em *.gov.br sem credenciais", () => {
  assert.equal(isOfficialFiscalUrl("https://www.sefaz.rs.gov.br/nfce"), true);
  assert.equal(isOfficialFiscalUrl("https://sefaz.rs.gov.br.evil.com/x"), false);
  assert.equal(isOfficialFiscalUrl("javascript:alert(1)"), false);
  assert.equal(isOfficialFiscalUrl("https://user:pass@www.sefaz.rs.gov.br/"), false);
  assert.equal(isOfficialFiscalUrl("ftp://www.sefaz.rs.gov.br/"), false);
  assert.equal(isOfficialFiscalUrl("não é url"), false);
});

test("leituras sem chave retornam o motivo e mensagem em português", () => {
  assert.equal(parseFiscalScan("").reason, "empty");
  assert.equal(parseFiscalScan("https://exemplo.gov.br/sem-chave").reason, "not_found");
  assert.equal(parseFiscalScan("abc").reason, "not_found");
  assert.match(fiscalScanErrorMessage("check_digit"), /dígito verificador/);
  assert.match(fiscalScanErrorMessage("length"), /44/);
});

test("OCR: encontra a chave impressa em blocos, com quebras de linha e ruído, só se o dígito conferir", () => {
  const blocks = NFE.match(/.{4}/g).join(" ");
  const text = `DANFE NFC-e\nChave de acesso\n${blocks.slice(0, 29)}\n${blocks.slice(30)}\nConsulta em www.sefaz.gov.br`;
  assert.deepEqual(findAccessKeysInText(text), [NFE]);
  const wrong = NFE.slice(0, 43) + String((Number(NFE[43]) + 1) % 10);
  assert.deepEqual(findAccessKeysInText(wrong), []);
  assert.deepEqual(findAccessKeysInText("Total 12,50 CPF 123.456.789-09"), []);
  assert.deepEqual(findAccessKeysInText(null), []);
});
