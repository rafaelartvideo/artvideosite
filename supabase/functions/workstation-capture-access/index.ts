import { createClient } from "npm:@supabase/supabase-js@2.112.3";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BUCKET = "workstation-captures";

// Acesso do CRM às capturas: o banco confere a permissão da empresa e audita cada consulta; só então são geradas URLs
// temporárias (60 s) ou removidos os arquivos. Nenhuma política de Storage permite acesso direto.

// As linhas só são apagadas depois de o Storage confirmar a remoção; em erro elas permanecem marcadas e a limpeza tenta de novo.
async function purge(admin: ReturnType<typeof createClient>, rows: Array<{ id: string; path: string }>) {
  if (rows.length === 0) return;
  const removed = await admin.storage.from(BUCKET).remove(rows.map((row) => row.path));
  if (removed.error) { console.error("workstation_capture_remove_failed"); return; }
  const ids = rows.map((row) => row.id); // objeto já ausente também conta como removido
  if (ids.length > 0) await admin.rpc("workstation_capture_purged_v1", { p_ids: ids });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método inválido" }, 405);
  const authorization = req.headers.get("Authorization");
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!authorization || !url || !anon || !service) return json({ error: "Serviço indisponível" }, 503);
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Requisição inválida" }, 400); }
  const organizationId = String(body.organizationId ?? "");
  const action = String(body.action ?? "");
  const ids = Array.isArray(body.ids) ? body.ids.map(String).filter((id) => UUID.test(id)) : [];
  if (!UUID.test(organizationId) || !["view", "delete"].includes(action) || ids.length === 0 || ids.length > 60) return json({ error: "Requisição inválida" }, 400);

  const asUser = createClient(url, anon, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });

  if (action === "view") {
    const access = await asUser.rpc("workstation_capture_access_v1", { p_organization_id: organizationId, p_ids: ids });
    if (access.error) return json({ error: "Sem permissão." }, 403);
    const rows = (access.data ?? []) as Array<{ id: string; path: string }>;
    // Limpeza oportunista: arquivos vencidos ou acima da cota da empresa saem do Storage quando alguém consulta as capturas.
    try {
      const expired = await admin.rpc("workstation_capture_expired_v1", { p_organization_id: organizationId, p_limit: 50 });
      await purge(admin, (expired.data ?? []) as Array<{ id: string; path: string }>);
    } catch { console.error("workstation_capture_cleanup_failed"); }
    if (rows.length === 0) return json({ items: [] });
    const signed = await admin.storage.from(BUCKET).createSignedUrls(rows.map((row) => row.path), 60);
    if (signed.error) return json({ error: "Não foi possível gerar o acesso." }, 502);
    const byPath = new Map((signed.data ?? []).map((entry) => [entry.path, entry.signedUrl]));
    return json({ items: rows.map((row) => ({ id: row.id, url: byPath.get(row.path) ?? null })), expiresInSeconds: 60 });
  }

  const deleted = await asUser.rpc("workstation_captures_delete_v1", { p_organization_id: organizationId, p_ids: ids });
  if (deleted.error) return json({ error: "Sem permissão." }, 403);
  const rows = (deleted.data ?? []) as Array<{ id: string; path: string }>;
  await purge(admin, rows);
  return json({ deleted: rows.length });
});
