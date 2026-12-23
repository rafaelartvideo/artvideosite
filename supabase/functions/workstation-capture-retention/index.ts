import { createClient } from "npm:@supabase/supabase-js@2.112.3";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const BUCKET = "workstation-captures";
const BUDGET_MS = 45_000; // o disparo do banco espera até 60 s
const BATCH = 50;
const MAX_ROUNDS_PER_ORG = 6;

// Limpeza agendada das capturas por retenção/cota. Disparada pelo pg_cron (a cada 15 min, só quando há candidatos); não depende de
// novas capturas nem de alguém abrir a galeria. A autenticação é o segredo do agendador, guardado em tabela privada do banco.
Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Método inválido" }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !service) return json({ error: "Serviço indisponível" }, 503);
  const key = req.headers.get("x-retention-key") ?? "";
  if (!/^[0-9a-f]{64}$/.test(key)) return json({ error: "Acesso negado" }, 401);
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const ok = await admin.rpc("workstation_retention_token_ok_v1", { p_token: key });
  if (ok.error || ok.data !== true) return json({ error: "Acesso negado" }, 401);

  const started = Date.now();
  const orgs = await admin.rpc("workstation_retention_orgs_v1", { p_limit: 25 });
  if (orgs.error) { console.error("workstation_retention_orgs_failed"); return json({ error: "Falha ao listar" }, 500); }
  let purged = 0, failedOrgs = 0, processed = 0;
  for (const organizationId of (orgs.data ?? []) as string[]) {
    if (Date.now() - started > BUDGET_MS) break;
    processed++;
    for (let round = 0; round < MAX_ROUNDS_PER_ORG && Date.now() - started <= BUDGET_MS; round++) {
      const expired = await admin.rpc("workstation_capture_expired_v1", { p_organization_id: organizationId, p_limit: BATCH });
      if (expired.error) { console.error("workstation_retention_expired_failed", organizationId, expired.error.message); failedOrgs++; break; }
      const rows = (expired.data ?? []) as Array<{ id: string; path: string }>;
      if (rows.length === 0) break;
      // As linhas só saem do banco depois de o Storage confirmar a remoção; em erro elas ficam marcadas e a próxima rodada tenta de novo.
      const removed = await admin.storage.from(BUCKET).remove(rows.map((row) => row.path));
      if (removed.error) { console.error("workstation_capture_remove_failed", organizationId, removed.error.message); failedOrgs++; break; }
      const done = await admin.rpc("workstation_capture_purged_v1", { p_ids: rows.map((row) => row.id) });
      if (done.error) { console.error("workstation_capture_purged_failed", organizationId, done.error.message); failedOrgs++; break; }
      purged += rows.length;
      if (rows.length < BATCH) break;
    }
  }
  return json({ organizations: processed, purged, failedOrganizations: failedOrgs }, failedOrgs > 0 ? 500 : 200);
});
