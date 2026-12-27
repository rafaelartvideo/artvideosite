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
const DEFAULT_STUN = ["stun:stun.l.google.com:19302"];
const list = (value: string | undefined | null) => (value ?? "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 4);

async function hmacSha1Base64(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text)));
  let binary = "";
  for (const byte of signature) binary += String.fromCharCode(byte);
  return btoa(binary);
}

// Credenciais ICE de uma sessão de transmissão. O STUN vem da configuração da empresa (ou do padrão global do ambiente).
// O TURN usa credenciais temporárias (REST API do Coturn: usuário = expiração:identificador, senha = HMAC-SHA1 do segredo
// compartilhado). O segredo permanente existe só neste ambiente e nunca chega ao navegador nem ao aplicativo.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método inválido" }, 405);
  const authorization = req.headers.get("Authorization");
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  if (!authorization || !url || !anon) return json({ error: "Serviço indisponível" }, 503);
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Requisição inválida" }, 400); }
  const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
  const organizationId = typeof body.organizationId === "string" ? body.organizationId : "";
  if (!(UUID.test(sessionId) || UUID.test(organizationId))) return json({ error: "Requisição inválida" }, 400);

  const asUser = createClient(url, anon, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
  const context = UUID.test(sessionId)
    ? await asUser.rpc("workstation_live_ice_context_v1", { p_session_id: sessionId })
    : await asUser.rpc("workstation_stream_test_context_v1", { p_organization_id: organizationId });
  if (context.error || !context.data) return json({ error: "Sem permissão ou sessão encerrada." }, 403);
  const ctx = context.data as { organization_id: string; expires_at?: string; stun_urls: string[] | null; turn_urls: string[] | null; turn_enabled: boolean; ice_policy: string };

  const stun = ctx.stun_urls?.length ? ctx.stun_urls : (list(Deno.env.get("WORKSTATION_STUN_URLS")).length ? list(Deno.env.get("WORKSTATION_STUN_URLS")) : DEFAULT_STUN);
  const globalTurn = list(Deno.env.get("WORKSTATION_TURN_URLS"));
  // O segredo é da plataforma: só assina credenciais para os servidores TURN da própria plataforma. Um TURN próprio da
  // empresa exigiria o segredo dele e não é suportado (ver docs/union-world-windows-streaming.md).
  const hostOf = (value: string) => value.replace(/^turns?:/i, "").split("?")[0].split(":")[0].toLowerCase();
  const platformHosts = new Set(globalTurn.map(hostOf));
  const customForeign = Boolean(ctx.turn_urls?.length) && ctx.turn_urls!.some((value) => !platformHosts.has(hostOf(value)));
  const turnUrls = customForeign ? [] : (ctx.turn_urls?.length ? ctx.turn_urls : globalTurn);
  const secret = Deno.env.get("WORKSTATION_TURN_SECRET") ?? "";
  const turnConfigured = Boolean(ctx.turn_enabled && turnUrls.length > 0 && secret);
  const iceServers: Array<Record<string, unknown>> = [{ urls: stun }];
  let expiresAt: number | null = null;
  if (turnConfigured) {
    const sessionEnd = ctx.expires_at ? Math.floor(new Date(ctx.expires_at).getTime() / 1000) : Math.floor(Date.now() / 1000) + 600;
    expiresAt = Math.min(sessionEnd, Math.floor(Date.now() / 1000) + 3600);
    const username = `${expiresAt}:${ctx.organization_id.slice(0, 8)}`;
    iceServers.push({ urls: turnUrls, username, credential: await hmacSha1Base64(secret, username) });
  }
  const reason = !ctx.turn_enabled ? "turn_disabled" : customForeign ? "turn_custom_unsupported" : turnUrls.length === 0 ? "turn_urls_missing" : !secret ? "turn_secret_missing" : null;
  return json({
    iceServers,
    // Sem TURN configurado, forçar "relay" impediria toda conexão: cai em "all" e o CRM avisa.
    icePolicy: ctx.ice_policy === "relay" && turnConfigured ? "relay" : "all",
    turn: { enabled: Boolean(ctx.turn_enabled), configured: turnConfigured, reason },
    expiresAt,
  });
});
