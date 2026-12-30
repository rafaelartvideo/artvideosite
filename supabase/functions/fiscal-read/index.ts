import {resolveServiceCredential} from "../_shared/fiscal/manifestation-service-config.mjs";
import { refreshCapturedMetadata } from "../_shared/fiscal/captured-metadata.ts";
import { createClient } from "npm:@supabase/supabase-js@2.112.3";
import { fiscalDocumentFilters } from "../_shared/fiscal/fiscal-document-filters.mjs";
import { createFiscontroleProvider } from "../_shared/fiscal/fiscontrole-provider.mjs";
import { createSupabaseFiscalSync } from "../_shared/fiscal/supabase-sync.mjs";
import { tenantFiscalActions, orderFiscalActions, tenantPermission, handleTenantFiscal } from "../_shared/fiscal/tenant-workspace.mjs";
import { validNfeKey, mergeManifestationHistory } from "../_shared/fiscal/recipient-manifestation.mjs";
import { readManifestationEvidence } from "../_shared/fiscal/manifestation-evidence.ts";

const url = Deno.env.get("SUPABASE_URL") || "";
const anon = Deno.env.get("SUPABASE_ANON_KEY") || "";
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const types = new Set(["nfe","nfce","cte","nfse","eventonfe","eventocte"]);
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
const denied = () => reply(403, { error: "FISCAL_ACCESS_DENIED" });
const unavailable = () => reply(503, { error: "FISCAL_UNAVAILABLE" });
const digits = (s: unknown) => typeof s === "string" ? s.replace(/\D/g, "") : "";
const authOptions = { persistSession: false, autoRefreshToken: false };


