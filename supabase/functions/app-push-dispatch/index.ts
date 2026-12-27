import { createClient } from "npm:@supabase/supabase-js@2.112.3";
import { deliverBatch, parseServiceAccount, signAssertion } from "../_shared/app-push.mjs";

// Envio das notificações do aplicativo Union World pelo Firebase Cloud Messaging (HTTP v1).
//
// Chamada só pelo agendador do banco (private.dispatch_app_push), que manda o segredo do cabeçalho
// x-app-push-key; o segredo é conferido no próprio banco. A credencial do Firebase fica apenas no
// segredo FCM_SERVICE_ACCOUNT_JSON desta função. Sem ele, nada é reservado nem enviado.

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

const envKey = (legacy: string, modern: string) => {
  const key = Deno.env.get(legacy);
  if (key) return key;
  try {
    const keys = JSON.parse(Deno.env.get(modern) || "{}");
    return String(keys.default || Object.values(keys)[0] || "");
  } catch { return ""; }
};

let cached: { token: string; expiresAt: number } | null = null;

Deno.serve(async (request) => {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = envKey("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEYS");
  if (!url || !serviceKey) return json({ ok: false, error: "not_configured" }, 503);

  const workerKey = request.headers.get("x-app-push-key") || "";
  if (workerKey.length < 32) return json({ ok: false, error: "unauthorized" }, 401);
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const check = await admin.rpc("app_push_worker_check_v1", { p_token: workerKey });
  if (check.error) return json({ ok: false, error: "unavailable" }, 503);
  if (check.data !== true) return json({ ok: false, error: "unauthorized" }, 401);

  const account = parseServiceAccount(Deno.env.get("FCM_SERVICE_ACCOUNT_JSON"));
  if (!account) return json({ ok: false, error: "firebase_not_configured" });

  try {
    // O token vem antes da reserva: credencial recusada não consome tentativas dos avisos.
    const now = Math.floor(Date.now() / 1000);
    if (!cached || cached.expiresAt <= now + 60) {
      const response = await fetch(account.tokenUri, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion: await signAssertion(account, now),
        }),
        signal: AbortSignal.timeout(10000),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.access_token) return json({ ok: false, error: "firebase_auth_failed" }, 502);
      cached = { token: body.access_token, expiresAt: now + Number(body.expires_in || 3600) };
    }
    const accessToken = cached.token;

    const claim = await admin.rpc("app_push_claim_v1", { p_limit: 50 });
    if (claim.error) throw claim.error;
    const batch = claim.data || [];
    const results = await deliverBatch(batch, async (message) => {
      const response = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.projectId)}/messages:send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(message),
        signal: AbortSignal.timeout(10000),
      });
      if (response.status === 401) cached = null;
      return { status: response.status, body: await response.json().catch(() => ({})) };
    });
    for (const result of results) {
      const saved = await admin.rpc("app_push_result_v1", { p_id: result.id, p_results: result.rows });
      if (saved.error) console.error("app-push-dispatch: resultado não gravado", saved.error.code);
    }
    return json({ ok: true, processed: results.length });
  } catch (error) {
    console.error("app-push-dispatch:", (error as { code?: string; name?: string })?.code || (error as Error)?.name || "erro");
    return json({ ok: false, error: "dispatch_failed" }, 500);
  }
});
