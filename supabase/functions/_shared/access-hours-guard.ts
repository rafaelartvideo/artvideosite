// Ponto único de validação do horário de acesso nas Edge Functions com service
// role. Uso, logo após validar o token do usuário:
//   const blocked = await enforceEmployeeHours(user.id, organizationId, corsHeaders);
//   if (blocked) return blocked;
// Usuários sem escala ativa passam direto; integrações, webhooks e rotinas que
// não têm sessão de funcionário simplesmente não chamam este guarda.
import { createClient } from "npm:@supabase/supabase-js@2.112.3";
import { accessGuardDenial, createAccessGuard } from "./access-hours-guard.mjs";

let guard: ReturnType<typeof createAccessGuard> | null = null;

function ensureGuard() {
  if (guard) return guard;
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) throw new Error("access_guard_unconfigured");
  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  guard = createAccessGuard({
    rpc: (userId, organizationId) => admin.rpc("employee_crm_access_guard_v1", {
      p_user_id: userId, p_organization_id: organizationId,
    }),
  });
  return guard;
}

export async function enforceEmployeeHours(
  userId: string,
  organizationId: string | null = null,
  headers: Record<string, string> = {},
): Promise<Response | null> {
  let result;
  try {
    result = await ensureGuard()(userId, organizationId);
  } catch {
    result = { allowed: false, unavailable: true, intervals: [] };
  }
  const denial = accessGuardDenial(result);
  if (!denial) return null;
  return new Response(JSON.stringify(denial.body), {
    status: denial.status,
    headers: { ...headers, "Content-Type": "application/json" },
  });
}
