import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  RELEASES_URL, UPDATE_PUBLIC_KEY, canonicalTextV2, isAuthentic, isWellFormed, toReleaseRow, verifiedReleases,
} from "./windows-update-manifest.mjs";

// O fixture foi assinado pela ferramenta C# do release (mesmo código que o aplicativo usa para conferir): se o TypeScript
// confere a assinatura, as duas implementações do texto canônico concordam byte a byte (inclusive acentos nas notas).
const { publicKey, history } = JSON.parse(readFileSync("supabase/functions/_shared/windows-update-manifest.fixture.json", "utf8"));
const entry = () => structuredClone(history.releases[0]);

test("a assinatura gerada pelo C# é aceita pelo TypeScript", async () => {
  assert.equal(isWellFormed(entry()), true);
  assert.equal(await isAuthentic(entry(), publicKey), true);
});

test("o texto canônico tem o formato do aplicativo", async () => {
  const text = await canonicalTextV2(entry());
  const lines = text.split("\n");
  assert.equal(lines[0], "uw-windows-update/v2");
  assert.equal(lines[1], "0.9.7");
  assert.equal(lines[2], "stable");
  assert.equal(lines[7], "0.9.1");
  assert.equal(lines[8], "0");
  assert.equal(lines[9], "0.9.2,0.9.3", "as versões bloqueadas entram ordenadas");
  assert.match(lines[10], /^[0-9a-f]{64}$/);
});

test("qualquer campo alterado invalida a assinatura", async () => {
  for (const change of [
    (m) => { m.version = "0.9.8"; }, (m) => { m.channel = "prerelease"; }, (m) => { m.sha256 = "0".repeat(64); }, (m) => { m.size += 1; },
    (m) => { m.notes[0] = "outra nota"; }, (m) => { m.notes.push("extra"); }, (m) => { m.blocked = []; }, (m) => { m.minVersion = null; },
    (m) => { m.requireAuthenticode = true; }, (m) => { m.publishedAt = "2026-12-25T12:00:00Z"; },
  ]) {
    const m = entry(); change(m);
    assert.equal(await isAuthentic(m, publicKey), false);
  }
});

test("a chave oficial não aceita a assinatura de teste", async () => {
  assert.notEqual(publicKey, UPDATE_PUBLIC_KEY);
  assert.equal(await isAuthentic(entry()), false);
});

test("origem e estrutura fora do padrão são recusadas", () => {
  const bad = (change) => { const m = entry(); change(m); return isWellFormed(m); };
  assert.equal(bad((m) => { m.url = "https://evil.example/UnionWorld.exe"; }), false);
  assert.equal(bad((m) => { m.url = "https://github.com/outro/repo/releases/download/union-world-windows/x.exe"; }), false);
  assert.equal(bad((m) => { m.version = "1.2.x"; }), false);
  assert.equal(bad((m) => { m.channel = "beta"; }), false);
  assert.equal(bad((m) => { m.sha256 = "abc"; }), false);
  assert.equal(bad((m) => { m.size = 0; }), false);
  assert.equal(bad((m) => { m.schema = 1; }), false);
  assert.equal(bad((m) => { m.signatureV2 = ""; }), false);
  assert.equal(bad((m) => { m.notes = Array.from({ length: 21 }, (_, i) => `n${i}`); }), false);
  assert.equal(bad((m) => { m.notes = ["x".repeat(301)]; }), false);
  assert.equal(RELEASES_URL.startsWith("https://github.com/rafaelartvideo/artvideosite/releases/download/union-world-windows/"), true);
});

test("o histórico só aceita entradas assinadas e converte para a linha do banco", async () => {
  const forged = entry(); forged.version = "0.9.9";
  const outsider = entry(); outsider.url = "https://example.com/a.exe";
  const { rows, rejected } = await verifiedReleases({ releases: [history.releases[0], forged, outsider, null, "texto"] }, publicKey);
  assert.equal(rows.length, 1);
  assert.equal(rejected, 4);
  assert.deepEqual(rows[0], {
    channel: "stable", version: "0.9.7", build: 42, published_at: "2026-12-24T12:00:00Z", notes: history.releases[0].notes, size: 3000,
    sha256: history.releases[0].sha256, min_version: "0.9.1", blocked: ["0.9.3", "0.9.2"], require_authenticode: false,
  });
  assert.deepEqual(await verifiedReleases({}, publicKey), { rows: [], rejected: 0 });
  assert.equal(toReleaseRow(entry()).build, 42);
});
