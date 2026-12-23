import { createClient } from "npm:@supabase/supabase-js@2.112.3";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const BUCKET = "workstation-captures";
const MAX_BYTES = 700000;

async function readCapped(req: Request): Promise<Uint8Array | null> {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > MAX_BYTES) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const out = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
  return out;
}

// As linhas só são apagadas depois de o Storage confirmar a remoção; em erro elas permanecem marcadas e a limpeza tenta de novo.
async function purge(admin: ReturnType<typeof createClient>, rows: Array<{ id: string; path: string }>) {
  if (rows.length === 0) return;
  const removed = await admin.storage.from(BUCKET).remove(rows.map((row) => row.path));
  if (removed.error) { console.error("workstation_capture_remove_failed"); return; }
  const ids = rows.map((row) => row.id); // objeto já ausente também conta como removido
  if (ids.length > 0) await admin.rpc("workstation_capture_purged_v1", { p_ids: ids });
}
const hex = (bytes: Uint8Array) => Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");

// Recebe uma captura periódica do computador. O arquivo só é gravado se o banco autorizar (política, horário, intervalo e cota),
// vai para um bucket privado sem políticas de acesso e nunca é devolvido ao computador. Cada envio também apaga, em lote
// limitado, as capturas vencidas ou acima da cota da empresa.
Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Método inválido" }, 405);
  const authorization = req.headers.get("Authorization");
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!authorization || !url || !anon || !service) return json({ error: "Serviço indisponível" }, 503);

  let meta: Record<string, unknown>;
  try { meta = JSON.parse(req.headers.get("x-capture-meta") ?? "{}"); } catch { return json({ error: "Requisição inválida" }, 400); }
  const image = await readCapped(req);
  if (!image || image.length < 1000 || image[0] !== 0xff || image[1] !== 0xd8 || image[2] !== 0xff
      || image[image.length - 2] !== 0xff || image[image.length - 1] !== 0xd9) return json({ error: "Imagem inválida" }, 400);
  const sha256 = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", image)));

  const asDevice = createClient(url, anon, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
  const authorize = await asDevice.rpc("workstation_capture_authorize_v1", {
    p_taken_at: typeof meta.taken_at === "string" ? meta.taken_at : new Date().toISOString(),
    p_monitor: Number(meta.monitor ?? 0), p_width: Number(meta.width ?? 0), p_height: Number(meta.height ?? 0),
    p_bytes: image.length, p_sha256: sha256,
  });
  if (authorize.error) return json({ error: "Não autorizado" }, 403);
  const auth = authorize.data as { ok: boolean; reason?: string; capture_id?: string; path?: string; organization_id?: string; workstation_id?: string };
  if (!auth.ok || !auth.path || !auth.capture_id) return json({ ok: false, reason: auth.reason ?? "denied" });

  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const upload = await admin.storage.from(BUCKET).upload(auth.path, image, { contentType: "image/jpeg", upsert: false });
  if (upload.error) { console.error("workstation_capture_upload_failed"); return json({ error: "Falha ao gravar" }, 502); }
  const commit = await admin.rpc("workstation_capture_commit_v1", { p_capture_id: auth.capture_id, p_workstation_id: auth.workstation_id, p_bytes: image.length });
  if (commit.error) { await admin.storage.from(BUCKET).remove([auth.path]); return json({ error: "Falha ao registrar" }, 502); }

  try {
    const expired = await admin.rpc("workstation_capture_expired_v1", { p_organization_id: auth.organization_id, p_limit: 50 });
    await purge(admin, (expired.data ?? []) as Array<{ id: string; path: string }>);
  } catch { console.error("workstation_capture_cleanup_failed"); }
  return json({ ok: true });
});
