import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sniffFileType, contentMatchesDeclaredType } from "../../src/shared/domain/file-signature.mjs";

const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const bytes = (...head) => Uint8Array.from([...head, ...new Array(32).fill(0)]);
const text = value => [...value].map(char => char.charCodeAt(0));

const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const WEBP = bytes(...text("RIFF"), 0, 0, 0, 0, ...text("WEBP"));
const PDF = bytes(...text("%PDF-1.7"));
const MP4 = bytes(0, 0, 0, 0x18, ...text("ftypisom"));
const MOV = bytes(0, 0, 0, 0x14, ...text("ftypqt  "));
const WEBM = bytes(0x1a, 0x45, 0xdf, 0xa3);
const EXE = bytes(0x4d, 0x5a, 0x90, 0);
const HTML = Uint8Array.from(text("<html><script>alert(1)</script>"));
const HEIC = bytes(0, 0, 0, 0x18, ...text("ftypheic"));

test("identifica o formato real pelos primeiros bytes", () => {
  assert.equal(sniffFileType(JPEG)?.mime, "image/jpeg");
  assert.equal(sniffFileType(PNG)?.mime, "image/png");
  assert.equal(sniffFileType(WEBP)?.mime, "image/webp");
  assert.equal(sniffFileType(PDF)?.mime, "application/pdf");
  assert.equal(sniffFileType(MP4)?.mime, "video/mp4");
  assert.equal(sniffFileType(MOV)?.mime, "video/quicktime");
  assert.equal(sniffFileType(WEBM)?.mime, "video/webm");
  assert.equal(sniffFileType(EXE)?.kind, "executable");
  assert.equal(sniffFileType(HEIC)?.kind, "image");
  assert.equal(sniffFileType(HTML), null);
  assert.equal(sniffFileType(new Uint8Array(0)), null);
});

test("MIME ou extensão falsos são recusados; formatos reais passam", () => {
  const ok = (data, declared) => contentMatchesDeclaredType(sniffFileType(data), declared);
  assert.ok(ok(JPEG, "image/jpeg") && ok(PNG, "image/png") && ok(WEBP, "image/webp") && ok(PDF, "application/pdf"));
  assert.ok(ok(MP4, "video/mp4") && ok(MOV, "video/quicktime") && ok(WEBM, "video/webm"));
  assert.ok(ok(MP4, "video/quicktime"), "MP4 e MOV compartilham o contêiner ISO");
  // executável ou HTML disfarçados de foto, PDF ou vídeo
  for (const declared of ["image/jpeg", "application/pdf", "video/mp4", "text/plain", "application/octet-stream"]) assert.ok(!ok(EXE, declared), declared);
  for (const declared of ["image/jpeg", "image/png", "application/pdf", "video/mp4", "video/webm"]) assert.ok(!ok(HTML, declared), declared);
  // formato trocado
  assert.ok(!ok(PNG, "image/jpeg"));
  assert.ok(!ok(JPEG, "video/mp4"));
  assert.ok(!ok(MP4, "image/jpeg"));
  assert.ok(!ok(WEBM, "video/mp4"));
  assert.ok(!ok(PDF, "video/mp4"));
  assert.ok(!ok(new Uint8Array(0), "video/mp4"));
  // tipo genérico não pode esconder mídia de outra família
  assert.ok(!ok(JPEG, "application/octet-stream"));
  assert.ok(ok(HTML, "text/plain"));
});

