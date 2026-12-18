// Consulta pública de OS por comprovante antigo: número da OS + 4 últimos dígitos do telefone.
// Devolve apenas o token privado de acompanhamento; os dados da OS são lidos pelo site com
// track_service_order_by_token_v1. Limites de tentativa ficam no banco
// (public.service_order_tracking_lookup_v1); aqui só se gera a chave opaca da origem.
// Publicação: sem verificação de JWT (--no-verify-jwt), como as demais funções públicas do site
// (artvideo-store-order-status, artvideo-site-quote-media). Ordem: migration, função, site.
import { createClient } from "npm:@supabase/supabase-js@2.112.3";
import { CORS } from "../_shared/artvideo-store.ts";
import { normalizeLegacyLookup } from "./lookup.mjs";

const headers = { ...CORS, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...headers, "Content-Type": "application/json; charset=utf-8" },
});
// Mesma resposta para OS inexistente, telefone incorreto ou bloqueio: não revela se a OS existe.
const NOT_FOUND = "Não localizamos a OS com esses dados. Confira o número e os 4 últimos dígitos do telefone cadastrado. Após várias tentativas, aguarde alguns minutos.";

async function rateKey(req: Request): Promise<string> {
  const remote = req.headers.get("cf-connecting-ip")
    || req.headers.get("x-real-ip")
    || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const digest = await crypto.subtle.digest("SHA-256",
    new TextEncoder().encode("artvideo:os-tracking:" + remote + ":" + secret));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST") return reply({ error: "Método inválido." }, 405);
  if (Number(req.headers.get("content-length") || 0) > 1024) return reply({ error: "Solicitação inválida." }, 400);
  let input: unknown;
  try { input = await req.json(); } catch { return reply({ error: "Solicitação inválida." }, 400); }
  const lookup = normalizeLegacyLookup(input);
  if (!lookup.ok) return reply({ error: lookup.error }, 400);
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false },
    });
    const { data, error } = await admin.rpc("service_order_tracking_lookup_v1", {
      p_os_number: lookup.osNumber, p_phone_last4: lookup.phoneLast4, p_rate_key: await rateKey(req),
    });
    if (error) return reply({ error: "Não foi possível consultar a OS agora. Tente novamente." }, 503);
    if (typeof data !== "string" || !data) return reply({ error: NOT_FOUND }, 404);
    return reply({ token: data });
  } catch {
    return reply({ error: "Não foi possível consultar a OS agora. Tente novamente." }, 503);
  }
});
