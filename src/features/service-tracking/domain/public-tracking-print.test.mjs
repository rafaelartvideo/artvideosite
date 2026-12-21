import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { transformWithEsbuild } from "vite";

const read = (file) => readFileSync(file, "utf8");
const dataUrl = (code) => "data:text/javascript;base64," + Buffer.from(code).toString("base64");
const TOKEN = "3f2b8c1e-4d5a-4b6c-9e7f-0123456789ab";
const ARTVIDEO = "org-artvideo";

// Stub dos módulos que o loader usa; o QR Code é gerado de verdade pelo qrcode.react.
const repoRequire = `import { createRequire } from "node:module"; const r = createRequire(${JSON.stringify(pathToFileURL(process.cwd() + "/package.json").href)});`;
const stubs = {
  "@/lib/supabase": dataUrl(`export const supabase = { rpc: async () => ({ data: ${JSON.stringify(ARTVIDEO)}, error: null }) };`),
  "../domain/service-tracking-link.mjs": pathToFileURL("src/features/service-tracking/domain/service-tracking-link.mjs").href,
  "react": dataUrl(`${repoRequire} export const createElement = r("react").createElement;`),
  "react-dom/server": dataUrl(`${repoRequire} export const renderToStaticMarkup = r("react-dom/server").renderToStaticMarkup;`),
  "qrcode.react": dataUrl(`${repoRequire} export const QRCodeSVG = r("qrcode.react").QRCodeSVG;`),
};