test("PDF só vale no início do arquivo e executável vence qualquer PDF embutido", () => {
  const withPrefix = (prefix, tail) => Uint8Array.from([...prefix, ...text(tail), ...new Array(32).fill(0)]);
  assert.equal(sniffFileType(withPrefix([0xef, 0xbb, 0xbf], "%PDF-1.4"))?.kind, "pdf", "BOM é tolerado");
  assert.equal(sniffFileType(withPrefix(text("\n\r "), "%PDF-1.4"))?.kind, "pdf", "espaços iniciais são tolerados");
  assert.equal(sniffFileType(withPrefix(text("<html>"), "%PDF-1.4")), null, "HTML com %PDF- depois não é PDF");
  assert.equal(sniffFileType(withPrefix(text("GIF89a............"), "%PDF-1.4")), null);
  assert.equal(sniffFileType(withPrefix([0x4d, 0x5a, 0x90, 0], "%PDF-1.4"))?.kind, "executable", "MZ com %PDF- embutido");
  assert.equal(sniffFileType(withPrefix([0x7f, 0x45, 0x4c, 0x46], "%PDF-1.4"))?.kind, "executable");
  assert.ok(!contentMatchesDeclaredType(sniffFileType(withPrefix([0x4d, 0x5a], "%PDF-1.4")), "application/pdf"));
  assert.ok(!contentMatchesDeclaredType(sniffFileType(withPrefix(text("<html>"), "%PDF-1.4")), "application/pdf"));
});

test("as cópias do módulo (compartilhada, src e Edge Functions) continuam idênticas", () => {
  const block = source => source.slice(source.indexOf("// BEGIN file-signature"), source.indexOf("// END file-signature"))
    .replace(/export const/g, "const").replace(/export function/g, "function");
  const canonical = read("supabase/functions/_shared/file-signature.mjs");
  assert.equal(read("src/shared/domain/file-signature.mjs"), canonical);
  const expected = block(canonical);
  assert.ok(expected.includes("sniffFileType"));
  for (const path of ["supabase/functions/order-mobile-checklist/index.ts", "supabase/functions/driver-evidence-sync/index.ts"]) {
    assert.equal(block(read(path)), expected, path);
  }
});

test("Edge Functions validam o conteúdo antes de gravar e usam o tipo real", () => {
  const mobile = read("supabase/functions/order-mobile-checklist/index.ts");
  assert.equal((mobile.match(/await assertFileContent\(file\)/g) || []).length, 2, "documento e foto do checklist");
  assert.match(mobile, /contentType: storedType/);
  assert.match(mobile, /mime_type: storedType/);
  assert.doesNotMatch(mobile, /contentType: file\.type/);
  assert.match(mobile, /status: 422/);
  // extensão e nome gravados vêm do formato detectado; os demais anexos usam lista de permitidas
  assert.match(mobile, /MEDIA_EXTENSIONS\[sniffed\.mime\]/);
  assert.match(mobile, /ATTACHMENT_EXTENSIONS\.has\(originalExt\)/);
  assert.doesNotMatch(mobile, /safeName\.split\("\."\)\.pop\(\)/);
  // a lista de extensões proibidas vale para todo anexo, inclusive vídeo
  assert.match(mobile, /kind === "attachment" && \(\/\\\.\(\?:html\?\|svg\|js\|exe\|bat\|cmd\|sh\|php\|apk\)\$\/i\.test\(file\.name\)/);
  const sync = read("supabase/functions/driver-evidence-sync/index.ts");
  assert.match(sync, /sniffFileType\(new Uint8Array\(await download\.data\.slice/);
  assert.match(sync, /sniffed\.mime === "image\/heic"/);
  assert.match(sync, /const contentType = sniffed\.mime/);
});

test("CRM, celular, portal e app conferem os bytes antes de enviar", () => {
  assert.match(read("src/features/orders/infrastructure/order-documents.repository.ts"), /await assertFileContentMatches\(file\);/);
  assert.match(read("src/features/checklists/infrastructure/order-mobile-checklist.gateway.ts"), /await assertFileContentMatches\(file\);/);
  const portal = read("src/features/field-tracking/infrastructure/logistics-evidence.repository.ts");
  assert.equal((portal.match(/assertFileContentMatches/g) || []).length, 3, "import + foto + vídeo");
  const controller = read("apps/motorista/lib/modules/motorista/application/motorista_controller.dart");
  assert.match(controller, /sniffMediaFormat/);
  assert.match(controller, /\(await _format\(path\)\)\?\.isPhoto != true/);
  assert.match(controller, /\(await _format\(path\)\)\?\.isVideo != true/);
});
