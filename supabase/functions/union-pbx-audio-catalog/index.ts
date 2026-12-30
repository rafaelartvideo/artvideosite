import { createClient } from "npm:@supabase/supabase-js@2.112.3";
import { inspectPbxWav, PBX_MAX_MUSIC_SECONDS, PBX_MAX_NOTICE_SECONDS, PBX_MAX_WAV_BYTES } from "../_shared/pbx-wav.mjs";

// Única porta de gravação do catálogo de áudios: autentica a pessoa, pergunta ao banco se ela pode
// publicar, valida o WAV no servidor e só então grava o objeto (nomeado pelo SHA-256) e a versão.
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization,apikey,x-client-info,content-type",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
};
const respond = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { ...cors, "content-type": "application/json", "cache-control": "private, no-store" },
});
const uuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
function envKey(legacy: string, modern: string) {
  const value = Deno.env.get(legacy);
  if (value) return value;
  try { const keys = JSON.parse(Deno.env.get(modern) || "{}"); return String(keys.default || Object.values(keys)[0] || ""); }
  catch { return ""; }
}

const MAX_BODY = PBX_MAX_WAV_BYTES + 8192;
const CATEGORIES = ["boas_vindas", "saudacao_recepcao", "musica_espera", "aguarde_atendimento", "aviso_periodico",
  "encerramento", "fora_expediente", "feriado", "aviso_especial", "promocional", "outros"];
// Lê o corpo com limite mesmo quando o cliente não informa o tamanho.
async function readLimited(req: Request) {
  const reader = req.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (; reader;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BODY) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.length; }
  return body;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return respond({ error: "Método inválido." }, 405);
  const base = Deno.env.get("SUPABASE_URL") || "";
  const publicKey = envKey("SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEYS");
  const serviceKey = envKey("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEYS");
  const bearer = req.headers.get("authorization") || "";
  if (!base || !publicKey || !serviceKey || !bearer.startsWith("Bearer ")) return respond({ error: "Sessão indisponível." }, 401);
  if (Number(req.headers.get("content-length") || "0") > MAX_BODY) return respond({ error: "Arquivo muito grande." }, 413);
  try {
    const userClient = createClient(base, publicKey, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: bearer } } });
    const { data: session, error: sessionError } = await userClient.auth.getUser(bearer.slice(7));
    if (sessionError || !session.user) return respond({ error: "Sessão indisponível." }, 401);
    const body = await readLimited(req);
    if (!body) return respond({ error: "Arquivo muito grande." }, 413);
    const form = await new Response(body, { headers: { "content-type": req.headers.get("content-type") || "" } }).formData();
    const file = form.get("file");
    let meta: Record<string, unknown>;
    try { meta = JSON.parse(String(form.get("meta") || "")); } catch { return respond({ error: "Dados inválidos." }, 400); }
    const audioId = meta.audio_id ?? null, owner = meta.owner_organization_id ?? null;
    if (!(file instanceof Blob) || (audioId !== null && !uuid(audioId)) || (owner !== null && !uuid(owner))) return respond({ error: "Dados inválidos." }, 400);
    const allowed = await userClient.rpc("pbx_catalog_authorize_upload", { p_audio: audioId, p_owner: owner });
    if (allowed.error || allowed.data !== true) return respond({ error: "Sem permissão para publicar este áudio." }, 403);
    const admin = createClient(base, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    let category = String(meta.category || "");
    if (audioId) {
      const current = await admin.from("pbx_catalog_audio").select("category").eq("id", audioId).maybeSingle();
      if (current.error || !current.data) return respond({ error: "Áudio inexistente." }, 404);
      category = current.data.category;
    } else {
      // Recusa antes de gravar o arquivo, para o registro não falhar deixando um objeto sem versão.
      const name = String(meta.name || "").trim();
      if (name.length < 2 || name.length > 80 || !CATEGORIES.includes(category) || String(meta.description || "").trim().length > 300) {
        return respond({ error: "Informe nome e categoria válidos." }, 400);
      }
    }
    const raw = new Uint8Array(await file.arrayBuffer());
    let info: { durationSeconds: number; sizeBytes: number };
    try { info = inspectPbxWav(raw, category === "musica_espera" ? PBX_MAX_MUSIC_SECONDS : PBX_MAX_NOTICE_SECONDS); }
    catch (error) { return respond({ error: error instanceof Error ? error.message : "Áudio inválido." }, 400); }
    const sha = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", raw as BufferSource)), (n) => n.toString(16).padStart(2, "0")).join("");
    // Limite de armazenamento da empresa: recusa antes de gravar; o registro confere de novo sob trava.
    const quota = await admin.rpc("pbx_catalog_quota_allows", { p_audio: audioId, p_owner: owner, p_sha256: sha, p_size: info.sizeBytes });
    if (quota.error) return respond({ error: "Não foi possível conferir o armazenamento." }, 503);
    if (quota.data !== true) return respond({ error: "Limite de armazenamento de áudios da empresa atingido. Exclua um áudio sem uso ou peça à Union para ampliar o limite." }, 409);
    const storage = admin.storage.from("pbx-audio-catalog");
    // Objeto nomeado pelo conteúdo: regravar os mesmos bytes é seguro e renova a data, o que protege um
    // arquivo reaproveitado da limpeza de órfãos.
    const written = await storage.upload(sha + ".wav", raw, { contentType: "audio/wav", upsert: true });
    if (written.error) return respond({ error: "Não foi possível armazenar o áudio." }, 503);
    const registered = await admin.rpc("pbx_catalog_register_version", {
      p_actor: session.user.id, p_audio: audioId, p_owner: owner, p_name: String(meta.name || ""), p_category: category,
      p_description: String(meta.description || ""), p_voice: meta.voice === "feminino" || meta.voice === "masculino" ? meta.voice : null,
      p_sha256: sha, p_duration: info.durationSeconds, p_size: info.sizeBytes,
    });
    if (registered.error) return respond({ error: registered.error.code === "23514" ? registered.error.message : "Não foi possível registrar o áudio." }, 400);
    // Sobras antigas sem versão: a limpeza nunca impede nem atrasa o resultado desta publicação.
    try {
      const orphans = await admin.rpc("pbx_catalog_orphan_objects", { p_limit: 20 });
      if (Array.isArray(orphans.data) && orphans.data.length) await storage.remove(orphans.data);
    } catch { console.error("PBX audio catalog cleanup unavailable"); }
    return respond(registered.data);
  } catch (error) {
    console.error("PBX audio catalog error", error instanceof Error ? error.name : "unknown");
    return respond({ error: "Falha temporária ao publicar o áudio." }, 503);
  }
});
