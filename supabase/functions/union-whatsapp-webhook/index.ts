import { createClient } from "npm:@supabase/supabase-js@2.112.3";
import { contactCardsFromMessage, encodeContactCards, hasContactMessage } from "../_shared/whatsapp-contact-card.mjs";
import { directWhatsAppJid, verifiedAlternateJid, validPN, validLID } from "../_shared/whatsapp-verified-jid.mjs";
import { verifiedStorePairs, pendingLidPage } from "../_shared/whatsapp-lid-store.mjs";

// Public WuzAPI webhook. Per-channel HMAC-SHA256 signatures are preferred;
// existing high-entropy session-token digests are a temporary compatibility
// fallback while the VPS bridge is updated. Never accept unsigned events
// without a verified token or leak provider tokens via URL/logs.
const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const uuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const str = (value: unknown, max = 4000) => typeof value === "string" ? value.slice(0, max) : "";
const obj = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value)
  ? value as Record<string, unknown> : {};
const get = (value: Record<string, unknown>, ...keys: string[]) =>
  keys.map(key => value[key]).find(item => item !== undefined && item !== null);
const digest = async (value: string) => Array.from(new Uint8Array(
  await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
)).map(byte => byte.toString(16).padStart(2, "0")).join("");
const hmacHex = async (key: Uint8Array<ArrayBuffer> | string, value: string) => {
  const encoder = new TextEncoder();
  const bytes = typeof key === "string" ? encoder.encode(key) : key;
  const imported = await crypto.subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", imported, encoder.encode(value))))
    .map(byte => byte.toString(16).padStart(2, "0")).join("");
};
const constantTimeHexEqual = (left: string, right: string) => {
  if (!/^[a-f0-9]{64}$/i.test(left) || !/^[a-f0-9]{64}$/i.test(right)) return false;
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
};
// Go's url.Values.Encode sorts form keys before producing the HMAC input.
const canonicalForm = (input: string) => {
  // Go net/url.QueryEscape keeps ~ literal; URLSearchParams.toString() does
  // not. Exact byte equivalence matters for signatures on customer messages.
  const encoder = new TextEncoder();
  const encode = (value: string) => Array.from(encoder.encode(value)).map(byte =>
    (byte >= 65 && byte <= 90) || (byte >= 97 && byte <= 122)
      || (byte >= 48 && byte <= 57) || [45, 46, 95, 126].includes(byte)
      ? String.fromCharCode(byte)
      : byte === 32 ? "+" : "%" + byte.toString(16).toUpperCase().padStart(2, "0")
  ).join("");
  const entries = [...new URLSearchParams(input).entries()];
  entries.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  return entries.map(([key, value]) => encode(key) + "=" + encode(value)).join("&");
};
const dateOf = (value: unknown) => {
  if (typeof value === "number" && Number.isFinite(value)) {
    const d = new Date(value < 1e11 ? value * 1000 : value);
    return Number.isFinite(d.getTime()) ? d.toISOString() : new Date().toISOString();
  }
  if (typeof value === "string" && value.length < 64) {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 1000000000) return dateOf(numeric);
    const d = new Date(value);
    if (Number.isFinite(d.getTime())) return d.toISOString();
  }
  return new Date().toISOString();
};

