import { createClient } from "npm:@supabase/supabase-js@2.112.3";
import { cachedWhatsAppAvatar } from "./avatar-cache.ts";

// Padrões espelhados no catálogo SQL: overrides por empresa são lidos em uma só consulta.
const WHATSAPP_ROLE_DEFAULTS: Record<string,[boolean,boolean]> = {
  view_all:[true,false],
  view_assigned:[true,true],
  view_queues:[true,true],
  assume:[false,true],
  start:[false,true],
  start_new_conversation:[false,true],
  send:[false,true],
  transfer:[true,true],
  return_queue:[true,true],
  finish:[true,true],
  reopen:[true,false],
  manage_operators:[true,false],
  manage_queues:[true,false],
  manage_groups:[true,false],
  view_contacts:[true,true],
  manage_contacts:[true,true],
  create_contacts:[true,true],
  import_contacts:[true,false],
  view_history:[true,false],
  link_orders:[true,false],
  collaborate:[true,true],
};

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization,apikey,x-client-info,content-type",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
};
const json = (payload: unknown, status=200) => new Response(JSON.stringify(payload), {
  status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const uuid = (v: unknown) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(v ?? ""));
const encoder = new TextEncoder();
const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer)).map(b=>b.toString(16).padStart(2,"0")).join("");
const sha256 = async (text: string) => hex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
const envKey = (oldName: string, modernName: string) => {
  const oldValue = Deno.env.get(oldName);
  if (oldValue) return oldValue;
  try {
    const data = JSON.parse(Deno.env.get(modernName) || "{}");
    return String(data.default || Object.values(data)[0] || "");
  } catch { return ""; }
};
type ShortcutGrant={org:string;actor:string;channel:string;account:string;phone:string;threadPhone?:string;thread:string|null;orderId?:string;exp:number};
const shortcutPhone=(value:unknown)=>{const digits=String(value||"").replace(/\D/g,"");return digits.length===10||digits.length===11?"55"+digits:digits;};
async function shortcutKey(secret:string){return crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);}
async function issueShortcutGrant(secret:string,grant:Omit<ShortcutGrant,"exp">){
 const payload=btoa(JSON.stringify({...grant,exp:Date.now()+2*60*60*1000}));
 const sig=hex(await crypto.subtle.sign("HMAC",await shortcutKey(secret),encoder.encode("whatsapp-shortcut-v1:"+payload)));
 return payload+"."+sig;
}
async function readShortcutGrant(secret:string,token:unknown,org:string,actor:string):Promise<ShortcutGrant|null>{
 if(typeof token!=="string"||token.length>2048)return null;
 try{
  const [payload,sig,extra]=token.split(".");
  if(extra!==undefined||!/^[a-f0-9]{64}$/.test(sig||""))return null;
  const bytes=Uint8Array.from(sig.match(/../g)!,v=>parseInt(v,16));
  if(!await crypto.subtle.verify("HMAC",await shortcutKey(secret),bytes,encoder.encode("whatsapp-shortcut-v1:"+payload)))return null;
  const grant=JSON.parse(atob(payload)) as ShortcutGrant;
  return grant.org===org&&grant.actor===actor&&grant.exp>Date.now()?grant:null;
 }catch{return null;}
}
async function signedBridge(
  channel: { id: string; organization_id: string }, bodyText: string, chatJid: string, clientId: string,
  media?: {url:string;mime:string;name:string;type:string},
  download?: {url:string;key:string;sha:string;encSha:string;length:number;mime:string;type:string},
  lookup = false,
  avatar = false,
  presence = false,
  exportContacts = false,
  numberCheck = false,
  reply?: {id:string;participant:string},
  quoteProbe = false,
  groupsList = false,
  groupsManage?: Record<string,unknown>,
) {
  const target = Deno.env.get("UNION_WUZAPI_BRIDGE_URL") || "";
  const secret = Deno.env.get("UNION_WUZAPI_BRIDGE_SECRET") || "";
  let url: URL;
  try { url = new URL(target); }
  catch { throw Error("bridge_not_configured"); }
  if (url.protocol !== "https:" || url.username || url.password || secret.length < 32) {
    throw Error("bridge_not_configured");
  }
  const body = JSON.stringify({
    action: groupsManage ? "groups_manage" : groupsList ? "groups_list" : quoteProbe ? "quote_capability" : numberCheck ? "number_check" : exportContacts ? "contacts_export" : presence ? "presence_subscribe" : avatar ? "contact_avatar" : lookup ? "contact_lookup" : download ? "download_media" : media ? "send_media" : "send_text",
    organization_id: channel.organization_id, connection_id: channel.id,
    chat_jid: chatJid, body_text: bodyText, client_message_id: clientId,
    ...(reply ? {reply_to_id:reply.id,reply_participant:reply.participant} : {}),
    ...(groupsManage||{}),
    ...(media ? {media_url:media.url,media_mime:media.mime,media_name:media.name,media_type:media.type} : {}),
    ...(download ? {download_url:download.url,media_key:download.key,
      file_sha256:download.sha,file_enc_sha256:download.encSha,
      file_length:download.length,media_mime:download.mime,media_type:download.type} : {}),
  });
  const timestamp = String(Date.now());
  const nonce = crypto.randomUUID();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret),
    { name:"HMAC",hash:"SHA-256" },false,["sign"]);
  const signature = hex(await crypto.subtle.sign("HMAC", key,
    encoder.encode(timestamp + "." + nonce + "." + body)));
  const abort = new AbortController();
  const timer = setTimeout(()=>abort.abort(), download || media ? 65000 : avatar ? 25000 : 14000);
  try {
    const response = await fetch(url, {
      method:"POST",
      headers: { "Content-Type":"application/json", "X-Union-Timestamp":timestamp,
        "X-Union-Nonce":nonce, "X-Union-Signature":signature },
      body, signal:abort.signal,
    });
    const result = await response.json().catch(()=>({})) as Record<string, unknown>;
    if (!response.ok || result.ok !== true) {
      if(media) {
        const reason=String(result.code||"");
        if(["audio_encoder_unavailable","audio_conversion_failed","audio_conversion_timeout"].includes(reason))
          throw Error(reason);
      }
      if(numberCheck) {
        const providerCode=String(result.code||"").slice(0,60);
        const safeCode=/^[a-z_]{3,60}$/.test(providerCode)?providerCode:"unspecified";
        throw Error("number_check_bridge_http_"+response.status+"_"+safeCode);
      }
      throw Error("provider_unconfirmed");
    }
    if (numberCheck) {
      if(!Array.isArray(result.matches) || !["verified","not_registered"].includes(String(result.status||"")))
        throw Error("number_check_outdated_bridge");
      return JSON.stringify({requested:result.requested,matches:result.matches,
        status:result.status,distinct_identities:result.distinct_identities===true});
    }
    if (presence) return "";
    if(groupsManage){
      return JSON.stringify({jid:result.jid,participants:result.participants,
        participants_count:result.participants_count,name:result.name,topic:result.topic,
        is_announce:result.is_announce,is_locked:result.is_locked,
        changed:result.changed,provider_message_id:result.provider_message_id,
        invite_link:result.invite_link,invite_info:result.invite_info,requests:result.requests,
        history_available:result.history_available,messages:result.messages,
        has_more:result.has_more,next_before:result.next_before});
    }
    if(groupsList){
      if(!Array.isArray(result.groups))throw Error("groups_list_outdated_bridge");
      return JSON.stringify(result.groups.slice(0,500));
    }
    if(exportContacts) {
      if(!Array.isArray(result.contacts)) throw Error("contacts_export_invalid");
      return JSON.stringify(result.contacts.slice(0,2000));
    }
    if (avatar) {
      const base64=typeof result.avatar_base64==="string" ? result.avatar_base64 : "";
      const mime=typeof result.avatar_mime==="string" ? result.avatar_mime : "";
      if(["image/jpeg","image/png","image/webp"].includes(mime) &&
        base64 && base64.length<=270000 && /^[A-Za-z0-9+/]+={0,2}$/.test(base64))
        return "data:"+mime+";base64,"+base64;
      // If the VPS cannot retrieve a valid photo from the CDN, let the
      // authenticated browser render the ephemeral WhatsApp CDN image URL.
      // Revalidate the origin here: never pass arbitrary provider URLs on.
      const remote=typeof result.avatar_cdn_url==="string" ? result.avatar_cdn_url : "";
      try {
        const url=new URL(remote);
        const hostname=url.hostname;
        if(url.protocol==="https:" && !url.username && !url.password && !url.port &&
          (hostname==="pps.whatsapp.net" || hostname.endsWith(".whatsapp.net") ||
           hostname==="fbcdn.net" || hostname.endsWith(".fbcdn.net")))
          return url.href;
      }catch{/* No safe external image URL available. */}
      return "";
    }
    if (lookup) {
      const name=typeof result.name==="string" ? result.name.trim().slice(0,160) : "";
      const source=result.source==="saved" ? "saved" : "push";
      return source+":"+name;
    }
    if(quoteProbe){
      if(result.reply_supported!==true)throw Error("reply_not_supported");
      return "reply_supported";
    }
    if (download) {
      const maxBytes=download.type==="video" || download.type==="file" ? 20*1048576 : 5*1048576;
      if(typeof result.base64 !== "string" ||
        result.base64.length > Math.ceil(maxBytes/3)*4+8 || !/^[A-Za-z0-9+/]+={0,2}$/.test(result.base64))
        throw Error("media_download_unavailable");
      return result.base64;
    }
    if (typeof result.provider_message_id !== "string" ||
      !result.provider_message_id || result.provider_message_id.length > 180)
      throw Error("provider_unconfirmed");
    return result.provider_message_id;
  } finally { clearTimeout(timer); }
}

