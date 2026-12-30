import test from "node:test";
import assert from "node:assert/strict";
import { clientSearchTerm, collectParties } from "./fiscal-parties.mjs";

const company = "11222333000181";

test("NF-e: guarda destinatário e ignora a empresa, a transportadora e o autXML", () => {
  assert.deepEqual(collectParties([
    ["nfeProc/NFe/infNFe/emit/CNPJ", company],
    ["nfeProc/NFe/infNFe/emit/xNome", "Minha Empresa LTDA"],
    ["nfeProc/NFe/infNFe/dest/CPF", "12345678901"],
    ["nfeProc/NFe/infNFe/dest/xNome", "João da Silva"],
    ["nfeProc/NFe/infNFe/transp/transporta/xNome", "Transportes X"],
    ["nfeProc/NFe/infNFe/autXML/CNPJ", "99888777000166"],
  ], company), { party_names: "João da Silva", party_tax_ids: "12345678901" });
});

test("NFS-e ABRASF: razão social, nome fantasia e CNPJ do tomador", () => {
  assert.deepEqual(collectParties([
    ["CompNfse/Nfse/InfNfse/PrestadorServico/RazaoSocial", "Minha Empresa LTDA"],
    ["CompNfse/Nfse/InfNfse/PrestadorServico/IdentificacaoPrestador/Cnpj", company],
    ["CompNfse/Nfse/InfNfse/TomadorServico/IdentificacaoTomador/CpfCnpj/Cnpj", "99.888.777/0001-66"],
    ["CompNfse/Nfse/InfNfse/TomadorServico/RazaoSocial", "Comércio Alfa LTDA"],
    ["CompNfse/Nfse/InfNfse/TomadorServico/NomeFantasia", "Alfa"],
  ], company), { party_names: "Comércio Alfa LTDA\nAlfa", party_tax_ids: "99888777000166" });
});

test("NFS-e nacional recebida: o cliente é o prestador", () => {
  assert.deepEqual(collectParties([
    ["NFSe/infNFSe/emit/CNPJ", "99888777000166"],
    ["NFSe/infNFSe/emit/xNome", "Prestador Beta"],
    ["NFSe/infNFSe/DPS/infDPS/toma/CNPJ", company],
    ["NFSe/infNFSe/DPS/infDPS/toma/xNome", "Minha Empresa LTDA"],
  ], company), { party_names: "Prestador Beta", party_tax_ids: "99888777000166" });
});

test("CT-e: guarda todos os participantes externos", () => {
  const found = collectParties([
    ["cteProc/CTe/infCte/emit/CNPJ", "99888777000166"],
    ["cteProc/CTe/infCte/emit/xNome", "Transportadora"],
    ["cteProc/CTe/infCte/rem/CNPJ", company],
    ["cteProc/CTe/infCte/rem/xNome", "Minha Empresa LTDA"],
    ["cteProc/CTe/infCte/dest/CPF", "12345678901"],
    ["cteProc/CTe/infCte/dest/xNome", "Maria"],
  ], company);
  assert.equal(found.party_names, "Transportadora\nMaria");
  assert.equal(found.party_tax_ids, "99888777000166 12345678901");
});

test("sem participantes reconhecidos devolve vazio", () => {
  assert.deepEqual(collectParties([["evento/infEvento/CNPJ", company]], company), { party_names: "", party_tax_ids: "" });
});

test("termo da busca: vazio não filtra e entrada inválida é recusada", () => {
  assert.equal(clientSearchTerm(undefined), null);
  assert.equal(clientSearchTerm("   "), null);
  assert.equal(clientSearchTerm("  12.345.678/0001-23 "), "12.345.678/0001-23");
  assert.throws(() => clientSearchTerm("a\nb"), /INVALID_FILTER/);
  assert.throws(() => clientSearchTerm("x".repeat(121)), /INVALID_FILTER/);
  assert.throws(() => clientSearchTerm({ name: "a" }), /INVALID_FILTER/);
});
