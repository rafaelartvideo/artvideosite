import { createClient } from "npm:@supabase/supabase-js@2.112.3";

const reply = (body: Record<string, unknown>, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const random = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) => x.toString(16).padStart(2, "0")).join("");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const clean = (value: unknown, max: number) =>
  typeof value === "string" ? value.trim().replace(/[^a-zA-Z0-9 _.()-]/g, "").slice(0, max) : "";

async function readBody(req: Request): Promise<Record<string, unknown> | null> {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 2048) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  try {
    const parsed = JSON.parse(await new Blob(chunks).text());
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch { return null; }
}

// Pareamento do aplicativo Union World Windows: troca um código de uso único (256 bits, 15 min) por uma identidade
// própria do computador. A service role fica somente aqui; o aplicativo recebe apenas a chave pública e as
// credenciais do usuário de dispositivo, que não pertence a nenhuma empresa e só alcança as RPCs de estação.
Deno.serve(async (req) => {
  if (req.method !== "POST") return reply({ error: "Método inválido" }, 405);
  const body = await readBody(req);
  const code = String(body?.code ?? "").trim().toLowerCase();
  const installId = String(body?.installId ?? "").trim().toLowerCase();
  if (!body || !/^[a-f0-9]{64}$/.test(code) || !UUID.test(installId)) return reply({ error: "Código inválido" }, 400);
  const computerName = clean(body.computerName, 60);
  const hostname = clean(body.hostname, 60);
  const os = clean(body.os, 120);
  const agentVersion = clean(body.agentVersion, 20);

  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const publicKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !key || !publicKey) return reply({ error: "Pareamento indisponível" }, 503);
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code)));
  const reservation = await admin.rpc("workstation_enroll_reserve_v1", { p_code_hash: "\\x" + Array.from(hash, (x) => x.toString(16).padStart(2, "0")).join("") });
  if (reservation.error) return reply({ error: "Pareamento indisponível" }, 503);
  if (!reservation.data) return reply({ error: "Código inválido, expirado ou utilizado" }, 403);
  const codeId = String(reservation.data.code_id);
  const reservationId = String(reservation.data.reservation);

  let userId: string | undefined;
  let completed = false;
  try {
    const email = "ws-" + crypto.randomUUID() + "@devices.unionworld.com.br";
    const password = random();
    const created = await admin.auth.admin.createUser({
      email, password, email_confirm: true, role: "workstation_device",
      user_metadata: { registration_origin: "union_workstation_device" },
      app_metadata: { union_device_type: "workstation" },
    });
    if (created.error || !created.data.user) throw new Error("create");
    userId = created.data.user.id;
    const profile = await admin.from("profiles").select("id").eq("id", userId).maybeSingle();
    if (profile.error || profile.data) throw new Error("device_must_not_have_profile");
    const finished = await admin.rpc("workstation_enroll_finish_v1", {
      p_code_id: codeId, p_reservation: reservationId, p_device_user_id: userId, p_install_id: installId,
      p_name: computerName, p_hostname: hostname, p_os: os, p_agent_version: agentVersion,
    });
    if (finished.error || !finished.data) throw new Error("finish");
    completed = true;
    return reply({
      url, publicKey, email, password,
      workstationId: finished.data.workstation_id, organizationId: finished.data.organization_id,
    });
  } catch (error) {
    console.error("workstation_enroll_failed", { stage: error instanceof Error ? error.message : "unknown" });
    if (!completed) {
      let cleaned = !userId;
      if (userId) {
        try { cleaned = !(await admin.auth.admin.deleteUser(userId)).error; } catch { /* mantém a reserva enquanto houver identidade pendente */ }
      }
      if (cleaned) await admin.rpc("workstation_enroll_release_v1", { p_code_id: codeId, p_reservation: reservationId });
    }
    return reply({ error: "Não foi possível concluir o vínculo. Tente novamente ou gere outro código." }, 409);
  }
});
