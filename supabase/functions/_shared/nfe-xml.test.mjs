import assert from "node:assert/strict";
import test from "node:test";
import { addMonthsToIsoDate, decodeXmlText, maskDocument, parseNfeXml, warrantyMonthsFromText } from "./nfe-xml.mjs";

const KEY = "35261211222333000181550010000012341123456785";
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">
  <NFe>
    <infNFe Id="NFe${KEY}" versao="4.00">
      <ide><serie>1</serie><nNF>1234</nNF><mod>55</mod><dhEmi>2026-12-10T14:35:00-03:00</dhEmi><natOp>VENDA DE MERCADORIA</natOp></ide>
      <emit><CNPJ>11222333000181</CNPJ><xNome>LOJA &amp; CIA ELETRO LTDA</xNome><xFant>Loja Eletro</xFant><enderEmit><xMun>São Paulo</xMun><UF>SP</UF></enderEmit></emit>
      <dest><CPF>12345678909</CPF><xNome>MARIA DA SILVA</xNome><enderDest><xMun>Campinas</xMun><UF>SP</UF></enderDest></dest>
      <det nItem="1"><prod><cProd>A100</cProd><cEAN>7891234567895</cEAN><xProd>SMART TV 55 POLEGADAS SAMSUNG UN55AU7700</xProd><NCM>85287200</NCM><CFOP>5102</CFOP><uCom>UN</uCom><qCom>1.0000</qCom><vUnCom>2599.90</vUnCom><vProd>2599.90</vProd></prod><infAdProd>N/S: ABC123456789</infAdProd></det>
      <det nItem="2"><prod><cProd>B200</cProd><cEAN>SEM GTIN</cEAN><xProd>SUPORTE PAREDE</xProd><NCM>83024200</NCM><CFOP>5102</CFOP><uCom>UN</uCom><qCom>1.0000</qCom><vUnCom>89.90</vUnCom><vProd>89.90</vProd></prod></det>
      <total><ICMSTot><vNF>2689.80</vNF></ICMSTot></total>
      <infAdic><infCpl>Garantia de 12 meses pelo fabricante.</infCpl></infAdic>
    </infNFe>
  </NFe>
  <protNFe><infProt><dhRecbto>2026-12-10T14:36:10-03:00</dhRecbto><nProt>135260000000001</nProt><chNFe>${KEY}</chNFe><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe>
</nfeProc>`;

test("extrai cabeçalho, emitente, comprador e valores da NF-e", () => {
  const doc = parseNfeXml(XML);
  assert.equal(doc.key, KEY);
  assert.equal(doc.model, "55");
  assert.equal(doc.number, "1234");
  assert.equal(doc.issueDate, "2026-12-10");
  assert.equal(doc.emitter.name, "LOJA & CIA ELETRO LTDA");
  assert.equal(doc.emitter.uf, "SP");
  assert.equal(doc.buyer.documentKind, "cpf");
  assert.equal(doc.buyer.document, "12345678909");
  assert.equal(doc.buyer.city, "Campinas");
  assert.equal(doc.totalValue, 2689.8);
  assert.equal(doc.protocol.authorized, true);
});

test("extrai produtos com código, EAN válido e informação adicional", () => {
  const { products } = parseNfeXml(XML);
  assert.equal(products.length, 2);
  assert.equal(products[0].code, "A100");
  assert.equal(products[0].ean, "7891234567895");
  assert.equal(products[0].description, "SMART TV 55 POLEGADAS SAMSUNG UN55AU7700");
  assert.equal(products[0].additionalInfo, "N/S: ABC123456789");
  assert.equal(products[0].unitValue, 2599.9);
  assert.equal(products[1].ean, "", "SEM GTIN não é código de barras");
});

test("garantia declarada no documento é lida; ausência de cancelamento não prova validade", () => {
  const doc = parseNfeXml(XML);
  assert.equal(doc.warrantyMonthsStated, 12);
  assert.equal(doc.cancelled, false);
  const cancelled = parseNfeXml(XML.replace("</nfeProc>", "<procEventoNFe><evento><infEvento><tpEvento>110111</tpEvento></infEvento></evento></procEventoNFe></nfeProc>"));
  assert.equal(cancelled.cancelled, true);
});

test("texto que não é nota devolve null", () => {
  assert.equal(parseNfeXml("<html></html>"), null);
  assert.equal(parseNfeXml(""), null);
});

test("garantia em texto livre: meses, anos e dias", () => {
  assert.equal(warrantyMonthsFromText("Garantia: 24 meses"), 24);
  assert.equal(warrantyMonthsFromText("garantia de 2 anos"), 24);
  assert.equal(warrantyMonthsFromText("90 dias de garantia"), 3);
  assert.equal(warrantyMonthsFromText("sem informação"), null);
});

test("soma de meses preserva o dia ou usa o último dia do mês", () => {
  assert.equal(addMonthsToIsoDate("2026-12-10", 12), "2027-12-10");
  assert.equal(addMonthsToIsoDate("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonthsToIsoDate("2024-01-31", 1), "2024-02-29");
  assert.equal(addMonthsToIsoDate("lixo", 1), "");
});

test("entidades XML e documentos mascarados", () => {
  assert.equal(decodeXmlText("A &amp; B &#233; &lt;x&gt;"), "A & B é <x>");
  assert.equal(maskDocument("12345678909"), "***.456.789-**");
  assert.equal(maskDocument("11222333000181"), "**.222.333/****-**");
  assert.equal(maskDocument(""), "");
});