// Extract only display metadata from verified captured originals, never expose XML or storage paths.
// Saxes does not resolve external entities; reject DTDs altogether.
function validDate(value:unknown):value is string{
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const time=Date.parse(value+"T00:00:00Z");
  return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value;
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return reply(405, {error:"METHOD_NOT_ALLOWED"});
  // Optional emergency kill switch; tenant access still requires verified entitlement and binding.
  if (Deno.env.get("FISCAL_READ_API_ENABLED") === "false" || !url || !anon || !service) return unavailable();
  const bearer = request.headers.get("Authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!bearer) return reply(401, {error:"UNAUTHENTICATED"});
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 16384) return reply(413, {error:"REQUEST_TOO_LARGE"});
    let body;
    try { body = JSON.parse(raw); } catch { return reply(400,{error:"INVALID_REQUEST"}); }
    if (!body || typeof body !== "object" || Array.isArray(body) || !uuid.test(body.organizationId || "") ||
      !["status","list","sync","download","dashboard_overview",...tenantFiscalActions].includes(body.action)) return reply(400,{error:"INVALID_REQUEST"});
    const partnerFields:Record<string,string[]>={partner_catalog_search:["query","archived"],partner_classifications:["query","offset"],partner_product_create:["product"],partner_product_update:["product","id","expectedUpdatedAt"],partner_product_archive:["id","expectedUpdatedAt"],partner_catalog_archive:["id","expectedUpdatedAt"],direct_save:["expectedUpdatedAt"],direct_issue:["expectedUpdatedAt"]};
    const cancellationFields=["document_cancel_send","document_cancel_process","nfse_cancel_status","nfse_cancel_send","nfse_cancel_process","avulsa_cancel_send","avulsa_cancel_process"].includes(body.action)?["municipalRequirementsConfirmed","operationNotCompleted"]:[];
    const recoveryFields=["avulsa_edit_preview","avulsa_edit_save"].includes(body.action)?["consolidateServices","repairDescription"]:["nfse_draft_edit_preview","nfse_draft_save"].includes(body.action)?["consolidateServices"]:body.action==="avulsa_batch_create"?["groups"]:[];
    if (!Object.keys(body).every(k => recoveryFields.includes(k)||cancellationFields.includes(k)||(partnerFields[body.action]??[]).includes(k)||["organizationId","action","client","gtin","type","page","limit","documentId","fiscalKey","order","dateFrom","dateTo","kind","model","fiscalModel","targetId","search","profileId","profileVersion","serviceProfileId","serviceProfileVersion","catalogCode","draftId","orderId","confirm","requestKey","series","commercial","operationId","remoteId","municipality","customerContacts","competence","sourceKind","sourceId","cscId","csc","corrections","eventId","eventText","attest","fields","expectedVersion","reasonCode","environment","sourceType","targetIds","filters","cursor","groupId","name","mappings","additionalInformation","direction"].includes(k))) return reply(400,{error:"INVALID_REQUEST"});
    // Busca por cliente (nome, razão social, CPF ou CNPJ), comum a todas as consultas de documentos.
    if(body.client!==undefined&&(typeof body.client!=="string"||body.client.length>120||/[\u0000-\u001f\u007f]/.test(body.client)))return reply(400,{error:"INVALID_FILTER"});
    const client:string|null=body.client?.trim()||null;
    const organizationId: string = body.organizationId;
    const acting = createClient(url, anon, { auth: authOptions, global: {headers:{Authorization:"Bearer "+bearer}} });
    const userResult = await acting.auth.getUser(bearer);
    const user = userResult.data.user;
    if (userResult.error || !user) return reply(401, {error:"INVALID_SESSION"});
    const admin = createClient(url,service,{auth:authOptions});
    // Explicit membership is intentionally stricter than platform-wide org viewing.
    // Platform administration will require a dedicated endpoint and authorization.
    const [membership, profile, organization, module, permissions] = await Promise.all([
      admin.from("organization_members").select("id").eq("organization_id",organizationId).eq("user_id",user.id).eq("status","active").limit(1).maybeSingle(),
      admin.from("profiles").select("id").eq("id",user.id).eq("is_active",true).maybeSingle(),
      admin.from("organizations").select("id,document").eq("id",organizationId).eq("status","active").maybeSingle(),
      admin.from("organization_modules").select("module_key").eq("organization_id",organizationId).eq("module_key","fiscal").eq("is_enabled",true).maybeSingle(),
      acting.rpc("my_organization_permissions",{p_organization_id:organizationId}),
    ]);
    if ([membership,profile,organization,module,permissions].some(r=>r.error)) return unavailable();
    if (!membership.data || !profile.data || !organization.data || !module.data || !Array.isArray(permissions.data)) return denied();
    const permitted = (key:string) => permissions.data.some((p:{permission_key:string})=>p.permission_key===key);
    if(orderFiscalActions.includes(body.action)?!tenantPermission(body.action,permitted):!permitted("fiscal.documents.view"))return denied();
    const cnpj = digits(organization.data.document);
    if (!/^[0-9]{14}$/.test(cnpj)) return denied();
    const binding = await admin.from("fiscal_organization_bindings")
      .select("id,organization_id,account_id,cnpj,external_company_id,is_enabled,sync_enabled,production_enabled")
      .eq("organization_id",organizationId).eq("cnpj",cnpj).eq("is_enabled",true).maybeSingle();
    if (binding.error) return unavailable();
    if (!binding.data) return denied();
    const b = binding.data;
    const bindingId = b.id;
    const [account, inventory] = await Promise.all([
      admin.from("fiscal_provider_accounts").select("id,provider,is_active,inventory_verified_at,credential_ref,session_revision").eq("id",b.account_id).eq("is_active",true).maybeSingle(),
      admin.from("fiscal_account_cnpjs").select("cnpj,verified_at").eq("account_id",b.account_id).eq("cnpj",b.cnpj).maybeSingle(),
    ]);
    if (account.error || inventory.error) return unavailable();
    if (!account.data?.inventory_verified_at || !inventory.data?.verified_at) return denied();
    if (body.action==="status"){
      const health=b.sync_enabled?await admin.rpc("fiscal_capture_health",{p_org:organizationId,p_binding:bindingId,p_account:b.account_id,p_cnpj:b.cnpj}):null;
      return reply(200,{data:{provider:account.data.provider,cnpj:b.cnpj,syncEnabled:b.sync_enabled,productionEnabled:false,captureHealth:health&&!health.error&&Array.isArray(health.data)?health.data:null}});
    }
    const resolveManifestationCredentials=()=>resolveServiceCredential(admin,b,account.data,(key:string)=>Deno.env.get(key));
    const resolveManifestationEvidence=(keys:string[])=>readManifestationEvidence(admin,b,keys);
    if(body.action==="dashboard_overview"){
      // Contadores locais, com o mesmo escopo e as mesmas regras das listas.
      const captured=()=>admin.from("fiscal_captured_documents").select("id",{count:"exact",head:true}).eq("organization_id",organizationId).eq("binding_id",bindingId).eq("account_id",b.account_id).eq("cnpj",b.cnpj);
      const manifestAllowed=permitted("fiscal.homologation.events")&&permitted("fiscal.settings.manage");
      const manifestOverview=async()=>{
        if(!manifestAllowed)return null;
        // O histórico completo usa as mesmas evidências verificadas da listagem.
        // Limite explícito: nunca apresentar contagem parcial como se fosse total.
        const keys=new Set<string>();
        let invalid=0,complete=false;
        for(let page=0;page<10;page++){
          const result=await admin.from("fiscal_captured_documents").select("fiscal_key").eq("organization_id",organizationId).eq("binding_id",bindingId).eq("account_id",b.account_id).eq("cnpj",b.cnpj).eq("document_type","nfe").in("fiscal_direction",["received","both"]).order("id",{ascending:true}).range(page*200,page*200+199);
          if(result.error||!Array.isArray(result.data))throw Error("FISCAL_MANIFESTATION_EVIDENCE_UNAVAILABLE");
          for(const row of result.data){if(validNfeKey(row.fiscal_key))keys.add(row.fiscal_key);else invalid++;}
          if(result.data.length<200){complete=true;break;}
        }
        if(!complete)return null;
        let pending=0,review=invalid,finalized=0;
        const all=[...keys];
        for(let offset=0;offset<all.length;offset+=20){
          const batch=all.slice(offset,offset+20);
          const [local,evidence]=await Promise.all([
            admin.from("fiscal_recipient_manifestations").select("id,fiscal_key,manifestation,state,provider_http,created_at,updated_at").eq("organization_id",organizationId).eq("binding_id",bindingId).eq("account_id",b.account_id).eq("cnpj",b.cnpj).in("fiscal_key",batch),
            resolveManifestationEvidence(batch)
          ]);
          if(local.error)throw Error("FISCAL_MANIFESTATION_EVIDENCE_UNAVAILABLE");
          for(const key of batch){
            const history=mergeManifestationHistory((local.data??[]).filter(row=>row.fiscal_key===key),evidence[key]??[]);
            if(history.some(row=>[210200,210220,210240].includes(row.manifestation)&&row.state==="authorized"))finalized++;
            else if(history.some(row=>row.state!=="authorized"||row.manifestation!==210210))review++;
            else pending++;
          }
        }
        return {pending,review,finalized};
      };
      const [issued,received,other,manifestation]=await Promise.all([
        admin.rpc("fiscal_unified_issued_documents",{p_org:organizationId,p_binding:bindingId,p_account:b.account_id,p_cnpj:b.cnpj,p_type:null,p_key:null,p_from:null,p_to:null,p_oldest:false,p_offset:0,p_limit:1}),
        captured().in("fiscal_direction",["received","both"]),
        captured().in("fiscal_direction",["other","unknown"]),
        manifestOverview().catch(()=>null)
      ]);
      return reply(200,{data:{
        issued:!issued.error&&Number.isSafeInteger(issued.data?.totalItems)?issued.data.totalItems:null,
        received:received.error?null:received.count??null,
        other:other.error?null:other.count??null,
        manifestation
      }});
    }
    if(tenantFiscalActions.includes(body.action)){
      try{
        const value=await handleTenantFiscal({admin,acting,account:account.data,binding:b,body,actorId:user.id,permitted,
          allowWrites:Deno.env.get("FISCAL_NFE_HOMOLOGATION_ENABLED")==="true",
          // Transmissão em produção por modelo: desligada até a empresa fechar as pendências fiscais.
          allowDirectProduction:{"65":Deno.env.get("FISCAL_NFCE_PRODUCTION_ENABLED")==="true","57":Deno.env.get("FISCAL_CTE_PRODUCTION_ENABLED")==="true"},
          resolveManifestationCredentials,resolveManifestationEvidence,
          resolvePartnerToken:async({bindingId,environment,sessionRevision}:{bindingId:string;environment:1|2;sessionRevision:number})=>{
            if(!uuid.test(bindingId)||![1,2].includes(environment)||!Number.isSafeInteger(sessionRevision)||sessionRevision<0)return null;
            const stored=await admin.rpc("fiscal_partner_read",{p_binding:bindingId,p_environment:environment,p_revision:sessionRevision});
            if(!stored.error&&typeof stored.data==="string"&&stored.data)return stored.data;
            return Deno.env.get("FISCAL_PARTNER_"+bindingId.replace(/-/g,"").toUpperCase()+"_"+environment+"_"+sessionRevision)||null;
          },
          resolveToken:async()=>{
            const ref=account.data.credential_ref;
            if(typeof ref==="string"&&/^vault_[0-9a-f-]{36}$/.test(ref)){
              const secret=await admin.rpc("fiscal_read_provider_session",{p_account:b.account_id});
              if(secret.error||typeof secret.data!=="string")throw Error("FISCAL_SECRET_UNAVAILABLE");
              return secret.data;
            }
            const token=typeof ref==="string"&&/^FISCAL_FISCONTROLE_TOKEN_[A-Z0-9_]{1,64}$/.test(ref)?Deno.env.get(ref):undefined;
            if(!token)throw Error("FISCAL_SECRET_UNAVAILABLE");
            return token;
          }});
        return reply(200,{data:value});
      }catch(error){
        const known=error instanceof Error&&/^(FISCAL_[A-Z_]+|GOODS_PREPARATION_[A-Z_]+|NFSE_PREPARATION_[A-Z_]+|EMITTER_[A-Z_]+|ACCOUNT_NOT_VERIFIED|CNPJ_NOT_AUTHORIZED_BY_PROVIDER|MODEL_NOT_READY|PROFILE_OR_SERIES_UNVERIFIED|NFE_HOMOLOGATION_DISABLED|INVALID_[A-Z_]+|OPERATION_[A-Z_]+|RECOVERY_[A-Z_]+|DOCUMENT_NOT_AUTHORIZED|CONFIRMATION_REQUIRED|PILOT_ONLY_INTRASTATE_SE|FILE_[A-Z_]+)$/.test(error.message)?error.message:"FISCAL_WORKSPACE_UNCERTAIN";
        const providerStatus=error instanceof Error&&error.name==="FiscalProviderError"?(error as {status?:number}).status??0:0;
        const partnerError=typeof body.action==="string"&&body.action.startsWith("partner_");
        const providerCode=partnerError&&error instanceof Error&&error.name==="FiscalProviderError"&&typeof (error as {providerCode?:unknown}).providerCode==="string"&&/^[A-Za-z0-9_-]{1,40}$/.test(String((error as {providerCode?:unknown}).providerCode))?String((error as {providerCode?:unknown}).providerCode):null;
        console.warn(JSON.stringify({event:"fiscal_workspace_failure",action:body.action,code:known,providerStatus,...(providerCode?{providerCode}:{})}));
        // 402: a assinatura do provedor está inativa ou com pagamento pendente.
        if(providerStatus===402)return reply(402,{error:"FISCAL_PROVIDER_BILLING_REQUIRED",providerStatus});
        const fieldMessages=error instanceof Error&&error.name==="FiscalProviderError"?(error as {fieldMessages?:Record<string,string>|null}).fieldMessages??null:null;
        return reply(known==="FISCAL_ACCESS_DENIED"?403:providerStatus===422?422:known==="FISCAL_WORKSPACE_UNCERTAIN"?503:409,{error:providerStatus===422?"FISCAL_PROVIDER_VALIDATION_REJECTED":known,...(providerStatus?{providerStatus}:{}),...(providerCode?{providerCode}:{}),...(fieldMessages?{fieldMessages}:{})});
      }
    }
    if(body.action==="sync"){
      if(!permitted("fiscal.sync.manage")||!b.sync_enabled)return denied();
      if(Deno.env.get("FISCAL_SYNC_ENABLED")==="false")return unavailable();
      if(!types.has(body.type))return reply(400,{error:"INVALID_FILTER"});
      let filters;try{filters=fiscalDocumentFilters(body.type,body.filters??{});}catch{return reply(400,{error:"INVALID_FILTER"});}
      const sync=createSupabaseFiscalSync({admin,timeoutMs:body.type==="eventocte"?45000:15000,resolveSecret:async ({accountId,credentialRef}:{accountId:string;credentialRef:string})=>{
        if(/^vault_[0-9a-f-]{36}$/.test(credentialRef)){
          const r=await admin.rpc("fiscal_read_provider_session",{p_account:accountId});
          if(r.error||typeof r.data!=="string")throw new Error("FISCAL_SECRET_UNAVAILABLE");
          return r.data;
        }
        if(/^FISCAL_FISCONTROLE_TOKEN_[A-Z0-9_]{1,64}$/.test(credentialRef)){
          const token=Deno.env.get(credentialRef);
          if(token)return token;
        }
        throw new Error("FISCAL_SECRET_UNAVAILABLE");
      }});
      // Manual import shares the same lease as the automatic worker.
      // CT-e events may have a slower provider query. Bound the page to a
      // single XML to keep the invocation within the request time budget.
      const leaseToken=crypto.randomUUID();
      const claimed=await admin.rpc("fiscal_capture_claim",{p_binding:bindingId,p_token:leaseToken});
      if(claimed.error)return unavailable();
      if(claimed.data!==true)return reply(200,{data:{processed:0,hasMore:false,deferred:true}});
      const started=Date.now();
      try {
        const result=await sync({bindingId,type:body.type,filters,limit:body.type==="eventocte"?1:2});
        return reply(200,{data:result});
      } catch (error) {
        // Only fixed codes and numeric HTTP status; no remote response, CNPJ,
        // credentials, XML, or exception stack in logs.
        const known=error instanceof Error && error.name==="FiscalProviderError";
        const remoteStatus=known && Number.isInteger((error as {status?:number}).status)
          ? (error as {status:number}).status : 0;
        const allowedCodes=new Set(["FISCAL_CURSOR_INVALID","FISCAL_PAGE_INVALID","FISCAL_PAGE_ITEM_INVALID","FISCAL_CURSOR_INCONSISTENT","FISCAL_XML_INVALID","FISCAL_XML_TOO_LARGE","FISCAL_XML_CHECKSUM_MISMATCH","FISCAL_SCOPE_CHANGED","FISCAL_CURSOR_CONFLICT","FISCAL_STORAGE_UNAVAILABLE","FISCAL_STORAGE_CONFLICT","FISCAL_PERSISTENCE_UNAVAILABLE","FISCAL_SCOPE_UNAVAILABLE","FISCAL_SECRET_UNAVAILABLE","FISCAL_SYNC_DISABLED"]);
        const code=known?(remoteStatus?"FISCAL_PROVIDER_HTTP":"FISCAL_PROVIDER_COMMUNICATION"):
          error instanceof Error && allowedCodes.has(error.message)?error.message:"FISCAL_SYNC_FAILED";
        console.warn(JSON.stringify({event:"fiscal_sync_failure",type:body.type,code,remoteStatus,elapsedMs:Date.now()-started}));
        return reply(remoteStatus===401||remoteStatus===403?424:remoteStatus===429?429:remoteStatus===402?402:503,{error:remoteStatus===402?"FISCAL_PROVIDER_BILLING_REQUIRED":code,...(remoteStatus?{providerStatus:remoteStatus}:{})});
      } finally {await admin.rpc("fiscal_capture_release",{p_binding:bindingId,p_token:leaseToken});}
    }
    if(body.action==="download"){
      if(!permitted("fiscal.documents.download"))return denied();
      if(body.kind!==undefined&&!["xml","pdf"].includes(body.kind))return reply(400,{error:"INVALID_FILTER"});
      if(typeof body.documentId!=="string"||!uuid.test(body.documentId))return reply(400,{error:"INVALID_DOCUMENT"});
      const row=await admin.from("fiscal_captured_documents").select("storage_key,document_type,provider_id,fiscal_key")
        .eq("id",body.documentId).eq("organization_id",organizationId).eq("binding_id",bindingId)
        .eq("account_id",b.account_id).eq("cnpj",b.cnpj).maybeSingle();
      if(row.error)return unavailable();
      if(!row.data)return reply(404,{error:"DOCUMENT_NOT_FOUND"});
      if(body.kind==="pdf"){
        if(!["nfe","cte"].includes(row.data.document_type)||typeof row.data.fiscal_key!=="string"||!/^\d{44}$/.test(row.data.fiscal_key))return reply(409,{error:"PDF_NOT_SUPPORTED"});
        const ref=account.data.credential_ref;
        let token:string|undefined;
        if(typeof ref==="string"&&/^vault_[0-9a-f-]{36}$/.test(ref)){
          const secret=await admin.rpc("fiscal_read_provider_session",{p_account:b.account_id});
          if(secret.error||typeof secret.data!=="string")return unavailable();
          token=secret.data;
        }else if(typeof ref==="string"&&/^FISCAL_FISCONTROLE_TOKEN_[A-Z0-9_]{1,64}$/.test(ref))token=Deno.env.get(ref);
        if(!token)return unavailable();
        try{
          const pdf=await createFiscontroleProvider({token,timeoutMs:45000}).getPdfByKey({type:row.data.document_type,key:row.data.fiscal_key});
          if(typeof pdf?.da!=="string"||pdf.da.length>14*1024*1024||!/^[A-Za-z0-9+/]+={0,2}$/.test(pdf.da))return reply(502,{error:"PDF_INVALID"});
          const bytes=atob(pdf.da);
          if(bytes.length<5||bytes.length>10*1024*1024||!bytes.startsWith("%PDF-"))return reply(502,{error:"PDF_INVALID"});
          return reply(200,{data:{contentBase64:pdf.da,filename:(row.data.document_type==="nfe"?"DANFE-":"DACTE-")+row.data.fiscal_key+".pdf"}});
        }catch(error){
          const status=error instanceof Error&&error.name==="FiscalProviderError"?(error as {status?:number}).status??0:0;
          if(status===404)return reply(404,{error:"PDF_NOT_AVAILABLE"});
          return unavailable();
        }
      }
      const result=await admin.storage.from("fiscal-originals").createSignedUrl(row.data.storage_key,60,
        {download:row.data.document_type+"-"+row.data.provider_id+".xml"});
      if(result.error||!result.data?.signedUrl)return unavailable();
      return reply(200,{data:{url:result.data.signedUrl}});
    }
    const page = body.page ?? 1, limit = body.limit ?? 25;
    if (!Number.isSafeInteger(page) || page<1 || page>4000 || !Number.isSafeInteger(limit) || limit<1 || limit>100 ||
      (page-1)*limit>100000 || (body.type!==undefined && !types.has(body.type))) return reply(400,{error:"INVALID_FILTER"});
    if(body.fiscalKey!==undefined&&(typeof body.fiscalKey!=="string"||!(/^[A-Za-z0-9-]{1,100}$/.test(body.fiscalKey))))return reply(400,{error:"INVALID_FILTER"});
    if(body.order!==undefined&&!["recent","oldest"].includes(body.order))return reply(400,{error:"INVALID_FILTER"});
    if((body.dateFrom!==undefined&&!validDate(body.dateFrom))||(body.dateTo!==undefined&&!validDate(body.dateTo))||(body.dateFrom&&body.dateTo&&body.dateFrom>body.dateTo))return reply(400,{error:"INVALID_FILTER"});
    if(body.direction!==undefined&&!["issued","received","other"].includes(body.direction))return reply(400,{error:"INVALID_FILTER"});
    if(body.direction==="issued"){
      const merged=await admin.rpc("fiscal_unified_issued_search",{p_org:organizationId,p_binding:bindingId,p_account:b.account_id,p_cnpj:b.cnpj,p_type:body.type??null,p_key:body.fiscalKey??null,p_from:body.dateFrom??null,p_to:body.dateTo??null,p_oldest:body.order==="oldest",p_offset:(page-1)*limit,p_limit:limit,p_client:client});
      if(merged.error||!Array.isArray(merged.data?.data)||!Number.isSafeInteger(merged.data?.totalItems))return unavailable();
      return reply(200,{data:merged.data.data,pagination:{page,limit,totalItems:merged.data.totalItems,hasMore:page*limit<merged.data.totalItems}});
    }
    const columns="id,document_type,fiscal_key,issued_at_raw,issued_date_key,captured_at,issuer_name,document_number,document_total,recipient_name,fiscal_direction,direction_checked_at,metadata_checked_at,storage_key,sha256,organization_id,binding_id,account_id";
    // Com cliente informado, a função do banco filtra antes da paginação e da contagem.
    const source=client
      ?admin.rpc("fiscal_client_captured",{p_org:organizationId,p_binding:bindingId,p_account:b.account_id,p_cnpj:b.cnpj,p_term:client},{count:"exact"}).select(columns)
      :admin.from("fiscal_captured_documents").select(columns,{count:"exact"});
    let query = source
      .eq("organization_id",organizationId).eq("binding_id",bindingId).eq("account_id",b.account_id).eq("cnpj",b.cnpj);
    if(body.direction==="issued")query=query.in("fiscal_direction",["issued","both"]);
    if(body.direction==="received")query=query.in("fiscal_direction",["received","both"]);
    if(body.direction==="other")query=query.in("fiscal_direction",["other","unknown"]);
    if (body.type!==undefined) query=query.eq("document_type",body.type);
    if(body.fiscalKey!==undefined)query=query.ilike("fiscal_key","%"+body.fiscalKey+"%");
    if(body.dateFrom)query=query.gte("issued_date_key",body.dateFrom);
    if(body.dateTo)query=query.lte("issued_date_key",body.dateTo);
    const ascending=body.order==="oldest";
    const start=(page-1)*limit;
    const result=await query.order("issued_date_key",{ascending,nullsFirst:false}).order("captured_at",{ascending}).order("id",{ascending}).range(start,start+limit);
    if (result.error || !Array.isArray(result.data)) return unavailable();
    const rows=result.data.slice(0,limit);
    // Backfill is primarily server-side; keep bounded lazy recovery for old documents.
    const pending=body.direction===undefined?rows.filter(row=>!row.direction_checked_at).slice(0,10):[];
    for(let offset=0;offset<pending.length;offset+=5)await Promise.all(pending.slice(offset,offset+5).map(async row=>{
      try{await refreshCapturedMetadata(admin,row,b.cnpj);}catch{/* Retry on the next worker run. */}
    }));
    const manifestationAllowed=body.direction==="received"&&permitted("fiscal.homologation.events")&&permitted("fiscal.settings.manage");
    let manifestationConfigured=false,manifestationAvailable=false;
    const histories:Record<string,any[]>={};
    if(manifestationAllowed){
      manifestationConfigured=!!await resolveManifestationCredentials();
      const keys=[...new Set<string>(rows.filter(row=>row.document_type==="nfe"&&validNfeKey(row.fiscal_key)).map(row=>row.fiscal_key))];
      try{
        const evidence=keys.length?await resolveManifestationEvidence(keys):{};
        const local=keys.length?await admin.from("fiscal_recipient_manifestations").select("id,fiscal_key,manifestation,state,provider_http,created_at,updated_at").eq("organization_id",organizationId).eq("binding_id",bindingId).eq("account_id",b.account_id).eq("cnpj",b.cnpj).in("fiscal_key",keys):{data:[],error:null};
        if(local.error)throw Error("FISCAL_MANIFESTATION_EVIDENCE_UNAVAILABLE");
        for(const key of keys)histories[key]=mergeManifestationHistory((local.data??[]).filter((x:any)=>x.fiscal_key===key).map(({fiscal_key,...x}:any)=>x),evidence[key]??[]);
        manifestationAvailable=true;
      }catch{/* The fiscal list remains available; manifestation is fail-closed. */}
    }
    return reply(200,{data:rows.map(({storage_key,sha256,metadata_checked_at,direction_checked_at,organization_id,binding_id,account_id,...row})=>({...row,...(manifestationAllowed&&row.document_type==="nfe"?{manifestationHistory:histories[row.fiscal_key]??null}:{})})),manifestationConfigured,manifestationAvailable,pagination:{page,limit,hasMore:result.data.length>limit,totalItems:result.count??0}});
  } catch {
    // Never expose credentials, SQL errors or remote fiscal data to clients.
    return unavailable();
  }
});
