import { createClient } from "npm:@supabase/supabase-js@2.112.3";
import {
  buildValidationMessage,
  CODE_TTL_SECONDS,
  generateProof,
  generateValidationCode,
  MAX_BODY_BYTES,
  parseValidationRequest,
  RESEND_SECONDS,
  sha256Hex,
  validationCodeHmac,
  VALIDATION_SOURCE,
} from "../_shared/customer-whatsapp-validation.mjs";
import { pickVerifiedJid } from "../_shared/queue-whatsapp-notify.mjs";
import { bridgeNumberCheck } from "../_shared/union-wuzapi-bridge.ts";
import { deliverSystemNotification, findServiceChannel, safeDeliveryCode } from "../_shared/system-notification.ts";
import { enforceEmployeeHours } from "../_shared/access-hours-guard.ts";

// Validação do WhatsApp do cliente por código de 4 dígitos.
//
// O envio é uma NOTIFICAÇÃO do sistema (mesmo mecanismo da fila de atendimento): não lê nem grava conversa,
// mensagem, protocolo, repasse ou fila. O texto é fixo e gerado aqui: esta função não envia mensagem livre,
// por isso não passa pelo bloqueio de contato antes do orçamento e não serve para contorná-lo.
// O código nunca volta na resposta, nunca vai para o log e nunca é gravado em texto puro.
const PERMISSIONS = ["customers.create", "customers.edit", "customers.update", "orders.create", "customer_requests.create"];

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization,apikey,x-client-info,content-type",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
};
const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
const fail = (error: string, extra: Record<string, unknown> = {}, status = 200) => json({ ok: false, error, ...extra }, status);

