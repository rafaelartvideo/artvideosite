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
const random = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) => x.toString(16).padStart(2, "0")).join("");

// Revoga o computador com a permissão do próprio usuário (RPC) e, só então, desativa a identidade de dispositivo no Auth:
// senha trocada e usuário bloqueado, de modo que a credencial gravada no computador deixa de valer em qualquer API.
// A operação é repetível: se a identidade não puder ser desativada, a estação já está revogada e o CRM pode tentar de novo.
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
  const workstationId = String(body.workstationId ?? "");
  const reason = typeof body.reason === "string" ? body.reason.slice(0, 200) : null;
  if (!UUID.test(workstationId)) return json({ error: "Requisição inválida" }, 400);

  const asUser = createClient(url, anon, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
  const revoked = await asUser.rpc("workstations_revoke_v1", { p_workstation_id: workstationId, p_reason: reason });
  if (revoked.error) return json({ error: "Sem permissão ou computador inexistente." }, 403);

  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const device = await admin.rpc("workstation_revoked_device_user_v1", { p_workstation_id: workstationId });
  if (device.error || !device.data) return json({ revoked: true, identityDisabled: false, error: "Computador revogado, mas a identidade não pôde ser localizada." }, 502);
  const disabled = await admin.auth.admin.updateUserById(String(device.data), { password: random(), ban_duration: "876000h" });
  if (disabled.error) {
    console.error("workstation_revoke_identity_failed");
    return json({ revoked: true, identityDisabled: false, error: "Computador revogado, mas a identidade não foi desativada. Tente revogar novamente." }, 502);
  }
  await admin.rpc("workstation_identity_disabled_v1", { p_workstation_id: workstationId });
  return json({ revoked: true, identityDisabled: true });
});
