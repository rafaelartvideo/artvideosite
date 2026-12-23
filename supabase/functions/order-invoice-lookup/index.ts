// Consulta de nota fiscal para abertura de OS de garantia.
// Ações (POST JSON, JWT do usuário):
//   lookup     { organization_id, access_key, source }  NF-e modelo 55: consulta o Meu DANFE (cache por empresa) e guarda PDF/XML
//   parse_xml  { organization_id, xml, source }          XML enviado pelo funcionário (NF-e ou NFC-e): extrai os dados, sem custo
//   links      { organization_id, import_id }            novos links temporários de PDF/XML de uma nota já recuperada
// A credencial do Meu DANFE vem do Secret MEUDANFE_API_KEY (Edge Function Secrets). Nunca é lida do navegador,
// gravada no banco, devolvida ou registrada em log.
import { createClient } from "npm:@supabase/supabase-js@2.112.3";
import { parseAccessKey } from "../_shared/nfe-access-key.mjs";
import { addMonthsToIsoDate, maskDocument, parseNfeXml } from "../_shared/nfe-xml.mjs";
import { resolveNfceRetrievalProvider } from "../_shared/nfce-retrieval.mjs";
import { ProviderError, pdfBytesFromBase64, retrieveInvoice } from "./provider.mjs";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const BUCKET = "order-invoice-imports";
const SIGNED_URL_SECONDS = 600;
const RETENTION_DAYS = 30;
const MAX_XML_CHARS = 2_000_000;
const SOURCES = new Set(["typed", "pasted", "usb_scanner", "camera", "phone", "xml_upload"]);

type Admin = ReturnType<typeof createClient>;

class HttpError extends Error {
  status: number; code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}

async function authenticatedUser(request: Request, supabaseUrl: string, anonKey: string) {
  const authorization = request.headers.get("Authorization");
  if (!authorization) return null;
  const client = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
  const { data, error } = await client.auth.getUser();
  return error || !data.user ? null : { user: data.user, client };
}

// Permissões efetivas vêm do banco pela identidade do próprio usuário (JWT): negação explícita, empresa ativa e horário
// de acesso do funcionário valem aqui como no restante do CRM.
const userClients = new WeakMap<Admin, any>();
const ACCESS_FLAGS: Record<string, string> = {
  "orders.create": "orders_create", "orders.edit": "orders_edit", "customers.view": "customers_view", "orders.warranty_invoice.override": "override",
};
const accessCache = new WeakMap<Admin, Map<string, Record<string, boolean>>>();
async function hasPermission(admin: Admin, organizationId: string, _userId: string, key: string) {
  const client = userClients.get(admin);
  if (!client || !ACCESS_FLAGS[key]) return false;
  let perOrg = accessCache.get(admin);
  if (!perOrg) { perOrg = new Map(); accessCache.set(admin, perOrg); }
  let flags = perOrg.get(organizationId);
  if (!flags) {
    const { data, error } = await client.rpc("check_order_invoice_access_v1", { p_organization_id: organizationId });
    if (error) return false;
    flags = (data || {}) as Record<string, boolean>;
    perOrg.set(organizationId, flags);
  }
  return flags[ACCESS_FLAGS[key]] === true;
}

async function requireAccess(admin: Admin, organizationId: string, userId: string) {
  const { data: moduleRow, error } = await admin.from("organization_modules").select("is_enabled")
    .eq("organization_id", organizationId).eq("module_key", "orders").maybeSingle();
  if (error) throw error;
  if (moduleRow?.is_enabled !== true) throw new HttpError(403, "forbidden", "O módulo de Ordens de Serviço não está habilitado nesta empresa.");
  const allowed = (await hasPermission(admin, organizationId, userId, "orders.create")) || (await hasPermission(admin, organizationId, userId, "orders.edit"));
  if (!allowed) throw new HttpError(403, "forbidden", "Você não possui permissão para consultar notas fiscais na OS.");
  const { data: settings, error: settingsError } = await admin.from("organization_company_settings")
    .select("warranty_invoice_lookup_enabled,warranty_invoice_default_months")
    .eq("organization_id", organizationId).maybeSingle();
  if (settingsError) throw settingsError;
  if (settings?.warranty_invoice_lookup_enabled !== true) {
    throw new HttpError(403, "disabled", "A consulta de nota fiscal em garantia está desativada para esta empresa.");
  }
  return { defaultMonths: Number(settings.warranty_invoice_default_months) || 12 };
}

function cleanSource(value: unknown) {
  const text = String(value || "typed");
  return SOURCES.has(text) ? text : "typed";
}

