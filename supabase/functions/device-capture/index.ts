import { createClient } from "npm:@supabase/supabase-js@2.112.3";
import { renewOwnedMobileLease } from "../_shared/mobile-session-lease.mjs";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const SESSION_MINUTES = 20;
const PAIRING_CODE_DIGITS = 8;
const MAX_PHOTOS = 5;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const ACCEPTED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
// Vídeos só na captura de OS (equipamento): 50 MB cada e até 3 por sessão.
const ACCEPTED_VIDEO_TYPES = new Set(["video/mp4", "video/webm", "video/quicktime"]);
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const MAX_VIDEOS = 3;

type AdminClient = ReturnType<typeof createClient>;

type CaptureSession = {
  id: string;
  organization_id: string;
  created_by: string;
  capture_context: "order" | "product" | "registration" | "quote" | "invoice" | "customer_request" | "whatsapp";
  quote_targets: Array<{id:string;label:string}>;
  service_order_id:string|null;
  product_photo_count: number;
  product_has_cover: boolean;
  token_hash: string;
  pairing_code_hash: string | null;
  status: "active" | "closed" | "expired";
  expires_at: string;
  created_at: string;
  connected_at: string | null;
  last_seen_at: string | null;
};

const SESSION_SELECT = "id,organization_id,created_by,token_hash,pairing_code_hash,status,expires_at,created_at,connected_at,last_seen_at,capture_context,product_photo_count,product_has_cover,quote_targets,service_order_id";

function randomToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function randomPairingCode() {
  const values = new Uint32Array(1);
  crypto.getRandomValues(values);
  return String(values[0] % (10 ** PAIRING_CODE_DIGITS)).padStart(PAIRING_CODE_DIGITS, "0");
}

function normalizePairingCode(value: unknown) {
  const digits = String(value || "").replace(/\D/g, "").slice(0, PAIRING_CODE_DIGITS);
  return digits.length === PAIRING_CODE_DIGITS ? digits : "";
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map(byte => byte.toString(16).padStart(2, "0")).join("");
}

async function pairingCodeHash(code: string) {
  return sha256(`pairing:${code}`);
}

function cleanSerial(value: unknown, maxLength = 160) {
  return String(value || "").trim().slice(0, maxLength);
}

function safeFileName(value: string) {
  const cleaned = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 100);
  return cleaned || `foto-${Date.now()}.jpg`;
}

function extensionFor(file: File) {
  if (file.type === "image/png") return "png";
  if (file.type === "image/webp") return "webp";
  if (file.type === "video/mp4") return "mp4";
  if (file.type === "video/webm") return "webm";
  if (file.type === "video/quicktime") return "mov";
  return "jpg";
}

async function authenticatedUser(request: Request, supabaseUrl: string, anonKey: string) {
  const authorization = request.headers.get("Authorization");
  if (!authorization) return null;
  const client = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) return null;
  return data.user;
}

// Permissão efetiva calculada no banco (negação explícita, membro/perfil/empresa ativos e horário de
// acesso). Nunca reimplementar a regra aqui: uma linha de override com is_allowed=false não concede nada.
async function memberHasPermission(admin: AdminClient, organizationId: string, userId: string, permissionKey: string) {
  const { data, error } = await admin.rpc("check_device_capture_permission_v1", {
    p_organization_id: organizationId,
    p_user_id: userId,
    p_permission_key: permissionKey,
  });
  if (error) throw error;
  return data === true;
}

async function canCaptureOrderPhotos(admin: AdminClient, organizationId: string, userId: string) {
  const { data: moduleRow, error: moduleError } = await admin.from("organization_modules")
    .select("is_enabled").eq("organization_id", organizationId).eq("module_key", "orders").maybeSingle();
  if (moduleError) throw moduleError;
  if (moduleRow?.is_enabled !== true) return false;
  // Capture sessions only stage photos/serials; saving the OS and checklist keeps its own authorization.
  return (await memberHasPermission(admin, organizationId, userId, "orders.create"))
    || (await memberHasPermission(admin, organizationId, userId, "orders.edit"));
}

