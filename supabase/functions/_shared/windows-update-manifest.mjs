// Manifesto de atualização do Union World Windows (esquema 2): texto canônico e conferência da assinatura.
// Espelha tools/union-world-windows/src/UnionWorld.Agent.Core/UpdateManifest.cs; o teste usa um manifesto gerado pela ferramenta C#
// para provar que as duas implementações concordam byte a byte. Só usa WebCrypto (Deno e Node).

export const UPDATE_PUBLIC_KEY =
  "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEouLyvd3nYOaIcT//0wUND1q3DdN/FCRvwNDzJo4fSpwNtpS6tYaW3RImbc39+k8ZmDqb5ttn7cRzysi2HkbBYw==";
export const TRUSTED_PREFIX = "https://github.com/rafaelartvideo/artvideosite/releases/download/union-world-windows/";
export const RELEASES_URL = `${TRUSTED_PREFIX}releases.json`;

const VERSION = /^[0-9]{1,3}(\.[0-9]{1,5}){1,3}$/;
const SHA256 = /^[0-9a-fA-F]{64}$/;
const MAX_NOTES = 20;
const MAX_NOTE_CHARS = 300;

const encoder = new TextEncoder();

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function fromBase64(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const ordinal = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Texto assinado do esquema 2 (idêntico ao CanonicalTextV2 do aplicativo). */
export async function canonicalTextV2(m) {
  const notes = Array.isArray(m.notes) ? m.notes : [];
  const blocked = (Array.isArray(m.blocked) ? [...m.blocked] : []).sort(ordinal).join(",");
  const notesHash = await sha256Hex(notes.join("\n"));
  return [
    "uw-windows-update/v2", m.version, m.channel, m.url, String(m.sha256).toLowerCase(), String(m.size),
    m.publishedAt ?? "", m.minVersion ?? "", m.requireAuthenticode ? "1" : "0", blocked, notesHash,
  ].join("\n");
}

/** Estrutura e origem do manifesto (mesmas regras do aplicativo). */
export function isWellFormed(m) {
  if (!m || typeof m !== "object") return false;
  if (m.schema !== 2) return false;
  if (typeof m.version !== "string" || !VERSION.test(m.version)) return false;
  if (m.channel !== "stable" && m.channel !== "prerelease") return false;
  if (typeof m.url !== "string" || !m.url.startsWith(TRUSTED_PREFIX) || m.url.length > 300) return false;
  if (typeof m.sha256 !== "string" || !SHA256.test(m.sha256)) return false;
  if (!Number.isSafeInteger(m.size) || m.size <= 0 || m.size >= 500_000_000) return false;
  if (typeof m.publishedAt !== "string" || Number.isNaN(Date.parse(m.publishedAt))) return false;
  if (m.minVersion != null && (typeof m.minVersion !== "string" || !VERSION.test(m.minVersion))) return false;
  if (m.blocked != null && (!Array.isArray(m.blocked) || m.blocked.length > 100 || m.blocked.some((v) => typeof v !== "string" || !VERSION.test(v)))) return false;
  if (m.notes != null) {
    if (!Array.isArray(m.notes) || m.notes.length > MAX_NOTES) return false;
    if (m.notes.some((n) => typeof n !== "string" || n.length === 0 || n.length > MAX_NOTE_CHARS)) return false;
  }
  return typeof m.signatureV2 === "string" && m.signatureV2.length > 0;
}

/** Assinatura ECDSA P-256 / SHA-256 (formato IEEE P1363, 64 bytes) conferida com a chave pública do projeto. */
export async function isAuthentic(m, publicKeySpkiBase64 = UPDATE_PUBLIC_KEY) {
  try {
    const signature = fromBase64(m.signatureV2);
    if (signature.length !== 64) return false;
    const key = await crypto.subtle.importKey("spki", fromBase64(publicKeySpkiBase64), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, signature, encoder.encode(await canonicalTextV2(m)));
  } catch {
    return false;
  }
}

/** Linha para workstation_app_releases_sync_v1. */
export function toReleaseRow(m) {
  const build = /-(?:b|pre)(\d{1,6})\.exe$/.exec(m.url)?.[1];
  return {
    channel: m.channel, version: m.version, build: build ? Number(build) : null, published_at: m.publishedAt,
    notes: m.notes ?? [], size: m.size, sha256: String(m.sha256).toLowerCase(), min_version: m.minVersion ?? null,
    blocked: m.blocked ?? [], require_authenticode: Boolean(m.requireAuthenticode),
  };
}

/** Conferência de todo o histórico: só entra o que passa na estrutura e na assinatura. */
export async function verifiedReleases(history, publicKey = UPDATE_PUBLIC_KEY) {
  const list = Array.isArray(history?.releases) ? history.releases.slice(0, 100) : [];
  const rows = [];
  let rejected = 0;
  for (const entry of list) {
    if (isWellFormed(entry) && (await isAuthentic(entry, publicKey))) rows.push(toReleaseRow(entry));
    else rejected++;
  }
  return { rows, rejected };
}
