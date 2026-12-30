import { createClient } from "npm:@supabase/supabase-js@2.112.3";
import { PBX_RELEASE_KEYS } from "../_shared/pbx-release-keys.ts";

// Publicação de uma versão oficial do PABX. Não há usuário nem token: quem publica precisa ter assinado o
// manifesto com a chave privada de publicação. Assinatura, pacote e sequência são conferidos antes de guardar.
// A VPS confere tudo de novo com a própria cópia da chave pública.

const respond = (data: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const decode = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
const MAX_BODY = 6 * 1024 * 1024;
const MAX_PACKAGE = 4 * 1024 * 1024;

async function signedBy(manifest: string, signature: string) {
  for (const item of PBX_RELEASE_KEYS.keys) {
    if (PBX_RELEASE_KEYS.revoked.includes(item.id)) continue;
    const key = await crypto.subtle.importKey("raw", decode(item.public_key) as BufferSource, { name: "Ed25519" }, false, ["verify"]);
    if (await crypto.subtle.verify("Ed25519", key, decode(signature) as BufferSource, new TextEncoder().encode(manifest))) return item.id;
  }
  return null;
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return respond({ error: "Método não permitido" }, 405);
  if (Number(request.headers.get("content-length") || "0") > MAX_BODY) return respond({ error: "Tamanho inválido" }, 413);
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return respond({ error: "Publicação não configurada" }, 503);
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY) return respond({ error: "Tamanho inválido" }, 413);
    const body = JSON.parse(raw);
    const manifest = body?.manifest, signature = body?.signature;
    if (typeof manifest !== "string" || manifest.length > 32768 || typeof signature !== "string" || !/^[A-Za-z0-9+/]{86}==$/.test(signature)
      || typeof body.package_base64 !== "string") return respond({ error: "Publicação inválida" }, 400);
    const keyId = await signedBy(manifest, signature);
    if (!keyId) return respond({ error: "Assinatura não reconhecida" }, 401);

    const document = JSON.parse(manifest);
    const pack = decode(body.package_base64);
    if (document.product !== "union-pbx" || document.format !== 1 || document.key_id !== keyId || !Number.isSafeInteger(document.sequence)
      || document.sequence < 1 || pack.length > MAX_PACKAGE || pack.length !== document.package?.size
      || hex(await crypto.subtle.digest("SHA-256", pack)) !== document.package?.sha256) {
      return respond({ error: "Pacote não confere com o manifesto" }, 400);
    }

    // Somente verificar: confirma que o segredo de publicação e a chave pública desta função combinam, sem gravar.
    if (body.verify_only === true) {
      return respond({ verified: true, key_id: keyId, version: document.version, sequence: document.sequence });
    }

    const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    // Nome pela sequência e sem sobrescrever: uma publicação não altera o pacote de outra.
    const stored = await admin.storage.from("pbx-releases").upload(document.sequence + ".tar.gz", pack,
      { contentType: "application/gzip", upsert: false });
    if (stored.error) return respond({ error: "Sequência já publicada ou armazenamento indisponível" }, 409);
    const saved = await admin.rpc("pbx_release_publish", {
      p_release: {
        sequence: document.sequence, version: document.version, manifest, signature, key_id: keyId,
        package_sha256: document.package.sha256, package_size: pack.length, commit: document.commit, notes: document.notes,
      },
    });
    if (saved.error) {
      await admin.storage.from("pbx-releases").remove([document.sequence + ".tar.gz"]);
      return respond({ error: "Versão recusada" }, 409);
    }
    return respond({ accepted: true, version: document.version, sequence: document.sequence });
  } catch (error) {
    console.error("PBX release publish error", error instanceof Error ? error.name : "unknown");
    return respond({ error: "Publicação inválida" }, 400);
  }
});