async function signedLinks(admin: Admin, row: { xml_path: string | null; pdf_path: string | null }) {
  const sign = async (path: string | null) => {
    if (!path) return "";
    const { data, error } = await admin.storage.from(BUCKET).createSignedUrl(path, SIGNED_URL_SECONDS);
    return error ? "" : data.signedUrl;
  };
  const [pdfUrl, xmlUrl] = await Promise.all([sign(row.pdf_path), sign(row.xml_path)]);
  return { pdf_url: pdfUrl, xml_url: xmlUrl };
}

async function previousUsages(admin: Admin, organizationId: string, importId: string) {
  const { data, error } = await admin.from("order_invoice_usages")
    .select("order_id,used_at,order:service_orders!inner(os_number,cancelled_at)")
    .eq("organization_id", organizationId).eq("import_id", importId).order("used_at", { ascending: false }).limit(10);
  if (error) throw error;
  return (data || []).map((row: any) => ({
    order_id: row.order_id, os_number: row.order?.os_number ?? "", used_at: row.used_at, cancelled: Boolean(row.order?.cancelled_at),
  }));
}

async function matchCustomers(admin: Admin, organizationId: string, document: string) {
  const digits = document.replace(/\D/g, "");
  if (digits.length !== 11 && digits.length !== 14) return [];
  const formatted = digits.length === 11
    ? `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`
    : `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
  const { data, error } = await admin.from("customers").select("id,full_name,trade_name,document,cnpj")
    .eq("organization_id", organizationId)
    .or(`document.eq.${digits},document.eq.${formatted},cnpj.eq.${digits},cnpj.eq.${formatted}`).limit(5);
  if (error) throw error;
  return (data || []).map((row: any) => ({ id: row.id, name: row.trade_name || row.full_name, document_masked: maskDocument(row.document || row.cnpj) }));
}

async function purgeAbandoned(admin: Admin, organizationId: string) {
  try {
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 86_400_000).toISOString();
    const { data } = await admin.from("order_invoice_imports").select("id,xml_path,pdf_path")
      .eq("organization_id", organizationId).lt("imported_at", cutoff).is("last_used_at", null).limit(10);
    for (const row of data || []) {
      const { count } = await admin.from("order_invoice_usages").select("id", { count: "exact", head: true }).eq("import_id", row.id);
      if (count) continue;
      const paths = [row.xml_path, row.pdf_path].filter((path): path is string => Boolean(path));
      if (paths.length) await admin.storage.from(BUCKET).remove(paths);
      await admin.from("order_invoice_imports").delete().eq("id", row.id);
    }
  } catch (error) {
    console.warn("[order-invoice-lookup] limpeza de rascunhos abandonados falhou", error instanceof Error ? error.message : "erro");
  }
}

function buildDocument(doc: any, canSeeDocuments: boolean) {
  return {
    ...doc,
    buyer: {
      ...doc.buyer,
      document: canSeeDocuments ? doc.buyer.document : maskDocument(doc.buyer.document),
      document_masked: !canSeeDocuments,
    },
  };
}

function warrantyFor(doc: any, defaultMonths: number) {
  const months = doc.warrantyMonthsStated ?? defaultMonths;
  return {
    months,
    source: doc.warrantyMonthsStated ? "stated" : "default",
    purchase_date: doc.issueDate || "",
    ends_on: doc.issueDate ? addMonthsToIsoDate(doc.issueDate, months) : "",
  };
}

async function respond(admin: Admin, args: {
  organizationId: string; userId: string; row: any; doc: any; cached: boolean; defaultMonths: number;
}) {
  const canSeeDocuments = await hasPermission(admin, args.organizationId, args.userId, "customers.view");
  const [files, usages, customers] = await Promise.all([
    // Sem customers.view o navegador não recebe links do PDF/XML (trazem CPF/CNPJ do comprador). O anexo à OS usa a ação "links".
    canSeeDocuments ? signedLinks(admin, args.row) : Promise.resolve({ pdf_url: "", xml_url: "" }),
    previousUsages(admin, args.organizationId, args.row.id),
    canSeeDocuments ? matchCustomers(admin, args.organizationId, args.doc.buyer.document) : Promise.resolve([]),
  ]);
  const canOverride = await hasPermission(admin, args.organizationId, args.userId, "orders.warranty_invoice.override");
  return json({
    success: true,
    status: "ok",
    import_id: args.row.id,
    cached: args.cached,
    document: buildDocument(args.doc, canSeeDocuments),
    files,
    files_available: { pdf: Boolean(args.row.pdf_path), xml: Boolean(args.row.xml_path), hidden: !canSeeDocuments },
    fiscal: {
      retrieved: true,
      authorized_in_document: args.doc.protocol.authorized,
      cancellation_event_in_file: args.doc.cancelled,
      // O provedor entrega o documento autorizado, mas isso não comprova a ausência de cancelamento posterior.
      current_situation_verified: false,
    },
    warranty: warrantyFor(args.doc, args.defaultMonths),
    previous_usages: usages,
    can_override: canOverride,
    customer_matches: customers,
  });
}

async function store(admin: Admin, args: {
  organizationId: string; userId: string; key: string; doc: any; xml: string; pdf: Uint8Array | null;
  source: string; provider: string;
}) {
  const base = `${args.organizationId}/${args.key}`;
  const xmlPath = `${base}/nota.xml`;
  const pdfPath = args.pdf ? `${base}/danfe.pdf` : null;
  const xmlUpload = await admin.storage.from(BUCKET).upload(xmlPath, new Blob([args.xml], { type: "application/xml" }), { upsert: true, contentType: "application/xml" });
  if (xmlUpload.error) throw xmlUpload.error;
  if (pdfPath && args.pdf) {
    const pdfUpload = await admin.storage.from(BUCKET).upload(pdfPath, new Blob([args.pdf], { type: "application/pdf" }), { upsert: true, contentType: "application/pdf" });
    if (pdfUpload.error) throw pdfUpload.error;
  }
  const parsed = parseAccessKey(args.key);
  const record = {
    organization_id: args.organizationId,
    access_key: args.key,
    model: args.doc.model === "65" ? "65" : "55",
    provider: args.provider,
    source: args.source,
    uf: parsed.valid ? parsed.uf : null,
    invoice_number: args.doc.number || null,
    invoice_series: args.doc.series || null,
    emitter_cnpj: args.doc.emitter.document || null,
    emitter_name: args.doc.emitter.name || null,
    issue_date: args.doc.issueDate || null,
    total_value: args.doc.totalValue,
    summary: args.doc,
    xml_path: xmlPath,
    pdf_path: pdfPath,
    imported_by: args.userId,
    imported_at: new Date().toISOString(),
  };
  const { data, error } = await admin.from("order_invoice_imports")
    .upsert(record, { onConflict: "organization_id,access_key" }).select("*").single();
  if (error) throw error;
  return data;
}

async function handleLookup(admin: Admin, userId: string, input: Record<string, unknown>) {
  const organizationId = String(input.organization_id || "");
  const { defaultMonths } = await requireAccess(admin, organizationId, userId);
  const parsed = parseAccessKey(input.access_key);
  if (!parsed.valid) throw new HttpError(400, "invalid_key", "Chave de acesso inválida.");
  // NFC-e só é recuperada se um provedor específico for plugado em _shared/nfce-retrieval.mjs (hoje nenhum).
  const nfceProvider = parsed.model === "65" ? resolveNfceRetrievalProvider() : null;
  if (parsed.model !== "55" && !nfceProvider) throw new HttpError(422, "nfce_not_supported", "NFC-e não é consultada automaticamente.");
  const providerId = nfceProvider?.id ?? "meudanfe";
  const source = cleanSource(input.source);

  // Cache por empresa: a mesma nota nunca gera nova consulta paga.
  const cachedResult = await admin.from("order_invoice_imports").select("*")
    .eq("organization_id", organizationId).eq("access_key", parsed.key).maybeSingle();
  if (cachedResult.error) throw cachedResult.error;
  // Só reaproveita registro vindo do provedor; XML enviado por usuário nunca vale como resultado de consulta.
  if (cachedResult.data?.provider === providerId && cachedResult.data.xml_path && cachedResult.data.summary?.key) {
    return respond(admin, { organizationId, userId, row: cachedResult.data, doc: cachedResult.data.summary, cached: true, defaultMonths });
  }

  const apiKey = Deno.env.get("MEUDANFE_API_KEY") || "";
  if (!nfceProvider && !apiKey) throw new HttpError(503, "provider_not_configured", "A integração com notas fiscais ainda não foi configurada no servidor.");

  const result = nfceProvider ? await nfceProvider.retrieve({ key: parsed.key }) : await retrieveInvoice({ apiKey, key: parsed.key });
  if (result.status === "NOT_FOUND") throw new HttpError(404, "not_found", "Nota fiscal não encontrada. Confira a chave de acesso.");
  if (result.status === "PENDING") return json({ success: true, status: "pending", message: "A nota ainda está sendo consultada." }, 202);
  if (result.status !== "OK" || !result.xml) throw new HttpError(502, "provider_error", "O provedor não conseguiu recuperar a nota agora. Tente novamente.");

  const doc = parseNfeXml(result.xml);
  if (!doc || doc.key !== parsed.key) throw new HttpError(502, "provider_mismatch", "O documento recebido não corresponde à chave informada.");
  const pdf = result.pdfBase64 ? pdfBytesFromBase64(result.pdfBase64) : null;
  const row = await store(admin, { organizationId, userId, key: parsed.key, doc, xml: result.xml, pdf, source, provider: providerId });
  await purgeAbandoned(admin, organizationId);
  return respond(admin, { organizationId, userId, row, doc, cached: false, defaultMonths });
}

async function handleParseXml(admin: Admin, userId: string, input: Record<string, unknown>) {
  const organizationId = String(input.organization_id || "");
  const { defaultMonths } = await requireAccess(admin, organizationId, userId);
  const xml = String(input.xml || "");
  if (!xml || xml.length > MAX_XML_CHARS) throw new HttpError(400, "invalid_xml", "Arquivo XML vazio ou grande demais.");
  const doc = parseNfeXml(xml);
  if (!doc) throw new HttpError(400, "invalid_xml", "O arquivo não é um XML de nota fiscal.");
  const parsed = parseAccessKey(doc.key);
  if (!parsed.valid) throw new HttpError(400, "invalid_key", "A chave de acesso do XML é inválida.");
  // XML enviado por usuário só vale para NFC-e (sem recuperação automática); NF-e passa sempre pela consulta ao provedor.
  if (parsed.model !== "65") throw new HttpError(422, "use_lookup", "Para NF-e, informe a chave de acesso: o XML é recuperado automaticamente.");
  const existing = await admin.from("order_invoice_imports").select("*")
    .eq("organization_id", organizationId).eq("access_key", parsed.key).maybeSingle();
  if (existing.error) throw existing.error;
  // Um envio nunca substitui um registro já gravado (do provedor ou de outro envio).
  if (existing.data?.xml_path && existing.data.summary?.key) {
    return respond(admin, { organizationId, userId, row: existing.data, doc: existing.data.summary, cached: true, defaultMonths });
  }
  const row = await store(admin, { organizationId, userId, key: parsed.key, doc, xml, pdf: null, source: "xml_upload", provider: "xml_upload" });
  return respond(admin, { organizationId, userId, row, doc, cached: false, defaultMonths });
}

/** Só informa se o Secret existe no ambiente da função (nunca o valor); não chama o provedor e não gera cobrança. */
async function handleStatus(admin: Admin, userId: string, input: Record<string, unknown>) {
  const organizationId = String(input.organization_id || "");
  const allowed = (await hasPermission(admin, organizationId, userId, "settings.update"))
    || (await hasPermission(admin, organizationId, userId, "orders.create"))
    || (await hasPermission(admin, organizationId, userId, "orders.edit"));
  if (!allowed) throw new HttpError(403, "forbidden", "Você não possui permissão para ver o estado da integração.");
  return json({ success: true, provider: "meudanfe", configured: Boolean((Deno.env.get("MEUDANFE_API_KEY") || "").trim()) });
}

async function handleLinks(admin: Admin, userId: string, input: Record<string, unknown>) {
  const organizationId = String(input.organization_id || "");
  await requireAccess(admin, organizationId, userId);
  const { data, error } = await admin.from("order_invoice_imports").select("xml_path,pdf_path")
    .eq("id", String(input.import_id || "")).eq("organization_id", organizationId).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, "not_found", "Nota fiscal não encontrada nesta empresa.");
  return json({ success: true, files: await signedLinks(admin, data) });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ success: false, code: "method", error: "Método não permitido." }, 405);
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) return json({ success: false, code: "server", error: "Função não configurada no servidor." }, 500);
  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const session = await authenticatedUser(request, supabaseUrl, anonKey);
    const user = session?.user;
    if (!session || !user) return json({ success: false, code: "unauthenticated", error: "Usuário não autenticado." }, 401);
    userClients.set(admin, session.client);
    const input = await request.json().catch(() => ({})) as Record<string, unknown>;
    const action = String(input.action || "");
    if (action === "lookup") return await handleLookup(admin, user.id, input);
    if (action === "parse_xml") return await handleParseXml(admin, user.id, input);
    if (action === "links") return await handleLinks(admin, user.id, input);
    if (action === "status") return await handleStatus(admin, user.id, input);
    return json({ success: false, code: "action", error: "Ação inválida." }, 400);
  } catch (error) {
    if (error instanceof HttpError) return json({ success: false, code: error.code, error: error.message }, error.status);
    if (error instanceof ProviderError) {
      const status = error.code === "provider_auth" || error.code === "provider_not_configured" ? 503 : error.code === "provider_rate_limited" ? 429 : 502;
      return json({ success: false, code: error.code, error: error.message }, status);
    }
    console.error("[order-invoice-lookup]", error instanceof Error ? error.message : "erro inesperado");
    return json({ success: false, code: "internal", error: "Não foi possível consultar a nota fiscal agora." }, 500);
  }
});