async function loadModule() {
  const source = read("src/features/service-tracking/application/public-tracking-print.ts");
  const { code } = await transformWithEsbuild(source, "public-tracking-print.ts", { format: "esm", target: "es2022" });
  const linked = code.replace(/(from\s*|import\()\s*["']([^"']+)["']/g, (match, prefix, specifier) =>
    stubs[specifier] ? `${prefix}${JSON.stringify(stubs[specifier])}` : match);
  return import(dataUrl(linked));
}

test("link e QR só saem quando o modelo pede o campo e a OS é da Artvideo", async () => {
  const { loadPublicTrackingPrint } = await loadModule();
  const order = { organization_id: ARTVIDEO, tracking_token: TOKEN };
  const isArtvideo = async (id) => id === ARTVIDEO;

  assert.equal(await loadPublicTrackingPrint(order, ["order.os_number"], isArtvideo), null);
  assert.equal(await loadPublicTrackingPrint({ ...order, organization_id: "outra" }, ["order.tracking_url"], isArtvideo), null);
  assert.equal(await loadPublicTrackingPrint({ ...order, tracking_token: "123" }, ["order.tracking_url"], isArtvideo), null);
  assert.equal(await loadPublicTrackingPrint({ ...order, tracking_token: null }, ["order.tracking_url"], isArtvideo), null);

  const link = await loadPublicTrackingPrint(order, new Set(["order.tracking_url"]), isArtvideo);
  assert.deepEqual(link, { url: `https://eletronicaartvideo.com.br/#acompanhar-servico&os=${TOKEN}`, qrSvg: null });

  const qr = await loadPublicTrackingPrint(order, ["order.tracking_qr"], isArtvideo);
  assert.equal(qr.url, link.url);
  assert.match(qr.qrSvg, /^<svg[\s>]/);
  assert.match(qr.qrSvg, /<\/svg>$/);
  assert.doesNotMatch(qr.qrSvg, /<script|href=|\son[a-z]+=/i);
});

test("falha ao confirmar a empresa não impede a impressão: o documento sai sem o link", async () => {
  const { loadPublicTrackingPrint } = await loadModule();
  const original = console.warn;
  console.warn = () => {};
  try {
    const result = await loadPublicTrackingPrint({ organization_id: ARTVIDEO, tracking_token: TOKEN }, ["order.tracking_url"], async () => { throw new Error("offline"); });
    assert.equal(result, null);
  } finally { console.warn = original; }
});

test("documento aceita só SVG local no QR Code e escapa o link", () => {
  const printer = read("src/features/documents/domain/order-print-document.ts");
  const line = printer.match(/const safeQrSvg = \(value: unknown\) => \{[\s\S]*?\n\};/)?.[0];
  assert.ok(line, "safeQrSvg deve existir");
  const js = line.replace("(value: unknown)", "(value)");
  const safeQrSvg = new Function(`${js}; return safeQrSvg;`)();
  assert.equal(safeQrSvg('<svg viewBox="0 0 1 1"><path d="M0 0h1v1H0z"/></svg>'), '<svg viewBox="0 0 1 1"><path d="M0 0h1v1H0z"/></svg>');
  for (const unsafe of [
    "<svg><script>alert(1)</script></svg>",
    "<svg onload=alert(1)></svg>",
    "<svg><a href='javascript:alert(1)'>x</a></svg>",
    "<svg><foreignObject><div/></foreignObject></svg>",
    "<img src=x onerror=alert(1)>",
    null,
  ]) assert.equal(safeQrSvg(unsafe), "", String(unsafe));

  assert.ok(printer.includes('"order.tracking_url": context.publicTracking?.url'));
  assert.ok(printer.includes('field.key === "order.tracking_qr" ? safeQrSvg(context.publicTracking?.qrSvg) : ""'));
  assert.ok(printer.includes('escapeHtml(field.key === "order.tracking_qr" ? null : infoOrMissing(resolveField(field.key, context, template.selectedFields)))'));
  assert.ok(printer.includes('if(key==="order.tracking_qr") return Boolean(safeQrSvg(context.publicTracking?.qrSvg));'));
});

test("campos de acompanhamento ficam disponíveis nos modelos e em todos os caminhos de documento da OS", () => {
  const registry = read("src/features/documents/domain/print-field-registry.ts");
  assert.ok(registry.includes('{ key: "order.tracking_url", label: "Link de acompanhamento (site Artvideo)"'));
  assert.ok(registry.includes('{ key: "order.tracking_qr", label: "QR Code de acompanhamento (site Artvideo)"'));
  assert.ok(read("src/features/documents/domain/document-signature.ts").includes('"order.tracking_url": context.publicTracking?.url'));
  assert.ok(read("src/features/orders/application/printServiceOrderA4.ts").includes("loadPublicTrackingPrint(printOrder, configuredTemplate.selectedFields)"));
  assert.ok(read("src/features/orders/presentation/OrderSignatureRequestDialog.tsx").includes("publicTracking: await loadPublicTrackingPrint(order, configuredTemplate.selectedFields)"));
  const details = read("src/features/orders/presentation/OrderDetailsPage.tsx");
  assert.ok(details.includes("const publicTracking = await loadPublicTrackingPrint(detail, configuredTemplate.selectedFields);"));
  assert.ok(details.includes("publicTracking: await loadPublicTrackingPrint(detail, configuredTemplate.selectedFields)"));
  assert.ok(read("src/features/documents/presentation/PrintTemplatePreview.tsx").includes("publicTracking: { url:"));
});

test("botão de copiar link aparece só para OS da Artvideo aberta na própria empresa", () => {
  const details = read("src/features/orders/presentation/OrderDetailsPage.tsx");
  assert.ok(details.includes("activeOrganization?.is_artvideo_tenant === true && detail?.organization_id === activeOrganizationId"));
  assert.ok(details.includes("buildServiceTrackingUrl(detail?.tracking_token || \"\")"));
  assert.ok(details.includes("canPrintDocuments&&publicTrackingUrl"));
  assert.ok(details.includes("Copiar link de acompanhamento"));
  // O link usa o fragmento (#): o token não vai ao servidor nem ao Referer.
  assert.ok(read("src/features/service-tracking/domain/service-tracking-link.mjs").includes('"/#acompanhar-servico&os="'));
});
