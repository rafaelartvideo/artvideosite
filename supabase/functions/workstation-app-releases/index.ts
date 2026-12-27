import { createClient } from "npm:@supabase/supabase-js@2.112.3";
import { RELEASES_URL, verifiedReleases } from "../_shared/windows-update-manifest.mjs";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
});

// Espelha no banco o histórico de versões do Union World Windows publicado no GitHub Releases. Só entra o que tem estrutura válida,
// endereço oficial e assinatura ECDSA conferida com a chave pública do projeto: um histórico adulterado não altera o que o CRM mostra.
// Qualquer usuário autenticado pode pedir a atualização (o histórico é público); a consulta ao GitHub é limitada a uma vez a cada 10 minutos para todos.
const MIN_INTERVAL_MS = 10 * 60 * 1000;
const MAX_BYTES = 400_000;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método inválido" }, 405);
  const authorization = req.headers.get("Authorization");
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!authorization || !url || !anon || !service) return json({ error: "Serviço indisponível" }, 503);

  const asUser = createClient(url, anon, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: user, error: userError } = await asUser.auth.getUser();
  if (userError || !user?.user) return json({ error: "Sessão inválida" }, 401);

  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const last = await admin.from("workstation_app_releases").select("fetched_at").order("fetched_at", { ascending: false }).limit(1);
  if (last.error) return json({ error: "Falha ao consultar" }, 502);
  const lastAt = last.data?.[0]?.fetched_at ? Date.parse(last.data[0].fetched_at) : 0;
  if (Date.now() - lastAt < MIN_INTERVAL_MS) return json({ refreshed: false, reason: "recent" });

  let history: unknown;
  try {
    const response = await fetch(RELEASES_URL, { headers: { Accept: "application/json" }, redirect: "follow", signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return json({ refreshed: false, reason: "unavailable" });
    const text = await response.text();
    if (text.length > MAX_BYTES) return json({ refreshed: false, reason: "too_large" });
    history = JSON.parse(text);
  } catch {
    return json({ refreshed: false, reason: "unavailable" });
  }

  const { rows, rejected } = await verifiedReleases(history);
  if (rows.length === 0) return json({ refreshed: false, reason: rejected > 0 ? "rejected" : "empty", rejected });
  const saved = await admin.rpc("workstation_app_releases_sync_v1", { p_releases: rows });
  if (saved.error) return json({ error: "Falha ao gravar" }, 502);
  return json({ refreshed: true, count: saved.data, rejected });
});