async function canEditProducts(admin: AdminClient, organizationId: string, userId: string) {
  const { data, error } = await admin.from("organization_modules")
    .select("module_key,is_enabled").eq("organization_id", organizationId)
    .in("module_key", ["products","inventory"]);
  if (error) throw error;
  if (!data?.some(row => row.is_enabled === true)) return false;
  const keys = ["products.create","products.update","inventory.create","inventory.update"];
  for (const permission of keys) {
    if (await memberHasPermission(admin, organizationId, userId, permission)) return true;
  }
  return false;
}
async function canCaptureRegistration(admin: AdminClient, org: string, user: string) {
  const {data,error}=await admin.rpc("can_use_registration_capture_v1",{p_org:org,p_user:user});
  if(error)throw error;
  return data===true;
}
async function canCaptureCustomerRequest(admin: AdminClient, organizationId: string, userId: string) {
  const { data, error } = await admin.from("organization_modules")
    .select("is_enabled").eq("organization_id", organizationId).eq("module_key", "customer_requests").maybeSingle();
  if (error) throw error;
  return data?.is_enabled === true &&
    ((await memberHasPermission(admin, organizationId, userId, "customer_requests.create"))
    || (await memberHasPermission(admin, organizationId, userId, "customer_requests.update")));
}
async function canCaptureWhatsApp(admin: AdminClient, organizationId: string, userId: string) {
  const { data, error } = await admin.from("organization_modules")
    .select("is_enabled").eq("organization_id", organizationId).eq("module_key", "whatsapp").maybeSingle();
  if (error) throw error;
  return data?.is_enabled === true && await memberHasPermission(admin, organizationId, userId, "whatsapp.inbox.send");
}
async function canUseCapture(admin: AdminClient, session: CaptureSession, userId: string) {
  if(session.capture_context === "whatsapp")return canCaptureWhatsApp(admin,session.organization_id,userId);
  if(session.capture_context === "customer_request")return canCaptureCustomerRequest(admin,session.organization_id,userId);
  if(session.capture_context === "quote")return (await canCaptureOrderPhotos(admin,session.organization_id,userId)) && (await memberHasPermission(admin,session.organization_id,userId,"orders.section.images"));
  if(session.capture_context === "registration")return canCaptureRegistration(admin,session.organization_id,userId);
  return session.capture_context === "product"
    ? canEditProducts(admin, session.organization_id, userId)
    : canCaptureOrderPhotos(admin, session.organization_id, userId);
}
async function requireCaptureAccess(admin: AdminClient, session: CaptureSession) {
  if (!(await canUseCapture(admin, session, session.created_by))) {
    throw Object.assign(new Error("O acesso que originou esta captura não está mais disponível."), { status: 403 });
  }
}

async function sessionByToken(admin: AdminClient, sessionId: string, token: string) {
  if (!sessionId || !token) return null;

  let query = admin.from("device_capture_sessions").select(SESSION_SELECT).eq("id", sessionId).eq("purpose", "capture");
  if (token.startsWith("code:")) {
    const code = normalizePairingCode(token.slice(5));
    if (!code) return null;
    query = query.eq("pairing_code_hash", await pairingCodeHash(code));
  } else {
    query = query.eq("token_hash", await sha256(token));
  }

  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const session = data as CaptureSession;
  if (session.status !== "active") return null;
  if (new Date(session.expires_at).getTime() <= Date.now()) {
    await admin.from("device_capture_sessions").update({ status: "expired", updated_at: new Date().toISOString() }).eq("id", session.id).eq("status", "active").eq("expires_at", session.expires_at);
    return null;
  }
  return session;
}

async function ownedSession(admin: AdminClient, sessionId: string, userId: string) {
  const { data, error } = await admin
    .from("device_capture_sessions")
    .select(SESSION_SELECT)
    .eq("id", sessionId)
    .eq("created_by", userId)
    .eq("purpose", "capture")
    .maybeSingle();
  if (error) throw error;
  return data as CaptureSession | null;
}