const envKey = (legacy: string, modern: string) => {
  const key = Deno.env.get(legacy);
  if (key) return key;
  try {
    const keys = JSON.parse(Deno.env.get(modern) || "{}");
    return String(keys.default || Object.values(keys)[0] || "");
  } catch { return ""; }
};

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") return fail("method_not_allowed", {}, 405);

  const url = Deno.env.get("SUPABASE_URL") || "";
  const publicKey = envKey("SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEYS");
  const serviceKey = envKey("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEYS");
  const secret = Deno.env.get("WHATSAPP_VALIDATION_SECRET")?.trim() || serviceKey;
  const bearer = request.headers.get("Authorization") || "";
  if (!url || !publicKey || !serviceKey) return fail("not_configured", {}, 503);
  if (!bearer.startsWith("Bearer ")) return fail("unauthorized", {}, 401);

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return fail("invalid_request", {}, 413);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return fail("invalid_request", {}, 400); }
  const parsed = parseValidationRequest(body);
  if (!parsed.ok) return fail(String(parsed.reason), {}, 400);
  const input = parsed.value!;

  try {
    const scoped = createClient(url, publicKey, {
      global: { headers: { Authorization: bearer } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: userData, error: userError } = await scoped.auth.getUser();
    if (userError || !userData.user) return fail("unauthorized", {}, 401);
    const userId = userData.user.id;
    const outsideHours = await enforceEmployeeHours(userId, input.organizationId, cors);
    if (outsideHours) return outsideHours;

    // A empresa informada só vale se o usuário autenticado tiver permissão nela.
    const { data: permissionRows, error: permissionError } = await scoped.rpc("my_organization_permissions", {
      p_organization_id: input.organizationId,
    });
    const allowed = !permissionError && Array.isArray(permissionRows)
      && permissionRows.some((row: { permission_key?: string }) => PERMISSIONS.includes(String(row.permission_key)));
    if (!allowed) return fail("forbidden", {}, 403);

    if (input.action === "cancel") {
      const { error } = await admin.rpc("wa_validation_cancel_v1", {
        p_challenge_id: input.challengeId, p_organization_id: input.organizationId, p_user_id: userId,
      });
      if (error) throw error;
      return json({ ok: true });
    }

    if (input.action === "verify") {
      const proof = generateProof();
      const { data, error } = await admin.rpc("wa_validation_verify_v1", {
        p_challenge_id: input.challengeId,
        p_organization_id: input.organizationId,
        p_user_id: userId,
        p_context_id: input.contextId,
        p_phone: input.phone,
        p_code_hmac: await validationCodeHmac(secret, {
          challengeId: input.challengeId, organizationId: input.organizationId, phone: input.phone, code: input.code,
        }),
        p_proof_hash: await sha256Hex(proof),
      });
      if (error) throw error;
      const result = data as { status?: string; applied?: boolean; attempts_left?: number; validated_at?: string };
      if (result?.status !== "verified") {
        return fail(String(result?.status || "not_found"), result?.attempts_left == null ? {} : { attempts_left: result.attempts_left });
      }
      // Cadastro ainda não salvo (ou número alterado e não salvo): o CRM entrega a comprovação ao salvar.
      return json({ ok: true, applied: result.applied === true, validated_at: result.validated_at, proof: result.applied ? null : proof });
    }

    // ---- envio ----
    const [{ data: settings, error: settingsError }, { data: module, error: moduleError }] = await Promise.all([
      admin.from("organization_company_settings").select("customer_whatsapp_validation_enabled,name")
        .eq("organization_id", input.organizationId).maybeSingle(),
      admin.from("organization_modules").select("is_enabled")
        .eq("organization_id", input.organizationId).eq("module_key", "whatsapp").maybeSingle(),
    ]);
    if (settingsError) throw settingsError;
    if (moduleError) throw moduleError;
    if (settings?.customer_whatsapp_validation_enabled !== true) return fail("disabled");
    if (module?.is_enabled !== true) return fail("integration_unavailable");
    const channel = await findServiceChannel(admin, input.organizationId);
    if (!channel) return fail("channel_unavailable");

    const challengeId = crypto.randomUUID();
    const code = generateValidationCode();
    const { data: started, error: startError } = await admin.rpc("wa_validation_start_v1", {
      p_challenge_id: challengeId,
      p_organization_id: input.organizationId,
      p_user_id: userId,
      p_context_id: input.contextId,
      p_customer_ref: input.customerRef,
      p_phone: input.phone,
      p_code_hmac: await validationCodeHmac(secret, {
        challengeId, organizationId: input.organizationId, phone: input.phone, code,
      }),
    });
    if (startError) throw startError;
    const start = started as { status?: string; retry_after?: number };
    if (start?.status !== "ok") {
      return fail(String(start?.status || "processing_failed"), start?.retry_after ? { retry_after: start.retry_after } : {});
    }

    const mark = async (result: "sent" | "unconfirmed" | "failed") => {
      const { data, error } = await admin.rpc("wa_validation_mark_send_v1", {
        p_challenge_id: challengeId, p_organization_id: input.organizationId, p_result: result,
      });
      if (error) throw error;
      return data === true;
    };

    try {
      let verified: ReturnType<typeof pickVerifiedJid>;
      try {
        verified = pickVerifiedJid(await bridgeNumberCheck(channel, input.phone), input.phone);
      } catch (reason) {
        console.error(VALIDATION_SOURCE, "number_check", safeDeliveryCode(reason));
        verified = { ok: false, reason: "verification_unavailable" };
      }
      if (!verified.ok) {
        await mark("failed");
        return fail(String(verified.reason));
      }

      let company = String(settings.name || "").trim();
      if (!company) {
        const { data: organization, error } = await admin.from("organizations").select("name")
          .eq("id", input.organizationId).maybeSingle();
        if (error) throw error;
        company = String(organization?.name || "");
      }

      const outcome = await deliverSystemNotification(admin, channel, {
        organizationId: input.organizationId,
        source: VALIDATION_SOURCE,
        idempotencyKey: "wa-validation:" + challengeId,
        recipientPhone: input.phone,
        recipientJid: String(verified.jid),
        text: buildValidationMessage({ company, code }),
        // Resumo do texto SEM o código: 4 dígitos seriam descobertos a partir do hash.
        bodySha256: await sha256Hex(buildValidationMessage({ company, code: "****" })),
      });
      if (outcome === "bridge_unavailable") {
        await mark("failed");
        return fail("send_failed");
      }
      if (!await mark(outcome === "sent" ? "sent" : "unconfirmed")) return fail("superseded");
      return json({
        ok: true, challenge_id: challengeId, expires_in: CODE_TTL_SECONDS, resend_in: RESEND_SECONDS,
        unconfirmed: outcome !== "sent",
      });
    } catch (error) {
      await mark("failed").catch(() => false);
      throw error;
    }
  } catch (error) {
    console.error(VALIDATION_SOURCE, error instanceof Error ? error.name : "database_error");
    return fail("processing_failed", {}, 500);
  }
});
