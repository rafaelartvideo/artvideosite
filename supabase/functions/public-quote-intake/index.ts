// Entrada pública de orçamentos do site (reparo e serviço) com proteção contra spam e abuso.
// O navegador não chama mais as RPCs diretamente: esta função verifica sinais humanos,
// aplica limites por origem e por contato (no banco) e só então chama as RPCs com service_role.
// Publicação: sem verificação de JWT (--no-verify-jwt), como as demais funções públicas do site
// (artvideo-store-order-status, artvideo-site-quote-media). Ordem: migration, função, site.
import { createClient } from "npm:@supabase/supabase-js@2.112.3";
import { CORS } from "../_shared/artvideo-store.ts";
import {
  checkHumanSignals, clientAddress, contactDigits, guardMessage, sanitizeRepairParams, sanitizeServicePayload,
  submissionFingerprintSource,
} from "./intake.mjs";

const headers = { ...CORS, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...headers, "Content-Type": "application/json; charset=utf-8" },
});

async function opaqueKey(scope: string, value: string): Promise<string> {
  const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`artvideo:quote:${scope}:${value}:${secret}`));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST") return reply({ success: false, error: "Método inválido." }, 405);
  if (Number(req.headers.get("content-length") || 0) > 32_768) return reply({ success: false, error: guardMessage("invalid") }, 413);
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return reply({ success: false, error: guardMessage("invalid") }, 400); }

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const ipKey = await opaqueKey("ip", clientAddress(req.headers));
  const action = String(body.action || "");
  // Reserva do envio idêntico, liberada se o envio falhar (o cliente corrige e reenvia).
  let claim: { fingerprint: string; contactKey: string } | null = null;
  const release = async () => {
    if (!claim) return;
    const current = claim;
    claim = null;
    await admin.rpc("public_quote_intake_release_v1", { p_fingerprint: current.fingerprint, p_contact_key: current.contactKey });
  };

  try {
    if (action === "reserve_protocol") {
      const { data: guard, error } = await admin.rpc("public_quote_intake_guard_v1", { p_action: "protocol", p_ip_key: ipKey });
      if (error) return reply({ success: false, error: guardMessage("unavailable") }, 503);
      if (!guard?.allowed) return reply({ success: false, error: guardMessage(guard?.reason) }, 429);
      const { data, error: protocolError } = await admin.rpc("artvideo_next_quote_protocol_v1");
      if (protocolError || typeof data !== "string") return reply({ success: false, error: guardMessage("unavailable") }, 503);
      return reply({ success: true, protocol: data });
    }

    if (action !== "submit_repair" && action !== "submit_service") {
      return reply({ success: false, error: guardMessage("invalid") }, 400);
    }
    const human = checkHumanSignals(body.guard);
    if (!human.ok) return reply({ success: false, error: guardMessage(human.reason) }, human.reason === "too_fast" ? 425 : 400);

    type Params = Record<string, unknown>;
    const repair = action === "submit_repair" ? sanitizeRepairParams(body.params) as Params | null : null;
    const service = action === "submit_service" ? sanitizeServicePayload(body) as Params | null : null;
    if (!repair && !service) return reply({ success: false, error: guardMessage("invalid") }, 400);

    const form = (service?.p_form ?? {}) as Params;
    const contact = repair
      ? contactDigits(repair.p_whatsapp, repair.p_phone)
      : contactDigits(form.whatsapp, form.phone);
    if (!contact) return reply({ success: false, error: "Informe um telefone ou WhatsApp válido." }, 400);
    const protocol = String(repair?.p_protocol ?? service?.p_protocol);
    const contactKey = await opaqueKey("contact", contact);
    const fingerprint = await opaqueKey("fingerprint", submissionFingerprintSource(action, contact, repair, service));

    const { data: guard, error: guardError } = await admin.rpc("public_quote_intake_guard_v1", {
      p_action: "submit", p_ip_key: ipKey, p_contact_key: contactKey, p_fingerprint: fingerprint, p_protocol: protocol,
    });
    if (guardError) return reply({ success: false, error: guardMessage("unavailable") }, 503);
    if (guard?.reason === "duplicate" && guard.duplicate_protocol) {
      return reply({ success: true, protocol: guard.duplicate_protocol, duplicate: true });
    }
    if (guard?.reason === "in_progress") return reply({ success: false, error: guardMessage("in_progress") }, 409);
    if (!guard?.allowed) return reply({ success: false, error: guardMessage(guard?.reason) }, 429);
    claim = { fingerprint, contactKey };

    const { data, error } = repair
      ? await admin.rpc("submit_public_quote_request", repair)
      : await admin.rpc("submit_public_service_quote_v1", service!);
    if (error) {
      await release();
      return reply({ success: false, error: "Não foi possível enviar o orçamento. Tente novamente." }, 503);
    }
    if (!data?.success) {
      await release();
      return reply({ success: false, error: data?.error || "Não foi possível enviar o orçamento." }, 422);
    }
    claim = null;
    await admin.rpc("public_quote_intake_remember_v1", { p_fingerprint: fingerprint, p_protocol: protocol });
    return reply({ ...data, success: true, protocol });
  } catch {
    try { await release(); } catch { /* a reserva expira sozinha em 2 minutos */ }
    return reply({ success: false, error: guardMessage("unavailable") }, 503);
  }
});