Deno.serve(async request => {
  if (request.method === "OPTIONS") return new Response(null,{ status:204, headers:cors });
  if (request.method !== "POST") return json({success:false,error:"Método não permitido."},405);
  const baseUrl=Deno.env.get("SUPABASE_URL") || "";
  const publicKey=envKey("SUPABASE_ANON_KEY","SUPABASE_PUBLISHABLE_KEYS");
  const privateKey=envKey("SUPABASE_SERVICE_ROLE_KEY","SUPABASE_SECRET_KEYS");
  const bearer=request.headers.get("Authorization") || "";
  if(Number(request.headers.get("content-length")||"0")>8*1024*1024)
    return json({success:false,error:"Arquivo maior que o limite permitido."},413);
  if (!baseUrl || !publicKey || !privateKey || !bearer.startsWith("Bearer ")) {
    return json({success:false,error:"Sessão indisponível."},401);
  }

  try {
    const body=await request.json() as Record<string,unknown>;
    const org=String(body.organization_id || "");
    const conversationId=String(body.conversation_id || "");
    const action=String(body.action || "");
    if (!uuid(org) || (!["participant_request_protocol","order_quote_contact_gate","order_recipients","os_join","contact_join","start","crm_contact_save","check_number","number_verification_status","contact_names_batch","channel_status","role_permissions_list","role_permissions_save","departments_list","department_save","department_members","department_set_member","operator_list","operator_filter_list","operator_set","queue_default","queue_settings_get","queue_settings_save","contacts_list","contacts_import","contacts_import_device","contacts_import_batch","contacts_apply_names","contacts_save","contacts_avatar","contacts_groups","contacts_groups_avatar","contacts_groups_manage","contacts_crm_match","contacts_history"].includes(action) && !uuid(conversationId)) ||
      !["participants","participant_add","participant_respond","participant_remove","participant_request_protocol","order_quote_contact_gate","order_recipients","os_join","contact_join","assume","return_queue","finish","reopen","mark_read","send_text","send_media","sticker_send","sticker_list","sticker_saved_ids","sticker_prepare","sticker_commit","sticker_save","sticker_favorite","sticker_remove","media_view","members","transfer","start","crm_contact_save","check_number","number_verification_status","contact_names_batch","channel_status","role_permissions_list","role_permissions_save","prepare_media","resolve_contact","contact_avatar","customer_match","departments_list","department_save","department_members","department_set_member","transfer_department","handoff_history","order_options","order_link","order_created_link","presence_subscribe","operator_list","operator_filter_list","operator_set","queue_default","queue_settings_get","queue_settings_save","contacts_list","contacts_import","contacts_import_device","contacts_import_batch","contacts_apply_names","contacts_save","contacts_avatar","contacts_groups","contacts_groups_avatar","contacts_groups_manage","contacts_crm_match","contacts_history"].includes(action)) {
      return json({success:false,error:"Operação inválida."},400);
    }
    const scoped=createClient(baseUrl,publicKey,{
      global:{headers:{Authorization:bearer}},
      auth:{persistSession:false,autoRefreshToken:false},
    });
    const admin=createClient(baseUrl,privateKey,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data:userData,error:userError}=await scoped.auth.getUser();
    if (userError || !userData.user) return json({success:false,error:"Sessão expirada."},401);
    const actorId=userData.user.id;
    const {data:permissionRows,error:permissionError}=await scoped.rpc("my_organization_permissions",{
      p_organization_id:org,
    });
    if(permissionError) return json({success:false,error:"Acesso negado."},403);
    const permissions=new Set((Array.isArray(permissionRows)?permissionRows:[])
      .map((row:Record<string,unknown>)=>String(row.permission_key || "")));
    // Acesso operacional exige liberação do módulo para esta organização.
    // Bloqueia chamadas diretas às Edge Functions após a Union desabilitar a integração.
    const {data:whatsappModule,error:moduleError}=await admin.from("organization_modules")
      .select("is_enabled").eq("organization_id",org).eq("module_key","whatsapp").maybeSingle();
    if(moduleError)return json({success:false,error:"Não foi possível verificar a disponibilidade do WhatsApp."},503);
    if(whatsappModule?.is_enabled!==true)
      return json({success:false,error:"A integração WhatsApp não está liberada para esta empresa."},403);
    // Autorização efetiva = papel ativo + permissão do CRM + matriz da empresa.
    const {data:myBinding,error:myBindingError}=await admin.from("union_whatsapp_operator_bindings")
      .select("staff_role,is_active").eq("organization_id",org).eq("user_id",actorId).maybeSingle();
    if(myBindingError)throw myBindingError;
    const staffRole=myBinding?.is_active===true ? myBinding.staff_role as "manager"|"operator"|"both" : null;
    const canRead=permissions.has("whatsapp.inbox.view") && Boolean(staffRole);
    // Quem recebeu Gerenciar canais em Funções e Permissões pode configurar
    // operadores, filas e perfis sem depender de um vínculo que ainda precisa
    // criar. A permissão NÃO libera conversas, mensagens ou atendimentos.
    const canConfigure=permissions.has("settings.channels.manage");
    const configurationActions=new Set([
      "channel_status","role_permissions_list","role_permissions_save",
      "departments_list","department_save","department_members","department_set_member",
      "operator_list","operator_set","queue_default","queue_settings_get","queue_settings_save",
    ]);
    if(!canRead && !(canConfigure && configurationActions.has(action)))
      return json({success:false,error:"Usuário sem vínculo ativo no atendimento."},403);
    const {data:overrides,error:rolePermissionError}=await admin.from("union_whatsapp_role_permissions")
      .select("staff_role,capability,enabled").eq("organization_id",org);
    if(rolePermissionError)throw rolePermissionError;
    const overridesMap=new Map((overrides||[]).map(row=>[row.staff_role+":"+row.capability,row.enabled===true]));
    const roleAllowed=(role:"manager"|"operator"|"both",capability:string)=>{
      const defaults=WHATSAPP_ROLE_DEFAULTS[capability];
      if(!defaults)return false;
      const defaultValue=role==="both" ? (defaults[0] || defaults[1])
        : defaults[role==="manager"?0:1];
      return overridesMap.get(role+":"+capability) ?? defaultValue;
    };
    const allowed=(capability:string)=>{
      if(!staffRole)return false;
      if(["send","start","start_new_conversation","assume"].includes(capability) && !permissions.has("whatsapp.inbox.send"))return false;
      if(capability==="link_orders" && !permissions.has("orders.details.view"))return false;
      // A single, exact profile defines the permission. "both" is NOT an OR
      // of the independent manager and operator profiles.
      return roleAllowed(staffRole,capability);
    };
    const capabilities=Object.fromEntries(Object.keys(WHATSAPP_ROLE_DEFAULTS).map(key=>[
      key, (canConfigure && (key==="manage_operators" || key==="manage_queues")) || allowed(key),
    ]));
    const canManage=allowed("view_all");
    const canSend=allowed("send");
    const shortcutGrant=canSend?await readShortcutGrant(privateKey,body.shortcut_token,org,actorId):null;
    const shortcutNumberAllowed=Boolean(shortcutGrant && [shortcutGrant.phone,shortcutGrant.threadPhone].includes(shortcutPhone(body.phone)));
    const required:Record<string,string>={
      role_permissions_list:"manage_operators",role_permissions_save:"manage_operators",
      operator_list:"manage_operators",operator_filter_list:"view_all",operator_set:"manage_operators",
      department_save:"manage_queues",department_members:"manage_queues",
      department_set_member:"manage_queues",queue_default:"manage_queues",queue_settings_save:"manage_queues",
      contacts_list:"view_contacts",contacts_avatar:"view_contacts",
      contacts_groups:"manage_groups",contacts_groups_avatar:"manage_groups",contacts_groups_manage:"manage_groups",contacts_crm_match:"view_contacts",contacts_history:"view_contacts",
      crm_contact_save:"create_contacts",contacts_save:"manage_contacts",contacts_import:"import_contacts",
      contacts_import_device:"import_contacts",contacts_import_batch:"import_contacts",
      contacts_apply_names:"import_contacts",check_number:"start",number_verification_status:"start",start:"start",
      assume:"assume",send_text:"send",send_media:"send",sticker_send:"send",sticker_list:"send",sticker_saved_ids:"send",sticker_prepare:"send",sticker_commit:"send",sticker_save:"send",sticker_favorite:"send",sticker_remove:"send",prepare_media:"send",
      members:"transfer",transfer:"transfer",transfer_department:"transfer",
      participants:"collaborate",participant_add:"collaborate",
      participant_respond:"collaborate",participant_remove:"collaborate",
      participant_request_protocol:"collaborate",
      return_queue:"return_queue",finish:"finish",reopen:"reopen",
      handoff_history:"view_history",order_options:"link_orders",order_link:"link_orders",
    };
    // Independent actions: the inbox "Novo" button, OS/Cadastros first
    // message and contact creation/editing must never grant one another.
    const requiredCapability=action==="contacts_save" && !String(body.chat_jid||"").trim()
      ? "create_contacts"
      : action==="start" && typeof body.first_message!=="string"
        ? "start_new_conversation" : required[action];
    // Number lookups are read-only and may be used while creating/editing
    // contacts, even when this operator cannot open a new attendance.
    const numberCheckAllowed=(action==="check_number" || action==="number_verification_status") &&
      ["start","start_new_conversation","create_contacts","manage_contacts"]
        .some(capability=>capabilities[capability]);
    if(requiredCapability && !capabilities[requiredCapability] && !numberCheckAllowed &&
      !((action==="start" || action==="check_number") && shortcutNumberAllowed) &&
      !(action==="operator_list" && capabilities.manage_queues)){
      return json({success:false,error:"Seu perfil não possui permissão para esta operação."},403);
    }

    // Read the current saved quote version, never the editable situation or client-provided state.
    const orderContactGate=async(orderId:string)=>{
      if(!uuid(orderId)||!permissions.has("orders.details.view"))return {state:"unavailable",error:"Sem permissão para consultar a OS."};
      const {data:order,error:orderError}=await scoped.from("service_orders")
        .select("id,service_type_id,return_root_id,return_classification,completed_at,cancelled_at")
        .eq("organization_id",org).eq("id",orderId).maybeSingle();
      if(orderError)throw orderError;
      if(!order)return {state:"unavailable",error:"OS não encontrada nesta empresa."};
      if(permissions.has("orders.quote_contact.override"))return {state:"allowed"};
      const {data:config,error:configError}=await admin.from("organization_company_settings")
        .select("require_forwarded_quote_before_contact").eq("organization_id",org).maybeSingle();
      if(configError)throw configError;
      if(config?.require_forwarded_quote_before_contact!==true||order.completed_at||order.cancelled_at)return {state:"allowed"};
      let required=false;
      if(order.return_root_id)required=["unrelated","not_covered"].includes(String(order.return_classification));
      else if(order.service_type_id){
        const {data:type,error:typeError}=await admin.from("service_types").select("quote_workflow_enabled")
          .eq("organization_id",org).eq("id",order.service_type_id).maybeSingle();
        if(typeError)throw typeError;
        if(!type)return {state:"unavailable",error:"Não foi possível identificar o tipo de atendimento."};
        required=type.quote_workflow_enabled===true;
      }
      if(!required)return {state:"allowed"};
      const {data:quote,error:quoteError}=await admin.from("service_order_quote_proposals")
        .select("status,version,versions,diagnosis,proposed_solution,items")
        .eq("organization_id",org).eq("service_order_id",orderId).maybeSingle();
      if(quoteError)throw quoteError;
      const versions=Array.isArray(quote?.versions)?quote.versions:[];
      const submitted=versions.some((v:any)=>Number(v?.version)===quote?.version&&Boolean(v?.submitted_at));
      if(quote&&["awaiting_approval","approved","rejected"].includes(quote.status)&&submitted)return {state:"allowed"};
      if(quote?.status==="renegotiation"||versions.length>0)return {state:"resend"};
      if(!quote?.diagnosis?.trim()||!quote?.proposed_solution?.trim()||!Array.isArray(quote?.items)||!quote.items.length)return {state:"fill"};
      return {state:"forward"};
    };
    if(action==="order_quote_contact_gate"){
      const result=await orderContactGate(String(body.service_order_id||""));
      if(result.state==="unavailable")return json({success:false,error:result.error},403);
      return json({success:true,quote_contact_state:result.state});
    }
    // Exceção do bloqueio de orçamento: somente documentos e mídias da própria OS,
    // sem texto livre, legenda, áudio, figurinha ou arquivo avulso. Retorna a mensagem
    // de recusa ou null quando o envio declarado pertence mesmo a esta OS.
    const orderAttachmentRefusal=async(orderId:string):Promise<string|null>=>{
      const fail="Enquanto o orçamento não for encaminhado, só é possível enviar documentos e mídias desta OS.";
      if(!["start","prepare_media","send_media"].includes(action))return fail;
      if(action==="start"&&!(body.first_attachment===true&&!String(body.first_message||"").trim()))return fail;
      if(String(body.text||"").trim()||String(body.first_message||"").trim()||body.reply_to_message_id!==undefined)
        return "Mensagens livres e legendas ficam bloqueadas até o orçamento. Envie apenas o documento ou a mídia da OS.";
      const declared=body.order_attachment;
      if(!declared||typeof declared!=="object")return fail;
      const attachment=declared as Record<string,unknown>;
      const mediaType=String(body.media_type||"");
      const mediaMime=String(body.media_mime||"");
      if(action!=="start"){
        if(!["file","image","video"].includes(mediaType)||mediaType==="file"&&mediaMime!=="application/pdf")return fail;
        if(body.first_media!==undefined&&body.first_media!==true)return fail;
      }
      if(attachment.kind==="document"){
        if(action!=="start"&&mediaType!=="file")return fail;
        const templateId=String(attachment.template_id||"");
        if(templateId==="warranty-certificate")return null;
        if(templateId.startsWith("fiscal:")){
          const fiscalId=templateId.slice(7);
          if(!uuid(fiscalId))return fail;
          const {data:fiscal,error:fiscalError}=await admin.from("fiscal_documents").select("id")
            .eq("organization_id",org).eq("id",fiscalId).eq("source_order_id",orderId).maybeSingle();
          if(fiscalError)throw fiscalError;
          return fiscal?null:"Este documento fiscal não pertence a esta OS.";
        }
        if(!uuid(templateId))return fail;
        const {data:template,error:templateError}=await admin.from("print_templates").select("id,document_type,is_active")
          .eq("organization_id",org).eq("id",templateId).maybeSingle();
        if(templateError)throw templateError;
        if(!template||template.is_active!==true||template.document_type==="ORCAMENTO")return "Documento da OS indisponível para envio neste momento.";
        return null;
      }
      if(attachment.kind==="media"){
        const mediaId=String(attachment.media_id||"");
        if(!uuid(mediaId))return fail;
        const {data:media,error:mediaError}=await admin.from("media").select("id,bucket_id,storage_path,mime_type,file_size")
          .eq("organization_id",org).eq("id",mediaId).maybeSingle();
        if(mediaError)throw mediaError;
        if(!media||media.bucket_id!=="service-images")return "Esta mídia não pertence a esta OS.";
        const path=String(media.storage_path||"");
        let belongs=path.startsWith("orders/"+orderId+"/")||path.startsWith("orders/"+org+"/"+orderId+"/");
        for(const table of belongs?[]:["service_order_media","service_order_situation_media","service_order_quote_photos"]){
          const {data:link,error:linkError}=await admin.from(table).select("media_id")
            .eq("organization_id",org).eq("service_order_id",orderId).eq("media_id",mediaId).limit(1);
          if(linkError)throw linkError;
          if(link?.length){belongs=true;break;}
        }
        if(!belongs){
          const {data:checklists,error:checklistError}=await admin.from("service_order_checklists").select("id")
            .eq("organization_id",org).eq("service_order_id",orderId);
          if(checklistError)throw checklistError;
          const ids=(checklists||[]).map((row:{id:string})=>row.id);
          if(ids.length){
            const {data:stages,error:stageError}=await admin.from("service_order_checklist_stages").select("id")
              .eq("organization_id",org).in("checklist_id",ids);
            if(stageError)throw stageError;
            const stageIds=(stages||[]).map((row:{id:string})=>row.id);
            const {data:items,error:itemError}=stageIds.length?await admin.from("service_order_checklist_items").select("id")
              .eq("organization_id",org).in("stage_id",stageIds):{data:[],error:null};
            if(itemError)throw itemError;
            const itemIds=(items||[]).map((row:{id:string})=>row.id);
            if(itemIds.length){
              const {data:link,error:linkError}=await admin.from("service_order_checklist_item_media").select("media_id")
                .eq("organization_id",org).eq("media_id",mediaId).in("item_id",itemIds).limit(1);
              if(linkError)throw linkError;
              belongs=Boolean(link?.length);
            }
          }
        }
        if(!belongs)return "Esta mídia não pertence a esta OS.";
        const storedMime=String(media.mime_type||"").toLowerCase();
        if(action!=="start"){
          const isVideo=storedMime.startsWith("video/");
          if(isVideo&&(mediaType!=="video"||mediaMime!=="video/mp4"))return "Somente vídeos MP4 da OS podem ser enviados.";
          if(!isVideo&&mediaType!=="image")return fail;
          const size=Number(body.media_size);
          const original=Number(media.file_size||0);
          if(original>0&&Number.isFinite(size)&&(isVideo?size!==original:size>original*1.5+262144))
            return "O arquivo enviado não confere com a mídia da OS.";
        }
        return null;
      }
      return fail;
    };
    // Every contextual send is rechecked, including first attachment preparation.
    // The signed shortcut retains the order ID even when the composer is reopened.
    if(["start","prepare_media","send_media","send_text","sticker_send"].includes(action)){
      const explicitOrder=String(body.service_order_id||"");
      const signedOrder=shortcutGrant?.orderId||"";
      if(explicitOrder&&signedOrder&&explicitOrder!==signedOrder)return json({success:false,error:"O contexto da OS mudou. Reabra a conversa."},403);
      const orderId=signedOrder||explicitOrder;
      if(orderId){
        const result=await orderContactGate(orderId);
        if(result.state!=="allowed"){
          const refusal=result.state==="unavailable"?(result.error||"OS indisponível."):await orderAttachmentRefusal(orderId);
          if(refusal)return json({success:false,error:refusal},403);
        }
      }
    }

    if(action==="queue_settings_get" || action==="queue_settings_save"){
      const defaults={warning_minutes:5,critical_minutes:15,
        show_wait_time:true,show_queue_position:true,show_forward_badges:true,
        auto_prioritize_unanswered:true,unanswered_priority_minutes:15};
      if(action==="queue_settings_save"){
        const warning=Number(body.warning_minutes),critical=Number(body.critical_minutes);
        const priorityMinutes=Number(body.unanswered_priority_minutes);
        if(!Number.isInteger(warning) || warning<1 || warning>720 ||
          !Number.isInteger(critical) || critical<=warning || critical>1440 ||
          !Number.isInteger(priorityMinutes) || priorityMinutes<1 || priorityMinutes>1440 ||
          ["show_wait_time","show_queue_position","show_forward_badges","auto_prioritize_unanswered"]
            .some(key=>typeof body[key]!=="boolean"))
          return json({success:false,error:"Configure tempos válidos, com a espera crítica maior que a de atenção."},400);
        const {data:updated,error:saveError}=await admin.from("union_whatsapp_queue_settings")
          .upsert({organization_id:org,warning_minutes:warning,critical_minutes:critical,
            show_wait_time:body.show_wait_time,show_queue_position:body.show_queue_position,
            show_forward_badges:body.show_forward_badges,
            auto_prioritize_unanswered:body.auto_prioritize_unanswered,
            unanswered_priority_minutes:priorityMinutes,updated_by:actorId,updated_at:new Date().toISOString()},
            {onConflict:"organization_id"})
          .select("warning_minutes,critical_minutes,show_wait_time,show_queue_position,show_forward_badges,auto_prioritize_unanswered,unanswered_priority_minutes")
          .single();
        if(saveError)throw saveError;
        return json({success:true,queue_settings:updated});
      }
      const {data:settings,error:settingsError}=await admin.from("union_whatsapp_queue_settings")
        .select("warning_minutes,critical_minutes,show_wait_time,show_queue_position,show_forward_badges,auto_prioritize_unanswered,unanswered_priority_minutes")
        .eq("organization_id",org).maybeSingle();
      if(settingsError)throw settingsError;
      return json({success:true,queue_settings:settings||defaults});
    }

    if(action==="role_permissions_list" || action==="role_permissions_save"){
      const {data:definitions,error:definitionError}=await admin.from("union_whatsapp_permission_definitions")
        .select("key,label,category,manager_default,operator_default,sort_order")
        .order("sort_order");
      if(definitionError)throw definitionError;
      let savedOverrides=overridesMap;
      if(action==="role_permissions_save"){
        const role=String(body.staff_role||"");
        const edits=body.permissions;
        if(role!=="manager" && role!=="operator" && role!=="both")
          return json({success:false,error:"Perfil inválido para configuração."},400);
        if(!Array.isArray(edits) || edits.length!==(definitions||[]).length ||
          edits.some((item:Record<string,unknown>)=>!item ||
            typeof item.capability!=="string" || !(item.capability in WHATSAPP_ROLE_DEFAULTS) ||
            typeof item.enabled!=="boolean") ||
          new Set(edits.map((item:{capability:string})=>item.capability)).size!==edits.length)
          return json({success:false,error:"Envie todas as permissões válidas do perfil."},400);
        const proposed=new Map(overridesMap);
        edits.forEach((item:{capability:string;enabled:boolean})=>
          proposed.set(role+":"+item.capability,item.enabled));
        const proposedManagement=(role:"manager"|"operator"|"both")=>{
          const defaults=WHATSAPP_ROLE_DEFAULTS.manage_operators;
          return proposed.get(role+":manage_operators") ??
            (role==="both" ? (defaults[0] || defaults[1]) : defaults[role==="manager"?0:1]);
        };
        const keepManagement=(["manager","operator","both"] as const).some(proposedManagement);
        if(!keepManagement)return json({success:false,error:
          "Mantenha Gerenciar operadores e perfis habilitado em pelo menos um perfil para evitar bloqueio das configurações."},409);
        const selfCanStillManage=Boolean(staffRole && proposedManagement(staffRole));
        if(!canConfigure && !selfCanStillManage)return json({success:false,error:
          "Você não pode retirar seu próprio acesso à administração de perfis. Peça a outro gestor autorizado para realizar essa alteração."},409);
        const {error:saveError}=await admin.from("union_whatsapp_role_permissions").upsert(
          edits.map((item:{capability:string;enabled:boolean})=>({
            organization_id:org,staff_role:role,capability:item.capability,enabled:item.enabled,
            updated_at:new Date().toISOString(),updated_by:actorId,
          })),
          {onConflict:"organization_id,staff_role,capability"});
        if(saveError)throw saveError;
        savedOverrides=proposed;
      }
      return json({success:true,capability_definitions:(definitions||[]).map(def=>({
        key:def.key,label:def.label,category:def.category,sort_order:def.sort_order,
        manager:savedOverrides.get("manager:"+def.key) ?? def.manager_default,
        operator:savedOverrides.get("operator:"+def.key) ?? def.operator_default,
        both:savedOverrides.get("both:"+def.key) ?? (def.manager_default || def.operator_default),
      }))});
    }

    // Lightweight, tenant-scoped lookup for existing CRM records. This route
    // never contacts WuzAPI, reads media, or creates conversations.
    if(action==="number_verification_status"){
      const digits=String(body.phone||"").replace(/\D/g,"");
      const phone=/^55[1-9]\d{9,10}$/.test(digits)?digits:"";
      if(!phone)return json({success:false,error:"Informe telefone brasileiro com DDD válido."},400);
      const {data:stored,error:storedError}=await admin.from("union_whatsapp_crm_number_verifications")
        .select("verified_at").eq("organization_id",org).eq("phone_e164",phone).maybeSingle();
      if(storedError)throw storedError;
      return json({success:true,verified:Boolean(stored),verified_at:stored?.verified_at||null});
    }

    // Validate before writing contacts or conversations; no phantom chats for invalid numbers.
    const verifyWhatsAppNumber=async (rawPhone:string) => {
      const digits=rawPhone.replace(/\D/g,"");
      const national=digits.startsWith("55")&&digits.length>11?digits.slice(2):digits;
      if(!/^[1-9][0-9][0-9]{8,9}$/.test(national))
        return {error:"Informe um telefone brasileiro com DDD válido.",status:400};
      const {data:channel,error:channelError}=await admin.from("whatsapp_channel_connections")
        .select("id,organization_id,phone").eq("organization_id",org).eq("provider","wuzapi")
        .eq("state","connected").eq("webhook_ready",true).maybeSingle();
      if(channelError)throw channelError;
      if(!channel || !/^[0-9]{10,15}$/.test(String(channel.phone||"")))
        return {error:"Conecte um número WhatsApp antes de verificar contatos.",status:409};
      try{
        const requested="55"+national;
        const {data:previousCheck,error:cacheError}=await admin
          .from("union_whatsapp_number_check_cache").select("provider_result,checked_at")
          .eq("organization_id",org).eq("channel_id",channel.id)
          .eq("account_phone",channel.phone).eq("requested_phone",requested).maybeSingle();
        if(cacheError)console.warn("whatsapp_number_cache_read_failed");
        const age=Date.now()-Date.parse(String(previousCheck?.checked_at||""));
        const ttl=previousCheck?.provider_result?.status==="not_registered"
          ? 10*60*1000 : 30*60*1000;
        const fresh=!(previousCheck?.provider_result && Number.isFinite(age) &&
          age>=0 && age<ttl);
        const reply=fresh
          ? JSON.parse(await signedBridge({id:channel.id,organization_id:org},
              requested,"",crypto.randomUUID(),undefined,undefined,
              false,false,false,false,true))
          : previousCheck.provider_result;
        const rememberCheck=async()=>{
          if(!fresh)return;
          const {error}=await admin.from("union_whatsapp_number_check_cache").upsert({
            organization_id:org,channel_id:channel.id,account_phone:channel.phone,
            requested_phone:requested,provider_result:reply,checked_at:new Date().toISOString(),
          },{onConflict:"organization_id,channel_id,account_phone,requested_phone"});
          if(error)console.warn("whatsapp_number_cache_write_failed");
        };
        const available=(Array.isArray(reply.matches)?reply.matches:[]).filter(
          (r:Record<string,unknown>) => /^55[1-9][0-9][0-9]{8,9}$/.test(String(r.phone||""))
          && /^(?:[0-9]{5,20}@lid|55[1-9][0-9][0-9]{8,9}@s\.whatsapp\.net)$/.test(String(r.jid||""))
        ) as Array<{phone:string;jid:string;query?:string;verified_name?:string}>;
        if(reply.status==="not_registered"){
          await rememberCheck();
          return {error:"O WhatsApp confirmou que esse telefone não está cadastrado. Confira DDD e número.",status:422};
        }
        if(reply.status!=="verified" || !available.length)
          return {error:"Consulta ao WhatsApp inconclusiva. Tente novamente antes de abrir uma conversa.",status:503};
        // A Brazilian number with and without 9 can refer to the same JID.
        // If two DIFFERENT JIDs were confirmed, never silently choose an
        // alias from the other query: the exact number typed has priority.
        const distinct=reply.distinct_identities===true;
        const matched=distinct
          ? available.find(r=>r.query===requested)
          : available.find(r=>r.query===requested)||available[0];
        if(!matched)return {error:"As variantes do nono dígito apontam para contas WhatsApp diferentes. Confirme o número exato.",status:409};
        // The JID is the confirmed WhatsApp identity; a @lid is not a phone.
        // With a LID, retain the typed phone only for display/search.
        const canonicalPhone=matched.jid.endsWith("@lid")?requested:matched.phone;
        await rememberCheck();
        return {channel,phone:canonicalPhone,jid:matched.jid,alternatives:available,
          adjusted:canonicalPhone!==requested,verified_name:matched.verified_name||"",
          distinct_identities:distinct};
      }catch(reason){
        const failure=String(reason instanceof Error?reason.message:reason);
        const label=failure.includes("number_check_outdated_bridge")
          ? "A ponte da VPS está desatualizada. Atualize o serviço union-wuzapi-bridge."
          : failure.includes("wuzapi_check_session_offline") || failure.includes("wuzapi_check_session_missing")
          ? "O motor WuzAPI não está com a sessão WhatsApp ativa. Confira a conexão real na VPS, sem executar logout."
          : failure.includes("wuzapi_check_socket_closed")
          ? "A conexão do motor WhatsApp foi encerrada. Verifique o estado real da sessão WuzAPI."
          : failure.includes("wuzapi_check_timeout")
          ? "A consulta aos servidores WhatsApp excedeu o tempo limite. Verifique a conexão de rede do WuzAPI."
          : failure.includes("wuzapi_check_unreachable")
          ? "A ponte da Union não conseguiu acessar o motor WuzAPI na VPS. Confira se ele está ativo na porta interna."
          : failure.includes("wuzapi_check_lookup_failed")
          ? "O motor WhatsApp falhou ao consultar o cadastro do número. Consulte os logs do WuzAPI para identificar a causa."
          : failure.includes("wuzapi_check_auth_failed")
          ? "A ponte não conseguiu autenticar no WuzAPI. Verifique o token da sessão no servidor."
          : failure.includes("wuzapi_check_endpoint_missing")
          ? "O motor WuzAPI instalado não possui o endpoint de verificação."
          : failure.includes("wuzapi_check_internal_error")
          ? "O motor WuzAPI retornou um erro interno ao consultar o número. Confira os logs do contêiner."
          : failure.includes("wuzapi_check_request_rejected")
          ? "A consulta foi rejeitada pelo WuzAPI. Confira sua versão e os logs do motor."
          : failure.includes("number_check_bridge_http_401")
          ? "Autenticação entre Supabase e VPS falhou. Confira o segredo da ponte."
          : failure.includes("number_check_bridge_http_404")
          ? "A sessão desta conexão não foi encontrada na VPS."
          : failure.includes("number_check_bridge_http_409")
          ? "A sessão WhatsApp ainda não está pronta para consultas."
          : failure.includes("number_check_bridge_http_400")
          ? "A VPS rejeitou a consulta. Confira se a ponte instalada possui a ação number_check."
          : failure.includes("number_check_bridge_http_502")
          ? "O WuzAPI não conseguiu concluir a consulta. Confira a conexão e os logs do motor."
          : failure==="bridge_not_configured"
          ? "A ponte WuzAPI ainda não está configurada no Supabase."
          : "Não foi possível consultar a VPS. Confira se a ponte está ativa e atualizada.";
        // Log only an error category: never log contact phone, tokens or signed envelopes.
        const category=/^number_check_bridge_http_[0-9]{3}_[a-z_]{3,60}$/.test(failure)
          ? failure : /^[a-z_]{3,80}$/.test(failure) ? failure : "bridge_network_or_runtime_failure";
        console.error("whatsapp_number_check",category);
        return {error:label+" Nenhuma conversa foi criada.",status:503,code:category};
      }
    };
    if(action==="crm_contact_save"){
      if(!canRead || !permissions.has("customers.view") || !permissions.has("registrations.contacts.manage") ||
        !allowed("create_contacts"))
        return json({success:false,error:"Sem permissão para criar contatos no cadastro e na agenda."},403);
      const entityId=String(body.entity_id||"");
      const name=String(body.display_name||"").trim();
      const jobTitle=String(body.job_title||"").trim();
      const rawPhone=String(body.phone||"").replace(/\D/g,"");
      const national=rawPhone.startsWith("55")&&rawPhone.length>11?rawPhone.slice(2):rawPhone;
      if(!uuid(entityId)||name.length<2||name.length>160||jobTitle.length>160||!/^\d{10,11}$/.test(national))
        return json({success:false,error:"Informe cadastro, nome e número válidos."},400);
      const {data:owner,error:ownerError}=await admin.from("entities")
        .select("id").eq("organization_id",org).eq("id",entityId).eq("is_active",true)
        .not("legacy_customer_id","is",null).maybeSingle();
      if(ownerError)throw ownerError;
      if(!owner)return json({success:false,error:"Cadastro não encontrado nesta empresa."},404);
      // Existing verification helper reuses the scoped provider cache from the input.
      const verified=await verifyWhatsAppNumber("55"+national);
      if("error" in verified)return json({success:false,error:verified.error},verified.status);
      const {data:contactId,error:saveError}=await admin.rpc("union_whatsapp_create_registration_contact",{
        p_organization:org,p_entity:entityId,p_actor:actorId,p_channel:verified.channel.id,
        p_account_phone:verified.channel.phone,p_jid:verified.jid,p_phone:"55"+national,
        p_provider_phone:verified.phone,p_name:name,p_job_title:jobTitle,
      });
      if(saveError?.code==="23505")return json({success:false,error:"Este número já está cadastrado. Edite ou reative o contato existente."},409);
      if(saveError)throw saveError;
      return json({success:true,entity_contact_id:contactId});
    }
    if(action==="check_number"){
      const verified=await verifyWhatsAppNumber(String(body.phone||""));
      if("error" in verified)return json({success:false,error:verified.error,code:("code" in verified?verified.code:"verification_unavailable")},verified.status);

      // A successful verification may be displayed as a preview, but never
      // creates a contact, conversation or protocol. Scope all data to the
      // connected WhatsApp account, not just the organization.
      const orgAccount=verified.channel.phone;
      const {data:exact,error:exactError}=await admin.from("union_whatsapp_contacts")
        .select("chat_jid,contact_phone,display_name,device_name,imported_name,profile_name,wuzapi_verified_saved")
        .eq("organization_id",org).eq("channel_id",verified.channel.id)
        .eq("account_phone",orgAccount).eq("chat_jid",verified.jid).maybeSingle();
      if(exactError)throw exactError;
      let saved=exact;
      if(!saved){
        // An imported phone contact can be PN while WuzAPI now returns LID.
        // Look up the verified phone, including its validated Brazilian alias,
        // but only when WuzAPI says the aliases are the SAME identity.
        const variants=verified.distinct_identities ? [verified.phone] :
          [...new Set([verified.phone,...verified.alternatives.map(item=>item.query||item.phone)])];
        const {data:aliases,error:aliasesError}=await admin.from("union_whatsapp_contacts")
          .select("chat_jid,contact_phone,display_name,device_name,imported_name,profile_name,wuzapi_verified_saved")
          .eq("organization_id",org).eq("channel_id",verified.channel.id)
          .eq("account_phone",orgAccount).in("contact_phone",variants)
          .order("updated_at",{ascending:false}).limit(10);
        if(aliasesError)throw aliasesError;
        saved=(aliases||[]).find(c=>c.display_name||c.device_name||c.wuzapi_verified_saved)||aliases?.[0]||null;
      }
      const savedName=String(saved?.display_name||saved?.device_name||
        (saved?.wuzapi_verified_saved?saved?.imported_name:null)||"").trim().slice(0,120);
      let contactName=savedName;
      let nameSource=savedName?"agenda":"";
      if(!contactName){
        const {data:existing,error:existingError}=await admin.from("union_whatsapp_conversations")
          .select("contact_name,contact_phone").eq("organization_id",org)
          .eq("channel_id",verified.channel.id).eq("account_phone",orgAccount)
          .eq("chat_jid",verified.jid).maybeSingle();
        if(existingError)throw existingError;
        const value=String(existing?.contact_name||"").trim().slice(0,120);
        if(value && value!=="Contato WhatsApp" && value!==verified.phone &&
          !/^[+()\d\s-]+$/.test(value)){
          contactName=value;nameSource="conversa";
        }
      }

      // Only aliases confirmed by the SAME JID are eligible for name lookup.
      const confirmedAliases=[...new Set(verified.alternatives
        .filter(item=>item.jid===verified.jid)
        .flatMap(item=>[item.query,item.phone])
        .filter((phone):phone is string=>typeof phone==="string" && /^55[1-9][0-9][0-9]{8,9}$/.test(phone))
        .map(phone=>phone+"@s.whatsapp.net"))].slice(0,4);
      // Persist photos privately; do not query profile names when Union already
      // has a name for the verified contact.
      const [avatar,profile]=await Promise.allSettled([
        cachedWhatsAppAvatar(admin,org,verified.channel,verified.jid,()=>
          signedBridge({id:verified.channel.id,organization_id:org},"",verified.jid,
            crypto.randomUUID(),undefined,undefined,false,true)),
        contactName ? Promise.resolve("") :
          signedBridge({id:verified.channel.id,organization_id:org},JSON.stringify(confirmedAliases),verified.jid,
            crypto.randomUUID(),undefined,undefined,true),
      ]);
      const fromBridge=profile.status==="fulfilled" ? profile.value : "";
      const cut=fromBridge.indexOf(":");
      const profileName=(cut>=0?fromBridge.slice(cut+1):"").trim().slice(0,120);
      const savedInWhatsApp=fromBridge.startsWith("saved:") && Boolean(profileName);
      // A real address-book name wins over a previous chat's public push name.
      // Do not overwrite a manual name saved directly in Union World.
      if(!savedName && savedInWhatsApp){
        contactName=profileName;
        nameSource="agenda_whatsapp";
      }else if(!contactName){
        const cached=String(saved?.profile_name||"").trim().slice(0,120);
        contactName=cached||profileName||String(verified.verified_name||"").trim().slice(0,120);
        if(contactName)nameSource="whatsapp";
      }
      // Persist only a positive provider confirmation (not a customer identity,
      // contact, profile name or photo). Exact tenant+typed-number scoped key;
      // a changed CRM field will never inherit another number's seal.
      const verifiedAt=new Date().toISOString();
      const enteredPhone=String(body.phone||"").replace(/\D/g,"");
      const nationalPhone=enteredPhone.startsWith("55")&&enteredPhone.length>11
        ? enteredPhone.slice(2):enteredPhone;
      const inputE164="55"+nationalPhone;
      const {error:recordError}=await admin.from("union_whatsapp_crm_number_verifications")
        .upsert({organization_id:org,phone_e164:inputE164,
          provider_phone_e164:verified.phone,verified_at:verifiedAt},
          {onConflict:"organization_id,phone_e164"});
      if(recordError)throw recordError;
      return json({success:true,verified_at:verifiedAt,phone:verified.phone,adjusted:verified.adjusted,
        alternatives:verified.alternatives?.map(item=>({phone:item.phone,verified_name:item.verified_name})),
        verified_name:verified.verified_name,
        identity_type:verified.jid?.endsWith("@lid")?"lid":"phone",
        distinct_identities:verified.distinct_identities===true,
        contact_name:contactName||null,name_source:nameSource||null,
        avatar_url:avatar.status==="fulfilled" ? avatar.value||null : null});
    }

    if(action==="operator_list" || action==="operator_filter_list" || action==="operator_set"){
      const {data:staff,error:staffError}=await admin.from("organization_members")
        .select("user_id,role_id,is_owner").eq("organization_id",org).eq("status","active").limit(500);
      if(staffError)throw staffError;
      const userIds=(staff||[]).map(m=>m.user_id);
      const roleIds=[...new Set((staff||[]).map(m=>m.role_id).filter(Boolean))];
      const {data:perm,error:permError}=await admin.from("permissions")
        .select("id,key").in("key",["whatsapp.inbox.view","whatsapp.inbox.send"]);
      if(permError || !perm || perm.length!==2) return json({success:false,error:"Permissões de atendimento não configuradas."},503);
      const viewId=perm.find(p=>p.key==="whatsapp.inbox.view")?.id;
      const sendId=perm.find(p=>p.key==="whatsapp.inbox.send")?.id;
      const {data:grants,error:grantsError}=roleIds.length
        ? await admin.from("role_permissions").select("role_id,permission_id")
            .in("permission_id",[viewId,sendId]).in("role_id",roleIds)
        : {data:[],error:null};
      if(grantsError)throw grantsError;
      const viewRoles=new Set((grants||[]).filter(g=>g.permission_id===viewId).map(g=>g.role_id));
      const sendRoles=new Set((grants||[]).filter(g=>g.permission_id===sendId).map(g=>g.role_id));
      const {data:profiles,error:profileError}=userIds.length
        ? await admin.from("profiles").select("id,full_name,username,is_active").in("id",userIds)
        : {data:[],error:null};
      if(profileError)throw profileError;
      const profileMap=new Map((profiles||[]).map(p=>[p.id,p]));
      const {data:inactiveEmployees,error:inactiveEmployeesError}=userIds.length
        ? await admin.from("employees").select("profile_id").eq("organization_id",org).eq("is_active",false).in("profile_id",userIds)
        : {data:[],error:null};
      if(inactiveEmployeesError)throw inactiveEmployeesError;
      const inactiveStaffIds=new Set((inactiveEmployees||[]).map(e=>e.profile_id));
      const staffIsActive=(id:string)=>profileMap.get(id)?.is_active===true&&!inactiveStaffIds.has(id);
      const {data:bindings,error:bindingsError}=await admin.from("union_whatsapp_operator_bindings")
        .select("user_id,is_active,staff_role").eq("organization_id",org);
      if(bindingsError)throw bindingsError;
      const bindingMap=new Map((bindings||[]).map(b=>[b.user_id,b]));
      if(action==="operator_set"){
        const targetId=String(body.target_user_id||"");
        const staffMember=(staff||[]).find(m=>m.user_id===targetId);
        if(!uuid(targetId)||!staffMember||!staffIsActive(targetId))
          return json({success:false,error:"Funcionário inativo ou fora desta empresa."},403);
        const enabled=body.enabled===true;
        const nextRole=String(body.staff_role||bindingMap.get(targetId)?.staff_role||"operator");
        if(!["manager","operator","both"].includes(nextRole))
          return json({success:false,error:"Selecione Gestor, Operador ou Gestor + Operador."},400);
        if(enabled && !staffMember.is_owner && !viewRoles.has(staffMember.role_id))
          return json({success:false,error:"Conceda a permissão de visualizar o módulo de atendimentos à função deste funcionário."},409);
        if(enabled && (nextRole==="operator" || nextRole==="both") &&
          !staffMember.is_owner && !sendRoles.has(staffMember.role_id))
          return json({success:false,error:"Conceda a permissão de envio WhatsApp à função deste funcionário para atuar como operador."},409);

        const current=bindingMap.get(targetId);
        if(current?.is_active && (current.staff_role==="operator"||current.staff_role==="both") &&
          (!enabled || nextRole==="manager")){
          const {count,error:activeError}=await admin.from("union_whatsapp_conversations")
            .select("id",{count:"exact",head:true})
            .eq("organization_id",org).eq("assigned_to",targetId).eq("status","in_att");
          if(activeError)throw activeError;
          if((count||0)>0) return json({success:false,error:
            "Este operador possui atendimentos em andamento. Encaminhe ou devolva as conversas antes de remover o perfil de Operador."},409);
        }
        if(current?.is_active && ["manager","both"].includes(current.staff_role) &&
          (!enabled || nextRole==="operator")){
          const remaining=(bindings||[]).filter(b=>b.is_active && b.user_id!==targetId &&
            (b.staff_role==="manager"||b.staff_role==="both") &&
            (staff||[]).some(m=>m.user_id===b.user_id && staffIsActive(m.user_id)));
          if(!remaining.length)return json({success:false,error:
            "É necessário manter ao menos um gestor ativo no atendimento. Defina outro gestor antes de retirar este perfil."},409);
        }
        const {error:saveError}=await admin.from("union_whatsapp_operator_bindings")
          .upsert({organization_id:org,user_id:targetId,is_active:enabled,staff_role:nextRole,updated_at:new Date().toISOString()},
            {onConflict:"organization_id,user_id"});
        if(saveError)throw saveError;
        bindingMap.set(targetId,{user_id:targetId,is_active:enabled,staff_role:nextRole});
      }
      const operators=(staff||[]).filter(m=>staffIsActive(m.user_id))
        .map(m=>({id:m.user_id,name:profileMap.get(m.user_id)?.full_name||
            profileMap.get(m.user_id)?.username||"Funcionário",
          eligible:Boolean(m.is_owner||viewRoles.has(m.role_id)),
          can_attend:Boolean(m.is_owner||sendRoles.has(m.role_id)),
          is_active:bindingMap.get(m.user_id)?.is_active===true,
          staff_role:bindingMap.get(m.user_id)?.staff_role||"operator",
          is_manager:Boolean(bindingMap.get(m.user_id)?.is_active &&
            ["manager","both"].includes(bindingMap.get(m.user_id)?.staff_role))}))
        .sort((a,b)=>a.name.localeCompare(b.name,"pt-BR"));
      // Uma única consulta pequena de contagens da aba corrente, sem uma RPC
      // por operador nem buscar mensagens. Mesmos filtros da lista paginada.
      let filterCounts:Record<string,number>={};
      if(action==="operator_filter_list"){
        const requested=String(body.filter||"");
        const requestedChannel=String(body.channel_id||"");
        const account=String(body.account_phone||"");
        const department=String(body.department_filter||"all");
        if(["in_att","finished","forwarded"].includes(requested) &&
          uuid(requestedChannel)&&account){
          let counter=admin.from("union_whatsapp_conversations")
            .select("assigned_to,forwarded_by,status,forwarded_at")
            .eq("organization_id",org).eq("channel_id",requestedChannel)
            .eq("account_phone",account);
          if(requested==="forwarded")counter=counter.not("forwarded_at","is",null)
            .neq("status","finished").neq("status","abandoned");
          else {
            counter=counter.eq("status",requested);
            if(requested==="in_att")counter=counter.is("forwarded_at",null);
          }
          if(department==="none")counter=counter.is("department_id",null);
          else if(uuid(department))counter=counter.eq("department_id",department);
          const {data:rows,error:countError}=await counter.limit(5000);
          if(countError)throw countError;
          for(const item of rows||[]){
            const id=requested==="forwarded"?item.forwarded_by:item.assigned_to;
            if(id)filterCounts[id]=(filterCounts[id]||0)+1;
          }
        }
      }
      // A consulta do filtro é somente leitura e exige view_all; não expõe
      // funcionários sem acesso ativo como Operador nem permite gerenciar papéis.
      return json({success:true,operator_counts:filterCounts,operators:action==="operator_filter_list"
        ? operators.filter(item=>item.is_active && item.eligible && item.can_attend &&
            (item.staff_role==="operator" || item.staff_role==="both"))
        : operators});
    }

    if(action==="queue_default"){
      const queueId=String(body.department_id||"");
      if(queueId && !uuid(queueId)) return json({success:false,error:"Fila inválida."},400);
      if(queueId){
        const {data:target,error:targetError}=await admin.from("union_whatsapp_departments")
          .select("id").eq("organization_id",org).eq("id",queueId).eq("is_active",true).maybeSingle();
        if(targetError)throw targetError;
        if(!target) return json({success:false,error:"Selecione uma fila ativa."},409);
      }
      const {error:clearError}=await admin.from("union_whatsapp_departments")
        .update({is_default:false,updated_at:new Date().toISOString()})
        .eq("organization_id",org).eq("is_default",true);
      if(clearError)throw clearError;
      if(queueId){
        const {error:setError}=await admin.from("union_whatsapp_departments")
          .update({is_default:true,updated_at:new Date().toISOString()})
          .eq("organization_id",org).eq("id",queueId);
        if(setError)throw setError;
      }
      return json({success:true});
    }


    if(action==="departments_list" || action==="department_save" ||
      action==="department_members" || action==="department_set_member") {
      if(action==="department_save") {
        const departmentId=String(body.department_id||"");
        const name=String(body.name||"").trim().replace(/\s+/g," ").slice(0,80);
        if((departmentId && !uuid(departmentId)) || name.length<2)
          return json({success:false,error:"Informe um nome de departamento válido."},400);
        if(departmentId) {
          const {data:updated,error}=await admin.from("union_whatsapp_departments")
            .update({name,is_active:body.is_active!==false,
               ...(body.is_active===false?{is_default:false}:{}),
               updated_at:new Date().toISOString()})
            .eq("organization_id",org).eq("id",departmentId).select("id").maybeSingle();
          if(error) throw error;
          if(!updated)return json({success:false,error:"Departamento não encontrado."},404);
        } else {
          const {error}=await admin.from("union_whatsapp_departments")
            .insert({organization_id:org,name,is_active:true});
          if(error)throw error;
        }
      }
      if(action==="department_members" || action==="department_set_member") {
        const departmentId=String(body.department_id||"");
        if(!uuid(departmentId))return json({success:false,error:"Departamento inválido."},400);
        const {data:dept,error:deptError}=await admin.from("union_whatsapp_departments")
          .select("id").eq("organization_id",org).eq("id",departmentId).maybeSingle();
        if(deptError)throw deptError;
        if(!dept)return json({success:false,error:"Departamento não encontrado."},404);
        if(action==="department_set_member"){
          const target=String(body.target_user_id||"");
          if(!uuid(target))return json({success:false,error:"Funcionário inválido."},400);
          const {data:member,error:memberError}=await admin.from("organization_members")
            .select("user_id").eq("organization_id",org).eq("user_id",target)
            .eq("status","active").maybeSingle();
          if(memberError)throw memberError;
          if(!member)return json({success:false,error:"Funcionário não pertence à empresa."},403);
          if(body.enabled===true){
            const {data:binding,error:bindingError}=await admin.from("union_whatsapp_operator_bindings")
              .select("is_active,staff_role").eq("organization_id",org).eq("user_id",target).maybeSingle();
            if(bindingError)throw bindingError;
            if(!binding?.is_active || !["operator","both"].includes(binding.staff_role)) return json({success:false,error:"O funcionário precisa ter o perfil de Operador para participar da fila."},409);
            const {error}=await admin.from("union_whatsapp_department_members")
              .upsert({department_id:departmentId,organization_id:org,user_id:target},
                {onConflict:"department_id,user_id",ignoreDuplicates:true});
            if(error)throw error;
          }else{
            const {error}=await admin.from("union_whatsapp_department_members")
              .delete().eq("organization_id",org).eq("department_id",departmentId)
              .eq("user_id",target);
            if(error)throw error;
          }
        }
        const {data:members,error}=await admin.from("union_whatsapp_department_members")
          .select("user_id").eq("organization_id",org).eq("department_id",departmentId);
        if(error)throw error;
        return json({success:true,member_ids:(members||[]).map(m=>m.user_id)});
      }
      const {data:departments,error}=await admin.from("union_whatsapp_departments")
        .select("id,name,is_active,is_default").eq("organization_id",org).order("name").limit(100);
      if(error)throw error;
      return json({success:true,departments:departments||[]});
    }
    // Batch CRM names by organization. The only source of manual overrides
    // is union_whatsapp_contacts.display_name; never write CRM names there.
    const contactPhoneKey=(value:unknown):string=>{
      const digits=String(value||"").replace(/\D/g,"");
      const number=/^[1-9]\d{9,10}$/.test(digits)?"55"+digits:digits;
      return /^55[1-9]\d{9,10}$/.test(number)?number:"";
    };
    const crmNamesFor=async(phones:unknown[]):Promise<Map<string,string>>=>{
      if(!permissions.has("customers.view"))return new Map();
      const normalized=[...new Set(phones.map(contactPhoneKey).filter(Boolean))].slice(0,100);
      if(!normalized.length)return new Map();
      const {data,error}=await admin.rpc("union_whatsapp_crm_names_batch",{
        p_organization:org,p_phones:normalized,
      });
      if(error)throw error;
      return new Map((data||[]).map((item:{phone_e164:string;crm_name:string})=>
        [item.phone_e164,item.crm_name]));
    };

    // Resolved names are maintained by database events, not by a request-time CRM scan.
    const preferredResolvedName=(rows:any[])=>rows.find(row=>row.audience==="crm")||rows.find(row=>row.audience==="inbox");
    if(action==="contact_names_batch"){
      const ids=Array.isArray(body.conversation_ids)?body.conversation_ids:[];
      if(!ids.length || ids.length>100 || ids.some((id:unknown)=>!uuid(id)) ||
        new Set(ids).size!==ids.length)
        return json({success:false,error:"Selecione até 100 conversas válidas."},400);
      const {data:visible,error:visibleError}=await scoped.from("union_whatsapp_conversations")
        .select("id,contact_name,contact_phone,resolved_names:union_whatsapp_resolved_names(name,source,audience)")
        .eq("organization_id",org).in("id",ids);
      if(visibleError)throw visibleError;
      return json({success:true,display_names:(visible||[]).map(row=>({
        id:row.id,name:preferredResolvedName(row.resolved_names||[])?.name||row.contact_name||row.contact_phone||"Contato WhatsApp",
      }))});
    }

    if(["contacts_list","contacts_import","contacts_import_device","contacts_import_batch","contacts_apply_names","contacts_save","contacts_avatar","contacts_groups","contacts_groups_avatar","contacts_groups_manage","contacts_crm_match","contacts_history"].includes(action)) {
      const {data:channel,error:channelError}=await admin.from("whatsapp_channel_connections")
        .select("id,state,webhook_ready,phone").eq("organization_id",org).eq("provider","wuzapi").eq("state","connected").maybeSingle();
      if(channelError)throw channelError;
      if(!channel)return json({success:false,error:"Configure um canal WhatsApp primeiro."},409);
      if(channel.state!=="connected" || !channel.webhook_ready ||
        !/^[0-9]{10,15}$/.test(String(channel.phone||""))){
        // A disconnected account must not load even the saved-contact list.
        if(action==="contacts_list")return json({success:true,contacts:[],total:0});
        if(action==="contacts_groups")return json({success:true,groups:[],total:0});
        return json({success:false,error:"Conecte o número de WhatsApp antes de consultar ou importar contatos."},409);
      }
      // Reject stale batches from an earlier number, even if the same technical
      // channel identifier is reused after reconnection.
      if(["contacts_import_device","contacts_import_batch","contacts_apply_names"].includes(action) &&
        typeof body.account_phone==="string" && body.account_phone!==channel.phone)
        return json({success:false,error:"O número conectado mudou. Selecione novamente o arquivo para iniciar na conta correta."},409);
      // Importers update only their own name source; never erase a manually
      // saved name or another import source on an UPSERT conflict.
      const mergeContactRows=async(rows:Array<{
        chat_jid:string;contact_phone?:string|null;display_name?:string|null;
        device_name?:string|null;imported_name?:string|null;profile_name?:string|null;
        wuzapi_verified_saved?:boolean;
      }>)=>{
        for(let offset=0;offset<rows.length;offset+=100){
          const batch=rows.slice(offset,offset+100);
          const {data:old,error:oldError}=await admin.from("union_whatsapp_contacts")
            .select("chat_jid,contact_phone,display_name,device_name,imported_name,profile_name,wuzapi_verified_saved")
            .eq("organization_id",org).eq("channel_id",channel.id).eq("account_phone",channel.phone)
            .in("chat_jid",batch.map(row=>row.chat_jid));
          if(oldError)throw oldError;
          const byJid=new Map((old||[]).map(row=>[row.chat_jid,row]));
          const updates=batch.map(row=>{
            const previous=byJid.get(row.chat_jid);
            return {
              organization_id:org,channel_id:channel.id,account_phone:channel.phone,chat_jid:row.chat_jid,
              contact_phone:row.contact_phone??previous?.contact_phone??null,
              display_name:row.display_name??previous?.display_name??null,
              device_name:row.device_name??previous?.device_name??null,
              imported_name:row.imported_name??previous?.imported_name??null,
              profile_name:row.profile_name??previous?.profile_name??null,
              wuzapi_verified_saved:row.wuzapi_verified_saved===true ||
                previous?.wuzapi_verified_saved===true,
              updated_at:new Date().toISOString(),
            };
          });
          const {error:saveError}=await admin.from("union_whatsapp_contacts")
            .upsert(updates,{onConflict:"channel_id,account_phone,chat_jid"});
          if(saveError)throw saveError;
        }
      };
      if(action==="contacts_avatar") {
        const jid=String(body.chat_jid||"");
        if(!/^[0-9]{5,20}@(s\.whatsapp\.net|lid)$/.test(jid))
          return json({success:false,error:"Contato inválido."},400);
        const {data:known,error:knownError}=await admin.from("union_whatsapp_contacts")
          .select("id").eq("organization_id",org).eq("channel_id",channel.id).eq("account_phone",channel.phone)
          .eq("chat_jid",jid).maybeSingle();
        if(knownError)throw knownError;
        if(!known){
          // Editing an existing conversation also needs its avatar, even if
          // the participant was never saved in the contact directory.
          const {data:thread,error:threadError}=await admin
            .from("union_whatsapp_conversations").select("id")
            .eq("organization_id",org).eq("channel_id",channel.id).eq("account_phone",channel.phone)
            .eq("chat_jid",jid).maybeSingle();
          if(threadError)throw threadError;
          if(!thread)return json({success:false,error:"Contato não encontrado neste canal."},404);
        }
        try{
          const photo=await cachedWhatsAppAvatar(admin,org,channel,jid,()=>
            signedBridge({id:channel.id,organization_id:org},
              "",jid,crypto.randomUUID(),undefined,undefined,false,true));
          return json({success:true,avatar_url:photo||null});
        }catch{return json({success:true,avatar_url:null});}
      }
      if(action==="contacts_groups_avatar") {
        const jid=String(body.group_jid||"");
        if(!/^[0-9]{5,30}@g\.us$/.test(jid) || body.account_phone!==channel.phone)
          return json({success:false,error:"Grupo inválido para consulta da foto."},400);
        try{
          const avatar=await cachedWhatsAppAvatar(admin,org,channel,jid,()=>
            signedBridge({id:channel.id,organization_id:org},"",jid,crypto.randomUUID(),
              undefined,undefined,false,true));
          return json({success:true,avatar_url:avatar||null});
        }catch{return json({success:true,avatar_url:null});}
      }
      if(action==="contacts_groups") {
        // Grupos são consultados sob demanda e nunca importados na agenda.
        // A ponte devolve metadados sanitizados sem os JIDs dos participantes.
        let list:unknown;
        try{
          const raw=await signedBridge({id:channel.id,organization_id:org},"","",crypto.randomUUID(),
            undefined,undefined,false,false,false,false,false,undefined,false,true);
          list=JSON.parse(raw);
        }catch{
          return json({success:false,error:"Não foi possível consultar os grupos. Confira a conexão e atualize a ponte WuzAPI da VPS."},502);
        }
        if(!Array.isArray(list))return json({success:false,error:"Resposta de grupos inválida."},502);
        const groups=list.slice(0,500).flatMap(value=>{
          const row=value&&typeof value==="object"?value as Record<string,unknown>:{};
          const jid=String(row.jid||"");
          if(!/^[0-9]{5,30}@g\.us$/.test(jid))return [];
          return [{jid,name:String(row.name||"Grupo WhatsApp").slice(0,160),
            topic:String(row.topic||"").slice(0,300),
            participants_count:Math.min(100000,Math.max(0,Number(row.participants_count)||0)),
            is_announce:row.is_announce===true}];
        });
        return json({success:true,groups,total:groups.length});
      }
      
if(action==="contacts_groups_manage") {
        // Todas as ações são limitadas ao canal autenticado desta empresa.
        // Mensagens e histórico seguem a permissão de envio; operações
        // administrativas exigem view_all independentemente do botão na UI.
        const command=String(body.group_command||"");
        const canManageGroups=allowed("manage_groups");
        if(!canManageGroups)return json({success:false,error:"Sem permissão para gerenciar grupos."},403);
        const isMessage=["send","send_image"].includes(command);
        const readMessages=command==="history";
        if(isMessage && !canSend)return json({success:false,error:"Sem permissão para enviar mensagens."},403);
        if(body.account_phone!==channel.phone)
          return json({success:false,error:"O canal selecionado mudou."},409);
        const jid=String(body.group_jid||"");
        const name=String(body.group_name||"").trim();
        const topic=String(body.group_topic||"").trim();
        const phones=Array.isArray(body.group_phones)?body.group_phones.map(String):[];
        const participantAction=String(body.group_participant_action||"");
        const message=String(body.group_message||"").trim();
        const messageId=String(body.client_message_id||"");
        const mode=body.group_mode;
        const duration=String(body.group_duration||"");
        const inviteCode=String(body.group_invite_code||"");
        const reset=body.group_reset===true;
        const photo=String(body.group_photo||"");
        const before=Number(body.group_before||0);
        if(!["create","details","leave","participants","name","topic","send","invite","announce","locked","memberaddmode","ephemeral","joinapproval","join","inviteinfo","requests","requests_update","photo","photo_remove","history","send_image"].includes(command) ||
          (!["create","join","inviteinfo"].includes(command) && !/^[0-9]{5,30}@g\.us$/.test(jid)) ||
          name.length>100 || topic.length>500 || phones.length>50 || message.length>4000 ||
          inviteCode.length>150 || photo.length>150100 ||
          !Number.isSafeInteger(before) || before<0 ||
          (["announce","locked","joinapproval"].includes(command) && typeof mode!=="boolean") ||
          (command==="memberaddmode" && !["admin_add","all_member_add"].includes(mode)) ||
          (command==="ephemeral" && !["off","24h","7d","90d"].includes(duration)) ||
          (["join","inviteinfo"].includes(command) && !inviteCode) ||
          (command==="requests_update" && !["approve","reject"].includes(participantAction)))
          return json({success:false,error:"Dados do grupo inválidos."},400);
        if(["send","send_image"].includes(command) && !canSend)
          return json({success:false,error:"Sem permissão para enviar mensagens."},403);
        if((command==="send" && !message || command==="send_image") && !uuid(messageId) ||
          (command==="send" && !message))
          return json({success:false,error:"Digite uma mensagem válida."},400);
        if(command==="create" && (name.length<2 || phones.length<1))
          return json({success:false,error:"Informe o nome e ao menos um participante."},400);
        const payload={
          group_command:command,group_jid:jid,group_name:name,group_topic:topic,
          group_phones:phones,group_participant_action:participantAction,group_message:message,
          group_mode:mode,group_duration:duration,group_invite_code:inviteCode,
          group_reset:reset,group_photo:photo,group_before:before,
        };
        try{
          const raw=await signedBridge({id:channel.id,organization_id:org},"","",
            ["send","send_image"].includes(command)?messageId:crypto.randomUUID(),
            undefined,undefined,false,false,false,false,false,undefined,false,false,payload);
          const result=JSON.parse(raw) as Record<string,unknown>;
          if(["photo","photo_remove"].includes(command)){
            const {error:invalidateError}=await admin.from("union_whatsapp_avatar_cache")
              .delete().eq("organization_id",org).eq("channel_id",channel.id)
              .eq("account_phone",channel.phone).eq("chat_jid",jid);
            if(invalidateError)console.warn("group_avatar_invalidate_failed");
          }
          if(command==="details"){
            const members=Array.isArray(result.participants)?result.participants.slice(0,1000) as Array<{jid:string;is_admin:boolean;is_super_admin:boolean}>:[];
            const memberJids=members.slice(0,250).map(member=>String(member.jid||"")).filter(Boolean);
            const {data:savedContacts}=memberJids.length
              ?await admin.from("union_whatsapp_contacts").select("chat_jid,display_name")
                .eq("organization_id",org).eq("channel_id",channel.id)
                .eq("account_phone",channel.phone).in("chat_jid",memberJids)
              :{data:[]};
            const names=new Map((savedContacts||[]).map(row=>[row.chat_jid,row.display_name]));
            return json({success:true,group:{jid,name:String(result.name||"").slice(0,160),
              topic:String(result.topic||"").slice(0,500),is_announce:result.is_announce===true,
              is_locked:result.is_locked===true,
              participants_count:Number(result.participants_count)||0,
              participants:members.map(member=>({...member,name:names.get(member.jid)||null}))}});
          }
          const link=String(result.invite_link||"");
          if(command==="invite" && !/^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]{18,32}$/.test(link))
            return json({success:false,error:"O WhatsApp não retornou um convite válido."},502);
          const requests=Array.isArray(result.requests)?result.requests.slice(0,250):[];
          const inviteInfo=result.invite_info && typeof result.invite_info==="object" ? result.invite_info : null;
          return json({success:true,jid:String(result.jid||""),changed:Number(result.changed)||0,
            provider_message_id:String(result.provider_message_id||""),
            invite_link:command==="invite"?link:undefined,
            invite_info:command==="inviteinfo"?inviteInfo:undefined,
            requests:command==="requests"?requests:undefined,
            history_available:command==="history"?result.history_available===true:undefined,
            messages:command==="history"&&Array.isArray(result.messages)?result.messages.slice(0,30):undefined,
            has_more:command==="history"?result.has_more===true:undefined,
            next_before:command==="history"?result.next_before:undefined});
        }catch{
          return json({success:false,error:"Operação não confirmada pelo WhatsApp. Verifique sua permissão de administrador e a conexão da VPS."},502);
        }
      }
      if(action==="contacts_crm_match") {
        if(!permissions.has("customers.view"))
          return json({success:false,error:"Sem permissão para visualizar clientes do CRM."},403);
        const jid=String(body.chat_jid||"");
        if(!/^[0-9]{5,20}@(s\.whatsapp\.net|lid)$/.test(jid))
          return json({success:false,error:"Contato inválido."},400);
        // O número deve vir do contato salvo nesta empresa/conta; não
        // aceitar telefone arbitrário enviado pelo navegador.
        const {data:contact,error:contactError}=await admin.from("union_whatsapp_contacts")
          .select("contact_phone").eq("organization_id",org).eq("channel_id",channel.id)
          .eq("account_phone",channel.phone).eq("chat_jid",jid).maybeSingle();
        if(contactError)throw contactError;
        if(!contact)return json({success:false,error:"Contato não pertence à empresa selecionada."},404);
        const number=String(contact.contact_phone||"").replace(/\D/g,"");
        if(!/^[0-9]{10,15}$/.test(number))
          return json({success:true,customer:null});
        const {data:matches,error:matchError}=await admin.rpc("union_whatsapp_find_customer_by_phone",{
          p_organization:org,p_phone:number,
        });
        if(matchError)throw matchError;
        if(!Array.isArray(matches)||matches.length!==1)
          return json({success:true,customer:null,ambiguous:Array.isArray(matches)&&matches.length>1});
        const customerId=String(matches[0].customer_id);
        const [person,equipment,orders]=await Promise.all([
          admin.from("customers").select("id,gender,document,cnpj,phone,whatsapp,email,addresses:customer_addresses(id,street,number,complement,neighborhood,city,state,zip_code,reference,is_default)")
            .eq("organization_id",org).eq("id",customerId).maybeSingle(),
          admin.from("customer_equipments")
            .select("id,equipment_type_name,equipment_brand_name,equipment_model_name")
            .eq("organization_id",org).eq("customer_id",customerId)
            .order("updated_at",{ascending:false}).limit(10),
          permissions.has("orders.details.view")?admin.from("service_orders")
            .select("id,os_number,created_at").eq("organization_id",org)
            .eq("customer_id",customerId).order("created_at",{ascending:false}).limit(5)
            :Promise.resolve({data:[],error:null}),
        ]);
        if(person.error)throw person.error;
        if(equipment.error)throw equipment.error;
        if(orders.error)throw orders.error;
        return json({success:true,
          customer:person.data?{...person.data,name:matches[0].customer_name}:null,
          equipments:equipment.data||[],crm_orders:orders.data||[]});
      }
      if(action==="contacts_list") {
        // Inclui contatos recebidos, importados e cadastrados manualmente.
        // Participantes de grupos continuam fora da tabela.
        const page=Math.min(10000,Math.max(0,Math.floor(Number(body.page)||0)));
        const search=String(body.search||"").trim().replace(/[^\p{L}\p{N} +().-]/gu,"").slice(0,60);
        let q=admin.from("union_whatsapp_contacts")
          .select("id,chat_jid,contact_phone,display_name,device_name,imported_name,profile_name,updated_at",{count:"exact"})
          .eq("organization_id",org).eq("channel_id",channel.id).eq("account_phone",channel.phone)
          ;
        if(search){
          const term=search.replace(/[%,]/g,"");
          q=q.or("display_name.ilike.%"+term+"%,device_name.ilike.%"+term+
            "%,imported_name.ilike.%"+term+"%,profile_name.ilike.%"+term+
            "%,contact_phone.ilike.%"+term+"%");
        }
        const {data,error,count}=await q.order("updated_at",{ascending:false})
          .range(page*100,page*100+99);
        if(error)throw error;
        const crm=await crmNamesFor((data||[]).map(row=>row.contact_phone));
        return json({success:true,contacts:(data||[]).map(row=>({
          ...row,crm_name:crm.get(contactPhoneKey(row.contact_phone))||null,
        })),total:count||0});
      }
      if(action==="contacts_history") {
        const jid=String(body.chat_jid||"");
        if(!/^[0-9]{5,20}@(s\.whatsapp\.net|lid)$/.test(jid)
          || (body.account_phone && body.account_phone!==channel.phone))
          return json({success:false,error:"Contato inválido para consulta do histórico."},400);
        const {data:contact,error:contactError}=await admin.from("union_whatsapp_contacts")
          .select("id").eq("organization_id",org).eq("channel_id",channel.id)
          .eq("account_phone",channel.phone).eq("chat_jid",jid).maybeSingle();
        if(contactError)throw contactError;
        if(!contact)return json({success:true,history:[],has_more:false});
        const page=Math.min(1000,Math.max(0,Math.floor(Number(body.page)||0)));
        const offset=page*50;
        const {data:history,error:historyError}=await admin.from("union_whatsapp_contact_audit")
          .select("id,action,actor_name_snapshot,created_at,changed_fields")
          .eq("organization_id",org).eq("channel_id",channel.id)
          .eq("account_phone",channel.phone).eq("contact_id",contact.id)
          .order("created_at",{ascending:false}).order("id",{ascending:false})
          .range(offset,offset+50);
        if(historyError)throw historyError;
        return json({success:true,history:(history||[]).slice(0,50),has_more:(history||[]).length>50});
      }
      if(action==="contacts_save") {
        const raw=String(body.chat_jid||"");
        const inputPhone=String(body.phone||"").replace(/\D/g,"");
        const normalized=inputPhone.startsWith("55")&&inputPhone.length>11
          ? inputPhone.slice(2):inputPhone;
        const jid=raw || (/^[1-9][0-9][0-9]{8,9}$/.test(normalized)
          ? "55"+normalized+"@s.whatsapp.net" : "");
        if(!/^[0-9]{5,20}@(s\.whatsapp\.net|lid)$/.test(jid))
          return json({success:false,error:"Informe um telefone com DDD válido."},400);
        if(raw){
          const {data:known,error:knownError}=await admin.from("union_whatsapp_contacts")
            .select("id").eq("organization_id",org).eq("channel_id",channel.id).eq("account_phone",channel.phone)
            .eq("chat_jid",jid).maybeSingle();
          if(knownError)throw knownError;
          const {data:convo,error:convError}=await admin.from("union_whatsapp_conversations")
            .select("id").eq("organization_id",org).eq("channel_id",channel.id).eq("account_phone",channel.phone)
            .eq("chat_jid",jid).maybeSingle();
          if(convError)throw convError;
          if(!known && !convo)return json({success:false,error:"Contato não encontrado neste canal."},404);
        }
        const displayName=String(body.display_name||"").trim().replace(/\s+/g," ").slice(0,160);
        if(displayName.length<2)return json({success:false,error:"Informe o nome que deseja salvar para o contato."},400);
        const submitted=String(body.phone||"").replace(/\D/g,"");
        const requested=jid.endsWith("@s.whatsapp.net")?jid.split("@")[0]:null;
        let newJid=jid;
        if(submitted && submitted!==requested){
          const verified=await verifyWhatsAppNumber(submitted);
          if("error" in verified)return json({success:false,error:verified.error},verified.status);
          newJid=verified.jid;
        } else if(!raw){
          const verified=await verifyWhatsAppNumber(jid.split("@")[0]);
          if("error" in verified)return json({success:false,error:verified.error},verified.status);
          newJid=verified.jid;
        }
        const number=newJid.endsWith("@lid")
          ? (submitted||String(body.phone||"").replace(/\D/g,"")||null)
          : newJid.endsWith("@s.whatsapp.net")?newJid.split("@")[0]:null;
        // An operator with only "Criar contatos" must never rename an
        // already-saved contact merely by entering an existing WhatsApp number.
        if(!raw){
          const {data:existingContact,error:existingContactError}=await admin.from("union_whatsapp_contacts")
            .select("id").eq("organization_id",org).eq("channel_id",channel.id)
            .eq("account_phone",channel.phone).eq("chat_jid",newJid).maybeSingle();
          if(existingContactError)throw existingContactError;
          if(existingContact)
            return json({success:false,error:"Este número já existe nos contatos. Abra o contato existente para editar."},409);
        }
        // Single database transaction: save/rename + snapshot actor + immutable field changes.
        // The actor comes from scoped.auth.getUser(), never from the request body.
        const {data:saved,error:saveError}=await admin.rpc("union_whatsapp_save_contact_audited",{
          p_organization:org,p_channel:channel.id,p_account_phone:channel.phone,
          p_original_jid:jid,p_target_jid:newJid,p_display_name:displayName,
          p_contact_phone:number,p_actor:actorId,
        });
        if(saveError?.code==="23505")
          return json({success:false,error:"Este número já está salvo em outro contato. Resolva a duplicidade antes de alterar."},409);
        if(saveError)throw saveError;
        return json({success:true,contact:saved,number_adjusted:newJid!==jid});
      }
      if(action==="contacts_apply_names"){
        const {error:applyError}=await admin.rpc("union_whatsapp_apply_contact_names",{
          p_organization:org,p_channel:channel.id,
        });
        if(applyError)throw applyError;
        return json({success:true});
      }
      if(action==="contacts_import_device" || action==="contacts_import_batch") {
        const provided=body.contacts;
        const maxBatch=action==="contacts_import_batch"?250:100;
        if(!Array.isArray(provided) || !provided.length || provided.length>maxBatch)
          return json({success:false,error:"Envie de 1 a "+maxBatch+" contatos por vez."},400);
        const normalized=new Map<string,{organization_id:string;channel_id:string;account_phone:string;chat_jid:string;contact_phone:string;device_name:string;updated_at:string}>();
        for(const item of provided) {
          const row=item&&typeof item==="object"?item as Record<string,unknown>:{};
          const digits=String(row.phone||"").replace(/\D/g,"");
          const national=digits.startsWith("55")&&digits.length>11?digits.slice(2):digits;
          const deviceName=String(row.name||"").trim().replace(/\s+/g," ").slice(0,160);
          if(!/^[1-9][0-9][0-9]{8,9}$/.test(national) ||
            deviceName.length<2)continue;
          const phone="55"+national,jid=phone+"@s.whatsapp.net";
          normalized.set(jid,{organization_id:org,channel_id:channel.id,account_phone:channel.phone,
            chat_jid:jid,contact_phone:phone,device_name:deviceName,
            updated_at:new Date().toISOString()});
        }
        if(!normalized.size)return json({success:false,error:"Nenhum telefone brasileiro válido encontrado no arquivo."},400);
        if(action==="contacts_import_batch"){
          if(body.account_phone!==channel.phone)
            return json({success:false,error:"A planilha pertence a outra conexão do WhatsApp."},409);
          // One atomic PostgreSQL upsert per batch, instead of multiple
          // read-merge-write requests. SQL updates only device_name/phone,
          // preserving manual overrides even if edited concurrently.
          const {data:processed,error:batchError}=await admin.rpc(
            "union_whatsapp_import_contacts_batch",{
              p_organization:org,p_channel:channel.id,
              p_contacts:[...normalized.values()].map(row=>({
                name:row.device_name,phone:row.contact_phone,account_phone:channel.phone,
              })),
            });
          if(batchError)throw batchError;
          if(Number(processed)!==normalized.size)
            return json({success:false,error:"O lote não foi confirmado integralmente."},502);
          return json({success:true,imported:normalized.size});
        }
        await mergeContactRows([...normalized.values()]);
        // VCF maintains its existing behavior; bulk Excel/CSV syncs names
        // only on completion or pause/cancellation.
        if(action==="contacts_import_device"){
          const {error:applyError}=await admin.rpc("union_whatsapp_apply_contact_names",{
            p_organization:org,p_channel:channel.id,
          });
          if(applyError)throw applyError;
        }
        return json({success:true,imported:normalized.size});
      }
      if(channel.state!=="connected")
        return json({success:false,error:"Conecte o canal para importar a agenda."},409);
      let exported:unknown;
      try{
        const result=await signedBridge({id:channel.id,organization_id:org},"","",crypto.randomUUID(),
          undefined,undefined,false,false,false,true);
        exported=JSON.parse(result);
      }catch{return json({success:false,error:"Não foi possível ler a agenda do WhatsApp. Confira se a ponte da VPS está atualizada."},502);}
      if(!Array.isArray(exported))return json({success:false,error:"Formato de contatos não reconhecido."},502);
      // Reject old bridge versions rather than import public names as saved.
      // The bridge must only mark FullName/FirstName contacts as verified.
      if(exported.some(item=>!item || typeof item!=="object" ||
        (item as Record<string,unknown>).saved_in_address_book!==true))
        return json({success:false,error:"Atualize a ponte WuzAPI da VPS antes de importar contatos. A versão anterior inclui pessoas de grupos."},409);
      const mapped=exported.slice(0,2000).flatMap(item=>{
        const row=item&&typeof item==="object"?item as Record<string,unknown>:{};
        const jid=String(row.jid||"");
        if(!/^[0-9]{5,20}@(s\.whatsapp\.net|lid)$/.test(jid))return [];
        const safe=(value:unknown)=>String(value||"").trim().slice(0,160);
        // Public PushName and the business profile never count as saved.
        if(!safe(row.imported_name))return [];
        return [{
          organization_id:org,channel_id:channel.id,account_phone:channel.phone,chat_jid:jid,
          contact_phone:jid.endsWith("@s.whatsapp.net")?jid.split("@")[0]:null,
          imported_name:safe(row.imported_name)||null,
          profile_name:safe(row.profile_name)||null,
          wuzapi_verified_saved:true,
          updated_at:new Date().toISOString(),
        }];
      });
      const unique=[...new Map(mapped.map(row=>[row.chat_jid,row])).values()];
      await mergeContactRows(unique);
      // Saved names always have higher priority. An imported address-book
      // name is used only for conversations without a manually-saved name.
      const {error:syncError}=await admin.rpc("union_whatsapp_apply_contact_names",{
        p_organization:org,p_channel:channel.id,
      });
      if(syncError)throw syncError;
      return json({success:true,imported:unique.length,truncated:exported.length>=2000});
    }
    if(action==="channel_status") {
      const {data:channel,error}=await admin.from("whatsapp_channel_connections")
        .select("id,state,webhook_ready,phone") .eq("organization_id",org)
        .eq("provider","wuzapi").eq("state","connected").maybeSingle();
      if(error) throw error;
      const ready=Boolean(channel && channel.state==="connected" &&
        channel.webhook_ready && /^[0-9]{10,15}$/.test(String(channel.phone||"")));
      return json({success:true,channel_connected:ready,staff_role:staffRole,capabilities,
        channel_id:ready?channel?.id:null,channel_phone:ready?channel?.phone:null});
    }
    if(action==="order_recipients"){
      // Consultar apenas os telefones cadastrados e os contatos vinculados
      // à OS desta empresa. Não retornar outros clientes nem criar conversas.
      const orderId=String(body.service_order_id||"");
      if(!uuid(orderId)||!canRead||!permissions.has("orders.details.view"))
        return json({success:false,error:"OS inválida ou acesso negado."},403);
      const {data:order,error:orderError}=await admin.from("service_orders")
        .select("id,customer_id").eq("organization_id",org).eq("id",orderId).maybeSingle();
      if(orderError)throw orderError;
      if(!order?.customer_id)return json({success:false,error:"OS não encontrada nesta empresa."},404);
      const {data:customer,error:customerError}=await admin.from("customers")
        .select("full_name,trade_name,legal_name,phone,whatsapp")
        .eq("organization_id",org).eq("id",order.customer_id).maybeSingle();
      if(customerError)throw customerError;
      const normalize=(value:unknown)=>{
        const digits=String(value||"").replace(/\D/g,"");
        return digits.length===10||digits.length===11?"55"+digits:digits;
      };
      const recipients:Array<Record<string,unknown>>=[];
      const seen=new Set<string>();
      for(const field of ["whatsapp","phone"] as const){
        const phone=normalize(customer?.[field]);
        if(!/^55[1-9]\d{9,10}$/.test(phone)||seen.has(phone))continue;
        seen.add(phone);
        recipients.push({kind:"registered",field,
          name:String(customer?.full_name||customer?.trade_name||customer?.legal_name||"Cliente"),
          phone});
      }
      // Contatos adicionais são compartilhados com Cadastros pelo vínculo legado do cliente.
      if((canSend && permissions.has("whatsapp.inbox.send")) || permissions.has("registrations.contacts.view") || permissions.has("registrations.contacts.manage")){
        const {data:entity,error:entityError}=await admin.from("entities")
          .select("id").eq("organization_id",org).eq("legacy_customer_id",order.customer_id).maybeSingle();
        if(entityError)throw entityError;
        if(entity){
          const {data:contacts,error:contactsError}=await admin.from("entity_contacts")
            .select("id,name,phone,whatsapp").eq("organization_id",org)
            .eq("entity_id",entity.id).eq("is_active",true).order("name");
          if(contactsError)throw contactsError;
          for(const contact of contacts||[]){
            for(const field of ["whatsapp","phone"] as const){
              const phone=normalize(contact[field]);
              if(!/^55[1-9]\d{9,10}$/.test(phone)||seen.has(phone))continue;
              seen.add(phone);
              recipients.push({kind:"registered",field,entity_contact_id:contact.id,name:contact.name,phone});
            }
          }
        }
      }
      const {data:channel,error:channelError}=await admin.from("whatsapp_channel_connections")
        .select("id,phone").eq("organization_id",org).eq("provider","wuzapi")
        .eq("state","connected").eq("webhook_ready",true).maybeSingle();
      if(channelError)throw channelError;
      if(!channel)return json({success:true,recipients});
      // A foto reaproveita o cache privado e a conta WhatsApp desta empresa.
      for(const recipient of recipients){
        recipient.account_phone=channel.phone;
        recipient.chat_jid=String(recipient.phone)+"@s.whatsapp.net";
      }
      const {data:links,error:linkError}=await admin.from("union_whatsapp_order_contacts")
        .select("conversation_id,chat_jid,contact_name,contact_phone")
        .eq("organization_id",org).eq("service_order_id",orderId)
        .eq("channel_id",channel.id).eq("account_phone",channel.phone)
        .order("created_at",{ascending:true}).limit(30);
      if(linkError)throw linkError;
      for(const linked of links||[]){
        const number=normalize(linked.contact_phone);
        if(!/^55[1-9]\d{9,10}$/.test(number)||seen.has(number))continue;
        seen.add(number);
        recipients.push({kind:"linked",conversation_id:linked.conversation_id,
          name:linked.contact_name||"Contato vinculado à OS",phone:number,
          chat_jid:linked.chat_jid||number+"@s.whatsapp.net",
          account_phone:channel.phone});
      }
      return json({success:true,recipients});
    }
    // A OS e os cadastros compartilham o mesmo ingresso no atendimento.
    // Identidade e telefone são sempre obtidos do banco, com escopo da empresa;
    // números recebidos do navegador nunca autorizam acesso a conversas.
    if(action==="os_join" || action==="contact_join") {
      let storedPhone="";
      let selectedLinkedConversation="";
      if(action==="os_join"){
        if(!canRead || !permissions.has("orders.details.view"))
          return json({success:false,error:"Sem permissão para acessar a OS e seus atendimentos."},403);
        const orderId=String(body.service_order_id||"");
        if(!uuid(orderId))
          return json({success:false,error:"Informe uma OS válida."},400);
        const {data:order,error:orderError}=await admin.from("service_orders")
          .select("id,customer_id").eq("organization_id",org).eq("id",orderId).maybeSingle();
        if(orderError)throw orderError;
        if(!order?.customer_id)
          return json({success:false,error:"OS ou cliente não encontrado nesta empresa."},404);
        const {data:customer,error:customerError}=await admin.from("customers")
          .select("phone,whatsapp").eq("organization_id",org)
          .eq("id",order.customer_id).maybeSingle();
        if(customerError)throw customerError;
        if(!customer)
          return json({success:false,error:"Cliente da OS não encontrado."},404);
        const linkedId=String(body.linked_conversation_id||"");
        if(linkedId){
          if(!uuid(linkedId))return json({success:false,error:"Contato vinculado inválido."},400);
          selectedLinkedConversation=linkedId;
        }
        const field=body.registered_phone_field==="phone"?"phone":"whatsapp";
        const additionalId=String(body.entity_contact_id||"");
        if(additionalId){
          if(linkedId || !uuid(additionalId) ||
            !((canSend && permissions.has("whatsapp.inbox.send"))||permissions.has("registrations.contacts.view")||permissions.has("registrations.contacts.manage")))
            return json({success:false,error:"Contato adicional inválido ou acesso negado."},403);
          const {data:entity,error:entityError}=await admin.from("entities")
            .select("id").eq("organization_id",org).eq("legacy_customer_id",order.customer_id).maybeSingle();
          if(entityError)throw entityError;
          if(!entity)return json({success:false,error:"Cadastro do cliente não encontrado."},404);
          const {data:contact,error:contactError}=await admin.from("entity_contacts")
            .select("phone,whatsapp").eq("organization_id",org).eq("entity_id",entity.id)
            .eq("id",additionalId).eq("is_active",true).maybeSingle();
          if(contactError)throw contactError;
          if(!contact)return json({success:false,error:"Contato não pertence ao cadastro desta OS ou está inativo."},403);
          storedPhone=String(contact[field]||"");
        }else storedPhone=String(customer[field]||customer.whatsapp||customer.phone||"");
      }else if(body.pbx_phone!==undefined){
        // PBX uses the same conversation resolution/join as OS; the supplied number
        // is not a customer identifier or permission grant. Require the existing PBX
        // access guard and the same send capability as the PBX UI.
        if(!canRead||!allowed("send"))
          return json({success:false,error:"Seu perfil não permite acessar o WhatsApp pelo PABX."},403);
        const {data:pbxAccess,error:pbxAccessError}=await scoped.rpc("pbx_contact_access_v1",{p_organization_id:org});
        if(pbxAccessError||pbxAccess!==true)return json({success:false,error:"Acesso ao PABX negado."},403);
        if(typeof body.pbx_phone!=="string"||!/^55[1-9][0-9]{9,10}$/.test(body.pbx_phone)||body.entity_id||body.entity_contact_id||body.customer_id)
          return json({success:false,error:"Número do PABX inválido."},400);
        storedPhone=body.pbx_phone;
      }else{
        if(!canRead) return json({success:false,error:"Sem acesso aos atendimentos."},403);
        const entityId=String(body.entity_id||"");
        const entityContactId=String(body.entity_contact_id||"");
        const customerId=String(body.customer_id||"");
        if((!uuid(entityId) && !uuid(customerId)) ||
          (entityId && customerId) || (entityContactId && (!uuid(entityId) || !uuid(entityContactId))))
          return json({success:false,error:"Informe um cadastro válido."},400);
        let registered:{phone:string|null;whatsapp:string|null}|null=null;
        if(entityId){
          if(!permissions.has("customers.view"))
            return json({success:false,error:"Sem permissão para acessar cadastros."},403);
          if(entityContactId){
            if(!permissions.has("registrations.contacts.view") && !permissions.has("registrations.contacts.manage"))
              return json({success:false,error:"Sem permissão para acessar contatos do cadastro."},403);
            const {data,error}=await admin.from("entity_contacts")
              .select("phone,whatsapp").eq("organization_id",org).eq("entity_id",entityId)
              .eq("id",entityContactId).eq("is_active",true).maybeSingle();
            if(error)throw error;
            registered=data;
          }else{
            const {data,error}=await admin.from("entities")
              .select("phone,whatsapp").eq("organization_id",org).eq("id",entityId).maybeSingle();
            if(error)throw error;
            registered=data;
          }
        }else{
          if(!permissions.has("customers.details.view"))
            return json({success:false,error:"Sem permissão para acessar os detalhes do cliente."},403);
          const {data,error}=await admin.from("customers")
            .select("phone,whatsapp").eq("organization_id",org).eq("id",customerId).maybeSingle();
          if(error)throw error;
          registered=data;
        }
        if(!registered) return json({success:false,error:"Cadastro não encontrado nesta empresa."},404);
        storedPhone=String(registered.whatsapp||registered.phone||"");
      }
      const raw=storedPhone.replace(/\D/g,"");
      const contactPhone=raw.length===10 || raw.length===11 ? "55"+raw : raw;
      if(!/^55[1-9]\d{9,10}$/.test(contactPhone)&&!selectedLinkedConversation)
        return json({success:true,found:false,can_start:false});
      const {data:channel,error:channelError}=await admin.from("whatsapp_channel_connections")
        .select("id,phone").eq("organization_id",org)
        .eq("provider","wuzapi").eq("state","connected").eq("webhook_ready",true)
        .maybeSingle();
      if(channelError)throw channelError;
      if(!channel || !/^[0-9]{10,15}$/.test(String(channel.phone||"")))
        return json({success:false,error:"Canal WhatsApp não conectado."},409);
      const scope=()=>admin.from("union_whatsapp_conversations")
        .select("id,chat_jid,status,assigned_to,contact_phone")
        .eq("organization_id",org).eq("channel_id",channel.id).eq("account_phone",channel.phone);
      let matching:Array<{id:string;chat_jid:string;status:string;assigned_to:string|null;contact_phone:string|null}>=[];
      if(selectedLinkedConversation){
        // A request cannot select an arbitrary conversation ID. It must be a
        // previously linked participant of THIS order in THIS connected account.
        const {data:linked,error:linkError}=await admin.from("union_whatsapp_order_contacts")
          .select("conversation_id").eq("organization_id",org)
          .eq("service_order_id",String(body.service_order_id||""))
          .eq("conversation_id",selectedLinkedConversation)
          .eq("channel_id",channel.id).eq("account_phone",channel.phone).maybeSingle();
        if(linkError)throw linkError;
        if(!linked)return json({success:false,error:"Este contato não está vinculado à OS."},403);
        const {data:linkedThread,error:linkedError}=await scope()
          .eq("id",selectedLinkedConversation).maybeSingle();
        if(linkedError)throw linkedError;
        matching=linkedThread?[linkedThread]:[];
      }else{
        const {data:byPhone,error:phoneError}=await scope()
          .in("contact_phone",[contactPhone,contactPhone.slice(2)])
          .order("last_message_at",{ascending:false,nullsFirst:false}).limit(3);
        if(phoneError)throw phoneError;
        matching=byPhone||[];
        // WuzAPI resolves aliases; never guess a ninth digit.
        if(matching.length!==1){
          try {
            const verified=await verifyWhatsAppNumber(contactPhone);
            if(!("error" in verified)){
              const {data:byJid,error:jidError}=await scope()
                .eq("chat_jid",verified.jid).limit(2);
              if(jidError)throw jidError;
              matching=byJid||[];
            }
          }catch(error){
            if(matching.length>1)throw error;
          }
        }
      }
      if(matching.length>1)
        return json({success:false,error:"Existem conversas ambíguas para este número. Consulte o Atendimento."},409);
      const thread=matching[0];
      const grantFor=async(phone:string,threadId:string|null,threadPhone?:string)=>canSend&&/^55[1-9]\d{9,10}$/.test(phone)
        ? await issueShortcutGrant(privateKey,{org,actor:actorId,channel:channel.id,account:channel.phone,phone,threadPhone,thread:threadId,...(action==="os_join"?{orderId:String(body.service_order_id)}:{})}) : undefined;
      if(!thread)return json({success:true,found:false,
        can_start:!selectedLinkedConversation&&canSend,shortcut_token:!selectedLinkedConversation?await grantFor(contactPhone,null):undefined});
      const shortcutToken=(thread.status==="finished" || action==="os_join") ? await grantFor(
        selectedLinkedConversation?shortcutPhone(thread.contact_phone):contactPhone,thread.id,shortcutPhone(thread.contact_phone)) : undefined;
      // A waiting attendance has no owner yet. Use the same authenticated
      // SELECT/RLS scope as the inbox, including department and forwarding
      // restrictions. The shortcut must not assume or join the conversation
      // simply because the operator opened the OS.
      let waitingInOwnQueue=false;
      if(thread.status==="waiting" && !thread.assigned_to){
        if(canManage)waitingInOwnQueue=true;
        else if(allowed("view_queues")){
          const {data:visibleWaiting,error:visibleWaitingError}=await scoped
            .from("union_whatsapp_conversations").select("id")
            .eq("organization_id",org).eq("channel_id",channel.id)
            .eq("account_phone",channel.phone).eq("id",thread.id)
            .eq("status","waiting").is("assigned_to",null).maybeSingle();
          if(visibleWaitingError)throw visibleWaitingError;
          waitingInOwnQueue=Boolean(visibleWaiting);
        }
      }
      // Explicit signature sending may claim a waiting attendance or start a new
      // protocol for a finished thread. Ordinary OS/contact previews stay read-only.
      if(action==="os_join" && body.signature_invite===true &&
        (thread.status==="waiting" || thread.status==="finished")){
        if(!allowed("send"))
          return json({success:false,error:"Seu perfil não permite enviar mensagens."},403);
        if(thread.status==="waiting"){
          if(!allowed("assume") || !waitingInOwnQueue)
            return json({success:false,error:"Seu perfil não permite assumir este atendimento."},403);
          // The existing assume action checks department membership and claims
          // atomically; do not grant participation or ownership here.
          return json({success:true,found:true,conversation_id:thread.id,signature_next_action:"assume"});
        }
        if(!shortcutToken)
          return json({success:false,error:"Seu perfil não permite iniciar um novo atendimento."},403);
        return json({success:true,found:true,conversation_id:thread.id,signature_next_action:"restart",shortcut_token:shortcutToken});
      }
      const otherOperator=thread.status==="in_att" &&
        Boolean(thread.assigned_to && thread.assigned_to!==actorId);
      const alreadyOwn=thread.assigned_to===actorId;
      let joined=false;
      if(otherOperator){
        if(!permissions.has("whatsapp.inbox.send") || !allowed("send") || !allowed("collaborate"))
          return json({success:false,error:"Seu perfil não permite participar do atendimento de outro operador."},403);
        const {data:existing,error:existingError}=await admin.from("union_whatsapp_conversation_participants")
          .select("status").eq("organization_id",org).eq("conversation_id",thread.id)
          .eq("user_id",actorId).maybeSingle();
        if(existingError)throw existingError;
        if(existing?.status!=="active"){
          const {error:joinError}=await admin.from("union_whatsapp_conversation_participants")
            .upsert({organization_id:org,conversation_id:thread.id,user_id:actorId,
              status:"active",requested_by:actorId,decided_by:actorId,
              updated_at:new Date().toISOString()},{onConflict:"conversation_id,user_id"});
          if(joinError)throw joinError;
          await admin.from("union_whatsapp_conversations")
            .update({updated_at:new Date().toISOString()})
            .eq("organization_id",org).eq("id",thread.id);
        }
        joined=true;
      }else if(!alreadyOwn && !canManage && !waitingInOwnQueue){
        // A closed thread is not an active attendance. Operators allowed to
        // start/send can compose a new message without accessing its history.
        // Keep the previous owner and all protocols unchanged until sending.
        if(thread.status==="finished" && shortcutToken){
          const {data:activeProtocol,error:protocolError}=await admin.from("union_whatsapp_protocols")
            .select("id").eq("organization_id",org).eq("conversation_id",thread.id)
            .is("closed_at",null).limit(1);
          if(protocolError)throw protocolError;
          if(!activeProtocol?.length)
            return json({success:true,found:false,can_start:true,shortcut_token:shortcutToken});
        }
        return json({success:false,error:"Este atendimento está fora da sua fila ou já foi finalizado."},403);
      }
      let responsible_name:string|null=null;
      if(otherOperator && thread.assigned_to){
        const {data:responsible}=await admin.from("profiles")
          .select("full_name").eq("id",thread.assigned_to).maybeSingle();
        responsible_name=String(responsible?.full_name||"Outro operador").trim().slice(0,100);
      }
      return json({success:true,found:true,conversation_id:thread.id,
        participating:joined,responsible_name,shortcut_token:shortcutToken});
    }

    if(action==="start") {
      const firstAttachment=body.first_attachment===true;
      if(!firstAttachment && (typeof body.first_message!=="string" || !body.first_message.trim()))
        return json({success:false,code:"first_message_required",
          error:"Envie a primeira mensagem para iniciar o atendimento."},400);
      const inputDigits=String(body.phone||"").replace(/\D/g,"");
      const national=inputDigits.startsWith("55") && inputDigits.length>11
        ? inputDigits.slice(2) : inputDigits;
      if(!/^[1-9][0-9][0-9]{8,9}$/.test(national))
        return json({success:false,error:"Informe um telefone brasileiro com DDD válido."},400);
      // Resolve the actual WhatsApp identity first (including optional ninth digit).
      // Never create a conversation when the provider rejects or cannot verify.
      const verified=await verifyWhatsAppNumber("55"+national);
      if("error" in verified)return json({success:false,error:verified.error},verified.status);
      const phone=verified.phone!;
      const customerName=String(body.contact_name||"").trim().slice(0,120);
      const {data:channel,error:channelError}=await admin.from("whatsapp_channel_connections")
        .select("id,state,webhook_ready,phone").eq("organization_id",org)
        .eq("provider","wuzapi").eq("state","connected").maybeSingle();
      if(channelError || !channel || channel.state!=="connected" || !channel.webhook_ready || !/^[0-9]{10,15}$/.test(channel.phone||""))
        return json({success:false,error:"Conecte o canal WhatsApp antes de iniciar uma conversa."},409);
      const jid=verified.jid;
      const {data:knownContact,error:knownError}=await admin.from("union_whatsapp_contacts")
        .select("display_name,device_name,imported_name,profile_name,wuzapi_verified_saved")
        .eq("organization_id",org).eq("channel_id",channel.id).eq("account_phone",channel.phone)
        .eq("chat_jid",jid).maybeSingle();
      if(knownError)throw knownError;
      const crmName=(await crmNamesFor([phone])).get(contactPhoneKey(phone)) || "";
      // Starting from OS does not count as a manual contact edit.
      const preferredName=knownContact?.display_name || crmName ||
        knownContact?.device_name ||
        (knownContact?.wuzapi_verified_saved ? knownContact.imported_name : null) ||
        knownContact?.profile_name || verified.verified_name || customerName || phone;
      // Always look for the authoritative JID FIRST; never substitute another
      // identity just because two contact_phone display values are similar.
      const {data:knownThreads,error:matchError}=await admin.from("union_whatsapp_conversations")
        .select("id,status,assigned_to,chat_jid").eq("organization_id",org)
        .eq("channel_id",channel.id).eq("account_phone",channel.phone)
        .eq("chat_jid",jid).limit(1);
      if(matchError)throw matchError;
      const previouslyKnown=knownThreads?.[0];
      const contextualStart=Boolean(shortcutNumberAllowed && shortcutGrant?.channel===channel.id && shortcutGrant.account===channel.phone && (!shortcutGrant.thread || shortcutGrant.thread===previouslyKnown?.id));
      if(body.shortcut_token && !contextualStart)return json({success:false,error:"O acesso ao contato expirou ou mudou. Reabra o atendimento."},403);
      if(contextualStart && previouslyKnown && previouslyKnown.status!=="finished" && !(previouslyKnown.status==="in_att"&&previouslyKnown.assigned_to===actorId))return json({success:false,error:"O atendimento mudou. Reabra a conversa para assumir ou participar."},409);
      if(contextualStart && previouslyKnown?.status==="finished"){
        const {data:openProtocols,error:openProtocolError}=await admin.from("union_whatsapp_protocols").select("id").eq("organization_id",org).eq("conversation_id",previouslyKnown.id).is("closed_at",null).limit(1);
        if(openProtocolError)throw openProtocolError;
        if(openProtocols?.length)return json({success:false,error:"Existe um protocolo ativo. Reabra o atendimento."},409);
      }
      const attachmentGrant=async(id:string)=>contextualStart?await issueShortcutGrant(privateKey,{org,actor:actorId,channel:channel.id,account:channel.phone,phone:shortcutPhone(phone),thread:id,...(shortcutGrant?.orderId?{orderId:shortcutGrant.orderId}:{})}):undefined;
      // For a signature restart, the verified WhatsApp identity must still be
      // exactly the closed thread authorized by os_join, never another contact.
      const expectedClosedId=String(body.linked_conversation_id||"");
      if(expectedClosedId && (!uuid(expectedClosedId) ||
        previouslyKnown?.id!==expectedClosedId || previouslyKnown.status!=="finished"))
        return json({success:false,error:"A situação ou identidade do atendimento mudou. Confira a conversa antes de enviar."},409);
      // Only called from an explicit first attachment send, never from the
      // draft, document selector, or attachment preview. This history-only
      // anchor is excluded from operational attendance and allocates no protocol.
      if(firstAttachment){
        if(!allowed("send") || !permissions.has("whatsapp.inbox.send") ||
          (!contextualStart && !canManage && !allowed("view_assigned")))
          return json({success:false,error:"Seu perfil não permite iniciar atendimento com anexo."},403);
        if(!uuid(String(body.client_message_id||"")))
          return json({success:false,error:"Identificador de envio inválido."},400);
        const existing=previouslyKnown;
        if(existing){
          if(existing.status!=="finished" || (!contextualStart && !canManage && existing.assigned_to!==actorId))
            return json({success:false,error:"Já existe um atendimento para este número. Abra a conversa existente antes de enviar."},409);
          return json({success:true,conversation_id:existing.id,shortcut_token:await attachmentGrant(existing.id)});
        }
        const {data:created,error:createError}=await admin.from("union_whatsapp_conversations")
          .upsert({organization_id:org,channel_id:channel.id,account_phone:channel.phone,chat_jid:jid,
            contact_name:preferredName,contact_phone:phone,status:"finished",assigned_to:actorId,history_archive_only:true
          },{onConflict:"channel_id,account_phone,chat_jid",ignoreDuplicates:true})
          .select("id").maybeSingle();
        if(createError)throw createError;
        if(!created)return json({success:false,error:"A conversa mudou enquanto o envio era preparado. Confira o atendimento."},409);
        return json({success:true,conversation_id:created.id,shortcut_token:await attachmentGrant(created.id)});
      }
      // Envio inicial confirmado: não criar/reabrir protocolo por abrir a OS,
      // nem por apenas escolher "Iniciar conversa". O primeiro protocolo nasce
      // somente depois de a ponte confirmar uma mensagem real.
      const firstMessage=typeof body.first_message==="string" ? body.first_message.trim() : null;
      if(firstMessage!==null){
        if(!allowed("send") || !permissions.has("whatsapp.inbox.send"))
          return json({success:false,error:"Seu perfil não permite enviar mensagens."},403);
        const clientId=String(body.client_message_id||"");
        if(!firstMessage || firstMessage.length>3900 || !uuid(clientId))
          return json({success:false,error:"Informe uma primeira mensagem válida."},400);
        if(previouslyKnown?.status==="in_att" && previouslyKnown.assigned_to!==actorId)
          return json({success:false,error:"Este cliente já está em atendimento com outro funcionário."},409);

        const {data:firstProfile}=await admin.from("profiles")
          .select("full_name").eq("id",actorId).maybeSingle();
        const rawFirstName=String(firstProfile?.full_name||"").trim().split(/\s+/)[0]
          .replace(/[*_~`\r\n]/g,"");
        const senderName=rawFirstName
          ? rawFirstName[0].toLocaleUpperCase("pt-BR")+rawFirstName.slice(1) : null;
        const outbound=senderName ? `*${senderName}*\n\n${firstMessage}` : firstMessage;
        if(outbound.length>4000)
          return json({success:false,error:"A mensagem excede o limite de caracteres."},400);

        // O callback WuzAPI pode chegar antes desta requisição. O retorno
        // confirmado é a única autorização para materializar o protocolo.
        let providerId="";
        try {
          providerId=await signedBridge(
            {id:channel.id,organization_id:org},outbound,jid,clientId,
          );
        }catch{
          return json({success:false,code:"delivery_unknown",
            error:"O envio não foi confirmado. Confira o WhatsApp antes de tentar novamente."},502);
        }
        try {
        const now=new Date().toISOString();
        let conversationId=previouslyKnown?.id||"";
        let previousState=previouslyKnown?.status||"";
        if(!conversationId){
          const {data:created,error:createError}=await admin.from("union_whatsapp_conversations")
            .upsert({organization_id:org,channel_id:channel.id,account_phone:channel.phone,chat_jid:jid,
              contact_name:preferredName,contact_phone:phone,status:"in_att",assigned_to:actorId,
            },{onConflict:"channel_id,account_phone,chat_jid",ignoreDuplicates:true})
            .select("id").maybeSingle();
          if(createError)throw createError;
          conversationId=created?.id||"";
        }
        if(!conversationId){
          const {data:existing,error:existingError}=await admin.from("union_whatsapp_conversations")
            .select("id,status,assigned_to").eq("organization_id",org)
            .eq("channel_id",channel.id).eq("account_phone",channel.phone)
            .eq("chat_jid",jid).single();
          if(existingError||!existing)throw existingError||Error("conversation_not_found");
          if(existing.status==="in_att" && existing.assigned_to!==actorId)
            return json({success:false,code:"delivery_confirmed",
              error:"Mensagem enviada, mas outra pessoa assumiu o atendimento. Confira o histórico."},409);
          conversationId=existing.id;
          previousState=existing.status;
        }
        if(previousState && previousState!=="in_att"){
          const {data:claimed,error:claimError}=await admin.from("union_whatsapp_conversations")
            .update({status:"in_att",assigned_to:actorId,updated_at:now})
            .eq("organization_id",org).eq("id",conversationId).eq("status",previousState)
            .select("id").maybeSingle();
          if(claimError)throw claimError;
          if(!claimed) return json({success:false,code:"delivery_confirmed",
            error:"Mensagem enviada, mas a conversa mudou de responsável. Confira o histórico."},409);
        }
        const {data:activeProtocol,error:protocolError}=await admin.from("union_whatsapp_protocols")
          .select("id").eq("organization_id",org).eq("conversation_id",conversationId)
          .is("closed_at",null).maybeSingle();
        if(protocolError||!activeProtocol)throw protocolError||Error("first_message_protocol_missing");

        // O webhook pode ter gravado o eco antes de o protocolo ser ativado;
        // deduplicar pelo ID do provedor e associar o eco ao protocolo atual.
        const {data:echo,error:echoError}=await admin.from("union_whatsapp_messages")
          .select("id,protocol_id").eq("organization_id",org)
          .eq("channel_id",channel.id).eq("account_phone",channel.phone)
          .eq("provider_message_id",providerId).maybeSingle();
        if(echoError)throw echoError;
        if(echo){
          const {error:updateError}=await admin.from("union_whatsapp_messages")
            .update({protocol_id:activeProtocol.id,body_text:outbound,
              sender_name:senderName,sender_user_id:actorId,origin:"union",delivery_status:"sent"})
            .eq("organization_id",org).eq("id",echo.id).eq("conversation_id",conversationId);
          if(updateError)throw updateError;
        }else{
          const {error:messageError}=await admin.from("union_whatsapp_messages")
            .upsert({organization_id:org,channel_id:channel.id,account_phone:channel.phone,
              conversation_id:conversationId,provider_message_id:providerId,
              direction:"outgoing",message_type:"text",body_text:outbound,
              sender_name:senderName,sender_user_id:actorId,sent_at:now,delivery_status:"sent",origin:"union",
            },{onConflict:"channel_id,account_phone,provider_message_id",ignoreDuplicates:true});
          if(messageError)throw messageError;
        }
        const {error:previewError}=await admin.from("union_whatsapp_conversations")
          .update({last_message:outbound,last_message_at:now,updated_at:now})
          .eq("organization_id",org).eq("id",conversationId);
        if(previewError)throw previewError;
        if(!previouslyKnown || previousState!=="in_att")
          await admin.from("union_whatsapp_handoffs").insert({
            organization_id:org,conversation_id:conversationId,actor_id:actorId,action:"start",
          });
        return json({success:true,conversation_id:conversationId,
          provider_message_id:providerId,first_message_sent:true});
        }catch(reason){
          console.error("union-whatsapp-inbox: confirmed_first_message_persistence_failed",String(reason));
          return json({success:false,code:"delivery_confirmed",
            error:"A mensagem foi enviada ao WhatsApp, mas o histórico não foi confirmado. Confira a conversa antes de tentar novamente."},502);
        }
      }
      const {data:created,error:createError}=previouslyKnown ? {data:null,error:null} :
        await admin.from("union_whatsapp_conversations")
        .upsert({organization_id:org,channel_id:channel.id,account_phone:channel.phone,chat_jid:jid,
          contact_name:preferredName,contact_phone:phone,
          status:"in_att",assigned_to:actorId,
        },{onConflict:"channel_id,account_phone,chat_jid",ignoreDuplicates:true})
        .select("id").maybeSingle();
      if(createError) throw createError;
      if(created) {
        
        await admin.from("union_whatsapp_handoffs").insert({
          organization_id:org,conversation_id:created.id,actor_id:actorId,action:"start"
        });
        return json({success:true,conversation_id:created.id});
      }
      const readExisting=previouslyKnown ? {data:previouslyKnown,error:null} :
        await admin.from("union_whatsapp_conversations")
        .select("id,status,assigned_to").eq("organization_id",org)
        .eq("channel_id",channel.id).eq("account_phone",channel.phone).eq("chat_jid",jid).single();
      const {data:existing,error:existingError}=readExisting;
      if(existingError || !existing) throw existingError || Error("conversation_not_found");
      if(existing.status==="in_att" && existing.assigned_to===actorId) {
        
        return json({success:true,conversation_id:existing.id,already_open:true});
      }
      if(existing.status==="in_att" && existing.assigned_to!==actorId)
        return json({success:false,error:"Este cliente já está em atendimento com outro funcionário."},409);
      // Starting a conversation with an existing closed number resumes
      // the same conversation and preserves its history. This is an
      // authorized send action; it must not leave the status finished.
      const claimQuery=admin.from("union_whatsapp_conversations")
        .update({status:"in_att",assigned_to:actorId,updated_at:new Date().toISOString()})
        .eq("organization_id",org).eq("id",existing.id)
        .eq("status",existing.status);
      const {data:claimed,error:claimError}=await (existing.assigned_to
        ? claimQuery.eq("assigned_to",existing.assigned_to)
        : claimQuery.is("assigned_to",null))
        .select("id").maybeSingle();
      if(claimError) throw claimError;
      if(!claimed) return json({success:false,error:"A conversa foi assumida por outro funcionário."},409);
      
      await admin.from("union_whatsapp_handoffs").insert({
        organization_id:org,conversation_id:claimed.id,actor_id:actorId,action:"start"
      });
      return json({success:true,conversation_id:claimed.id});
    }

    // Busca somente atendimentos ativos nesta empresa, sem entregar o conteúdo
    // ao solicitante. Um telefone ambíguo exige o protocolo específico.
    if(action==="participant_request_protocol"){
      if(!permissions.has("whatsapp.inbox.send") || !allowed("collaborate"))
        return json({success:false,error:"Seu perfil não pode solicitar participação."},403);
      const rawPhone=String(body.phone||"").replace(/\D/g,"");
      const byPhone=rawPhone.length>0;
      let lookup=admin.from("union_whatsapp_conversations")
        .select("id,assigned_to,channel_id,account_phone")
        .eq("organization_id",org).eq("status","in_att");
      if(byPhone){
        let digits=rawPhone;
        if(digits.startsWith("55") && [12,13].includes(digits.length))digits=digits.slice(2);
        if(!/^[1-9][0-9]{9,10}$/.test(digits))
          return json({success:false,error:"Informe um telefone válido com DDD."},400);
        // Telefones brasileiros podem estar armazenados com ou sem o nono dígito.
        const variants=new Set([digits,"55"+digits]);
        if(digits.length===11 && digits[2]==="9"){
          const withoutNine=digits.slice(0,2)+digits.slice(3);
          variants.add(withoutNine);variants.add("55"+withoutNine);
        }else if(digits.length===10){
          const withNine=digits.slice(0,2)+"9"+digits.slice(2);
          variants.add(withNine);variants.add("55"+withNine);
        }
        lookup=lookup.in("contact_phone",[...variants]);
      }else{
        const protocol=Number(body.protocol_number);
        if(!Number.isSafeInteger(protocol)||protocol<1||protocol>999999999999)
          return json({success:false,error:"Informe um protocolo ATD válido."},400);
        lookup=lookup.eq("last_protocol_number",protocol);
      }
      const {data:threads,error:searchError}=await lookup.limit(3);
      if(searchError)throw searchError;
      if(!threads?.length)
        return json({success:false,error:byPhone?"Não há atendimento ativo para este número.":"Não há atendimento ativo com este protocolo."},404);
      if(threads.length!==1 || !threads[0].assigned_to)
        return json({success:false,error:"Há mais de um atendimento possível ou sem responsável. Informe o protocolo ATD."},409);
      const target=threads[0];
      if(target.assigned_to===actorId)
        return json({success:false,error:"Você já é o responsável por esta conversa."},409);
      const {data:account,error:accountError}=await admin.from("whatsapp_channel_connections")
        .select("id").eq("id",target.channel_id).eq("organization_id",org)
        .eq("phone",target.account_phone).eq("provider","wuzapi")
        .eq("state","connected").eq("webhook_ready",true).maybeSingle();
      if(accountError)throw accountError;
      if(!account)return json({success:false,error:"O canal deste atendimento não está ativo."},409);
      const {data:existing,error:existingError}=await admin.from("union_whatsapp_conversation_participants")
        .select("status").eq("organization_id",org).eq("conversation_id",target.id)
        .eq("user_id",actorId).maybeSingle();
      if(existingError)throw existingError;
      if(existing?.status==="active")return json({success:true,participation_status:"active",conversation_id:target.id});
      if(existing?.status==="requested")return json({success:true,participation_status:"requested"});
      const {error:saveError}=await admin.from("union_whatsapp_conversation_participants")
        .upsert({organization_id:org,conversation_id:target.id,user_id:actorId,
          status:"requested",requested_by:actorId,decided_by:null,
          updated_at:new Date().toISOString()},{onConflict:"conversation_id,user_id"});
      if(saveError)throw saveError;
      // A atualização acorda as telas do responsável sem mudar a atribuição.
      await admin.from("union_whatsapp_conversations").update({updated_at:new Date().toISOString()})
        .eq("id",target.id).eq("organization_id",org);
      return json({success:true,participation_status:"requested"});
    }

    const {data:thread,error:threadError}=await admin.from("union_whatsapp_conversations")
      .select("id,organization_id,channel_id,account_phone,chat_jid,contact_name,contact_phone,status,assigned_to,department_id,service_order_id,last_message_at")
      .eq("id",conversationId).eq("organization_id",org).maybeSingle();
    if(threadError) throw threadError;
    if(!thread) return json({success:false,error:"Conversa não encontrada nesta empresa."},404);
    // Do not read or operate on conversations of disconnected/retired channels.
    const {data:activeChannel,error:activeChannelError}=await admin
      .from("whatsapp_channel_connections")
      .select("id,state,webhook_ready,phone")
      .eq("id",thread.channel_id).eq("organization_id",org)
      .eq("provider","wuzapi").eq("state","connected").maybeSingle();
    if(activeChannelError)throw activeChannelError;
    if(!activeChannel || activeChannel.state!=="connected" ||
      !activeChannel.webhook_ready ||
      !/^[0-9]{10,15}$/.test(String(activeChannel.phone||"")) ||
      thread.account_phone!==activeChannel.phone)
      return json({success:false,error:"Este canal WhatsApp não está conectado."},409);
    // The queue-access result is also used by mark_read below. Keep it in
    // function scope: declaring it inside the manager guard caused repeated
    // ReferenceError/HTTP 500 for waiting conversations opened by operators.
    const contextualFirstMedia=Boolean(shortcutGrant && shortcutGrant.thread===thread.id && shortcutGrant.channel===thread.channel_id && shortcutGrant.account===thread.account_phone && [shortcutGrant.phone,shortcutGrant.threadPhone].includes(shortcutPhone(thread.contact_phone)) && thread.status==="finished" && body.first_media===true && (action==="prepare_media" || action==="send_media"));
    if(contextualFirstMedia){
      const {data:openProtocols,error:openProtocolError}=await admin.from("union_whatsapp_protocols").select("id").eq("organization_id",org).eq("conversation_id",thread.id).is("closed_at",null).limit(1);
      if(openProtocolError)throw openProtocolError;
      if(openProtocols?.length)return json({success:false,error:"Existe um protocolo ativo. Reabra o atendimento."},409);
    }
    let inQueue=false;
    let isParticipant=false;
    if(!canManage){
      const {data:membership,error:participantError}=await admin
        .from("union_whatsapp_conversation_participants").select("status")
        .eq("organization_id",org).eq("conversation_id",thread.id)
        .eq("user_id",actorId).maybeSingle();
      if(participantError)throw participantError;
      isParticipant=membership?.status==="active" && allowed("collaborate");

      const assigned=allowed("view_assigned") && thread.assigned_to===actorId;
      if(allowed("view_queues") && thread.status==="waiting" && !thread.assigned_to){
        if(!thread.department_id) inQueue=true;
        else{
          const {data:membership,error:membershipError}=await admin.from("union_whatsapp_department_members")
            .select("user_id").eq("organization_id",org)
            .eq("department_id",thread.department_id).eq("user_id",actorId).maybeSingle();
          if(membershipError)throw membershipError;
          inQueue=Boolean(membership);
        }
      }
      if(!assigned && !inQueue && !isParticipant && !contextualFirstMedia) return json({success:false,error:"Atendimento pertencente a outra fila ou outro operador."},403);
    }

    // Catálogo privado compartilhado pela organização; nenhuma URL pública,
    // token de mídia ou path arbitrário vindo do navegador é aceito.
    if(action==="sticker_list") {
      const {data:items,error:itemsError}=await admin.from("union_whatsapp_sticker_library")
        .select("id,storage_path,is_favorite,created_at,last_used_at,file_size,created_by")
        .eq("organization_id",org).order("created_at",{ascending:false}).limit(100);
      if(itemsError)throw itemsError;
      const paths=(items||[]).map(row=>row.storage_path);
      const {data:links,error:linksError}=paths.length
        ? await admin.storage.from("union-whatsapp-media").createSignedUrls(paths,3600)
        : {data:[],error:null};
      if(linksError)throw linksError;
      return json({success:true,stickers:(items||[]).map((item,index)=>({
        id:item.id,is_favorite:item.is_favorite,created_at:item.created_at,
        last_used_at:item.last_used_at,file_size:item.file_size,
        can_remove:item.created_by===actorId||canManage,
        preview_url:links?.[index]?.signedUrl||null,
      }))});
    }
    if(action==="sticker_saved_ids") {
      // Lightweight saved-state lookup for the CURRENT conversation only.
      // No signed media URLs or large library payloads on every chat refresh.
      const requested=Array.isArray(body.message_ids) ? body.message_ids : [];
      if(requested.length>100 || requested.some(id=>typeof id!=="string" || !uuid(id)))
        return json({success:false,error:"Lista de figurinhas inválida."},400);
      const ids=[...new Set(requested as string[])];
      if(!ids.length)return json({success:true,saved_message_ids:[]});
      // Verify the IDs belong to this thread before querying the shared library.
      const {data:owned,error:ownedError}=await admin.from("union_whatsapp_messages")
        .select("id").eq("organization_id",org).eq("conversation_id",thread.id)
        .eq("message_type","sticker").in("id",ids);
      if(ownedError)throw ownedError;
      if(!owned?.length)return json({success:true,saved_message_ids:[]});
      const {data:saved,error:savedError}=await admin.from("union_whatsapp_sticker_library")
        .select("source_message_id").eq("organization_id",org)
        .in("source_message_id",owned.map(row=>row.id));
      if(savedError)throw savedError;
      return json({success:true,saved_message_ids:(saved||[])
        .map(row=>row.source_message_id).filter(Boolean)});
    }
    if(action==="sticker_prepare" || action==="sticker_commit") {
      const size=Number(body.media_size);
      if(!Number.isSafeInteger(size) || size<1 || size>1048576 ||
        String(body.media_mime||"image/webp")!=="image/webp")
        return json({success:false,error:"A figurinha deve ser WebP e ter no máximo 1 MB."},413);
      if(action==="sticker_prepare") {
        const stickerId=crypto.randomUUID();
        const mediaPath=org+"/stickers/"+stickerId+".webp";
        const {data:upload,error:uploadError}=await admin.storage.from("union-whatsapp-media")
          .createSignedUploadUrl(mediaPath,{upsert:false});
        if(uploadError || !upload?.token)throw uploadError||Error("sticker_upload_unavailable");
        return json({success:true,sticker_id:stickerId,upload_path:mediaPath,upload_token:upload.token});
      }
      const stickerId=String(body.sticker_id||"");
      if(!uuid(stickerId))return json({success:false,error:"Figurinha inválida."},400);
      const mediaPath=org+"/stickers/"+stickerId+".webp";
      const {data:stored,error:storedError}=await admin.storage.from("union-whatsapp-media")
        .list(org+"/stickers",{search:stickerId+".webp",limit:5});
      if(storedError)throw storedError;
      const file=(stored||[]).find(item=>item.name===stickerId+".webp");
      const actualSize=Number(file?.metadata?.size||0);
      if(!file || actualSize!==size)
        return json({success:false,error:"O arquivo enviado não corresponde ao cadastro."},409);
      const {data:created,error:saveError}=await admin.from("union_whatsapp_sticker_library")
        .insert({id:stickerId,organization_id:org,storage_path:mediaPath,
          file_size:actualSize,created_by:actorId}).select("id").single();
      if(saveError){
        if(saveError.code==="23505"){
          const {data:existing}=await admin.from("union_whatsapp_sticker_library")
            .select("id").eq("organization_id",org).eq("id",stickerId).maybeSingle();
          if(existing)return json({success:true,sticker_id:existing.id,already_saved:true});
        }
        throw saveError;
      }
      return json({success:true,sticker_id:created.id});
    }

    if(["sticker_save","sticker_favorite","sticker_remove"].includes(action)) {
      if(action==="sticker_save"){
        const messageId=String(body.message_id||"");
        if(!uuid(messageId))return json({success:false,error:"Figurinha inválida."},400);
        const {data:source,error:sourceError}=await admin.from("union_whatsapp_messages")
          .select("id,media_path,message_type,media_mime,media_available")
          .eq("id",messageId).eq("organization_id",org)
          .eq("channel_id",thread.channel_id).eq("conversation_id",thread.id).maybeSingle();
        if(sourceError)throw sourceError;
        if(!source||source.message_type!=="sticker"||!source.media_path ||
          !source.media_path.startsWith(org+"/") ||
          source.media_mime!=="image/webp")
          return json({success:false,error:"Abra a figurinha para sincronizá-la antes de salvar."},409);
        const {data:existing,error:existingError}=await admin.from("union_whatsapp_sticker_library")
          .select("id").eq("organization_id",org).eq("source_message_id",messageId).maybeSingle();
        if(existingError)throw existingError;
        if(existing)return json({success:true,sticker_id:existing.id,already_saved:true});
        const path=source.media_path;
        const segments=path.split("/"),filename=segments.pop()||"";
        const {data:stored,error:storedError}=await admin.storage.from("union-whatsapp-media")
          .list(segments.join("/"),{search:filename,limit:5});
        if(storedError)throw storedError;
        const size=Number(stored?.find(row=>row.name===filename)?.metadata?.size||0);
        if(!Number.isSafeInteger(size)||size<1||size>1048576)
          return json({success:false,error:"Figurinha inválida ou maior que 1 MB."},413);
        const destination=org+"/stickers/"+crypto.randomUUID()+".webp";
        const {error:copyError}=await admin.storage.from("union-whatsapp-media").copy(path,destination);
        if(copyError)throw copyError;
        const {data:created,error:saveError}=await admin.from("union_whatsapp_sticker_library")
          .insert({organization_id:org,storage_path:destination,file_size:size,
            source_message_id:messageId,created_by:actorId})
          .select("id").single();
        if(saveError){
          await admin.storage.from("union-whatsapp-media").remove([destination]);
          // Duplicate concurrent saves should reuse the same company entry.
          if(saveError.code==="23505"){
            const {data:match}=await admin.from("union_whatsapp_sticker_library")
              .select("id").eq("organization_id",org).eq("source_message_id",messageId).maybeSingle();
            if(match)return json({success:true,sticker_id:match.id,already_saved:true});
          }
          throw saveError;
        }
        return json({success:true,sticker_id:created.id});
      }
      const stickerId=String(body.sticker_id||"");
      if(!uuid(stickerId))return json({success:false,error:"Figurinha inválida."},400);
      const {data:sticker,error:stickerError}=await admin.from("union_whatsapp_sticker_library")
        .select("id,created_by").eq("organization_id",org).eq("id",stickerId).maybeSingle();
      if(stickerError)throw stickerError;
      if(!sticker)return json({success:false,error:"Figurinha não encontrada nesta empresa."},404);
      if(action==="sticker_favorite") {
        if(typeof body.is_favorite!=="boolean")
          return json({success:false,error:"Preferência inválida."},400);
        const {error}=await admin.from("union_whatsapp_sticker_library")
          .update({is_favorite:body.is_favorite}).eq("organization_id",org).eq("id",stickerId);
        if(error)throw error;
        return json({success:true});
      }
      if(sticker.created_by!==actorId && !canManage)
        return json({success:false,error:"Somente quem salvou ou um gestor pode remover esta figurinha."},403);
      // Keep the original object: older messages may still refer to it.
      const {error}=await admin.from("union_whatsapp_sticker_library")
        .delete().eq("organization_id",org).eq("id",stickerId);
      if(error)throw error;
      return json({success:true});
    }

    if(["participants","participant_add","participant_respond","participant_remove"].includes(action)){
      const owner=thread.assigned_to===actorId;
      const mayModerate=canManage || owner;
      if(action==="participants"){
        if(!mayModerate && !isParticipant)
          return json({success:false,error:"Sem acesso aos participantes desta conversa."},403);
        const {data:records,error:memberError}=await admin.from("union_whatsapp_conversation_participants")
          .select("user_id,status,requested_by,decided_by,created_at,updated_at")
          .eq("organization_id",org).eq("conversation_id",thread.id)
          .in("status",["active","requested"]).order("created_at",{ascending:true}).limit(100);
        if(memberError)throw memberError;
        const ids=(records||[]).map(row=>row.user_id);
        const {data:people,error:profileError}=ids.length
          ? await admin.from("profiles").select("id,full_name").in("id",ids)
          : {data:[],error:null};
        if(profileError)throw profileError;
        const names=new Map((people||[]).map(row=>[row.id,row.full_name||"Operador"]));
        return json({success:true,participants:(records||[]).map(row=>({
          ...row,name:names.get(row.user_id)||"Operador",
        }))});
      }
      const targetId=String(body.target_user_id||"");
      if(!uuid(targetId))return json({success:false,error:"Operador inválido."},400);
      if(action==="participant_remove"){
        if(!mayModerate && !(isParticipant && targetId===actorId))
          return json({success:false,error:"Sem permissão para remover participantes."},403);
        const {error:removeError}=await admin.from("union_whatsapp_conversation_participants")
          .update({status:"removed",decided_by:actorId,updated_at:new Date().toISOString()})
          .eq("organization_id",org).eq("conversation_id",thread.id)
          .eq("user_id",targetId).eq("status","active");
        if(removeError)throw removeError;
      }else{
        if(!mayModerate || thread.status!=="in_att")
          return json({success:false,error:"Apenas o responsável pode gerenciar participantes de um atendimento ativo."},403);
        if(targetId===thread.assigned_to)
          return json({success:false,error:"O responsável já participa desta conversa."},409);
        if(action==="participant_add"){
          const {data:operator,error:operatorError}=await admin.from("union_whatsapp_operator_bindings")
            .select("staff_role").eq("organization_id",org).eq("user_id",targetId)
            .eq("is_active",true).in("staff_role",["operator","both"]).maybeSingle();
          if(operatorError)throw operatorError;
          const {data:member,error:memberError}=await admin.from("organization_members")
            .select("user_id,role_id,is_owner").eq("organization_id",org)
            .eq("user_id",targetId).eq("status","active").maybeSingle();
          if(memberError)throw memberError;
          const {data:profile,error:profileError}=await admin.from("profiles")
            .select("id,is_active").eq("id",targetId).maybeSingle();
          if(profileError)throw profileError;
          if(!operator||!member||!profile||profile.is_active===false)
            return json({success:false,error:"Selecione um operador ativo desta empresa."},403);
          if(!member.is_owner){
            const {data:sendPermission}=await admin.from("permissions")
              .select("id").eq("key","whatsapp.inbox.send").maybeSingle();
            const {data:viewPermission}=await admin.from("permissions")
              .select("id").eq("key","whatsapp.inbox.view").maybeSingle();
            if(!sendPermission||!viewPermission)return json({success:false,error:"Permissões do operador indisponíveis."},503);
            const {data:grants,error:grantError}=await admin.from("role_permissions")
              .select("permission_id").eq("role_id",member.role_id)
              .in("permission_id",[sendPermission.id,viewPermission.id]);
            if(grantError)throw grantError;
            if(new Set((grants||[]).map(g=>g.permission_id)).size!==2)
              return json({success:false,error:"O operador precisa de acesso e envio ao WhatsApp."},403);
          }
          const {error:addError}=await admin.from("union_whatsapp_conversation_participants")
            .upsert({organization_id:org,conversation_id:thread.id,user_id:targetId,
              status:"active",requested_by:actorId,decided_by:actorId,updated_at:new Date().toISOString()},
              {onConflict:"conversation_id,user_id"});
          if(addError)throw addError;
        }else{
          const accept=body.approve===true;
          const {data:request,error:requestError}=await admin.from("union_whatsapp_conversation_participants")
            .select("status").eq("organization_id",org).eq("conversation_id",thread.id)
            .eq("user_id",targetId).eq("status","requested").maybeSingle();
          if(requestError)throw requestError;
          if(!request)return json({success:false,error:"Solicitação não encontrada ou já analisada."},409);
          // Um operador desvinculado não pode entrar por aprovação tardia.
          if(accept){
            const {data:binding}=await admin.from("union_whatsapp_operator_bindings")
              .select("staff_role").eq("organization_id",org).eq("user_id",targetId)
              .eq("is_active",true).in("staff_role",["operator","both"]).maybeSingle();
            const {data:member}=await admin.from("organization_members")
              .select("user_id").eq("organization_id",org)
              .eq("user_id",targetId).eq("status","active").maybeSingle();
            if(!binding||!member)return json({success:false,error:"O solicitante não é mais um operador ativo."},409);
          }
          const {error:respondError}=await admin.from("union_whatsapp_conversation_participants")
            .update({status:accept?"active":"rejected",decided_by:actorId,
              updated_at:new Date().toISOString()}).eq("organization_id",org)
            .eq("conversation_id",thread.id).eq("user_id",targetId).eq("status","requested");
          if(respondError)throw respondError;
        }
      }
      await admin.from("union_whatsapp_conversations").update({updated_at:new Date().toISOString()})
        .eq("id",thread.id).eq("organization_id",org);
      return json({success:true});
    }

    if(action==="handoff_history") {
      const {data:history,error}=await admin.from("union_whatsapp_handoffs")
        .select("id,protocol_id,action,actor_id,to_user_id,to_department_id,created_at")
        .eq("organization_id",org).eq("conversation_id",thread.id)
        .order("created_at",{ascending:false}).limit(50);
      if(error)throw error;
      return json({success:true,history:history||[]});
    }
    if(action==="transfer_department") {
      const targetId=String(body.department_id||"");
      if(!uuid(targetId))return json({success:false,error:"Selecione um departamento."},400);
      if(thread.status!=="in_att" || !thread.assigned_to)
        return json({success:false,error:"Assuma o atendimento antes de encaminhar."},409);
      const {data:forwardActor,error:forwardActorError}=await admin.from("profiles")
        .select("full_name").eq("id",actorId).maybeSingle();
      if(forwardActorError)throw forwardActorError;
      const forwardName=String(forwardActor?.full_name||"Atendente").trim().slice(0,100);
      const {data:dept,error:deptError}=await admin.from("union_whatsapp_departments")
        .select("id,name").eq("organization_id",org).eq("id",targetId)
        .eq("is_active",true).maybeSingle();
      if(deptError)throw deptError;
      if(!dept)return json({success:false,error:"Departamento não está ativo."},409);
      const {data:updated,error:changeError}=await admin.from("union_whatsapp_conversations")
        .update({status:"waiting",assigned_to:null,department_id:targetId,
          forwarded_by:actorId,forwarded_by_name:forwardName,forwarded_to:null,
          forwarded_to_department:targetId,forwarded_to_name:String(dept.name||"Departamento"),
          forwarded_at:new Date().toISOString(),updated_at:new Date().toISOString()})
        .eq("id",thread.id).eq("organization_id",org).eq("status","in_att")
        .eq("assigned_to",thread.assigned_to).select("id").maybeSingle();
      if(changeError)throw changeError;
      if(!updated)return json({success:false,error:"Atendimento alterado. Atualize a conversa."},409);
      await admin.from("union_whatsapp_handoffs").insert({
        organization_id:org,conversation_id:thread.id,actor_id:actorId,
        action:"transfer_department",to_department_id:targetId
      });
      await admin.from("union_whatsapp_conversation_participants")
        .update({status:"removed",decided_by:actorId,updated_at:new Date().toISOString()})
        .eq("organization_id",org).eq("conversation_id",thread.id).eq("status","active");
      return json({success:true});
    }
    if(action==="order_options" || action==="order_link" || action==="order_created_link") {
      const fromCreation=action==="order_created_link";
      if(fromCreation ? !permissions.has("orders.create") : !permissions.has("orders.details.view"))
        return json({success:false,error:"Sem permissão para visualizar ordens de serviço."},403);
      if(!(canManage || thread.assigned_to===actorId || inQueue || isParticipant))
        return json({success:false,error:"Conversa não atribuída a você."},403);
      const {data:savedLinks,error:linksError}=await admin.from("union_whatsapp_order_contacts")
        .select("service_order_id,contact_name,created_at")
        .eq("organization_id",org).eq("conversation_id",thread.id)
        .eq("channel_id",thread.channel_id).eq("account_phone",thread.account_phone)
        .order("created_at",{ascending:false}).limit(50);
      if(linksError)throw linksError;
      const linkedIds=[...new Set((savedLinks||[]).map(item=>item.service_order_id))];
      if(thread.service_order_id&&!linkedIds.includes(thread.service_order_id))
        linkedIds.push(thread.service_order_id);
      let linkedOrders:Array<{id:string;os_number:string;created_at:string;customer_id:string}>=[];
      if(linkedIds.length){
        const {data,error}=await admin.from("service_orders")
          .select("id,os_number,created_at,customer_id")
          .eq("organization_id",org).in("id",linkedIds).limit(50);
        if(error)throw error;
        linkedOrders=data||[];
      }
      // Reuse the tenant-scoped CRM lookup: exact matches precede ninth-digit
      // aliases and additional contacts require provider-confirmed aliases.
      const contactPhone=String(thread.contact_phone||"").replace(/\D/g,"");
      const lookupRegisteredCustomer=async()=>{
        if(!/^[0-9]{10,15}$/.test(contactPhone))return null;
        const {data,error}=await admin.rpc("union_whatsapp_find_customer_by_phone",{
          p_organization:org,p_phone:contactPhone,
        });
        if(error)throw error;
        return Array.isArray(data)&&data.length===1 ? String(data[0].customer_id) : null;
      };
      if(action==="order_options"){
        const registeredCustomerId=await lookupRegisteredCustomer();
        const search=String(body.search||"").trim().slice(0,40);
        let orders:Array<{id:string;os_number:string;created_at:string;customer_id:string}>=[];
        if(search){
          const digits=search.replace(/\D/g,"");
          if((digits.length===11||digits.length===14) && /^\d{11,14}$/.test(digits)){
            const column=digits.length===14?"cnpj":"document";
            const {data:customers,error:customerError}=await admin.from("customers")
              .select("id").eq("organization_id",org).eq(column,digits).limit(20);
            if(customerError)throw customerError;
            if(customers?.length){
              const {data,error}=await admin.from("service_orders")
                .select("id,os_number,created_at,customer_id")
                .eq("organization_id",org)
                .in("customer_id",customers.map(item=>item.id))
                .order("created_at",{ascending:false}).limit(30);
              if(error)throw error;
              orders=data||[];
            }
          }else{
            const query=search.replace(/^#|^OS\s*/i,"").replace(/[^0-9rR]/g,"").slice(0,18);
            if(query){
              const {data,error}=await admin.from("service_orders")
                .select("id,os_number,created_at,customer_id")
                .eq("organization_id",org).ilike("os_number",query+"%")
                .order("created_at",{ascending:false}).limit(30);
              if(error)throw error;
              orders=data||[];
            }
          }
        }else if(registeredCustomerId){
          const {data,error}=await admin.from("service_orders")
            .select("id,os_number,created_at,customer_id")
            .eq("organization_id",org).eq("customer_id",registeredCustomerId)
            .order("created_at",{ascending:false}).limit(30);
          if(error)throw error;
          orders=data||[];
        }
        const ids=[...new Set([...orders,...linkedOrders].map(item=>item.customer_id))];
        let customerNames=new Map<string,string>();
        if(ids.length){
          const {data,error}=await admin.from("customers")
            .select("id,full_name,trade_name,legal_name")
            .eq("organization_id",org).in("id",ids).limit(75);
          if(error)throw error;
          customerNames=new Map((data||[]).map(item=>[
            item.id,String(item.full_name||item.trade_name||item.legal_name||"Cliente"),
          ]));
        }
        const format=(order:{id:string;os_number:string;created_at:string;customer_id:string})=>({
          id:order.id,os_number:order.os_number,created_at:order.created_at,
          customer_name:customerNames.get(order.customer_id)||"Cliente",
          same_registered_number:registeredCustomerId===order.customer_id,
          already_linked:linkedIds.includes(order.id),
        });
        return json({success:true,orders:orders.map(format),linked_orders:linkedOrders.map(format),
          service_order_id:thread.service_order_id});
      }
      const target=String(body.service_order_id||"");
      const unlink=body.unlink===true;
      if(fromCreation && unlink)return json({success:false,error:"Operação de criação não permite desvincular OS."},403);
      if(!uuid(target))return json({success:false,error:"Selecione uma OS válida."},400);
      const {data:order,error:orderError}=await admin.from("service_orders")
        .select("id,customer_id").eq("organization_id",org).eq("id",target).maybeSingle();
      if(orderError)throw orderError;
      if(!order)return json({success:false,error:"OS não encontrada nesta empresa."},404);
      if(fromCreation){
        // Creation permission must not grant arbitrary manual links to old orders.
        // Verify the immutable server audit of this exact insert, by this actor.
        const {data:creation,error:creationError}=await admin.from("organization_audit_logs")
          .select("id").eq("organization_id",org).eq("table_name","service_orders")
          .eq("entity_type","service_orders").eq("entity_id",target)
          .eq("operation","insert").eq("actor_user_id",actorId)
          .gte("created_at",new Date(Date.now()-30*60*1000).toISOString()).limit(1).maybeSingle();
        if(creationError)throw creationError;
        if(!creation)return json({success:false,error:"Não foi possível confirmar a criação recente desta OS pelo operador."},403);
        const {data:intake,error:intakeError}=await admin.from("order_intake_requests")
          .select("conversation_id").eq("organization_id",org).eq("order_id",target).maybeSingle();
        if(intakeError)throw intakeError;
        if(intake && intake.conversation_id!==thread.id)
          return json({success:false,error:"A Pré-OS pertence a outra conversa."},409);
      }
      const sameRegisteredNumber=!unlink && (await lookupRegisteredCustomer())===order.customer_id;
      // The registered customer already supplies the ordinary association. Do not
      // turn that phone into an additional documentary recipient or replace an
      // existing explicit link to another order. Unlink remains available for legacy links.
      if(sameRegisteredNumber){
        return json({success:true,service_order_id:thread.service_order_id||null,same_registered_number:true});
      }
      if(unlink){
        const {error}=await admin.from("union_whatsapp_order_contacts").delete()
          .eq("organization_id",org).eq("channel_id",thread.channel_id)
          .eq("account_phone",thread.account_phone)
          .eq("service_order_id",target).eq("conversation_id",thread.id);
        if(error)throw error;
        if(thread.service_order_id===target){
          const next=linkedOrders.find(item=>item.id!==target)?.id||null;
          const {error:updateError}=await admin.from("union_whatsapp_conversations")
            .update({service_order_id:next,updated_at:new Date().toISOString()})
            .eq("id",thread.id).eq("organization_id",org);
          if(updateError)throw updateError;
        }
      }else{
        const phone=String(thread.contact_phone||"").replace(/\D/g,"");
        if(!/^[0-9]{10,15}$/.test(phone))
          return json({success:false,error:"O contato precisa ter um telefone WhatsApp confirmado."},409);
        const {error}=await admin.from("union_whatsapp_order_contacts").upsert({
          organization_id:org,channel_id:thread.channel_id,account_phone:thread.account_phone,
          service_order_id:target,conversation_id:thread.id,chat_jid:thread.chat_jid,
          contact_phone:phone,contact_name:String(thread.contact_name||"Contato WhatsApp").slice(0,160),
          linked_by:actorId,
        },{onConflict:"organization_id,service_order_id,conversation_id"});
        if(error)throw error;
        const {error:updateError}=await admin.from("union_whatsapp_conversations")
          .update({service_order_id:target,updated_at:new Date().toISOString()})
          .eq("id",thread.id).eq("organization_id",org);
        if(updateError)throw updateError;
      }
      return json({success:true,service_order_id:unlink?(thread.service_order_id===target?null:thread.service_order_id):target,same_registered_number:sameRegisteredNumber});
    }
    // Legacy clients receive an affirmative no-op; no WuzAPI request is made.
    if(action==="presence_subscribe")return json({success:true,presence_disabled:true});
    if(action==="customer_match") {
      if(!permissions.has("customers.view")) return json({success:false,error:"Sem permissão para visualizar clientes."},403);
      if(!(canManage || thread.assigned_to===actorId ||
          isParticipant || inQueue)) {
        return json({success:false,error:"Conversa não disponível para consulta."},403);
      }
      const contactOwnerOnly=body.contact_owner_only===true;
      const customerIdOnly=body.customer_id_only===true;
      if(customerIdOnly && !permissions.has("orders.create")) return json({success:false,error:"Sem permissão para criar OS."},403);
      if(contactOwnerOnly && (!permissions.has("registrations.contacts.manage") || !allowed("create_contacts")))
        return json({success:false,error:"Sem permissão para criar contatos."},403);
      // Um número terceirizado pode estar ligado a uma OS de outro cliente.
      // É um vínculo DOCUMENTAL, não uma alteração do telefone cadastrado.
      // Uma LID não é telefone: só relacionar por um vínculo explícito.
      const phone=String(thread.contact_phone||"").replace(/\D/g,"");
      let matches:Array<{customer_id:string;customer_name:string}>=[];
      if(/^[0-9]{10,15}$/.test(phone)){
        const {data,error}=await admin.rpc("union_whatsapp_find_customer_by_phone",{
          p_organization:org,p_phone:phone,
        });
        if(error)throw error;
        matches=Array.isArray(data)?data:[];
      }
      let linkedOrders:Array<{id:string;os_number:string;customer_id:string}>=[];
      if(((!contactOwnerOnly && !customerIdOnly) || matches.length===0) && permissions.has("orders.details.view")){
        const {data:links,error:linksError}=await admin.from("union_whatsapp_order_contacts")
          .select("service_order_id").eq("organization_id",org)
          .eq("channel_id",thread.channel_id).eq("account_phone",thread.account_phone)
          .eq("conversation_id",thread.id).limit(50);
        if(linksError)throw linksError;
        const ids=[...new Set([
          ...(links||[]).map(item=>item.service_order_id),
          ...(thread.service_order_id?[thread.service_order_id]:[]),
        ])];
        if(ids.length){
          const {data:orders,error:ordersError}=await admin.from("service_orders")
            .select("id,os_number,customer_id").eq("organization_id",org)
            .in("id",ids).limit(50);
          if(ordersError)throw ordersError;
          linkedOrders=orders||[];
        }
      }
      const linkedSummary=linkedOrders.map(item=>({id:item.id,os_number:item.os_number}));
      let linkedViaOrder=false;
      let customerId="";
      if(matches.length===1)customerId=String(matches[0].customer_id);
      else if(matches.length===0){
        const ids=[...new Set(linkedOrders.map(item=>item.customer_id))];
        if(ids.length===1){customerId=String(ids[0]);linkedViaOrder=true;}
      }
      if(!customerId)return json({success:true,customer:null,
        linked_orders:linkedSummary,ambiguous:matches.length>1 ||
          new Set(linkedOrders.map(item=>item.customer_id)).size>1});
      if(customerIdOnly) return json({success:true,matched_customer_id:customerId,ambiguous:false});
      if(contactOwnerOnly){
        // New contact needs only the unified registration ID and display name.
        // Do not load addresses, equipment, recent orders, or media for this modal.
        const {data:owner,error:ownerError}=await admin.from("entities")
          .select("id,name").eq("organization_id",org).eq("legacy_customer_id",customerId)
          .eq("is_active",true).maybeSingle();
        if(ownerError)throw ownerError;
        return json({success:true,contact_owner:owner||null,ambiguous:false});
      }
      // These details are requested only after expanding "Dados do CRM".
      // Keep every lookup scoped to the matched customer and active organization.
      // Never fetch OS histories or unrelated customers in this endpoint.
      const [customerResult,equipmentResult,orderResult]=await Promise.all([
        admin.from("customers")
          .select("id,full_name,customer_type,gender,document,cnpj,trade_name,legal_name,email,phone,whatsapp,state_registration,municipal_registration,addresses:customer_addresses(id,street,number,complement,neighborhood,city,state,zip_code,reference,is_default)")
          .eq("organization_id",org).eq("id",customerId).maybeSingle(),
        admin.from("customer_equipments")
          .select("id,equipment_type_name,equipment_brand_name,equipment_model_name,serial_number,technical_values,created_at,updated_at")
          .eq("organization_id",org).eq("customer_id",customerId)
          .order("updated_at",{ascending:false}).limit(50),
        permissions.has("orders.details.view")
          ? admin.from("service_orders")
              .select("id,os_number,created_at,completed_at,cancelled_at,return_root_id,model,order_status:order_statuses(name,color),situation:os_situations(name,color),customer_equipment:customer_equipments(equipment_type_name,equipment_brand_name,equipment_model_name),equipment_type:equipment_types(name),equipment_brand:equipment_brands(name),equipment_model:equipment_models(name)")
              .eq("organization_id",org).eq("customer_id",customerId)
              .order("created_at",{ascending:false}).limit(10)
          : Promise.resolve({data:[],error:null}),
      ]);
      if(customerResult.error)throw customerResult.error;
      if(equipmentResult.error)throw equipmentResult.error;
      if(orderResult.error)throw orderResult.error;
      if(!customerResult.data)return json({success:true,customer:null});
      const addresses=Array.isArray(customerResult.data.addresses)
        ? [...customerResult.data.addresses].sort((a,b)=>Number(Boolean(b.is_default))-Number(Boolean(a.is_default)))
        : [];
      return json({success:true,linked_via_order:linkedViaOrder,linked_orders:linkedSummary,
        customer:{...customerResult.data,
          name:matches.find(item=>String(item.customer_id)===customerId)?.customer_name||
            String(customerResult.data.full_name||customerResult.data.trade_name||
              customerResult.data.legal_name||"Cliente"),
          addresses},
        equipments:equipmentResult.data||[],crm_orders:orderResult.data||[]});
    }
    if(action==="contact_avatar") {
      // At this point the caller passed the company, operator binding and
      // whatsapp.inbox.view checks, and the conversation belongs to the org.
      // A finished or returned thread must not lose its profile photo.
      try {
        const avatar=await cachedWhatsAppAvatar(admin,org,
          {id:thread.channel_id,phone:thread.account_phone},thread.chat_jid,()=>
            signedBridge({id:thread.channel_id,organization_id:org},
              "",thread.chat_jid,crypto.randomUUID(),undefined,undefined,false,true));
        return json({success:true,avatar_url:avatar||null});
      } catch {return json({success:true,avatar_url:null});}
    }
    if(action==="resolve_contact") {
      const {data:existing,error:existingError}=await scoped.from("union_whatsapp_conversations")
        .select("contact_name,contact_phone,resolved_names:union_whatsapp_resolved_names(name,source,audience)")
        .eq("id",thread.id).eq("organization_id",org).maybeSingle();
      if(existingError)throw existingError;
      if(!existing)return json({success:false,error:"Conversa não encontrada."},404);
      const resolved=preferredResolvedName(existing.resolved_names||[]);
      if(resolved && resolved.source!=="phone")return json({success:true,contact_name:resolved.name});
      const current=String(resolved?.name||existing.contact_name||existing.contact_phone||"Contato WhatsApp").trim();
      try{
        const value=await signedBridge(
          {id:thread.channel_id,organization_id:org},"",thread.chat_jid,crypto.randomUUID(),
          undefined,undefined,true
        );
        const cut=value.indexOf(":");
        const candidate=cut>=0?value.slice(cut+1).trim().slice(0,160):"";
        if(candidate && candidate!==current){
          // Never turn a remote profile into a manually confirmed name.
          // Create only the exact account/JID entry; concurrent manual edits win.
          const identity={organization_id:org,channel_id:thread.channel_id,account_phone:thread.account_phone,chat_jid:thread.chat_jid};
          const {error:insertError}=await admin.from("union_whatsapp_contacts").upsert({
            ...identity,contact_phone:existing.contact_phone,profile_name:candidate,
          },{onConflict:"channel_id,account_phone,chat_jid",ignoreDuplicates:true});
          if(insertError)throw insertError;
          const {error:profileError}=await admin.from("union_whatsapp_contacts")
            .update({profile_name:candidate}).match(identity).is("profile_name",null);
          if(profileError)throw profileError;
          const {data:latest,error:latestError}=await scoped.from("union_whatsapp_resolved_names")
            .select("name,source,audience").eq("conversation_id",thread.id);
          if(latestError)throw latestError;
          return json({success:true,contact_name:preferredResolvedName(latest||[])?.name||current});
        }
      }catch{/* WuzAPI availability cannot block the inbox. */}
      return json({success:true,contact_name:current});
    }
    if(action==="media_view") {
      const messageId=String(body.message_id||"");
      if(!uuid(messageId)) return json({success:false,error:"Arquivo não encontrado."},404);
      if(!(canManage || thread.assigned_to===actorId ||
          (thread.status==="in_att" && isParticipant) ||
          (thread.status==="waiting" && !thread.assigned_to && inQueue))) {
        return json({success:false,error:"Sem acesso ao arquivo deste atendimento."},403);
      }
      const {data:mediaMessage,error:mediaError}=await admin.from("union_whatsapp_messages")
        .select("media_path,media_name,media_mime,media_available,message_type")
        .eq("id",messageId).eq("organization_id",org).eq("conversation_id",thread.id).maybeSingle();
      if(mediaError) throw mediaError;
      if(!mediaMessage) return json({success:false,error:"Mensagem não encontrada."},404);
      let mediaPath=mediaMessage.media_path as string|null;
      let mediaFileName=String(mediaMessage.media_name||"");
      let mediaMime=String(mediaMessage.media_mime||"");
      if(!mediaPath && mediaMessage.media_available) {
        const {data:ref,error:refError}=await admin.from("union_whatsapp_inbound_media_refs")
          .select("file_url,media_key,file_sha256,file_enc_sha256,file_length,mime_type,media_type,file_name")
          .eq("message_id",messageId).eq("organization_id",org).eq("channel_id",thread.channel_id).maybeSingle();
        if(refError) throw refError;
        if(!ref) {
          // The image has no cached content and no provider descriptor.
          // Its stale availability flag previously caused repeated HTTP 404s
          // whenever the conversation was opened or rendered again.
          const {error:markUnavailableError}=await admin.from("union_whatsapp_messages")
            .update({media_available:false})
            .eq("id",messageId).eq("organization_id",org)
            .eq("conversation_id",thread.id).is("media_path",null);
          if(markUnavailableError)throw markUnavailableError;
          return json({success:true,url:null,media_available:false});
        }
        let base64:string;
        try {
          base64=await signedBridge({id:thread.channel_id,organization_id:org},"",
            thread.chat_jid,crypto.randomUUID(),undefined,{
              url:ref.file_url,key:ref.media_key,sha:ref.file_sha256,
              encSha:ref.file_enc_sha256||"",length:Number(ref.file_length),
              mime:ref.mime_type,type:ref.media_type,
            });
        } catch {
          return json({success:false,code:"media_unavailable",error:"Não foi possível recuperar esta mídia pelo WhatsApp. Tente novamente mais tarde."},502);
        }
        const maxBytes=ref.media_type==="video" || ref.media_type==="file" ? 20*1048576 : 5*1048576;
        // Reject before allocation if the provider response is oversized.
        if(base64.length>Math.ceil(maxBytes/3)*4+8)
          return json({success:false,error:"Arquivo maior que o limite permitido para este tipo de mídia."},413);
        const decoded=atob(base64);
        if(!decoded.length || decoded.length>maxBytes)
          return json({success:false,error:"Arquivo maior que o limite permitido para este tipo de mídia."},413);
        const bytes=new Uint8Array(decoded.length);
        for(let i=0;i<decoded.length;i++) bytes[i]=decoded.charCodeAt(i);
        const ext=ref.media_type==="sticker"?"webp":ref.media_type==="image" ? (ref.mime_type==="image/png"?"png":"jpg") :
          ref.media_type==="video"?"mp4":ref.media_type==="audio"?"ogg":
          // The provider can omit the document name; use its verified MIME
          // instead of saving a PDF with a .bin extension.
          ref.mime_type==="application/pdf"?"pdf":
          (String(ref.file_name||"").split(".").pop()||"bin").replace(/[^a-z0-9]/gi,"").slice(0,10).toLowerCase()||"bin";
        mediaPath=org+"/"+thread.channel_id+"/"+thread.id+"/"+messageId+"."+ext;
        const {error:uploadError}=await admin.storage.from("union-whatsapp-media")
          .upload(mediaPath,bytes,{contentType:ref.mime_type,upsert:false});
        if(uploadError && !String(uploadError.message||"").includes("already exists")) throw uploadError;
        mediaFileName=String(ref.file_name||mediaFileName);
        mediaMime=String(ref.mime_type||mediaMime);
        const {error:saveError}=await admin.from("union_whatsapp_messages")
          .update({media_path:mediaPath,media_name:mediaFileName||null,media_mime:mediaMime||null})
          .eq("id",messageId).eq("organization_id",org).eq("conversation_id",thread.id);
        if(saveError) throw saveError;
      }
      if(!mediaPath) return json({success:false,error:"Mídia não disponível para download."},404);
      if(!mediaPath.startsWith(org+"/"+thread.channel_id+"/"+thread.id+"/") &&
        !mediaPath.startsWith(org+"/stickers/")) {
        return json({success:false,error:"Arquivo inválido."},403);
      }
      const safeOriginalName=mediaFileName.replace(/[^\p{L}\p{N}._() -]/gu,"").trim().slice(0,160);
      const mimeExt=mediaMime==="application/pdf"?"pdf":
        mediaMime==="application/vnd.openxmlformats-officedocument.wordprocessingml.document"?"docx":
        mediaMime==="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"?"xlsx":
        mediaMime==="application/vnd.openxmlformats-officedocument.presentationml.presentation"?"pptx":
        mediaMime==="text/plain"?"txt":"bin";
      const originalName=mediaMessage.message_type==="file" && mimeExt!=="bin" && safeOriginalName && !safeOriginalName.toLowerCase().endsWith("."+mimeExt)
        ? safeOriginalName.replace(/\.[a-z0-9]{1,8}$/i,"")+"."+mimeExt
        : safeOriginalName || (mediaMessage.message_type==="file"?"Documento."+mimeExt:"");
      const storage=admin.storage.from("union-whatsapp-media");
      const {data:link,error:linkError}=await storage.createSignedUrl(mediaPath,120);
      if(linkError || !link?.signedUrl) throw linkError||Error("signed_url_unavailable");
      // A cross-origin <a download> is ignored by browsers. Sign an actual
      // download URL with Content-Disposition so the user gets the real title.
      let downloadUrl:string|null=null;
      if(mediaMessage.message_type==="file" && originalName){
        const {data:downloadLink,error:downloadError}=await storage.createSignedUrl(
          mediaPath,120,{download:originalName});
        if(downloadError || !downloadLink?.signedUrl)
          throw downloadError||Error("named_download_unavailable");
        downloadUrl=downloadLink.signedUrl;
      }
      return json({success:true,url:link.signedUrl,download_url:downloadUrl,
        filename:originalName||null,mime:mediaMime||null});
    }
    if(action==="members" || action==="transfer") {
      // Same-company, active operators only. Never trust a client-provided
      // destination name, role or organization.
      const {data:members,error:membersError}=await admin.from("organization_members")
        .select("user_id,role_id,is_owner")
        .eq("organization_id",org).eq("status","active").limit(500);
      if(membersError) throw membersError;
      const roleIds=[...new Set((members||[]).map(m=>m.role_id).filter(Boolean))];
      const {data:sendPermission,error:permissionLookupError}=await admin.from("permissions")
        .select("id").eq("key","whatsapp.inbox.send").maybeSingle();
      if(permissionLookupError || !sendPermission) return json({success:false,error:"Permissão de operadores não configurada."},503);
      const {data:grants,error:grantsError}=roleIds.length
        ? await admin.from("role_permissions").select("role_id").in("role_id",roleIds)
          .eq("permission_id",sendPermission.id)
        : {data:[],error:null};
      if(grantsError) throw grantsError;
      const eligibleRoles=new Set((grants||[]).map(r=>r.role_id));
      const {data:activeBindings,error:activeBindingsError}=await admin.from("union_whatsapp_operator_bindings")
        .select("user_id,staff_role").eq("organization_id",org).eq("is_active",true)
        .in("staff_role",["operator","both"]);
      if(activeBindingsError)throw activeBindingsError;
      const activeOperators=new Set((activeBindings||[]).map(b=>b.user_id));
      const eligible=(members||[]).filter(m=>
        (m.is_owner || eligibleRoles.has(m.role_id)) && activeOperators.has(m.user_id));
      if(action==="members") {
        const ids=eligible.map(m=>m.user_id);
        const {data:profiles,error:profilesError}=ids.length
          ? await admin.from("profiles").select("id,full_name,is_active").in("id",ids)
          : {data:[],error:null};
        if(profilesError) throw profilesError;
        const people=(profiles||[]).filter(p=>p.is_active!==false)
          .map(p=>({id:p.id,name:p.full_name || "Funcionário"}))
          .sort((a,b)=>a.name.localeCompare(b.name,"pt-BR"));
        return json({success:true,members:people});
      }
      const targetId=String(body.target_user_id || "");
      if(!uuid(targetId) || !eligible.some(m=>m.user_id===targetId)) {
        return json({success:false,error:"Atendente de destino inválido ou sem permissão."},403);
      }
      const {data:targetProfile}=await admin.from("profiles").select("is_active,full_name")
        .eq("id",targetId).maybeSingle();
      if(!targetProfile || targetProfile.is_active===false) {
        return json({success:false,error:"Atendente indisponível."},409);
      }
      if(thread.status!=="in_att" || !thread.assigned_to) {
        return json({success:false,error:"Assuma a conversa antes de encaminhar."},409);
      }
      const {data:forwardActor,error:forwardActorError}=await admin.from("profiles")
        .select("full_name").eq("id",actorId).maybeSingle();
      if(forwardActorError)throw forwardActorError;
      const forwardName=String(forwardActor?.full_name||"Atendente").trim().slice(0,100);
      const {data:routed,error:routingError}=await admin.from("union_whatsapp_conversations")
        .update({assigned_to:targetId,forwarded_by:actorId,
          forwarded_by_name:forwardName,forwarded_to:targetId,forwarded_to_department:null,
          forwarded_to_name:String(targetProfile.full_name||"Atendente").slice(0,100),
          forwarded_at:new Date().toISOString(),updated_at:new Date().toISOString()})
        .eq("organization_id",org).eq("id",thread.id)
        .eq("status","in_att").eq("assigned_to",thread.assigned_to)
        .select("id").maybeSingle();
      if(routingError) throw routingError;
      if(!routed) return json({success:false,error:"Atendimento alterado por outro funcionário. Atualize."},409);
      await admin.from("union_whatsapp_handoffs").insert({
        organization_id:org,conversation_id:thread.id,actor_id:actorId,
        action:"transfer_operator",to_user_id:targetId,
      });
      return json({success:true});
    }
    // Department routing limits who may assume a queue; company managers
    // retain access to all departments.
    if(action==="assume" && thread.department_id && !canManage) {
      const {data:belongs,error:membershipError}=await admin.from("union_whatsapp_department_members")
        .select("user_id").eq("organization_id",org)
        .eq("department_id",thread.department_id).eq("user_id",actorId).maybeSingle();
      if(membershipError)throw membershipError;
      if(!belongs)return json({success:false,error:"Você não pertence ao departamento deste atendimento."},403);
    }
    const owned=thread.assigned_to === actorId;
    const assignedToOther=Boolean(thread.assigned_to && !owned);
    if(action==="assume") {
      if(thread.status !== "waiting" || assignedToOther) {
        return json({success:false,code:"not_available",error:"Essa conversa já foi assumida ou não está na fila."},409);
      }
      const {data:updated,error}=await admin.from("union_whatsapp_conversations")
        .update({status:"in_att",assigned_to:actorId,updated_at:new Date().toISOString()})
        .eq("id",thread.id).eq("organization_id",org).eq("status","waiting")
        .is("assigned_to",null).select("id").maybeSingle();
      if(error) throw error;
      if(!updated) return json({success:false,code:"already_claimed",error:"Outro atendente assumiu essa conversa."},409);
      await admin.from("union_whatsapp_handoffs").insert({
        organization_id:org,conversation_id:thread.id,actor_id:actorId,action:"assume",
      });
      return json({success:true});
    }
    if(action==="mark_read") {
      if(!owned && !canManage && !inQueue && !isParticipant) return json({success:false,error:"Conversa não atribuída a você."},403);
      const {error}=await admin.from("union_whatsapp_conversations")
        .update({unread_count:0}).eq("id",thread.id).eq("organization_id",org);
      if(error) throw error;
      return json({success:true});
    }
    if(action==="reopen") {
      return json({success:false,code:"first_message_required",
        error:"Para reabrir um atendimento finalizado, envie a primeira mensagem."},409);
    }
    if(action==="return_queue" || action==="finish") {
      if(!owned && !canManage) return json({success:false,error:"Conversa não atribuída a você."},403);
      const required="in_att";
      if(thread.status !== required) return json({success:false,code:"invalid_state",error:"A situação da conversa mudou. Atualize a lista."},409);
      const patch:Record<string,unknown>=
        action==="finish" ? {status:"finished",unread_count:0,assigned_to:thread.assigned_to} :
        {status:"waiting",assigned_to:null};
      patch.updated_at=new Date().toISOString();
      const {data:updated,error}=await admin.from("union_whatsapp_conversations")
        .update(patch).eq("id",thread.id).eq("organization_id",org)
        .eq("status",required).select("id").maybeSingle();
      if(error) throw error;
      if(!updated) return json({success:false,error:"Situação alterada por outro atendente."},409);
      await admin.from("union_whatsapp_handoffs").insert({
        organization_id:org,conversation_id:thread.id,actor_id:actorId,action,
      });
      if(action==="finish" || action==="return_queue") {
        await admin.from("union_whatsapp_conversation_participants")
          .update({status:"removed",decided_by:actorId,updated_at:new Date().toISOString()})
          .eq("organization_id",org).eq("conversation_id",thread.id).eq("status","active");
      }
      return json({success:true});
    }
    // An explicitly requested first attachment can start a closed thread.
    // The normal ownership/view checks above remain mandatory.
    const firstMedia=body.first_media===true && thread.status==="finished" &&
      (action==="prepare_media" || action==="send_media") && (allowed("start") || contextualFirstMedia) && canSend;
    if(!firstMedia && (thread.status !== "in_att" || (!owned && !canManage && !isParticipant))) {
      return json({success:false,code:"not_assigned",error:"Assuma o atendimento antes de enviar mensagens."},409);
    }
    if(action==="prepare_media") {
      const id=String(body.client_message_id||"");
      const kind=String(body.media_type||"");
      const mime=String(body.media_mime||"");
      const name=String(body.media_name||"").replace(/[^\p{L}\p{N}._() -]/gu,"").slice(0,160);
      const fileSize=Number(body.media_size);
      const caps:Record<string,number>={image:10*1048576,audio:16*1048576,video:25*1048576,file:25*1048576,sticker:1048576};
      const accepted=kind==="sticker" ? mime==="image/webp" :
        kind==="image" ? ["image/jpeg","image/png"].includes(mime)
        :kind==="audio" ? ["audio/ogg","audio/opus","audio/mp4","audio/mpeg","audio/webm"].includes(mime)
        :kind==="video" ? ["video/mp4","video/3gpp"].includes(mime)
        :kind==="file" ? ["application/pdf","text/plain","application/zip","application/octet-stream","audio/webm",
            "application/msword","application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "application/vnd.ms-excel","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "application/vnd.ms-powerpoint","application/vnd.openxmlformats-officedocument.presentationml.presentation"].includes(mime)
        :false;
      if(!uuid(id) || !accepted || !name || !Number.isSafeInteger(fileSize) ||
        fileSize<1 || fileSize>caps[kind]) return json({success:false,
        error:"Formato ou tamanho do arquivo não permitido para este canal."},413);
      const ext=kind==="sticker"?"webp":kind==="image"?(mime==="image/png"?"png":"jpg"):
        kind==="audio"?(mime==="audio/mp4"?"m4a":mime==="audio/mpeg"?"mp3":mime==="audio/webm"?"webm":"ogg"):kind==="video"?"mp4":
        (name.split(".").pop()||"bin").replace(/[^a-z0-9]/gi,"").slice(0,10).toLowerCase()||"bin";
      const path=org+"/"+thread.channel_id+"/"+thread.id+"/"+id+"."+ext;
      const {data:upload,error:uploadError}=await admin.storage.from("union-whatsapp-media")
        .createSignedUploadUrl(path,{upsert:false});
      if(uploadError || !upload?.token) throw uploadError||Error("upload_url_unavailable");
      return json({success:true,upload_path:path,upload_token:upload.token});
    }
    const text=typeof body.text === "string" ? body.text.trim() : "";
    const clientId=String(body.client_message_id || "");
    const fromLibrary=action==="sticker_send";
    let librarySticker:{id:string;storage_path:string;file_size:number}|null=null;
    if(fromLibrary){
      const stickerId=String(body.sticker_id||"");
      if(!uuid(stickerId))return json({success:false,error:"Figurinha inválida."},400);
      const {data:found,error:findError}=await admin.from("union_whatsapp_sticker_library")
        .select("id,storage_path,file_size").eq("organization_id",org).eq("id",stickerId).maybeSingle();
      if(findError)throw findError;
      if(!found||!found.storage_path.startsWith(org+"/stickers/"))
        return json({success:false,error:"Figurinha não encontrada nesta empresa."},404);
      librarySticker=found;
    }
    const isMedia=action==="send_media" || fromLibrary;
    const kind=fromLibrary?"sticker":String(body.media_type||"");
    const mime=fromLibrary?"image/webp":String(body.media_mime||"");
    const name=fromLibrary?"figurinha.webp":String(body.media_name||"").replace(/[^\p{L}\p{N}._() -]/gu,"").slice(0,160);
    const limits:Record<string,number>={image:10*1048576,audio:16*1048576,video:25*1048576,file:25*1048576,sticker:1048576};
    const mimeAllowed=isMedia && (
      kind==="sticker" ? mime==="image/webp"
      : kind==="image" ? ["image/jpeg","image/png"].includes(mime)
      : kind==="audio" ? ["audio/ogg","audio/opus","audio/mp4","audio/mpeg","audio/webm"].includes(mime)
      : kind==="video" ? ["video/mp4","video/3gpp"].includes(mime)
      : kind==="file" ? ["application/pdf","text/plain","application/zip","application/octet-stream","audio/webm",
          "application/msword","application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "application/vnd.ms-excel","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "application/vnd.ms-powerpoint","application/vnd.openxmlformats-officedocument.presentationml.presentation"].includes(mime) : false
    );
    const fileSize=fromLibrary ? Number(librarySticker?.file_size) : Number(body.media_size);
    const mediaPath=fromLibrary ? String(librarySticker?.storage_path||"") :
      isMedia ? String(body.media_path||"") : "";
    const ext=isMedia ? kind==="sticker"?"webp":kind==="image"?(mime==="image/png"?"png":"jpg"):
      kind==="video"?"mp4":kind==="audio"?(mime==="audio/mp4"?"m4a":mime==="audio/mpeg"?"mp3":mime==="audio/webm"?"webm":"ogg"):
      (name.split(".").pop()||"bin").replace(/[^a-z0-9]/gi,"").slice(0,10).toLowerCase()||"bin" : "";
    const expectedMediaPath=isMedia ? org+"/"+thread.channel_id+"/"+thread.id+"/"+clientId+"."+ext : "";
    const validMediaPath=fromLibrary
      ? Boolean(librarySticker && mediaPath===librarySticker.storage_path && mediaPath.startsWith(org+"/stickers/"))
      : mediaPath===expectedMediaPath;
    if(!uuid(clientId) || text.length>4000 || (!isMedia && !text) ||
      (kind==="sticker" && Boolean(text)) ||
      (isMedia && (!mimeAllowed || !name || !validMediaPath ||
        !Number.isSafeInteger(fileSize) || fileSize<1 || fileSize>limits[kind])) ||
      !/^[0-9]{5,20}@(s\.whatsapp\.net|lid)$/.test(thread.chat_jid))
      return json({success:false,error:"Mensagem ou anexo inválido."},400);
    if(isMedia) {
      // Never trust the client path alone. Read the private object's metadata
      // using service role, validate that a completed upload really exists.
      const parts=mediaPath.split("/");
      const file=parts.pop()||"";
      const dir=parts.join("/");
      const {data:objects,error:listError}=await admin.storage.from("union-whatsapp-media")
        .list(dir,{search:file,limit:10});
      if(listError) throw listError;
      const stored=(objects||[]).find(item=>item.name===file);
      const storedSize=Number(stored?.metadata?.size||0);
      if(!stored || storedSize!==fileSize ||
        storedSize>limits[kind]) return json({success:false,
          error:"O arquivo ainda não foi enviado ou seu tamanho não confere."},409);
    }
    // Accept only an internal message UUID. Resolve quote provider metadata
    // server-side in this very same conversation/account; never trust an
    // arbitrary stanza ID or participant JID supplied by the browser.
    const quotedId=body.reply_to_message_id;
    if(quotedId!==undefined && (!uuid(String(quotedId||"")) || isMedia))
      return json({success:false,error:"Resposta vinculada inválida ou indisponível para anexos."},400);
    let reply: {id:string;participant:string;text:string;type:string;direction:"incoming"|"outgoing"}|undefined;
    if(quotedId){
      const {data:original,error:originalError}=await admin.from("union_whatsapp_messages")
        .select("provider_message_id,body_text,message_type,direction")
        .eq("id",String(quotedId)).eq("organization_id",org).eq("channel_id",thread.channel_id)
        .eq("account_phone",thread.account_phone).eq("conversation_id",thread.id).maybeSingle();
      if(originalError)throw originalError;
      if(!original)return json({success:false,error:"Mensagem original não encontrada nesta conversa."},404);
      const stanza=String(original.provider_message_id||"");
      const ownPhone=String(thread.account_phone||"");
      const participant=original.direction==="incoming"
        ? String(thread.chat_jid) : /^[0-9]{10,15}$/.test(ownPhone)
          ? ownPhone+"@s.whatsapp.net" : "";
      if(!/^[a-zA-Z0-9_-]{4,180}$/.test(stanza) ||
        !/^[0-9]{5,20}@(s\.whatsapp\.net|lid)$/.test(participant))
        return json({success:false,error:"Esta mensagem não possui referência válida para responder."},422);
      const type=String(original.message_type||"text");
      const fallback=({image:"Imagem",audio:"Áudio",video:"Vídeo",file:"Documento",sticker:"Figurinha"} as Record<string,string>)[type]||"Mensagem";
      reply={id:stanza,participant,text:String(original.body_text||fallback).slice(0,400),
        type,direction:original.direction==="incoming"?"incoming":"outgoing"};
    }
    const {data:channel,error:channelError}=await admin.from("whatsapp_channel_connections")
      .select("id,organization_id,state,webhook_ready").eq("id",thread.channel_id)
      .eq("organization_id",org).single();
    if(channelError || !channel || channel.state!=="connected" || !channel.webhook_ready) {
      return json({success:false,code:"channel_offline",error:"O canal precisa estar conectado e com recebimento ativo."},409);
    }
    // Identify the authenticated operator, never a name provided by the browser.
    const {data:profile}=await admin.from("profiles").select("full_name")
      .eq("id",actorId).maybeSingle();
    const firstName=String(profile?.full_name||"").trim().split(/\s+/)[0]
      .replace(/[*_~`\r\n]/g,"");
    const senderName=firstName ? firstName[0].toLocaleUpperCase("pt-BR")+firstName.slice(1) : null;
    // The operator identity is preserved in sender_name for the INTERNAL
    // conversation history for every message type. WhatsApp recipients should
    // receive only the content typed by the operator for media captions.
    // Text messages retain their existing operator signature.
    // Mensagens rápidas com {operador} já identificam o remetente no texto.
    // Não duplique a assinatura visível; a autoria autenticada permanece salva
    // em sender_name e nunca é definida pelo navegador.
    const outboundText=!isMedia && senderName && body.no_operator_prefix!==true
      ? `*${senderName}*\n\n${text}`
      : text;
    if(outboundText.length>4000)
      return json({success:false,error:"Mensagem muito longa. Reduza o texto e envie novamente."},400);
    if(reply){
      try{
        await signedBridge(channel,"",thread.chat_jid,clientId,undefined,undefined,
          false,false,false,false,false,undefined,true);
      }catch{
        return json({success:false,code:"reply_bridge_upgrade_required",
          error:"A ponte WhatsApp da VPS precisa ser atualizada para responder mensagens vinculadas."},503);
      }
    }
    const hash=isMedia ? await sha256(text+":"+mediaPath+":"+fileSize+":"+mime) : await sha256(reply ? text+":reply:"+reply.id : text);
    const {data:attempt,error:attemptError}=await admin.from("union_whatsapp_send_attempts")
      .upsert({
        organization_id:org,channel_id:thread.channel_id,conversation_id:thread.id,
        client_message_id:clientId,user_id:actorId,body_sha256:hash,status:"sending",
      },{onConflict:"organization_id,client_message_id",ignoreDuplicates:true})
      .select("id").maybeSingle();
    if(attemptError) throw attemptError;
    if(!attempt) {
      const {data:previous,error}=await admin.from("union_whatsapp_send_attempts")
        .select("conversation_id,user_id,body_sha256,status,provider_message_id")
        .eq("organization_id",org).eq("client_message_id",clientId).single();
      if(error || !previous || previous.conversation_id!==thread.id ||
        previous.user_id!==actorId || previous.body_sha256!==hash) {
        return json({success:false,error:"Identificador de envio já utilizado."},409);
      }
      if(previous.status==="sent") return json({success:true,already_sent:true,provider_message_id:previous.provider_message_id});
      return json({success:false,code:"pending_confirmation",
        error:"Esse envio já foi solicitado e ainda não está confirmado. Não envie novamente sem verificar no WhatsApp."},409);
    }

    let messageId="";
    let signedMedia:{url:string;mime:string;name:string;type:string}|undefined;
    if(isMedia && mediaPath) {
      const {data:shortLink,error:shortError}=await admin.storage.from("union-whatsapp-media")
        .createSignedUrl(mediaPath,180,
          kind==="file" ? {download:name} : undefined);
      if(shortError || !shortLink?.signedUrl) throw shortError||Error("signed_media_unavailable");
      signedMedia={url:shortLink.signedUrl,mime,name,type:kind};
    }
    try {
      messageId=await signedBridge(channel,outboundText,thread.chat_jid,clientId,signedMedia,
        undefined,false,false,false,false,false,
        reply ? {id:reply.id,participant:reply.participant} : undefined);
    } catch (reason) {
      const code=reason instanceof Error?reason.message:"";
      if(code==="audio_encoder_unavailable")
        return json({success:false,code:"audio_encoder_unavailable",
          error:"O conversor de áudio FFmpeg não está disponível na ponte WhatsApp da VPS."},503);
      if(code==="audio_conversion_failed" || code==="audio_conversion_timeout")
        return json({success:false,code,
          error:"Não foi possível converter o áudio para MP3. Grave novamente ou escolha outro arquivo."},422);
      await admin.from("union_whatsapp_send_attempts").update({
        status:"unknown",updated_at:new Date().toISOString(),
      }).eq("id",attempt.id);
      return json({success:false,code:"delivery_unknown",
        error:"Não foi possível confirmar o envio. Verifique o WhatsApp antes de tentar novamente."},502);
    }
    const now=new Date().toISOString();
    let firstProtocolId:string|null=null;
    if(firstMedia){
      // Only a confirmed provider send is allowed to activate a new protocol.
      const {data:claimed,error:claimError}=await admin.from("union_whatsapp_conversations")
        .update({status:"in_att",assigned_to:actorId,updated_at:now})
        .eq("id",thread.id).eq("organization_id",org).eq("status","finished")
        .select("id").maybeSingle();
      if(claimError || !claimed)
        return json({success:false,code:"delivery_confirmed",error:"Arquivo enviado, mas o atendimento mudou. Confira o histórico antes de repetir."},409);
      const {data:protocol,error:protocolError}=await admin.from("union_whatsapp_protocols")
        .select("id").eq("organization_id",org).eq("conversation_id",thread.id).is("closed_at",null).maybeSingle();
      if(protocolError||!protocol)
        return json({success:false,code:"delivery_confirmed",error:"Arquivo enviado, mas o novo protocolo não foi confirmado. Confira o histórico."},502);
      firstProtocolId=protocol.id;
      await admin.from("union_whatsapp_handoffs").insert({
        organization_id:org,conversation_id:thread.id,actor_id:actorId,action:"start",
      });
    }
    const {data:message,error:insertError}=await admin.from("union_whatsapp_messages")
      .upsert({
        organization_id:org,channel_id:thread.channel_id,account_phone:thread.account_phone,conversation_id:thread.id,
        provider_message_id:messageId,direction:"outgoing",message_type:isMedia?kind:"text",
        body_text:outboundText,sender_name:senderName,sender_user_id:actorId,sent_at:now,delivery_status:"sent",origin:"union",
        media_path:isMedia?mediaPath:null,media_name:isMedia?name:null,media_mime:isMedia?mime:null,
        ...(firstProtocolId ? {protocol_id:firstProtocolId} : {}),
        ...(reply ? {reply_to_provider_message_id:reply.id,reply_to_text:reply.text,
          reply_to_message_type:reply.type,reply_to_direction:reply.direction} : {}),
      },{onConflict:"channel_id,account_phone,provider_message_id",ignoreDuplicates:true})
      .select("id").maybeSingle();
    if(insertError) throw insertError;
    // A fast provider webhook can insert the same message before this Edge
    // request finishes. Enrich it in place instead of creating another bubble.
    if(!message && (senderName || mediaPath || reply)) {
      // WuzAPI can echo the outgoing event before this signed send request
      // returns. It has the same provider ID; enrich the existing row instead
      // of showing two separate bubbles or dropping the private attachment.
      const patch:Record<string,unknown>={origin:"union",sender_user_id:actorId};
      if(firstProtocolId)patch.protocol_id=firstProtocolId;
      if(senderName) patch.sender_name=senderName;
      if(outboundText) patch.body_text=outboundText;
      if(reply){
        patch.reply_to_provider_message_id=reply.id;
        patch.reply_to_text=reply.text;
        patch.reply_to_message_type=reply.type;
        patch.reply_to_direction=reply.direction;
      }
      if(mediaPath) {
        patch.media_path=mediaPath;
        patch.media_name=name;
        patch.media_mime=mime;
        patch.message_type=kind;
        patch.delivery_status="sent";
      }
      if(Object.keys(patch).length)
        await admin.from("union_whatsapp_messages").update(patch)
          .eq("channel_id",thread.channel_id).eq("account_phone",thread.account_phone).eq("provider_message_id",messageId)
          .eq("organization_id",org).eq("direction","outgoing");
    }
    if(!thread.last_message_at || new Date(now)>=new Date(thread.last_message_at)) {
      const {error:previewError}=await admin.from("union_whatsapp_conversations")
        .update({last_message:isMedia ? (outboundText || ({image:"Imagem",audio:"Áudio",video:"Vídeo",file:"Documento"}[kind]||"Anexo")) : outboundText,last_message_at:now,updated_at:now})
        .eq("id",thread.id).eq("organization_id",org);
      if(previewError) throw previewError;
    }
    const {error:completeError}=await admin.from("union_whatsapp_send_attempts")
      .update({status:"sent",provider_message_id:messageId,updated_at:now})
      .eq("id",attempt.id);
    if(completeError) throw completeError;
    if(fromLibrary && librarySticker){
      const {error:recentError}=await admin.from("union_whatsapp_sticker_library")
        .update({last_used_at:now}).eq("organization_id",org).eq("id",librarySticker.id);
      if(recentError) console.warn("union-whatsapp-inbox: recent_sticker_not_updated");
    }else if(isMedia && kind==="sticker"){
      // The original outgoing media stays available in its conversation.
      // Save one private company copy for the picker without delaying sending.
      const catalogPath=org+"/stickers/"+clientId+".webp";
      const {error:copyError}=await admin.storage.from("union-whatsapp-media")
        .copy(mediaPath,catalogPath);
      if(!copyError){
        const {error:catalogError}=await admin.from("union_whatsapp_sticker_library")
          .upsert({organization_id:org,storage_path:catalogPath,file_size:fileSize,
            source_message_id:message?.id||null,created_by:actorId,last_used_at:now},
            {onConflict:"organization_id,storage_path",ignoreDuplicates:true});
        if(catalogError)console.warn("union-whatsapp-inbox: sticker_catalog_save_failed");
      }else console.warn("union-whatsapp-inbox: sticker_catalog_copy_failed");
    }
    return json({success:true,message_id:message?.id || null,provider_message_id:messageId,provider_confirmed:true,...(firstMedia?{conversation_id:thread.id,first_message_sent:true}:{})});
  } catch(error) {
    console.error("union-whatsapp-inbox:",(error as Error)?.name || "unknown");
    return json({success:false,code:"operation_failed",
      error:"Não foi possível concluir a operação. Verifique a situação antes de repetir."},500);
  }
});
