import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { transformWithEsbuild } from "vite";

const source = readFileSync("src/features/orders/domain/nfce-portals.ts", "utf8")
  .replace('"../../../../supabase/functions/_shared/nfe-access-key.mjs"', JSON.stringify(new URL("../../../../supabase/functions/_shared/nfe-access-key.mjs", `file://${process.cwd().replace(/\\/g, "/")}/src/features/orders/domain/`).href));
const compiled = await transformWithEsbuild(source, "nfce-portals.ts", { loader: "ts", format: "esm" });
const { NFCE_PORTALS, nfceConsultUrl } = await import(`data:text/javascript;base64,${Buffer.from(compiled.code).toString("base64")}`);

const UFS = "AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" ");

test("cadastra os portais das 27 unidades federativas, todos de governo", () => {
  assert.deepEqual(Object.keys(NFCE_PORTALS).sort(), [...UFS].sort());
  for (const uf of UFS) {
    const portal = NFCE_PORTALS[uf];
    assert.equal(portal.uf, uf);
    assert.match(portal.url, /^https?:\/\/[^/]+\.gov\.br(?::\d+)?(\/|$)/, `${uf} deve usar domínio *.gov.br`);
    assert.ok(["consulta", "portal", "pending"].includes(portal.scope));
    assert.match(portal.verifiedOn, /^\d{4}-\d{2}-\d{2}$/);
  }
});

test("nenhum portal aponta para site de terceiros conhecido", () => {
  for (const portal of Object.values(NFCE_PORTALS)) {
    assert.doesNotMatch(new URL(portal.url).hostname, /oobj|tecnospeed|meudanfe|nfe\.io|consultanfe|sieg/i);
  }
});

test("URL oficial do QR Code tem prioridade; sem ela usa o portal da UF do emitente", () => {
  const withQr = nfceConsultUrl({ uf: "PR", officialUrl: "https://www.fazenda.pr.gov.br/nfce/qrcode?p=abc" });
  assert.equal(withQr.origin, "qrcode");
  assert.equal(withQr.url, "https://www.fazenda.pr.gov.br/nfce/qrcode?p=abc");
  const withoutQr = nfceConsultUrl({ uf: "SP", officialUrl: "" });
  assert.equal(withoutQr.origin, "portal");
  assert.equal(withoutQr.url, NFCE_PORTALS.SP.url);
  const forged = nfceConsultUrl({ uf: "SP", officialUrl: "https://sefaz.sp.gov.br.evil.com/x" });
  assert.equal(forged.origin, "portal", "URL fora de *.gov.br é descartada");
});

test("portais verificados em 24/12/2026: PA, RN, AM, ES e MA têm consulta; AC e GO explicam a limitação", () => {
  for (const uf of ["PA", "RN", "AM", "ES", "MA"]) assert.equal(NFCE_PORTALS[uf].scope, "consulta", uf);
  assert.equal(NFCE_PORTALS.RN.url, "https://nfce.sefaz.rn.gov.br/portalDFE/NFCe/ConsultaNFCe.aspx");
  assert.equal(NFCE_PORTALS.AM.url, "https://sistemas.sefaz.am.gov.br/nfceweb/formConsulta.do");
  for (const uf of ["AC", "GO"]) {
    assert.equal(NFCE_PORTALS[uf].scope, "portal", uf);
    assert.ok(NFCE_PORTALS[uf].limitation.length > 40, `${uf} deve explicar a limitação`);
  }
  assert.equal(Object.values(NFCE_PORTALS).filter(portal => portal.scope === "pending").length, 0);
});

test("NFC-e: nenhum provedor plugado hoje e contrato de extensão documentado", async () => {
  const { resolveNfceRetrievalProvider } = await import("../../../../supabase/functions/_shared/nfce-retrieval.mjs");
  assert.equal(resolveNfceRetrievalProvider({}), null);
  const edge = readFileSync("supabase/functions/order-invoice-lookup/index.ts", "utf8");
  assert.ok(edge.includes("resolveNfceRetrievalProvider()") && edge.includes('"nfce_not_supported"'));
});
