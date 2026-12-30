import {resolveServiceCredential,verifyServiceCredential} from "../_shared/fiscal/manifestation-service-config.mjs";
import {projectPartnerGrants,diagnosePartnerRoutes,partnerTerminalReason} from "../_shared/fiscal/partner-authorization.mjs";
import {runPartnerRenewal,partnerStore,partnerManager,partnerOverview} from "../_shared/fiscal/partner-renewal.mjs";
import { createClient } from "npm:@supabase/supabase-js@2.112.3";
import { createFiscontroleProvider } from "../_shared/fiscal/fiscontrole-provider.mjs";
import { summarizeEmissionBootstrap } from "../_shared/fiscal/emission-diagnostics.mjs";
import { handleNfeAdmin } from "../_shared/fiscal/nfe-admin-service.mjs";
const url=Deno.env.get("SUPABASE_URL")||"";
const anon=Deno.env.get("SUPABASE_ANON_KEY")||"";
const service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
const options={persistSession:false,autoRefreshToken:false};
const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type, x-supabase-api-version","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json","Cache-Control":"no-store"};
const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers});

Deno.serve(async (request:Request)=>{
  if(request.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(request.method!=="POST")return reply(405,{error:"METHOD_NOT_ALLOWED"});
  if(Deno.env.get("FISCAL_ADMIN_API_ENABLED")==="false"||!url||!anon||!service)return reply(503,{error:"FISCAL_ADMIN_UNAVAILABLE"});
  const bearer=request.headers.get("Authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if(!bearer)return reply(401,{error:"UNAUTHENTICATED"});
  try{
    const acting=createClient(url,anon,{auth:options,global:{headers:{Authorization:"Bearer "+bearer}}});
    const auth=await acting.auth.getUser(bearer);
    if(auth.error||!auth.data.user)return reply(401,{error:"INVALID_SESSION"});
    const admin=createClient(url,service,{auth:options});
    const platform=await acting.rpc("platform_operator_organization_id");
    if(platform.error||typeof platform.data!=="string")return reply(403,{error:"FISCAL_ADMIN_DENIED"});
    const platformId=platform.data;
    const [member,profile,organization,permissions]=await Promise.all([
      admin.from("organization_members").select("id").eq("organization_id",platformId).eq("user_id",auth.data.user.id).eq("status","active").limit(1).maybeSingle(),
      admin.from("profiles").select("id").eq("id",auth.data.user.id).eq("is_active",true).maybeSingle(),
      admin.from("organizations").select("settings").eq("id",platformId).eq("status","active").maybeSingle(),
      acting.rpc("my_organization_permissions",{p_organization_id:platformId})
    ]);
    if([member,profile,organization,permissions].some(r=>r.error))return reply(503,{error:"FISCAL_ADMIN_UNAVAILABLE"});
    if(!member.data||!profile.data||organization.data?.settings?.is_platform_operator!==true||
      !Array.isArray(permissions.data)||!permissions.data.some((p:{permission_key:string})=>p.permission_key==="platform.management.manage")||
      !permissions.data.some((p:{permission_key:string})=>p.permission_key==="organizations.modules.manage"))return reply(403,{error:"FISCAL_ADMIN_DENIED"});
    const raw=await request.text();
    if(new TextEncoder().encode(raw).byteLength>16384)return reply(413,{error:"REQUEST_TOO_LARGE"});
    let body;
    try{body=JSON.parse(raw);}catch{return reply(400,{error:"INVALID_REQUEST"});}
    if(!body||Array.isArray(body)||typeof body!=="object"||!["status","test","connect","disconnect","bind_read","emission_diagnosis","nfse_preparation","nfse_production_status","nfse_prepare","goods_preparation","goods_prepare","nfe_bind","nfe_status","nfe_prepare","nfe_create","nfe_validate","nfe_issue","nfe_process","nfe_detail","nfe_download","nfe_recovery_list","nfe_recovery_link","nfe_recovery_retry","partner_grants","partner_register","partner_revoke","partner_diagnostics","partner_overview","manifestation_service_status","manifestation_service_save","manifestation_service_disable"].includes(body.action)||
      !Object.keys(body).every(k=>["action","accountId","label","cnpjLimit","email","password","organizationId","confirm","emitterId","confirmedCnpj","requestKey","profileId","profileVersion","catalogCode","series","commercial","operationId","kind","remoteId","fields","expectedVersion","fiscalModel","environment","grantId","serviceDomain","servicePassword","serviceCredentialConfirmed","replaceUnmanaged"].includes(k)))return reply(400,{error:"INVALID_REQUEST"});
    if(body.action==="status"){
      const accounts=await admin.from("fiscal_provider_accounts").select("id,provider,label,cnpj_limit,is_active,inventory_verified_at").order("label").limit(100);
      if(accounts.error)return reply(503,{error:"FISCAL_ADMIN_UNAVAILABLE"});
      const ids=(accounts.data||[]).map(a=>a.id);
      const inventory=ids.length?await admin.from("fiscal_account_cnpjs").select("account_id,cnpj,slot_number,verified_at").in("account_id",ids):{data:[],error:null};
      if(inventory.error)return reply(503,{error:"FISCAL_ADMIN_UNAVAILABLE"});
      return reply(200,{data:(accounts.data||[]).map(a=>({...a,used:(inventory.data||[]).filter(i=>i.account_id===a.id).length}))});
    }
    if(body.action==="connect"){
      const {accountId=null,label,cnpjLimit,email,password}=body;
      if((accountId!==null&&(typeof accountId!=="string"||!/^[0-9a-f-]{36}$/i.test(accountId)))||
        typeof label!=="string"||label.trim().length<1||label.trim().length>120||
        !Number.isSafeInteger(cnpjLimit)||cnpjLimit<1||cnpjLimit>10000||
        typeof email!=="string"||email.length>254||!/^\S+@\S+\.\S+$/.test(email)||
        typeof password!=="string"||password.length<1||password.length>512)return reply(400,{error:"INVALID_CONFIGURATION"});
      // SHA-1 is the documented Fiscontrole session protocol, not local
      // password storage. The password and digest are never persisted.
      const bytes=new Uint8Array(await crypto.subtle.digest("SHA-1",new TextEncoder().encode(password)));
      const digest=Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
      const login=await fetch("https://www.fiscontrole.com.br/app/api/v1/sessao",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({usuario:email,senha:digest}),redirect:"error",signal:AbortSignal.timeout(15000)
      });
      if(!login.ok)return reply(422,{error:"PROVIDER_LOGIN_FAILED"});
      const session=await login.json();
      if(typeof session?.token!=="string"||session.token.length<1||session.token.length>8192||/\s/.test(session.token))return reply(502,{error:"INVALID_PROVIDER_SESSION"});
      const provider=createFiscontroleProvider({token:session.token});
      const response=await provider.listCompanies();
      if(!Array.isArray(response.empresas))return reply(502,{error:"INVALID_PROVIDER_RESPONSE"});
      const companies=response.empresas.map((c:Record<string,unknown>)=>({name:typeof c.nome==="string"?c.nome.slice(0,200):"",cnpj:typeof c.cnpj==="string"?c.cnpj.replace(/\D/g,""):""}));
      if(companies.some((c:{cnpj:string})=>!/^\d{14}$/.test(c.cnpj))||
         new Set(companies.map((c:{cnpj:string})=>c.cnpj)).size>cnpjLimit)return reply(422,{error:"PROVIDER_INVENTORY_MISMATCH"});
      const saved=await admin.rpc("fiscal_store_provider_session",{p_account:accountId,p_label:label.trim(),p_limit:cnpjLimit,p_token:session.token,p_actor:auth.data.user.id});
      if(saved.error||!saved.data)return reply(409,{error:"ACCOUNT_SAVE_FAILED"});
      return reply(200,{data:{accountId:saved.data,companies,inventoryVerified:false}});
    }
    if(typeof body.accountId!=="string"||!/^[0-9a-f-]{36}$/i.test(body.accountId))return reply(400,{error:"INVALID_ACCOUNT"});
    const account=await admin.from("fiscal_provider_accounts").select("id,provider,credential_ref,session_revision,is_active").eq("id",body.accountId).eq("provider","fiscontrole").maybeSingle();
    if(account.error||!account.data)return reply(404,{error:"ACCOUNT_NOT_FOUND"});
    if(["manifestation_service_status","manifestation_service_save","manifestation_service_disable"].includes(body.action)){
      if(typeof body.organizationId!=="string"||! /^[0-9a-f-]{36}$/i.test(body.organizationId))return reply(400,{error:"INVALID_ORGANIZATION"});
      const [binding,org]=await Promise.all([admin.from("fiscal_organization_bindings").select("id,cnpj,account_id").eq("organization_id",body.organizationId).eq("account_id",account.data.id).eq("is_enabled",true).maybeSingle(),admin.from("organizations").select("document").eq("id",body.organizationId).eq("status","active").maybeSingle()]);
      const b=binding.data;
      if(binding.error||org.error||!b||!account.data.is_active||String(org.data?.document??"").replace(/\D/g,"")!==b.cnpj)return reply(409,{error:"FISCAL_BINDING_REQUIRED"});
      const env=(key:string)=>Deno.env.get(key);
      if(body.action==="manifestation_service_status"){
        const credential=await resolveServiceCredential(admin,b,account.data,env);
        return reply(200,{data:{configured:!!credential,serverPaused:env("FISCAL_MANIFESTATION_ENABLED")==="false"}});
      }
      if(body.confirm!==true)return reply(400,{error:"CONFIRMATION_REQUIRED"});
      if(body.action==="manifestation_service_disable"){
        const result=await admin.rpc("fiscal_manifestation_credential_disable",{p_binding:b.id,p_account:account.data.id,p_actor:auth.data.user.id});
        if(result.error||result.data!==true)return reply(409,{error:"MANIFESTATION_DISABLE_UNAVAILABLE"});
        return reply(200,{data:{configured:false}});
      }
      if(env("FISCAL_MANIFESTATION_ENABLED")==="false")return reply(409,{error:"MANIFESTATION_SERVER_PAUSED"});
      if(body.serviceCredentialConfirmed!==true)return reply(400,{error:"MANIFESTATION_SERVICE_CONFIRMATION_REQUIRED"});
      if(typeof body.serviceDomain!=="string"||!body.serviceDomain.trim()||body.serviceDomain.length>250||typeof body.servicePassword!=="string"||!body.servicePassword||body.servicePassword.length>4096)return reply(400,{error:"INVALID_CONFIGURATION"});
      const credential={dominio:body.serviceDomain.trim(),senha:body.servicePassword};
      if(!await verifyServiceCredential(credential,b.cnpj))return reply(422,{error:"MANIFESTATION_SERVICE_UNVERIFIED"});
      const saved=await admin.rpc("fiscal_manifestation_credential_store",{p_binding:b.id,p_account:account.data.id,p_revision:account.data.session_revision,p_cnpj:b.cnpj,p_credential:JSON.stringify(credential),p_actor:auth.data.user.id});
      if(saved.error||saved.data!==true)return reply(409,{error:"MANIFESTATION_SERVICE_SAVE_FAILED"});
      return reply(200,{data:{configured:true,readVerified:true,manifestationAuthorizationVerified:false}});
    }
    // Situação das chaves parceiras: não depende de a sessão principal estar válida.
    if(body.action==="partner_overview"){
      if(typeof body.organizationId!=="string"||!/^[0-9a-f-]{36}$/i.test(body.organizationId))return reply(400,{error:"INVALID_ORGANIZATION"});
      const binding=await admin.from("fiscal_organization_bindings").select("id").eq("organization_id",body.organizationId).eq("account_id",account.data.id).eq("is_enabled",true).maybeSingle();
      if(binding.error||!binding.data)return reply(409,{error:"FISCAL_BINDING_REQUIRED"});
      const state=await admin.rpc("fiscal_partner_state",{p_binding:binding.data.id});
      if(state.error)return reply(503,{error:"FISCAL_PARTNER_STORAGE_UNAVAILABLE_OR_PENDING"});
      let connection="reconnect";
      const verified=await admin.from("fiscal_provider_accounts").select("inventory_verified_at").eq("id",account.data.id).maybeSingle();
      if(account.data.is_active&&verified.data?.inventory_verified_at&&/^vault_[0-9a-f-]{36}$/.test(account.data.credential_ref)){
        const secret=await admin.rpc("fiscal_read_provider_session",{p_account:account.data.id});
        if(typeof secret.data==="string"){
          try{await createFiscontroleProvider({token:secret.data,timeoutMs:15000}).listCompanies();connection="connected";}
          catch(error){const status=error instanceof Error&&error.name==="FiscalProviderError"?(error as {status?:number}).status??0:0;connection=status===401||status===403?"reconnect":"unavailable";}
        }
      }
      return reply(200,{data:{connection,environments:partnerOverview(state.data)}});
    }
    // Read token exclusively from a dedicated server-side secret. Do not accept
    // credentials or arbitrary environment-variable names from the browser.
    const ref=account.data.credential_ref;
    let token:string|undefined;
    if(typeof ref==="string"&&/^vault_[0-9a-f-]{36}$/.test(ref)){
      const secret=await admin.rpc("fiscal_read_provider_session",{p_account:account.data.id});
      if(secret.error||typeof secret.data!=="string")return reply(409,{error:"ACCOUNT_SECRET_NOT_CONFIGURED"});
      token=secret.data;
    }else if(typeof ref==="string"&&/^FISCAL_FISCONTROLE_TOKEN_[A-Z0-9_]{1,64}$/.test(ref))token=Deno.env.get(ref);
    if(!token)return reply(409,{error:"ACCOUNT_SECRET_NOT_CONFIGURED"});
    if(body.action==="disconnect"){
      if(body.confirm!==true)return reply(400,{error:"CONFIRMATION_REQUIRED"});
      // Pause all tenants before calling the account-wide provider logout. CAS
      // protects a concurrent session rotation; do not delete fiscal records.
      const revision=Number(account.data.session_revision);
      if(!Number.isSafeInteger(revision)||revision<1||revision>=Number.MAX_SAFE_INTEGER)return reply(409,{error:"INVALID_SESSION_REVISION"});
      const paused=await admin.from("fiscal_provider_accounts").update({is_active:false,inventory_verified_at:null,session_revision:revision+1}).eq("id",account.data.id).eq("session_revision",revision).select("id").maybeSingle();
      if(paused.error||!paused.data)return reply(409,{error:"FISCAL_SESSION_CHANGED"});
      let logoutStatus=0;
      try{
        const logout=await fetch("https://www.fiscontrole.com.br/app/api/v1/sessao",{method:"DELETE",headers:{Authorization:token},redirect:"error",signal:AbortSignal.timeout(15000)});
        logoutStatus=logout.status;
      }catch{/* Unknown remote outcome; never retry automatically. */}
      const ended=logoutStatus>=200&&logoutStatus<300;
      return reply(200,{data:{disconnected:ended,localPaused:true,remoteStatus:logoutStatus||null,renewalRequired:true}});
    }
    const provider=createFiscontroleProvider({token,timeoutMs:45000});
    let response;
    const inventoryStarted=Date.now();
    try{
      response=await provider.listCompanies();
    }catch(error){
      const status=error instanceof Error&&error.name==="FiscalProviderError"?(error as {status?:number}).status??0:0;
      console.warn(JSON.stringify({event:"fiscal_company_inventory_failure",action:body.action,providerStatus:status,elapsedMs:Date.now()-inventoryStarted}));
      return reply(status===401||status===403?424:status===429?429:status===402?402:503,{error:status===402?"FISCAL_PROVIDER_BILLING_REQUIRED":"FISCAL_PROVIDER_INVENTORY_UNAVAILABLE",...(status?{providerStatus:status}:{})});
    }
    if(!Array.isArray(response.empresas))return reply(502,{error:"INVALID_PROVIDER_RESPONSE"});
    const companies=response.empresas.map((c:Record<string,unknown>)=>({name:typeof c.nome==="string"?c.nome.slice(0,200):"",cnpj:typeof c.cnpj==="string"?c.cnpj.replace(/\D/g,""):""}));
    if(companies.some((c:{cnpj:string})=>!/^\d{14}$/.test(c.cnpj)))return reply(502,{error:"INVALID_PROVIDER_RESPONSE"});
    if(["partner_grants","partner_register","partner_revoke","partner_diagnostics"].includes(body.action)){
      const environment=body.environment;
      if(![1,2].includes(environment)||typeof body.organizationId!=="string"||!/^[0-9a-f-]{36}$/i.test(body.organizationId))return reply(400,{error:"INVALID_CONFIGURATION"});
      const [binding,org,issuer]=await Promise.all([admin.from("fiscal_organization_bindings").select("id,cnpj").eq("organization_id",body.organizationId).eq("account_id",account.data.id).eq("is_enabled",true).maybeSingle(),admin.from("organizations").select("document").eq("id",body.organizationId).eq("status","active").maybeSingle(),admin.from("fiscal_homologation_issuers").select("binding_id,cnpj,external_company_id,session_revision").eq("organization_id",body.organizationId).eq("account_id",account.data.id).maybeSingle()]);
      const b=binding.data,i=issuer.data,company=Number(i?.external_company_id);
      if(binding.error||org.error||issuer.error||!b||!i||!account.data.is_active||i.binding_id!==b.id||i.cnpj!==b.cnpj||i.session_revision!==account.data.session_revision||String(org.data?.document??"").replace(/\D/g,"")!==b.cnpj||companies.filter((c:{cnpj:string})=>c.cnpj===b.cnpj).length!==1||!Number.isSafeInteger(company)||company<1)return reply(409,{error:"EMITTER_BINDING_REQUIRED"});
      const partner=createFiscontroleProvider({token,timeoutMs:25000,allowPartnerAuthorization:true});
      if(body.action==="partner_diagnostics"){
        const probe=await diagnosePartnerRoutes(createFiscontroleProvider({token,timeoutMs:7000,allowPartnerAuthorization:true}),company,environment);
        console.info(JSON.stringify({event:"fiscal_partner_route_diagnostics",...probe}));
        return reply(200,{data:probe});
      }
      const slotScope={p_binding:b.id,p_environment:environment,p_revision:account.data.session_revision};
      const listGrants=async()=>projectPartnerGrants(await partner.emission({operation:"partner_grants",company,environment}),environment);
      if(body.action==="partner_grants"){
        try{
          const grants=await listGrants();const local=await admin.rpc("fiscal_partner_current_grant",slotScope);
          if(local.error)return reply(503,{error:"FISCAL_PARTNER_STORAGE_UNAVAILABLE_OR_PENDING"});
          return reply(200,{data:{grants:grants.map(g=>({...g,managed:g.id===local.data,terminalReason:partnerTerminalReason(g)}))}});
        }
        catch(error){
          const remote=error instanceof Error&&error.name==="FiscalProviderError"?error as {status?:number;providerCode?:string|null;phase?:string}:null;
          const code=error instanceof Error&&error.message==="FISCAL_PARTNER_RESPONSE_UNRECOGNIZED"?"FISCAL_PARTNER_RESPONSE_UNRECOGNIZED":"FISCAL_PARTNER_GRANTS_UNAVAILABLE";
          const diagnostic={error:code,providerStatus:remote?.status??null,providerCode:remote?.providerCode??null,phase:remote?.phase??null};
          console.warn(JSON.stringify({event:"fiscal_partner_grants_failure",environment,...diagnostic}));
          return reply(409,diagnostic);
        }
      }
      if(body.confirm!==true)return reply(400,{error:"CONFIRMATION_REQUIRED"});
      if(body.action==="partner_register"){
        // Mesma rotina da renovação diária: valida a chave nova antes de revogar a anterior.
        try{
          const outcome=await runPartnerRenewal({store:partnerStore(admin,{bindingId:b.id,environment,revision:account.data.session_revision}),manager:partnerManager(partner,company,environment),partnerFor:(value:string)=>createFiscontroleProvider({token:value,timeoutMs:15000}),company,environment,actorId:auth.data.user.id,mode:"manual",replaceUnmanaged:body.replaceUnmanaged===true});
          console.info(JSON.stringify({event:"fiscal_partner_manual",environment,status:outcome.status,code:outcome.code??null}));
          if(!["registered","renewed"].includes(outcome.status))return reply(409,{error:outcome.code??"FISCAL_PARTNER_REGISTRATION_UNCERTAIN"});
          return reply(200,{data:{registered:true,environment,...outcome}});
        }catch{return reply(409,{error:"FISCAL_PARTNER_REGISTRATION_UNCERTAIN"});}
      }
      const local=await admin.rpc("fiscal_partner_current_grant",slotScope);
      if(local.error)return reply(503,{error:"FISCAL_PARTNER_STORAGE_UNAVAILABLE_OR_PENDING"});
      let grants;try{grants=await listGrants();}catch{return reply(409,{error:"FISCAL_PARTNER_GRANTS_UNAVAILABLE"});}
      const current=grants.find(g=>g.id===local.data);
      const retire=async(grantId:string,reason:string)=>{const r=await admin.rpc("fiscal_partner_retire",{...slotScope,p_grant:grantId,p_actor:auth.data.user.id,p_reason:reason});return !r.error&&r.data===true;};
      if(typeof local.data!=="string"||body.grantId!==local.data&&body.grantId!==undefined||!current||current.label!=="Union World")return reply(409,{error:"FISCAL_PARTNER_GRANT_NOT_MANAGED"});
      let terminal=partnerTerminalReason(current);
      if(!terminal){
        try{await partner.emission({operation:"partner_revoke",company,environment,payload:{id:local.data},confirm:true});}catch{/* Read back the exact grant; never assume success. */}
        try{const checked=(await listGrants()).find(g=>g.id===local.data);terminal=partnerTerminalReason(checked);}catch{/* Unknown result. */}
      }
      if(!terminal||!await retire(local.data,terminal))return reply(409,{error:"FISCAL_PARTNER_REVOCATION_UNCERTAIN"});
      return reply(200,{data:{revoked:true,environment}});
    }
    if(["nfse_preparation","nfse_production_status","nfse_prepare","goods_preparation","goods_prepare"].includes(body.action)){
      const saving=body.action==="nfse_prepare"||body.action==="goods_prepare";
      // Reuse the verified issuer binding and the same platform permissions.
      // Writes are restricted to the opt-in homologation pilot.
      if(saving&&Deno.env.get("FISCAL_NFE_HOMOLOGATION_ENABLED")!=="true")return reply(503,{error:"NFSE_HOMOLOGATION_DISABLED"});
      try{
        const result=await handleNfeAdmin({admin,provider:saving?createFiscontroleProvider({token,timeoutMs:45000,allowHomologationWrites:true}):provider,account:account.data,companies,body,actorId:auth.data.user.id});
        return reply(200,{data:result});
      }catch(error){
        const known=new Set(["INVALID_ORGANIZATION","FISCAL_BINDING_REQUIRED","ACCOUNT_NOT_VERIFIED","CNPJ_NOT_AUTHORIZED_BY_PROVIDER","EMITTER_ID_MISMATCH","EMITTER_IDENTITY_UNVERIFIED","EMITTER_BINDING_REQUIRED","FISCAL_BOOTSTRAP_SCHEMA_UNRECOGNIZED","NFSE_PREPARATION_ENVIRONMENT_UNVERIFIED","NFSE_PREPARATION_CONFIRMATION_REQUIRED","NFSE_PREPARATION_VERSION_CHANGED","NFSE_PREPARATION_INVALID_FIELDS","NFSE_PREPARATION_SCHEMA_UNRECOGNIZED","NFSE_PREPARATION_NUMBERING_LOCKED","NFSE_PREPARATION_RESULT_UNCERTAIN","GOODS_PREPARATION_INVALID_MODEL","GOODS_PREPARATION_CONTEXT_UNVERIFIED","GOODS_PREPARATION_NOT_CONFIRMED","GOODS_PREPARATION_VERSION_CHANGED","GOODS_PREPARATION_INVALID_FIELDS","GOODS_PREPARATION_LOCKED_FIELD","GOODS_PREPARATION_RESULT_UNCERTAIN","GOODS_PREPARATION_NUMBERING_BACKWARDS","GOODS_PREPARATION_NUMBER_ALREADY_USED","GOODS_PREPARATION_NUMBERING_UNVERIFIED","NFSE_PREPARATION_NUMBERING_BACKWARDS"]);
        const code=error instanceof Error&&known.has(error.message)?error.message:saving?"FISCAL_PREPARATION_RESULT_UNCERTAIN":"FISCAL_PREPARATION_UNAVAILABLE";
        const providerStatus=error instanceof Error&&error.name==="FiscalProviderError"?(error as {status?:number}).status??0:0;
        const providerCode=error instanceof Error&&error.name==="FiscalProviderError"?(error as {providerCode?:string|null}).providerCode??null:null;
        console.warn(JSON.stringify({event:"nfse_preparation_failure",action:body.action,code,providerStatus,providerCode}));
        const fieldMessages=error instanceof Error&&error.name==="FiscalProviderError"?(error as {fieldMessages?:Record<string,string>|null}).fieldMessages??null:null;
        if(providerStatus===402)return reply(402,{error:"FISCAL_PROVIDER_BILLING_REQUIRED",providerStatus});
        return reply(providerStatus===422?422:409,{error:code,...(providerStatus?{providerStatus}:{}),...(providerCode?{providerCode}:{}),...(fieldMessages?{fieldMessages}:{})});
      }
    }
    if(body.action.startsWith("nfe_")){
      // Dedicated switch: this pilot is never enabled by a read-only binding.
      if(Deno.env.get("FISCAL_NFE_HOMOLOGATION_ENABLED")!=="true")return reply(503,{error:"NFE_HOMOLOGATION_DISABLED"});
      try{
        const result=await handleNfeAdmin({admin,provider:createFiscontroleProvider({token,timeoutMs:45000,allowHomologationWrites:true}),account:account.data,companies,body,actorId:auth.data.user.id});
        return reply(200,{data:result});
      }catch(error){
        const allowed=new Set(["INVALID_ORGANIZATION","FISCAL_PERSISTENCE_FAILED","FISCAL_BINDING_REQUIRED","ACCOUNT_NOT_VERIFIED","CNPJ_NOT_AUTHORIZED_BY_PROVIDER","EMITTER_ID_MISMATCH","EMITTER_IDENTITY_UNVERIFIED","EMITTER_CONFIRMATION_REQUIRED","EMITTER_CHANGE_REQUIRES_REVIEW","EMITTER_BINDING_CONFLICT","EMITTER_BINDING_REQUIRED","MODEL_NOT_READY","PROFILE_OR_SERIES_UNVERIFIED","INVALID_REQUEST_KEY","INVALID_OPERATION","OPERATION_NOT_AVAILABLE","INVALID_ACTION","INVALID_FIELD","INVALID_AMOUNT","INVALID_PROFILE","INVALID_SERIES","PILOT_ONLY_INTRASTATE_SE","DRAFT_RESPONSE_UNRECOGNIZED","ISSUER_NOT_VERIFIED","OPERATION_CONFLICT","OPERATION_PERSISTENCE_FAILED","CONFIRMATION_REQUIRED","INVALID_OPERATION_ID","DOCUMENT_NOT_AUTHORIZED","INVALID_FILE_KIND","FILE_RESPONSE_UNRECOGNIZED","FILE_CHECKSUM_MISMATCH","RECOVERY_CONFIRMATION_REQUIRED","RECOVERY_DRAFT_NOT_MATCHED","RECOVERY_RETRY_NOT_ALLOWED"]);
        const code=error instanceof Error&&allowed.has(error.message)?error.message:"NFE_PROVIDER_OR_PERSISTENCE_UNCERTAIN";
        const providerStatus=error instanceof Error&&error.name==="FiscalProviderError"?(error as {status?:number}).status??0:0;
        const fiscalError=error instanceof Error&&error.name==="FiscalProviderError"?error as {providerCode?:string|null;phase?:string;validationFields?:string[];validationMessage?:string|null}:null;
        const providerCode=fiscalError?.providerCode??null;
        const phase=fiscalError?.phase??null;
        const validationFields=fiscalError?.validationFields??[];
        console.warn(JSON.stringify({event:"nfe_homologation_failure",action:body.action,code,providerStatus,providerCode,phase,validationFields}));
        return reply(providerStatus===422?422:code==="NFE_PROVIDER_OR_PERSISTENCE_UNCERTAIN"?503:409,{error:providerStatus===422?"FISCAL_PROVIDER_VALIDATION_REJECTED":code,...(providerStatus?{providerStatus}:{}),...(providerCode?{providerCode}:{}),...(phase?{phase}:{}),...(validationFields.length?{validationFields}:{}),...(providerStatus===422&&fiscalError?.validationMessage?{validationMessage:fiscalError.validationMessage}:{})});
      }
    }
    if(body.action==="emission_diagnosis"){
      if(typeof body.organizationId!=="string"||!/^[0-9a-f-]{36}$/i.test(body.organizationId))return reply(400,{error:"INVALID_ORGANIZATION"});
      const binding=await admin.from("fiscal_organization_bindings")
        .select("cnpj,external_company_id").eq("organization_id",body.organizationId).eq("account_id",account.data.id).eq("is_enabled",true).maybeSingle();
      const org=await admin.from("organizations").select("document").eq("id",body.organizationId).eq("status","active").maybeSingle();
      if(binding.error||org.error||!binding.data||!org.data||typeof org.data.document!=="string"||org.data.document.replace(/\D/g,"")!==binding.data.cnpj)return reply(403,{error:"FISCAL_BINDING_REQUIRED"});
      const matched=response.empresas.filter((item:Record<string,unknown>)=>typeof item.cnpj==="string"&&item.cnpj.replace(/\D/g,"")===binding.data.cnpj);
      if(matched.length!==1)return reply(409,{error:"CNPJ_NOT_AUTHORIZED_BY_PROVIDER"});
      const listedId=Number(matched[0].id);
      const listed=Number.isSafeInteger(listedId)&&listedId>0?listedId:null;
      const configured=binding.data.external_company_id;
      const requested=body.emitterId;
      if(requested!==undefined&&(!Number.isSafeInteger(requested)||requested<1))return reply(400,{error:"INVALID_EMITTER_ID"});
      // Empresa já confirmada anteriormente para este vínculo: não pedir o ID de novo.
      let companyId=requested??configured??listed;
      if(!companyId){
        const verified=await admin.from("fiscal_homologation_issuers").select("external_company_id,cnpj").eq("organization_id",body.organizationId).eq("account_id",account.data.id).maybeSingle();
        if(!verified.error&&verified.data?.cnpj===binding.data.cnpj)companyId=Number(verified.data.external_company_id)||null;
      }
      if(!companyId)return reply(409,{error:"EMITTER_ID_REQUIRED"});
      if((configured&&configured!==companyId)||(listed&&listed!==companyId))return reply(409,{error:"EMITTER_ID_MISMATCH"});
      // Read-only bootstrap, fixed homologation environment; no writes, no
      // binding changes and no fiscal transmissions are possible here.
      try{
        const data=await createFiscontroleProvider({token,timeoutMs:30000}).emission({operation:"bootstrap",company:companyId,environment:2});
        const diagnosis=summarizeEmissionBootstrap(data,binding.data.cnpj,companyId);
        if(diagnosis.identity==="mismatch")return reply(409,{error:"EMITTER_ID_MISMATCH"});
        return reply(200,{data:{emitterId:companyId,environment:2,identity:diagnosis.identity,models:diagnosis.models,profileCount:diagnosis.profileCount,profiles:diagnosis.profiles,profileFields:diagnosis.profileFields,productionEnabled:false}});
      }catch(error){
        const status=error instanceof Error&&error.name==="FiscalProviderError"?(error as {status?:number}).status:undefined;
        const code=error instanceof Error&&error.message==="FISCAL_BOOTSTRAP_SCHEMA_UNRECOGNIZED"?"FISCAL_BOOTSTRAP_SCHEMA_UNRECOGNIZED":"EMISSION_DIAGNOSIS_FAILED";
        console.warn(JSON.stringify({event:"fiscal_emission_diagnosis",code,providerStatus:status??0}));
        return reply(424,{error:code,...(status?{providerStatus:status}:{})});
      }
    }
    if(body.action==="bind_read"){
      if(body.confirm!==true||typeof body.organizationId!=="string"||!/^[0-9a-f-]{36}$/i.test(body.organizationId))return reply(400,{error:"BINDING_CONFIRMATION_REQUIRED"});
      const org=await admin.from("organizations").select("id,document").eq("id",body.organizationId).eq("status","active").maybeSingle();
      if(org.error||!org.data)return reply(404,{error:"ORGANIZATION_NOT_FOUND"});
      const cnpj=typeof org.data.document==="string"?org.data.document.replace(/\D/g,""):"";
      if(!companies.some((c:{cnpj:string})=>c.cnpj===cnpj))return reply(409,{error:"CNPJ_NOT_AUTHORIZED_BY_PROVIDER"});
      const activated=await admin.rpc("fiscal_enable_read_binding",{
        p_account:account.data.id,p_org:org.data.id,p_actor:auth.data.user.id,
        p_expected_revision:account.data.session_revision,p_visible_cnpjs:companies.map((c:{cnpj:string})=>c.cnpj)
      });
      if(activated.error||!activated.data)return reply(409,{error:"FISCAL_BINDING_NOT_ACTIVATED"});
      return reply(200,{data:{bindingId:activated.data,cnpj,readEnabled:true,productionEnabled:false}});
    }
    // This is a diagnostic only. The documented list does not contain numeric
    // emission company IDs; do not guess bindings or mark inventory verified.
    return reply(200,{data:{companies,inventoryVerified:false}});
  }catch(error){
    console.warn(JSON.stringify({event:"fiscal_admin_unexpected_failure",category:error instanceof Error&&error.name==="FiscalProviderError"?"provider":"internal"}));
    return reply(503,{error:"FISCAL_ADMIN_UNAVAILABLE"});
  }
});