async function removeSessionPhotos(admin: AdminClient, sessionId: string) {
  const { data } = await admin
    .from("device_capture_events")
    .select("storage_path")
    .eq("session_id", sessionId)
    .eq("event_type", "photo");
  const paths = (data || []).map(item => String(item.storage_path || "")).filter(Boolean);
  if (paths.length) {
    const { error } = await admin.storage.from("service-images").remove(paths);
    if (error) console.error("[DEVICE CAPTURE] temp photo cleanup", error);
  }
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ success: false, error: "Método não permitido." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return json({ success: false, error: "Captura por celular não configurada no servidor." }, 500);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const isMultipart = request.headers.get("content-type")?.includes("multipart/form-data") === true;
    const input: Record<string, unknown> = isMultipart
      ? Object.fromEntries((await request.formData()).entries())
      : await request.json().catch(() => ({}));
    const action = String(input.action || "").trim();

    if (action === "create") {
      const user = await authenticatedUser(request, supabaseUrl, anonKey);
      if (!user) return json({ success: false, error: "Usuário não autenticado." });
      const organizationId = String(input.organization_id || "").trim();
      if (!organizationId) return json({ success: false, error: "Empresa ativa não informada." });
      const captureContext = input.context === "whatsapp" ? "whatsapp" : input.context === "customer_request" ? "customer_request" : input.context === "quote" ? "quote" : input.context === "registration" ? "registration" : input.context === "product" ? "product" : input.context === "invoice" ? "invoice" : "order";
      const allowed = captureContext === "whatsapp" ? await canCaptureWhatsApp(admin,organizationId,user.id) : captureContext === "customer_request" ? await canCaptureCustomerRequest(admin,organizationId,user.id) : captureContext === "quote" ? (await canCaptureOrderPhotos(admin,organizationId,user.id)) && (await memberHasPermission(admin,organizationId,user.id,"orders.section.images")) : captureContext === "registration" ? await canCaptureRegistration(admin,organizationId,user.id) : captureContext === "product"
        ? await canEditProducts(admin, organizationId, user.id)
        : await canCaptureOrderPhotos(admin, organizationId, user.id);
      if (!allowed) {
        return json({ success: false, error: "Você não possui permissão para iniciar esta captura." }, 403);
      }

      let quoteOrderId:string|null=null;
      const quoteTargets: Array<{id:string;label:string}>=[];
      if(captureContext==="quote"){
        if(!Array.isArray(input.quote_targets)||!input.quote_targets.length||input.quote_targets.length>100)return json({success:false,error:"Selecione os serviços do orçamento."},400);
        quoteOrderId=String(input.quote_order_id||"").trim()||null;
        const ids=new Set<string>();
        for(const target of input.quote_targets){
          const id=String(target?.id||"");const label=String(target?.label||"").trim().slice(0,180);
          if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)||!label||ids.has(id))return json({success:false,error:"Serviço de captura inválido."},400);
          ids.add(id);quoteTargets.push({id,label});
        }
        if(quoteOrderId){
          const client=createClient(supabaseUrl,anonKey,{global:{headers:{Authorization:request.headers.get("Authorization")||""}},auth:{persistSession:false}});
          const {data:proposal,error}=await client.from("service_order_quote_proposals").select("items,status").eq("organization_id",organizationId).eq("service_order_id",quoteOrderId).maybeSingle();
          if(error||!proposal||!["draft","renegotiation"].includes(proposal.status)||!Array.isArray(proposal.items)||quoteTargets.some(target=>!proposal.items.some((item:any)=>item.quote_item_id===target.id&&["service","custom_service"].includes(item.item_type))))return json({success:false,error:"Serviços do orçamento indisponíveis."},403);
        }
      }
      const now = new Date();
      await admin
        .from("device_capture_sessions")
        .update({ status: "expired", updated_at: now.toISOString() })
        .eq("created_by", user.id)
        .eq("organization_id", organizationId)
        .eq("status", "active")
        .lt("expires_at", now.toISOString());

      const token = randomToken();
      const tokenHash = await sha256(token);
      const expiresAt = new Date(now.getTime() + SESSION_MINUTES * 60_000).toISOString();
      let createdSession: { id: string; expires_at: string } | null = null;
      let pairingCode = "";

      for (let attempt = 0; attempt < 5 && !createdSession; attempt += 1) {
        pairingCode = randomPairingCode();
        const { data, error } = await admin
          .from("device_capture_sessions")
          .insert({
            organization_id: organizationId,
            created_by: user.id,
            token_hash: tokenHash,
            pairing_code_hash: await pairingCodeHash(pairingCode),
            purpose: "capture",
            capture_context: captureContext,
            quote_targets:quoteTargets,
            ...(quoteOrderId?{service_order_id:quoteOrderId}:{}),
            expires_at: expiresAt,
          })
          .select("id,expires_at")
          .single();

        if (!error && data) {
          createdSession = data;
          break;
        }
        if (error?.code !== "23505") throw error;
      }

      if (!createdSession || !pairingCode) {
        throw new Error("Não foi possível gerar um código de conexão único.");
      }

      return json({
        success: true,
        session: {
          id: createdSession.id,
          token,
          pairing_code: pairingCode,
          expires_at: createdSession.expires_at,
        },
      });
    }

    if (action === "pair_code") {
      const code = normalizePairingCode(input.code);
      if (!code) {
        return json({ success: false, error: "Digite os 8 números do código de conexão." });
      }

      const now = new Date().toISOString();
      const { data, error } = await admin
        .from("device_capture_sessions")
        .select(SESSION_SELECT)
        .eq("purpose", "capture")
        .eq("pairing_code_hash", await pairingCodeHash(code))
        .eq("status", "active")
        .gt("expires_at", now)
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        return json({ success: false, error: "Código inválido ou expirado. Confira o código exibido no computador." });
      }

      const session = data as CaptureSession;
      await requireCaptureAccess(admin, session);
      return json({
        success: true,
        session: {
          id: session.id,
          token: `code:${code}`,
          expires_at: session.expires_at,
        },
      });
    }

    if (action === "poll") {
      const user = await authenticatedUser(request, supabaseUrl, anonKey);
      if (!user) return json({ success: false, error: "Usuário não autenticado." });
      const sessionId = String(input.session_id || "").trim();
      const session = await ownedSession(admin, sessionId, user.id);
      if (!session) return json({ success: false, error: "Sessão de captura não encontrada." });
      if (!(await canUseCapture(admin, session, user.id))) {
        return json({ success: false, error: "Acesso à empresa não permitido." }, 403);
      }

      await renewOwnedMobileLease(admin, session);
      const isExpired = new Date(session.expires_at).getTime() <= Date.now();
      if (isExpired && session.status === "active") {
        await admin.from("device_capture_sessions").update({ status: "expired", updated_at: new Date().toISOString() }).eq("id", session.id).eq("status", "active").eq("expires_at", session.expires_at);
      }

      const lastEventId = Math.max(0, Number(input.last_event_id || 0) || 0);
      const { data: events, error } = await admin
        .from("device_capture_events")
        .select("id,event_type,serial_value,photo_kind,storage_path,file_name,mime_type,size_bytes,created_at,quote_item_id,quote_received_at")
        .eq("session_id", session.id)
        .in("event_type", ["serial", "photo"])
        .gt("id", lastEventId)
        .order("id", { ascending: true });
      if (error) throw error;

      const outputEvents: Record<string, unknown>[] = [];
      for (const event of events || []) {
        if (event.event_type === "serial") {
          outputEvents.push({ id: event.id, type: "serial", value: event.serial_value, created_at: event.created_at });
          continue;
        }
        if(session.capture_context==="quote"&&session.service_order_id&&event.quote_received_at)continue;
        if (event.storage_path) {
          const { data: signed, error: signedError } = await admin.storage
            .from("service-images")
            .createSignedUrl(event.storage_path, 300);
          if (signedError || !signed?.signedUrl) {
            console.error("[DEVICE CAPTURE] signed url", signedError);
            break; // Retry this event before moving the desktop cursor past it.
          }
          outputEvents.push({
            id: event.id,
            type: "photo",
            kind: event.photo_kind,
            quote_item_id:event.quote_item_id,
            quote_capture_link:session.capture_context==="quote"&&Boolean(session.service_order_id),
            signed_url: signed.signedUrl,
            file_name: event.file_name,
            mime_type: event.mime_type,
            size_bytes: event.size_bytes,
            created_at: event.created_at,
          });
        }
      }

      const quoteRemovals:Record<string,unknown>[]=[];
      if(session.capture_context==="quote"&&session.service_order_id&&session.status==="active"&&!isExpired){
        const {data:requested,error}=await admin.from("device_capture_events").select("id,quote_item_id").eq("session_id",session.id).eq("quote_remove_requested",true);
        if(error)throw error;
        if(requested?.length){
          const {data:links,error:linkError}=await admin.from("service_order_quote_photos").select("id,capture_event_id,quote_item_id").eq("organization_id",session.organization_id).eq("service_order_id",session.service_order_id).in("capture_event_id",requested.map(row=>row.id));
          if(linkError)throw linkError;
          for(const link of links||[])quoteRemovals.push({event_id:link.capture_event_id,photo_id:link.id,quote_item_id:link.quote_item_id});
        }
      }
      const captureRemovals: number[] = [];
      if(session.capture_context!=="quote"&&session.status==="active"&&!isExpired){
        const {data,error}=await admin.from("device_capture_events").select("id").eq("session_id",session.id).eq("event_type","photo").eq("quote_remove_requested",true).not("quote_received_at","is",null);
        if(error)throw error;
        for(const row of data||[])captureRemovals.push(Number(row.id));
      }
      const lastSeen = session.last_seen_at ? new Date(session.last_seen_at).getTime() : 0;
      const connected = Boolean(session.connected_at) && Date.now() - lastSeen < 35_000 && !isExpired && session.status === "active";
      return json({
        success: true,
        status: isExpired ? "expired" : session.status,
        connected,
        expires_at: session.expires_at,
        events: outputEvents,
        quote_removals:quoteRemovals,
        capture_removals:captureRemovals,
      });
    }

    if (action === "close") {
      const user = await authenticatedUser(request, supabaseUrl, anonKey);
      if (!user) return json({ success: false, error: "Usuário não autenticado." });
      const sessionId = String(input.session_id || "").trim();
      const session = await ownedSession(admin, sessionId, user.id);
      if (!session) return json({ success: true });
      const { error: closeError } = await admin
        .from("device_capture_sessions")
        .update({ status: "closed", updated_at: new Date().toISOString() })
        .eq("id", session.id);
      if (closeError) throw closeError;
      await removeSessionPhotos(admin, session.id);
      return json({ success: true });
    }

    if (action === "sync_product_photos") {
      const user = await authenticatedUser(request, supabaseUrl, anonKey);
      if (!user) return json({ success: false, error: "Usuário não autenticado." }, 401);
      const session = await ownedSession(admin, String(input.session_id || "").trim(), user.id);
      if (!session || session.status !== "active" || new Date(session.expires_at).getTime() <= Date.now()) {
        return json({ success: false, error: "A sessão de captura não está ativa." });
      }
      if (session.capture_context !== "product" || !(await canUseCapture(admin, session, user.id))) {
        return json({ success: false, error: "Sem permissão para sincronizar fotos deste produto." }, 403);
      }
      const count = Number(input.photo_count);
      const hasCover = input.has_cover === true;
      if (!Number.isInteger(count) || count < 0 || count > 4 || (hasCover && count < 1)) {
        return json({ success: false, error: "Quantidade de fotos do produto inválida." });
      }
      const { error } = await admin.from("device_capture_sessions")
        .update({ product_photo_count: count, product_has_cover: hasCover, updated_at: new Date().toISOString() })
        .eq("id", session.id).eq("status", "active");
      if (error) throw error;
      return json({ success: true, photo_count: count, has_cover: hasCover });
    }

    // The receipt/removal columns also track ordinary draft capture events.
    // Only the authenticated desktop owning an active session may acknowledge
    // a received photo or confirm that its exact draft attachment was removed.
    if(action==="ack_capture_photo"||action==="finish_capture_photo_removal"){
      const user=await authenticatedUser(request,supabaseUrl,anonKey);
      if(!user)return json({success:false,error:"Usuário não autenticado."},401);
      const session=await ownedSession(admin,String(input.session_id||""),user.id);
      if(!session||session.capture_context==="quote"||session.status!=="active"||Date.parse(session.expires_at)<=Date.now())return json({success:false,error:"Sessão inválida ou expirada."},403);
      await requireCaptureAccess(admin,session);
      const eventId=Number(input.event_id);
      if(!Number.isSafeInteger(eventId)||eventId<=0)return json({success:false,error:"Foto inválida."},400);
      const {data:event,error}=await admin.from("device_capture_events").select("id,storage_path,quote_received_at").eq("session_id",session.id).eq("id",eventId).eq("event_type","photo").maybeSingle();
      if(error)throw error;
      if(!event)return json({success:true});
      if(action==="ack_capture_photo"){
        const {error}=await admin.from("device_capture_events").update({quote_received_at:new Date().toISOString()}).eq("session_id",session.id).eq("id",eventId).is("quote_received_at",null);
        if(error)throw error;
      }else if(input.error){
        const {error}=await admin.from("device_capture_events").update({quote_remove_requested:false,quote_remove_requested_at:null,quote_remove_error:String(input.error).slice(0,250)}).eq("session_id",session.id).eq("id",eventId).eq("quote_remove_requested",true);
        if(error)throw error;
      }else{
        if(!event.quote_received_at)return json({success:false,error:"Foto ainda não confirmada."},409);
        const {error}=await admin.from("device_capture_events").delete().eq("session_id",session.id).eq("id",eventId).eq("event_type","photo");
        if(error)throw error;
        if(event.storage_path){
          const {error:cleanupError}=await admin.storage.from("service-images").remove([event.storage_path]);
          if(cleanupError)console.error("[DEVICE CAPTURE] temporary photo cleanup",cleanupError);
        }
      }
      return json({success:true});
    }

    if(action==="request_quote_photo_removal"){
      const session=await sessionByToken(admin,String(input.session_id||""),String(input.token||""));
      if(!session)return json({success:false,error:"Sessão de captura inválida ou expirada."},403);
      await requireCaptureAccess(admin,session);
      if(session.capture_context==="quote"&&!await memberHasPermission(admin,session.organization_id,session.created_by,"orders.documents.remove"))return json({success:false,error:"Sem permissão para remover fotos."},403);
      const eventId=Number(input.event_id);
      if(!Number.isSafeInteger(eventId)||eventId<=0)return json({success:false,error:"Foto inválida."},400);
      const {data:event,error}=await admin.from("device_capture_events").select("id,quote_item_id,quote_received_at").eq("session_id",session.id).eq("id",eventId).eq("event_type","photo").maybeSingle();
      if(error)throw error;
      if(session.capture_context!=="quote"){
        if(session.capture_context==="whatsapp")return json({success:false,error:"Remova o anexo no computador."},403);
        if(!event)return json({success:true});
        if(!event.quote_received_at)return json({success:false,error:"Aguarde a confirmação da foto no computador."},409);
        const {error}=await admin.from("device_capture_events").update({quote_remove_requested:true,quote_remove_error:null,quote_remove_requested_at:new Date().toISOString()}).eq("id",eventId).eq("session_id",session.id);
        if(error)throw error;
        return json({success:true});
      }
      if(!session.service_order_id||!event?.quote_received_at||!session.quote_targets.some(target=>target.id===event.quote_item_id))return json({success:false,error:"Aguarde a confirmação da foto no orçamento."});
      const {data:link,error:linkError}=await admin.from("service_order_quote_photos").select("id").eq("capture_event_id",eventId).eq("organization_id",session.organization_id).eq("service_order_id",session.service_order_id).eq("quote_item_id",event.quote_item_id).maybeSingle();
      if(linkError)throw linkError;
      if(link){
        const {error:updateError}=await admin.from("device_capture_events").update({quote_remove_requested:true,quote_remove_error:null,quote_remove_requested_at:new Date().toISOString()}).eq("id",eventId).eq("session_id",session.id);
        if(updateError)throw updateError;
      }
      return json({success:true});
    }

    if(action==="finish_quote_photo_removal"){
      const user=await authenticatedUser(request,supabaseUrl,anonKey);
      if(!user)return json({success:false,error:"Usuário não autenticado."},401);
      const session=await ownedSession(admin,String(input.session_id||""),user.id);
      if(!session||session.capture_context!=="quote")return json({success:false,error:"Sessão inválida."},403);
      await requireCaptureAccess(admin,session);
      const {error}=await admin.from("device_capture_events").update({quote_remove_requested:false,quote_remove_requested_at:null,quote_remove_error:String(input.error||"Não foi possível remover a foto.").slice(0,250)}).eq("session_id",session.id).eq("id",Number(input.event_id)).eq("quote_remove_requested",true);
      if(error)throw error;
      return json({success:true});
    }

    if (action === "status") {
      const sessionId = String(input.session_id || "").trim();
      const token = String(input.token || "").trim();
      const session = await sessionByToken(admin, sessionId, token);
      if (!session) return json({ success: false, error: "A conexão expirou ou foi encerrada." });
      await requireCaptureAccess(admin, session);
      const now = new Date().toISOString();
      await admin
        .from("device_capture_sessions")
        .update({ connected_at: session.connected_at || now, last_seen_at: now, updated_at: now })
        .eq("id", session.id);
      let photoCount = Number(session.product_photo_count || 0);
      if (session.capture_context !== "product") {
        const { count, error } = await admin.from("device_capture_events")
          .select("id", { count: "exact", head: true })
          .eq("session_id", session.id).eq("event_type", "photo")
          .or("mime_type.is.null,mime_type.not.like.video/%");
        if (error) throw error;
        photoCount = count || 0;
      }
      let quotePhotos:Record<string,unknown>[]=[];
      let quoteCanRemove=false;
      {
        // A disconnected/hidden desktop must not leave a photo permanently busy.
        const {error:timeoutError}=await admin.from("device_capture_events").update({quote_remove_requested:false,quote_remove_requested_at:null,quote_remove_error:"O computador não confirmou a remoção. Tente novamente."}).eq("session_id",session.id).eq("quote_remove_requested",true).lt("quote_remove_requested_at",new Date(Date.now()-30000).toISOString());
        if(timeoutError)throw timeoutError;
      }
      if(session.capture_context==="quote"){
        const {data:events,error}=await admin.from("device_capture_events").select("id,quote_item_id,storage_path,file_name,quote_received_at,quote_remove_requested,quote_remove_error").eq("session_id",session.id).eq("event_type","photo").order("id");
        if(error)throw error;
        const received=(events||[]).filter(event=>event.quote_received_at);
        const links=new Set<number>();
        if(received.length&&session.service_order_id){
          const {data,error:linkError}=await admin.from("service_order_quote_photos").select("capture_event_id").eq("organization_id",session.organization_id).eq("service_order_id",session.service_order_id).in("capture_event_id",received.map(event=>event.id));
          if(linkError)throw linkError;
          for(const row of data||[])links.add(Number(row.capture_event_id));
        }
        const visible=(events||[]).filter(event=>session.quote_targets.some(target=>target.id===event.quote_item_id)&&(!event.quote_received_at||links.has(Number(event.id))));
        if(visible.length){
          const {data:signed,error:signError}=await admin.storage.from("service-images").createSignedUrls(visible.map(event=>event.storage_path),300);
          if(signError)throw signError;
          const urls=new Map((signed||[]).map(row=>[row.path,row.signedUrl]));
          quotePhotos=visible.map(event=>({id:event.id,quote_item_id:event.quote_item_id,file_name:event.file_name,url:urls.get(event.storage_path)||"",state:event.quote_remove_requested?"removing":event.quote_received_at?"received":"pending",remove_error:event.quote_remove_error}));
        }
        photoCount=visible.length;
        quoteCanRemove=Boolean(session.service_order_id)&&await memberHasPermission(admin,session.organization_id,session.created_by,"orders.documents.remove");
      }
      // Session-scoped gallery for the other standard capture contexts. These
      // events are not durable media links; never expose unrelated record photos.
      let capturePhotos:Record<string,unknown>[]=[];
      let videoCount=0;
      if(session.capture_context!=="quote"){
        const {data:events,error}=await admin.from("device_capture_events").select("id,photo_kind,storage_path,file_name,mime_type,quote_received_at,quote_remove_requested,quote_remove_error").eq("session_id",session.id).eq("event_type","photo").order("id");
        if(error)throw error;
        const visible=(events||[]).filter(event=>event.storage_path);
        if(visible.length){
          const {data:signed,error:signError}=await admin.storage.from("service-images").createSignedUrls(visible.map(event=>event.storage_path),300);
          if(signError)throw signError;
          const urls=new Map((signed||[]).map(row=>[row.path,row.signedUrl]));
          capturePhotos=visible.map(event=>({id:event.id,quote_item_id:"",file_name:event.file_name,url:urls.get(event.storage_path)||"",state:event.quote_remove_requested?"removing":event.quote_received_at?"received":"pending",remove_error:event.quote_remove_error,kind:event.photo_kind,mime_type:event.mime_type||""}));
          videoCount=visible.filter(event=>String(event.mime_type||"").startsWith("video/")).length;
        }
      }
      return json({ success: true, expires_at: session.expires_at, photo_count: photoCount, video_count: videoCount, quote_photos:quotePhotos,quote_can_remove:quoteCanRemove,capture_photos:capturePhotos,capture_can_remove:session.capture_context!=="quote"&&session.capture_context!=="whatsapp",
        has_cover: Boolean(session.product_has_cover), capture_context: session.capture_context, quote_targets:session.capture_context==="quote"?session.quote_targets:[] });
    }

    if (action === "send_serial" || action === "send_location") {
      const sessionId = String(input.session_id || "").trim();
      const token = String(input.token || "").trim();
      const session = await sessionByToken(admin, sessionId, token);
      if (!session) return json({ success: false, error: "A conexão expirou ou foi encerrada." });
      await requireCaptureAccess(admin, session);
      if ((action === "send_location") !== (session.capture_context === "whatsapp")) return json({success:false,error:"Destino de captura inválido."},400);
      const latitude = input.latitude, longitude = input.longitude;
      if(action==="send_location" && (typeof latitude!=="number"||typeof longitude!=="number"||!Number.isFinite(latitude)||!Number.isFinite(longitude)||Math.abs(latitude)>90||Math.abs(longitude)>180))return json({success:false,error:"Localização inválida."},400);
      if(session.capture_context === "registration"||session.capture_context==="quote"||session.capture_context==="customer_request")return json({success:false,error:"Esta sessão recebe somente fotos."},400);
      // A sessão de nota fiscal recebe a chave de acesso ou a URL do QR Code (até 600 caracteres), nunca fotos.
      const serial = action==="send_location" ? `https://maps.google.com/?q=${latitude},${longitude}` : cleanSerial(input.serial, session.capture_context === "invoice" ? 600 : 160);
      if (!serial) return json({ success: false, error: session.capture_context === "invoice" ? "Leitura vazia." : "Número de série vazio." });
      const { error } = await admin.from("device_capture_events").insert({
        session_id: session.id,
        event_type: "serial",
        serial_value: serial,
      });
      if (error) throw error;
      await admin.from("device_capture_sessions").update({ last_seen_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", session.id);
      return json({ success: true, serial });
    }

    if (action === "upload_photo") {
      const sessionId = String(input.session_id || "").trim();
      const token = String(input.token || "").trim();
      const kind = String(input.kind || "").trim();
      const file = input.file;
      const session = await sessionByToken(admin, sessionId, token);
      if (!session) return json({ success: false, error: "A conexão expirou ou foi encerrada." });
      await requireCaptureAccess(admin, session);
      if (session.capture_context === "invoice") return json({ success: false, error: "Esta sessão recebe somente a leitura da nota fiscal." }, 400);
      if (session.capture_context === "whatsapp" && kind !== "equipment") return json({success:false,error:"Destino de mídia inválido."},400);
      if (kind !== "label" && kind !== "equipment") {
        return json({ success: false, error: "Tipo de foto inválido." });
      }
      if (!(file instanceof File)) return json({ success: false, error: "Nenhuma foto recebida." });
      const isVideo = ACCEPTED_VIDEO_TYPES.has(file.type);
      if (isVideo && (session.capture_context === "quote" || session.capture_context === "registration" || session.capture_context === "product" || session.capture_context === "customer_request")) {
        return json({ success: false, error: "Vídeos só podem ser enviados na captura da OS." });
      }
      if (!isVideo && !ACCEPTED_IMAGE_TYPES.has(file.type)) {
        return json({ success: false, error: "Formato não suportado. Use JPG, PNG, WebP, MP4, MOV ou WebM." });
      }
      if(session.capture_context==="whatsapp" && (isVideo ? file.type!=="video/mp4"||file.size>25*1024*1024 : !["image/jpeg","image/png"].includes(file.type)))return json({success:false,error:"Use fotos JPG/PNG ou vídeos MP4 de até 25 MB."},400);
      if (file.size <= 0 || file.size > (isVideo ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES)) {
        return json({ success: false, error: isVideo ? "O vídeo deve ter no máximo 50 MB." : "A foto deve ter no máximo 10 MB." });
      }

      const quoteItemId=String(input.quote_item_id||"").trim();
      if(session.capture_context==="quote"&&(!quoteItemId||!session.quote_targets.some(target=>target.id===quoteItemId)))return json({success:false,error:"Serviço fora da sessão de captura."},400);
      if(session.capture_context!=="quote"&&quoteItemId)return json({success:false,error:"Destino de foto inválido."},400);
      if (session.capture_context === "registration" && kind !== "label") return json({success:false,error:"Envie a foto do cadastro."},400);
      if (session.capture_context === "product" && kind !== "label") {
        return json({ success: false, error: "No cadastro de produto, envie apenas a foto da capa." });
      }
      // A retry after a lost HTTP response must not attach the same photo twice.
      const uploadId = String(input.upload_id || "").trim();
      if (uploadId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uploadId)) {
        return json({success:false,error:"Identificador de envio inválido."},400);
      }
      const path = `capture/${session.organization_id}/${session.id}/${uploadId || crypto.randomUUID()}.${extensionFor(file)}`;
      if (uploadId) {
        const {data:existing,error:existingError} = await admin.from("device_capture_events")
          .select("id,photo_kind,quote_item_id").eq("session_id",session.id).eq("event_type","photo").eq("storage_path",path).maybeSingle();
        if (existingError) throw existingError;
        if (existing) {
          if (existing.photo_kind !== kind || (existing.quote_item_id || "") !== quoteItemId) {
            return json({success:false,error:"O envio já está vinculado a outro destino."},409);
          }
          const {count:existingCount,error:countError} = await admin.from("device_capture_events")
            .select("id",{count:"exact",head:true}).eq("session_id",session.id).eq("event_type","photo");
          if (countError) throw countError;
          return json({success:true,is_video:isVideo,photo_count:session.capture_context==="product"?Number(session.product_photo_count||0):existingCount||0,has_cover:session.capture_context==="product"});
        }
      }
      let count = 0;
      if (session.capture_context === "product") {
        count = Number(session.product_photo_count || 0);
        if (count >= 4 && !session.product_has_cover) {
          return json({ success: false, error: "Limite de 4 fotos do produto atingido. Remova uma foto no computador." });
        }
      } else {
        // Fotos e vídeos têm limites independentes.
        let countQuery = admin.from("device_capture_events")
          .select("id", { count: "exact", head: true })
          .eq("session_id", session.id).eq("event_type", "photo");
        countQuery = isVideo ? countQuery.like("mime_type", "video/%") : countQuery.or("mime_type.is.null,mime_type.not.like.video/%");
        const result = await countQuery;
        if (result.error) throw result.error;
        count = result.count || 0;
        if (isVideo && count >= MAX_VIDEOS) {
          return json({ success: false, error: `Limite de ${MAX_VIDEOS} vídeos atingido nesta captura.` });
        }
        if(session.capture_context==="quote"&&session.service_order_id){
          const {data:received,error}=await admin.from("device_capture_events").select("id").eq("session_id",session.id).not("quote_received_at","is",null);
          if(error)throw error;
          if(received?.length){
            const {count:linked,error:linkError}=await admin.from("service_order_quote_photos").select("id",{count:"exact",head:true}).eq("service_order_id",session.service_order_id).eq("organization_id",session.organization_id).in("capture_event_id",received.map(row=>row.id));
            if(linkError)throw linkError;
            count=Math.max(0,count-received.length+(linked||0));
          }
        }
        const limit=session.capture_context==="quote"?20:MAX_PHOTOS;
        if (!isVideo && count >= limit) {
          return json({ success: false, error: `Limite de ${limit} fotos atingido nesta captura.` });
        }
      }

      const name = safeFileName(file.name || `foto.${extensionFor(file)}`);
      const { error: uploadError } = await admin.storage.from("service-images").upload(path, file, {
        contentType: file.type,
        cacheControl: "3600",
        upsert: false,
      });
      if (uploadError) throw uploadError;

      // A real close while a file is uploading must not create a new event in the closed draft.
      if (!(await sessionByToken(admin, sessionId, token))) {
        await admin.storage.from("service-images").remove([path]);
        return json({success:false,error:"A conexão expirou ou foi encerrada."});
      }
      const { error: eventError } = await admin.from("device_capture_events").insert({
        session_id: session.id,
        event_type: "photo",
        photo_kind: kind,
        quote_item_id:session.capture_context==="quote"?quoteItemId:null,
        storage_path: path,
        file_name: name,
        mime_type: file.type,
        size_bytes: file.size,
      });
      if (eventError) {
        await admin.storage.from("service-images").remove([path]);
        throw eventError;
      }
      const now = new Date().toISOString();
      const nextCount = session.capture_context === "product"
        ? Math.min(4, count + (session.product_has_cover ? 0 : 1))
        : count + 1;
      const sessionUpdate: Record<string, unknown> = { last_seen_at: now, updated_at: now };
      if (session.capture_context === "product") {
        sessionUpdate.product_photo_count = nextCount;
        sessionUpdate.product_has_cover = true;
      }
      const { error: updateError } = await admin.from("device_capture_sessions")
        .update(sessionUpdate).eq("id", session.id).eq("status", "active");
      if (updateError) throw updateError;
      if (isVideo) return json({ success: true, is_video: true, video_count: nextCount, photo_count: 0, has_cover: false });
      return json({ success: true, photo_count: nextCount, has_cover: session.capture_context === "product" ? true : false });
    }

    return json({ success: false, error: "Ação de captura inválida." });
  } catch (error) {
    console.error("[DEVICE CAPTURE]", error);
    return json({
      success: false,
      error: error instanceof Error ? error.message : "Erro inesperado na captura por celular.",
    }, 500);
  }
});

