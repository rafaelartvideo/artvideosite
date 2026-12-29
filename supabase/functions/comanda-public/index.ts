// Consulta pública da comanda pelo token do QR (cliente sem login). Só leitura, com limite de taxa;
// o token é um UUID aleatório e a resposta não traz identificadores internos nem dados de pessoas.
import { createClient } from "npm:@supabase/supabase-js@2.112.3";

const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const admin = createClient(Deno.env.get("SUPABASE_URL") || "", serviceKey, { auth: { persistSession: false } });
const origins = new Set(["https://unionworld.com.br", "https://www.unionworld.com.br", "https://comandas.unionworld.com.br"]);
const encoder = new TextEncoder();

async function rateKey(value: string) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(serviceKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode("comanda-public:" + value));
  return Array.from(new Uint8Array(signature)).map((n) => n.toString(16).padStart(2, "0")).join("");
}

async function limit(identity: string, max: number) {
  const { data, error } = await admin.rpc("artvideo_customer_access_rate_limit_v1", {
    p_key: await rateKey(identity), p_limit: max, p_seconds: 60,
  });
  return !error && data === true;
}

Deno.serve(async (request) => {
  const origin = request.headers.get("origin") || "";
  const headers = {
    "Access-Control-Allow-Origin": origins.has(origin) ? origin : "https://unionworld.com.br",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    Vary: "Origin",
  };
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return reply({ error: "method_not_allowed" }, 405);

  let token = "";
  try {
    token = String((await request.json())?.token || "").toLowerCase();
  } catch {
    return reply({ error: "invalid_request" }, 400);
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(token)) return reply({ error: "not_found" }, 404);

  // Os clientes de um restaurante costumam sair pelo mesmo IP do Wi-Fi: o limite por IP é largo.
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  if (!(await limit("ip:" + ip, 100)) || !(await limit("token:" + token, 40))) return reply({ error: "rate_limited" }, 429);

  const { data, error } = await admin.rpc("comanda_public_v1", { p_token: token });
  if (error) return reply({ error: "unavailable" }, 503);
  if (!data) return reply({ error: "not_found" }, 404);
  return reply(data);
});