Deno.serve(async request => {
  if (request.method !== "POST") return json({ ok: false }, 405);
  const channelId = new URL(request.url).searchParams.get("channel") || "";
  if (!uuid(channelId)) return json({ ok: false }, 404);
  let adminKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!adminKey) {
    try {
      const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
      adminKey = String(keys.default || Object.values(keys)[0] || "");
    } catch { /* Leave unconfigured rather than trust an invalid key. */ }
  }
  const url = Deno.env.get("SUPABASE_URL");
  if (!url || !adminKey) return json({ ok: false }, 503);
  const admin = createClient(url, adminKey, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const raw = await request.text();
    if (raw.length > 1024 * 1024) return json({ ok: true, ignored: "size" }, 202);
    let payload: Record<string, unknown>;
    let token = "";
    const contentType = request.headers.get("content-type") || "";
    if (contentType.includes("application/x-www-form-urlencoded")) {
      const form = new URLSearchParams(raw);
      token = form.get("token") || "";
      payload = obj(JSON.parse(form.get("jsonData") || "{}"));
    } else if (contentType.includes("application/json")) {
      payload = obj(JSON.parse(raw));
      token = str(payload.token, 256);
    } else return json({ ok: false }, 415);

    const providerSignature = str(request.headers.get("x-hmac-signature"), 128);
    let authenticated = false;
    if (providerSignature) {
      // Signed callbacks: don't permit fallback to weaker credentials on an
      // invalid signature. The same shared secret is already installed in
      // both the bridge service and the Supabase Edge Functions environment.
      const shared = Deno.env.get("UNION_WUZAPI_BRIDGE_SECRET")?.trim() || "";
      if (shared.length < 32 || !/^[a-f0-9]{64}$/i.test(providerSignature)) {
        return json({ ok: false }, 401);
      }
      const derivedKey = await hmacHex(shared, "union-whatsapp-webhook:v1:" + channelId);
      const signable = contentType.includes("application/x-www-form-urlencoded") ? canonicalForm(raw) : raw;
      const expected = await hmacHex(derivedKey, signable);
      authenticated = constantTimeHexEqual(expected, providerSignature);
      if (!authenticated) return json({ ok: false }, 401);
    } else if (/^[a-f0-9]{64}$/i.test(token)) {
      // Backwards-compatible signed-in session format. Existing probes and
      // current form callbacks remain supported without moving any secrets.
      const hash = await digest(token);
      const { data: registered, error: keyError } = await admin
        .from("union_whatsapp_webhook_keys").select("token_sha256")
        .eq("channel_id", channelId).maybeSingle();
      if (keyError || !registered) return json({ ok: false }, 401);
      authenticated = constantTimeHexEqual(registered.token_sha256, hash);
    }
    if (!authenticated) return json({ ok: false }, 401);

    const { data: channel, error: channelError } = await admin
      .from("whatsapp_channel_connections").select("organization_id,phone,state,webhook_ready,last_connected_at").eq("id", channelId).eq("provider", "wuzapi").maybeSingle();
    if (channelError || !channel) return json({ ok: false }, 404);
    // A technical WuzAPI channel can be paired with a different phone later.
    // Do not accept callbacks while disconnected or without a verified account.
    if(channel.state!=="connected" || !channel.webhook_ready ||
      !/^[0-9]{10,15}$/.test(String(channel.phone||"")))
      return json({ok:true,ignored:"inactive_channel"});
    const accountPhone=channel.phone;
    // Only channel-scoped, exact LIDs from authenticated messages or our own
    // pending rows may reach the globally stored Whatsmeow mapping.
    const lookupStore=async(lids:string[],timeoutMs:number)=>{
      if(!lids.length)return [];
      const secret=Deno.env.get("UNION_WUZAPI_BRIDGE_SECRET")?.trim()||"";
      const target=new URL(Deno.env.get("UNION_WUZAPI_BRIDGE_URL")||"");
      if(target.protocol!=="https:"||target.username||target.password||secret.length<32)throw Error("lid_bridge_unavailable");
      const body=JSON.stringify({action:"lid_resolve",organization_id:channel.organization_id,
        connection_id:channelId,account_phone:accountPhone,lid_jids:lids});
      const ts=String(Date.now()),nonce=crypto.randomUUID();
      const signature=await hmacHex(secret,ts+"."+nonce+"."+body);
      const response=await fetch(target,{method:"POST",redirect:"error",
        headers:{"Content-Type":"application/json","X-Union-Timestamp":ts,"X-Union-Nonce":nonce,"X-Union-Signature":signature},
        body,signal:AbortSignal.timeout(timeoutMs)});
      if(!response.ok)throw Error("lid_bridge_unavailable");
      const result=await response.json();
      if(result?.ok!==true)throw Error("lid_bridge_unavailable");
      return verifiedStorePairs(result.matches,lids);
    };
    const persistStore=async(pairs:{lid_jid:string;phone_jid:string}[])=>{
      if(!pairs.length)return [];
      const {data:active,error:channelCheckError}=await admin.from("whatsapp_channel_connections")
        .select("phone,last_connected_at,state,webhook_ready").eq("id",channelId)
        .eq("organization_id",channel.organization_id).eq("provider","wuzapi").maybeSingle();
      if(channelCheckError || active?.phone!==accountPhone || active?.last_connected_at!==channel.last_connected_at ||
        active?.state!=="connected" || !active?.webhook_ready)throw Error("lid_pairing_changed");
      const scope=()=>admin.from("union_whatsapp_verified_jid_aliases");
      const {error:insertError}=await scope().upsert(pairs.map(pair=>({organization_id:channel.organization_id,
        channel_id:channelId,account_phone:accountPhone,...pair,last_verified_at:new Date().toISOString()})),
        {onConflict:"channel_id,account_phone,lid_jid",ignoreDuplicates:true});
      if(insertError)throw insertError;
      const {data:stored,error:readError}=await scope().select("lid_jid,phone_jid")
        .eq("organization_id",channel.organization_id).eq("channel_id",channelId)
        .eq("account_phone",accountPhone).in("lid_jid",pairs.map(pair=>pair.lid_jid));
      if(readError)throw readError;
      const known=new Map((stored||[]).map(row=>[row.lid_jid,row.phone_jid]));
      const accepted=pairs.filter(pair=>known.get(pair.lid_jid)===pair.phone_jid);
      // Idempotent retry also re-runs reconciliation after a collision was reviewed.
      // Bounded parallelism avoids 50 serial database round trips.
      for(let i=0;i<accepted.length;i+=10) {
        const results=await Promise.all(accepted.slice(i,i+10).map(pair=>scope().update({last_verified_at:new Date().toISOString()})
          .eq("organization_id",channel.organization_id).eq("channel_id",channelId)
          .eq("account_phone",accountPhone).eq("lid_jid",pair.lid_jid).eq("phone_jid",pair.phone_jid)));
        if(results.some(result=>result.error))throw Error("lid_reconcile_write_failed");
      }
      return accepted;
    };
    // Signed by our bridge, not by a browser. Cursor is only a pagination key:
    // the server selects pending rows, never accepts a list supplied by a caller.
    if(payload.type==="UnionLidReconcile"){
      if(!providerSignature || !contentType.includes("application/json") ||
        payload.organization_id!==channel.organization_id ||
        typeof payload.timestamp!=="number" || Math.abs(Date.now()-payload.timestamp)>60000 ||
        !(payload.cursor==="" || (typeof payload.cursor==="string" && validLID(payload.cursor))))
        return json({ok:false},401);
      try {
        const pending=async(table:string)=>{
          const query=admin.from(table).select("chat_jid").eq("organization_id",channel.organization_id)
            .eq("channel_id",channelId).eq("account_phone",accountPhone).is("contact_phone",null)
            .like("chat_jid","%@lid").order("chat_jid").limit(50);
          const {data,error}=await (payload.cursor?query.gt("chat_jid",payload.cursor):query);
          if(error)throw error;
          return data||[];
        };
        const [contacts,conversations]=await Promise.all([pending("union_whatsapp_contacts"),pending("union_whatsapp_conversations")]);
        const {lids,next_cursor}=pendingLidPage(contacts,conversations);
        const accepted=await persistStore(await lookupStore(lids,12000));
        return json({ok:true,reconcile:true,checked:lids.length,mapped:accepted.length,next_cursor});
      }catch{
        console.warn("union-whatsapp-webhook: lid_reconcile_deferred");
        return json({ok:false,code:"lid_reconcile_deferred"},503);
      }
    }
    // Non-writing authenticated probe for verifying VPS-to-Supabase delivery.
    // It NEVER inserts a conversation or stores a test message.
    if (payload.type === "UnionProbe") return json({ ok: true, probe: "authenticated" });
    const eventType = str(get(payload, "type", "Type", "event"), 60);
    // Presence / typing are intentionally disabled. Ignore existing webhook
    // events without database writes until each VPS bridge is reconfigured.
    if(["Presence","events.Presence","ChatPresence","events.ChatPresence"].includes(eventType))
      return json({ok:true,ignored:"presence_disabled"});
    if (["ReadReceipt","events.ReadReceipt","Receipt","events.Receipt"].includes(eventType)) {
      // WuzAPI serializes receipts as { type:"ReadReceipt", state:"Delivered"
      // | "Read" | "ReadSelf", event:{ MessageIDs, Chat, Sender, Type } }.
      // The mere event name is NEVER proof that the recipient read a
      // message. Old logic treated a missing state as read: false blue ticks.
      const rawEvent = obj(get(payload, "event", "Event"));
      const compact = obj(get(payload, "data", "Data"));
      const state = str(get(payload,"state","State") ??
        get(compact,"state","State","type","Type") ??
        get(rawEvent,"state","State","type","Type"), 40).toLowerCase();
      if (state !== "delivered" && state !== "read")
        return json({ok:true,ignored:"unconfirmed_receipt_state"});
      const ids = get(rawEvent,"MessageIDs","messageIDs","messageIds","ids","IDs") ??
        get(compact,"MessageIDs","messageIDs","messageIds","ids","IDs");
      if (!Array.isArray(ids)) return json({ok:true,ignored:"invalid_receipt"});
      const uniqueIds = [...new Set(ids.filter((id): id is string =>
        typeof id === "string" && id.length > 0 && id.length <= 180))].slice(0,100);
      if (!uniqueIds.length) return json({ok:true,ignored:"empty_receipt"});
      // The receipt must reference a concrete recipient chat. Never match
      // bare message IDs across contacts, and never mark self-read as read.
      const jidValue = get(rawEvent,"Chat","chat") ?? get(compact,"Chat","chat");
      const jidObject = obj(jidValue);
      const chatUser=str(get(jidObject,"User","user"),30);
      const chatServer=str(get(jidObject,"Server","server"),40);
      const chatJid = typeof jidValue==="string" ? str(jidValue,160) :
        chatUser && chatServer ? chatUser+"@"+chatServer : "";
      if (!/^[0-9]{5,20}@(s\.whatsapp\.net|lid)$/.test(chatJid))
        return json({ok:true,ignored:"invalid_receipt_chat"});
      const {data:conversation,error:conversationError}=await admin.from("union_whatsapp_conversations")
        .select("id").eq("organization_id",channel.organization_id)
        .eq("channel_id",channelId).eq("account_phone",accountPhone).eq("chat_jid",chatJid).maybeSingle();
      if(conversationError) throw conversationError;
      let receiptThread=conversation;
      // A PN receipt may arrive for a canonical LID thread (verified phone only).
      if(!receiptThread && chatJid.endsWith("@s.whatsapp.net")){
        const {data:byPhone,error:byPhoneError}=await admin.from("union_whatsapp_conversations")
          .select("id").eq("organization_id",channel.organization_id)
          .eq("channel_id",channelId).eq("account_phone",accountPhone)
          .eq("contact_phone",chatJid.split("@")[0]).order("last_message_at",{ascending:false}).limit(1);
        if(byPhoneError)throw byPhoneError;
        receiptThread=byPhone?.[0]||null;
      }
      if(!receiptThread) return json({ok:true,ignored:"unknown_receipt_chat"});
      let query = admin.from("union_whatsapp_messages")
        .update({delivery_status:state==="read"?"read":"delivered"})
        .eq("organization_id",channel.organization_id).eq("channel_id",channelId).eq("account_phone",accountPhone)
        .eq("conversation_id",receiptThread.id)
        .eq("direction","outgoing").in("provider_message_id",uniqueIds);
      // Apply only forward transitions in the UPDATE itself. Replayed receipts
      // must not write unchanged rows, and legacy NULL statuses can advance.
      query=query.or(state==="read"
        ? "delivery_status.is.null,delivery_status.in.(sent,delivered)"
        : "delivery_status.is.null,delivery_status.in.(sent)");
      const {error:receiptError}=await query;
      if(receiptError) throw receiptError;
      return json({ok:true});
    }
    if (eventType !== "Message" && eventType !== "events.Message") return json({ ok: true, ignored: "event_type" });

    // WuzAPI versions expose either {type:"Message",event:{Info,Message}}
    // or {event:"Message",data:{id,chat,message,...}}.
    const event = obj(get(payload, "event", "Event"));
    const compact = obj(get(payload, "data", "Data"));
    const info = Object.keys(compact).length > 0 ? compact : obj(get(event, "Info", "info"));
    const message = Object.keys(compact).length > 0
      ? obj(get(compact, "message", "Message"))
      : obj(get(event, "Message", "message"));
    const providerMessageId = str(get(info, "ID", "Id", "id"), 180);
    // Whatsmeow may serialize the JID either as a string or a {User,Server}
    // object, and some WuzAPI versions use RemoteJid rather than Chat.
    const chatValue = get(info, "Chat", "chat", "RemoteJid", "RemoteJID", "remoteJid", "remoteJID");
    const chatJid = directWhatsAppJid(chatValue);
    // First stage is direct conversations only; do not misclassify groups,
    // statuses, broadcasts or WhatsApp newsletter traffic.
    if (!providerMessageId || !/^\d{5,20}@(s\.whatsapp\.net|lid)$/.test(chatJid)) {
      return json({ ok: true, ignored: "unsupported_chat" });
    }
    const isFromMe = get(info, "IsFromMe", "isFromMe", "fromMe") === true;
    const typeHint = message.stickerMessage || message.StickerMessage ? "sticker"
      : message.imageMessage || message.ImageMessage ? "image"
      : message.videoMessage || message.VideoMessage ? "video"
      : message.audioMessage || message.AudioMessage ? "audio"
      : message.documentMessage || message.DocumentMessage ? "file"
      : message.locationMessage || message.LocationMessage || message.liveLocationMessage || message.LiveLocationMessage ? "location"
      : hasContactMessage(message) ? "contact" : "text";
    const extended = obj(get(message, "extendedTextMessage", "ExtendedTextMessage"));
    const media = obj(get(message, "imageMessage", "ImageMessage", "videoMessage", "VideoMessage", "audioMessage", "AudioMessage", "documentMessage", "DocumentMessage", "stickerMessage", "StickerMessage"));
    const body = str(get(message, "conversation", "Conversation") ?? get(extended, "text", "Text") ?? get(media, "caption", "Caption"), 4000);
    // WhatsApp locations are coordinates, not downloadable media. Preserve the
    // position plus optional human labels without adding a DB column or a fetch.
    // The geo:lat,lng text contract is rendered only for message_type="location".
    const locationPayload=obj(get(message,"locationMessage","LocationMessage","liveLocationMessage","LiveLocationMessage"));
    const locationCoordinate=(value:unknown):number =>
      typeof value==="number" ? value :
      typeof value==="string" && value.trim()!=="" ? Number(value) : Number.NaN;
    const latitude=locationCoordinate(get(locationPayload,"degreesLatitude","DegreesLatitude","latitude","Latitude"));
    const longitude=locationCoordinate(get(locationPayload,"degreesLongitude","DegreesLongitude","longitude","Longitude"));
    const validLocation=Number.isFinite(latitude)&&Number.isFinite(longitude)&&
      Math.abs(latitude)<=90&&Math.abs(longitude)<=180;
    const locationName=str(get(locationPayload,"name","Name"),140).replaceAll(String.fromCharCode(13)," ").replaceAll(String.fromCharCode(10)," ").trim();
    const locationAddress=str(get(locationPayload,"address","Address"),240).replaceAll(String.fromCharCode(13)," ").replaceAll(String.fromCharCode(10)," ").trim();
    // Um ou vários contatos (vCard): o corpo guarda os cartões para a tela desenhar nome, telefones e ações.
    const contactCards = typeHint === "contact" ? contactCardsFromMessage(message) : [];
    const contactBody = contactCards.length ? encodeContactCards(contactCards) : body;
    const locationBody=validLocation ? "geo:"+latitude+","+longitude+"\n"+locationName+"\n"+locationAddress : body;
    // Whatsmeow quote metadata is carried inside ExtendedTextMessage or the
    // corresponding media caption. Never use arbitrary quoted URLs or JIDs.
    const context=obj(get(extended,"contextInfo","ContextInfo") ??
      get(media,"contextInfo","ContextInfo") ?? get(message,"contextInfo","ContextInfo"));
    const quoteId=str(get(context,"stanzaID","stanzaId","StanzaID","StanzaId"),180);
    const quotedPayload=obj(get(context,"quotedMessage","QuotedMessage"));
    const quotedExtended=obj(get(quotedPayload,"extendedTextMessage","ExtendedTextMessage"));
    const quotedMedia=obj(get(quotedPayload,"imageMessage","ImageMessage","videoMessage","VideoMessage",
      "audioMessage","AudioMessage","documentMessage","DocumentMessage","stickerMessage","StickerMessage"));
    const quotedType=quotedPayload.imageMessage||quotedPayload.ImageMessage?"image":
      quotedPayload.audioMessage||quotedPayload.AudioMessage?"audio":
      quotedPayload.videoMessage||quotedPayload.VideoMessage?"video":
      quotedPayload.documentMessage||quotedPayload.DocumentMessage?"file":
      quotedPayload.stickerMessage||quotedPayload.StickerMessage?"sticker":"text";
    const quotedPreview=str(get(quotedPayload,"conversation","Conversation") ??
      get(quotedExtended,"text","Text") ??
      get(quotedMedia,"caption","Caption"),400).trim();
    // Codigos de autenticacao enviados pela ponte da Union nao sao atendimentos.
    // A mensagem exata e reconhecida SOMENTE quando foi enviada por nossa conta.
    // Nunca criar conversa, registrar o OTP ou expo-lo aos operadores.
    if (isFromMe && typeHint === "text" &&
        /^Artvideo: seu codigo de acesso e [0-9]{6}\. Valido por 30 minutos\. Nao compartilhe\.$/.test(body)) {
      return json({ok:true,ignored:"customer_auth_otp"});
    }
    // Notificações automáticas (ex.: senha do Union Senhas) são enviadas pela ponte com um Id reservado em
    // union_whatsapp_system_notifications ANTES do envio. O eco dessa mensagem NUNCA vira conversa, mensagem,
    // protocolo ou fila: criar a conversa abriria protocolo histórico e a mensagem exigiria protocolo.
    // A busca é restrita à empresa e ao canal do webhook autenticado.
    if (isFromMe && /^[A-Za-z0-9_-]{4,180}$/.test(providerMessageId)) {
      const {data:systemNotification,error:systemNotificationError}=await admin
        .from("union_whatsapp_system_notifications").select("id")
        .eq("organization_id",channel.organization_id).eq("channel_id",channelId)
        .or("provider_message_id.eq."+providerMessageId+",confirmed_provider_message_id.eq."+providerMessageId)
        .limit(1).maybeSingle();
      if(systemNotificationError)throw systemNotificationError;
      if(systemNotification)return json({ok:true,ignored:"system_notification"});
    }
    // WuzAPI can emit a sent/echo envelope without an actual message body.
    // These blank "text" events previously created a phantom contact and
    // made one incoming message look like two separate conversations.
    if (typeHint === "text" && !body.trim()) {
      return json({ ok: true, ignored: "empty_text_event" });
    }
    const displayText = body || ({ image: "Imagem", video: "Vídeo", audio: "Áudio", file: "Documento", location: "Localização", contact: "Contato", sticker:"Figurinha" }[typeHint] || "Mensagem");
    const mediaKind=["image","audio","video","file","sticker"].includes(typeHint);
    const mime=str(get(media,"mimetype","Mimetype","mimeType","MimeType"),160);
    // Preserve Unicode/Latin letters in attachment names. Previously
    // double-escaped Unicode property classes stripped most characters.
    const originalName=str(get(media,"fileName","FileName","filename"),180)
      .replace(/[^\p{L}\p{N}._() -]/gu,"").trim().slice(0,160);
    const fileLength=Number(get(media,"fileLength","FileLength","fileSize","FileSize") || 0);
    const providerUrl=str(get(media,"URL","Url","url"),2000);
    const directPath=str(get(media,"directPath","DirectPath"),1800);
    // Whatsmeow commonly supplies DirectPath but no URL for stickers.
    // Use only a CDN-relative WhatsApp media path from an authenticated webhook.
    // This is an internal descriptor, NEVER a browser-accessible media link.
    const validDirectPath=/^\/(?:o[0-9]+\/)?v\//.test(directPath) &&
      !directPath.startsWith("//") && !/[\\#\u0000-\u001f]/.test(directPath) &&
      !directPath.includes("://") && directPath.length<=1800;
    const fileUrl=validDirectPath ? "https://mmg.whatsapp.net"+directPath : providerUrl;
    const mediaKey=str(get(media,"mediaKey","MediaKey"),512);
    const fileHash=str(get(media,"fileSHA256","FileSHA256"),512);
    const fileEncHash=str(get(media,"fileEncSHA256","FileEncSHA256"),512);
    // Videos commonly exceed the old 5 MiB limit. The private Storage bucket
    // allows 25 MiB; retain encrypted provider descriptors for videos up to
    // 20 MiB and download lazily when an operator opens them.
    const maxMediaBytes=typeHint==="video" || typeHint==="file" ? 20*1048576 : 5*1048576;
    let validMedia=false;
    try {
      const addr=new URL(fileUrl);
      validMedia=mediaKind && addr.protocol==="https:" &&
        (addr.hostname==="whatsapp.net" || addr.hostname.endsWith(".whatsapp.net") ||
          addr.hostname==="fbcdn.net" || addr.hostname.endsWith(".fbcdn.net")) &&
        !addr.username && !addr.password && !addr.port && !addr.hash &&
        Number.isSafeInteger(fileLength) && fileLength>0 && fileLength<=maxMediaBytes && Boolean(mediaKey && fileHash && mime);
    } catch { /* A media thumbnail alone is not a decryptable attachment. */ }
    if(typeHint==="video" && !validMedia) {
      // Record only diagnostic flags; never log a JID, media key or CDN URL.
      console.warn("union-whatsapp-webhook video_descriptor_rejected", {
        has_url:Boolean(providerUrl || validDirectPath),
        has_key:Boolean(mediaKey),has_sha:Boolean(fileHash),has_mime:Boolean(mime),
        size_known:fileLength>0,oversize:fileLength>maxMediaBytes,
      });
    }
    if(typeHint==="file" && !validMedia) {
      // Metadata only: no file names, phones, URLs or cryptographic keys in logs.
      // Allows diagnosing missing WhatsApp descriptors without downloading media.
      console.warn("union-whatsapp-webhook document_descriptor_rejected", {
        has_url:Boolean(providerUrl || validDirectPath),
        has_key:Boolean(mediaKey),has_sha:Boolean(fileHash),has_mime:Boolean(mime),
        size_known:fileLength>0,oversize:fileLength>maxMediaBytes,
      });
    }
    if(typeHint==="sticker" && !validMedia) {
      // Log presence flags only: never log media URLs, keys, hashes or JIDs.
      console.warn("union-whatsapp-webhook sticker_media_descriptor_missing", {
        direct_path:validDirectPath, url:Boolean(providerUrl), size:fileLength>0,
        media_key:Boolean(mediaKey), sha256:Boolean(fileHash), mime:Boolean(mime),
      });
    }
    // PushName on IsFromMe events identifies OUR OWN WhatsApp account,
    // not the recipient. Never assign it to the conversation contact.
    const name = isFromMe ? "" : str(get(info, "PushName", "pushName") || "", 160).trim();
    const timestamp = dateOf(get(info, "Timestamp", "timestamp"));
    // Discard delayed/replayed messages from a pairing that ended before
    // this number became the active account. Do not import old events into B.
    const pairedAt=Date.parse(String(channel.last_connected_at||""));
    if(Number.isFinite(pairedAt) && Date.parse(timestamp)+120_000<pairedAt)
      return json({ok:true,ignored:"before_active_account_pairing"});

    // WhatsApp privacy JIDs (@lid) aren't phone numbers. Only fill a real
    // number when Whatsmeow provides a verified alternate phone JID.
    const altJid = verifiedAlternateJid(info,chatJid,isFromMe);
    let verifiedLid=validLID(chatJid)&&validPN(altJid)?chatJid:
      validPN(chatJid)&&validLID(altJid)?altJid:"";
    const verifiedPN=validLID(chatJid)&&validPN(altJid)?altJid:
      validPN(chatJid)&&validLID(altJid)?chatJid:"";
    let savedVerifiedPhone="";
    if(verifiedLid&&verifiedPN){
      // Keep pre-existing conflicting aliases for explicit review, never overwrite.
      const {error:aliasError}=await admin.from("union_whatsapp_verified_jid_aliases")
        .upsert({organization_id:channel.organization_id,channel_id:channelId,
          account_phone:accountPhone,lid_jid:verifiedLid,phone_jid:verifiedPN,
          last_verified_at:new Date().toISOString()},
          {onConflict:"channel_id,account_phone,lid_jid",ignoreDuplicates:true});
      if(aliasError)throw aliasError;
      const {data:stored,error:storedError}=await admin.from("union_whatsapp_verified_jid_aliases")
        .select("phone_jid").eq("organization_id",channel.organization_id)
        .eq("channel_id",channelId).eq("account_phone",accountPhone).eq("lid_jid",verifiedLid).maybeSingle();
      if(storedError)throw storedError;
      if(stored?.phone_jid===verifiedPN)savedVerifiedPhone=verifiedPN;
      else verifiedLid="";
    }else if(validLID(chatJid)){
      const {data:alias,error:aliasError}=await admin.from("union_whatsapp_verified_jid_aliases")
        .select("phone_jid").eq("organization_id",channel.organization_id)
        .eq("channel_id",channelId).eq("account_phone",accountPhone)
        .eq("lid_jid",chatJid).maybeSingle();
      if(aliasError)throw aliasError;
      savedVerifiedPhone=validPN(String(alias?.phone_jid||""))?String(alias.phone_jid):"";
      if(!savedVerifiedPhone){
        // Older/temporarily unavailable bridge must not interrupt messages.
        try{
          const result=await persistStore(await lookupStore([chatJid],3500));
          savedVerifiedPhone=result[0]?.phone_jid||"";
        }catch{ console.warn("union-whatsapp-webhook: lid_lookup_deferred"); }
      }
    }
    if(validLID(chatJid)&&savedVerifiedPhone){
      // The DB trigger left conflicting rows unfilled; don't bypass it.
      const candidate=savedVerifiedPhone.split("@")[0];
      const exactLid=async(table:string)=>{
        const {data,error}=await admin.from(table).select("contact_phone")
          .eq("organization_id",channel.organization_id).eq("channel_id",channelId)
          .eq("account_phone",accountPhone).eq("chat_jid",chatJid).maybeSingle();
        if(error)throw error;
        return data;
      };
      const [contact,conversation]=await Promise.all([exactLid("union_whatsapp_contacts"),exactLid("union_whatsapp_conversations")]);
      if([contact,conversation].some(row=>row && row.contact_phone!==candidate))savedVerifiedPhone="";
    }
    const phoneJid=validPN(chatJid)?chatJid:savedVerifiedPhone;
    const candidatePhone=phoneJid.split("@")[0];
    const phone=/^[0-9]{10,15}$/.test(candidatePhone)?candidatePhone:null;
    const org = channel.organization_id;
    // Accept only authenticated alternate JIDs or exact provider-store evidence.
    // We never guess numbers from a public profile or an @lid value.
    const possibleJids=[...new Set([chatJid,phoneJid,verifiedLid].filter(Boolean))];
    const {data:storedNames,error:contactError}=await admin.from("union_whatsapp_contacts")
      .select("chat_jid,contact_phone,display_name,device_name,imported_name,profile_name,wuzapi_verified_saved")
      .eq("organization_id",org).eq("channel_id",channelId).eq("account_phone",accountPhone)
      .in("chat_jid",possibleJids);
    if(contactError)throw contactError;
    const orderedNames=[...(storedNames||[])].sort((a,b)=>{
      const rank=(r:typeof a)=>(r.display_name?3:r.device_name?2:r.wuzapi_verified_saved&&r.imported_name?1:0);
      return rank(b)-rank(a) || Number(b.chat_jid===chatJid)-Number(a.chat_jid===chatJid);
    });
    const savedContact=orderedNames[0];
    const preferredContactName=String(savedContact?.display_name ||
      savedContact?.device_name ||
      (savedContact?.wuzapi_verified_saved?savedContact.imported_name:null) || "").trim();
    // Callback repetido sob outro JID nunca abre uma conversa vazia.
    const {data:existingMessage,error:messageLookupError}=await admin.from("union_whatsapp_messages")
      .select("id").eq("channel_id",channelId).eq("account_phone",accountPhone)
      .eq("provider_message_id",providerMessageId).maybeSingle();
    if(messageLookupError)throw messageLookupError;
    if(existingMessage) {
      // Um webhook anterior pode ter gravado a mensagem e falhado ao salvar
      // a mídia (por exemplo, constraint antiga sem 'sticker'). Quando o
      // WuzAPI reenviar o MESMO evento assinado, repare somente o descritor.
      // Não abra protocolo, altere a fila ou incremente não lidas.
      if(validMedia && mediaKind && !isFromMe) {
        const {data:knownRef,error:knownRefError}=await admin.from("union_whatsapp_inbound_media_refs")
          .select("message_id").eq("message_id",existingMessage.id)
          .eq("organization_id",org).eq("channel_id",channelId).maybeSingle();
        if(knownRefError)throw knownRefError;
        if(!knownRef) {
          const {error:refRepairError}=await admin.from("union_whatsapp_inbound_media_refs")
            .upsert({
              message_id:existingMessage.id,organization_id:org,channel_id:channelId,
              mime_type:mime,file_url:fileUrl,media_key:mediaKey,
              file_sha256:fileHash,file_enc_sha256:fileEncHash||null,
              file_length:fileLength,media_type:typeHint,file_name:originalName||null,
            },{onConflict:"message_id"});
          if(refRepairError)throw refRepairError;
          const {error:availabilityError}=await admin.from("union_whatsapp_messages")
            .update({media_available:true,media_mime:mime})
            .eq("id",existingMessage.id).eq("organization_id",org)
            .eq("channel_id",channelId).eq("account_phone",accountPhone);
          if(availabilityError)throw availabilityError;
          return json({ok:true,repaired:"media_reference"});
        }
      }
      return json({ok:true,ignored:"already_synced"});
    }

    // Prefer the existing thread for an EXACT, provider-verified phone.
    // PN and LID can be two identities for the same WhatsApp user.
    const scopedThreads=()=>admin.from("union_whatsapp_conversations")
      .select("id,last_message_at,unread_count,contact_name,status,chat_jid,contact_phone,assigned_to")
      .eq("channel_id",channelId).eq("account_phone",accountPhone).eq("organization_id",org);
    const {data:exact,error:exactError}=await scopedThreads().eq("chat_jid",chatJid).maybeSingle();
    if(exactError)throw exactError;
    let thread=exact;
    // Eventos LID antigos podem ter aberto uma conversa fantasma sem
    // mensagens, antes de termos o alias verificado. Reaproveitar a
    // conversa PN existente, nunca fundir duas conversas com histórico.
    const emptyLid=Boolean(exact && chatJid.endsWith("@lid") &&
      !exact.last_message_at && !exact.assigned_to &&
      (exact.status==="waiting" || exact.status==="abandoned"));
    if((!thread||emptyLid)&&phone){
      const {data:byPn,error:byPnError}=await scopedThreads().eq("chat_jid",phoneJid).maybeSingle();
      if(byPnError)throw byPnError;
      if(byPn)thread=byPn;
      else {
        const {data:byPhone,error:byPhoneError}=await scopedThreads()
          .eq("contact_phone",phone).order("last_message_at",{ascending:false}).limit(2);
        if(byPhoneError)throw byPhoneError;
        if(byPhone?.length===1)thread=byPhone[0];
      }
    }
    if(!thread && validPN(chatJid)){
      // Caminho inverso: o provedor pode enviar a primeira mensagem
      // como LID e as seguintes somente com PN.
      const {data:matches,error:aliasError}=await admin
        .from("union_whatsapp_verified_jid_aliases").select("lid_jid")
        .eq("organization_id",org).eq("channel_id",channelId)
        .eq("account_phone",accountPhone).eq("phone_jid",chatJid).limit(2);
      if(aliasError)throw aliasError;
      if(matches?.length===1){
        const {data:byLid,error:lidError}=await scopedThreads()
          .eq("chat_jid",String(matches[0].lid_jid)).maybeSingle();
        if(lidError)throw lidError;
        if(byLid)thread=byLid;
      }
    }
    if(!thread){
      const {error:ensureError}=await admin.from("union_whatsapp_conversations")
        .upsert({
          organization_id:org,channel_id:channelId,account_phone:accountPhone,chat_jid:chatJid,
          contact_name:preferredContactName||name||(phone||"Contato WhatsApp"),
          contact_phone:phone,
          // Envio pelo aparelho: armazenar histórico sem gerar fila.
          status:isFromMe?"finished":"waiting",
        },{onConflict:"channel_id,account_phone,chat_jid",ignoreDuplicates:true});
      if(ensureError)throw ensureError;
      const {data:newThread,error:threadError}=await scopedThreads().eq("chat_jid",chatJid).single();
      if(threadError || !newThread)throw threadError||Error("conversation_missing");
      thread=newThread;
    }
    // Backfill only Whatsmeow-verified phone aliases on existing LID
    // conversations. This permits later VCF matching without merging chats.
    if(thread.chat_jid.endsWith("@lid") && phone) {
      const {error:phoneError}=await admin.from("union_whatsapp_conversations")
        .update({contact_phone:phone}).eq("id",thread.id)
        .eq("organization_id",org).is("contact_phone",null);
      if(phoneError)throw phoneError;
    }

    // Uma nova mensagem após o encerramento inicia OUTRO protocolo, mantendo
    // a mesma conversa e todo o histórico. Duplicatas nunca reabrem atendimento.
    if(!isFromMe && (thread.status==="finished" || thread.status==="abandoned")){
      const {data:alreadySaved,error:duplicateError}=await admin.from("union_whatsapp_messages")
        .select("id").eq("channel_id",channelId).eq("account_phone",accountPhone)
        .eq("provider_message_id",providerMessageId).maybeSingle();
      if(duplicateError)throw duplicateError;
      if(!alreadySaved){
        const {data:reopened,error:reopenError}=await admin.from("union_whatsapp_conversations")
          .update({status:"waiting",assigned_to:null,updated_at:new Date().toISOString()})
          .eq("id",thread.id).eq("organization_id",org)
          .in("status",["finished","abandoned"]).select("id").maybeSingle();
        if(reopenError)throw reopenError;
        if(reopened)thread={...thread,status:"waiting"};
      }
    }

    let replyMetadata:Record<string,unknown>={};
    if(quoteId && /^[a-zA-Z0-9_-]{4,180}$/.test(quoteId) && quoteId!==providerMessageId){
      // A quoted message is looked up only within this exact company, channel,
      // WhatsApp account and conversation. Do not cross-link other tenants.
      const {data:original,error:quotedError}=await admin.from("union_whatsapp_messages")
        .select("direction,message_type,body_text")
        .eq("organization_id",org).eq("channel_id",channelId).eq("account_phone",accountPhone)
        .eq("conversation_id",thread.id).eq("provider_message_id",quoteId).maybeSingle();
      if(quotedError)throw quotedError;
      const resolvedType=String(original?.message_type||quotedType);
      const fallbackLabel=({image:"Imagem",audio:"Áudio",video:"Vídeo",file:"Documento",sticker:"Figurinha",location:"Localização"} as Record<string,string>)[resolvedType] || "Mensagem";
      replyMetadata={
        reply_to_provider_message_id:quoteId,
        reply_to_text:resolvedType==="location" ? fallbackLabel : String(original?.body_text||quotedPreview||fallbackLabel).slice(0,400),
        reply_to_message_type:resolvedType,
        reply_to_direction:original?.direction||null,
      };
    }
    const { data: inserted, error: messageError } = await admin.from("union_whatsapp_messages")
      .upsert({
        organization_id: org, channel_id: channelId, account_phone:accountPhone, conversation_id: thread.id,
        provider_message_id: providerMessageId, direction: isFromMe ? "outgoing" : "incoming",
        message_type: typeHint, body_text: typeHint==="location" ? locationBody : typeHint==="contact" ? contactBody : body, sender_name: name || null, sent_at: timestamp,
        delivery_status: isFromMe ? "sent" : null,
        origin:isFromMe?"whatsapp_device":"whatsapp_contact",
        media_name:mediaKind ? (originalName || null) : null,
        media_mime:mediaKind ? (mime || null) : null,
        media_available:validMedia,
        ...replyMetadata,
      }, { onConflict: "channel_id,account_phone,provider_message_id", ignoreDuplicates: true })
      .select("id").maybeSingle();
    if (messageError) throw messageError;
    if(validMedia && !isFromMe) {
      const existingId=inserted?.id || (await admin.from("union_whatsapp_messages")
        .select("id").eq("channel_id",channelId).eq("account_phone",accountPhone).eq("provider_message_id",providerMessageId)
        .maybeSingle()).data?.id;
      if(existingId) {
        const {error:descriptorError}=await admin.from("union_whatsapp_inbound_media_refs")
          .upsert({
            message_id:existingId,organization_id:org,channel_id:channelId,
            mime_type:mime,file_url:fileUrl,media_key:mediaKey,file_sha256:fileHash,
            file_enc_sha256:fileEncHash || null,file_length:fileLength,
            media_type:typeHint,file_name:originalName || null,
          },{onConflict:"message_id"});
        if(descriptorError) throw descriptorError;
      }
    }
    if (inserted) {
      // Uma mensagem recebida cria automaticamente o contato na agenda da
      // empresa/conta correta. Nunca importar participantes de grupos, mensagens
      // próprias ou eventos duplicados. PN/LID só são relacionados quando o
      // próprio WhatsApp confirmou o alias; nomes manuais nunca são substituídos.
      if (!isFromMe) {
        const contactJid=savedContact?.chat_jid || phoneJid || chatJid;
        const known=storedNames?.find(item=>item.chat_jid===contactJid);
        if (!known) {
          const {error:contactInsertError}=await admin.from("union_whatsapp_contacts")
            .upsert({
              organization_id:org,channel_id:channelId,account_phone:accountPhone,
              chat_jid:contactJid,contact_phone:phone||null,
              profile_name:name||null,updated_at:new Date().toISOString(),
            },{onConflict:"channel_id,account_phone,chat_jid",ignoreDuplicates:true});
          if(contactInsertError)throw contactInsertError;
        } else {
          const patch:Record<string,unknown>={};
          if(name && name!==known.profile_name)patch.profile_name=name;
          if(phone && !known.contact_phone)patch.contact_phone=phone;
          if(Object.keys(patch).length){
            patch.updated_at=new Date().toISOString();
            const {error:contactUpdateError}=await admin.from("union_whatsapp_contacts")
              .update(patch).eq("organization_id",org).eq("channel_id",channelId)
              .eq("account_phone",accountPhone).eq("chat_jid",contactJid);
            if(contactUpdateError)throw contactUpdateError;
          }
        }
      }
      // Do not let delayed historical events replace the latest preview.
      const later = !thread.last_message_at || new Date(timestamp) >= new Date(thread.last_message_at);
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (later) { patch.last_message = displayText; patch.last_message_at = timestamp; }
      if (!isFromMe) {
        patch.unread_count = Math.min(Number(thread.unread_count || 0) + 1, 2147483647);
      }
      if(preferredContactName && thread.contact_name!==preferredContactName) {
        patch.contact_name=preferredContactName;
      } else if(!preferredContactName && !isFromMe && name &&
        (thread.contact_name === (phone || "Contato WhatsApp") ||
         thread.contact_name === "Contato WhatsApp")) patch.contact_name=name;
      const { error: updateError } = await admin.from("union_whatsapp_conversations")
        .update(patch).eq("id", thread.id).eq("organization_id", org);
      if (updateError) throw updateError;
    }
    return json({ ok: true });
  } catch (error) {
    console.error("union-whatsapp-webhook:", error instanceof SyntaxError ? "invalid_json" : "processing_failed");
    return json({ ok: false }, 500);
  }
});
