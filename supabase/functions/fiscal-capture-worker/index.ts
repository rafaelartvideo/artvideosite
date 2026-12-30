import {resolveServiceCredential} from "../_shared/fiscal/manifestation-service-config.mjs";
import { createClient } from "npm:@supabase/supabase-js@2.112.3";
import { createSupabaseFiscalSync } from "../_shared/fiscal/supabase-sync.mjs";
import { refreshCapturedMetadata, indexPendingParties } from "../_shared/fiscal/captured-metadata.ts";
import { readManifestationEvidence } from "../_shared/fiscal/manifestation-evidence.ts";
import { validNfeKey } from "../_shared/fiscal/recipient-manifestation.mjs";
import { syncPendingStatus } from "../_shared/fiscal/pending-status-sync.mjs";
import {syncPortalIssued} from "../_shared/fiscal/portal-issued-sync.ts";
import {inspectEmission} from "../_shared/fiscal/emission-read-diagnostics.mjs";
import {nfseRecoveryFilters,captureErrorCode} from "../_shared/fiscal/capture-recovery.mjs";
import {renewBindingPartners} from "../_shared/fiscal/partner-renewal.mjs";
import {createFiscontroleProvider} from "../_shared/fiscal/fiscontrole-provider.mjs";
const types=new Set(["nfe","nfce","nfse","cte","eventonfe","eventocte","pending","manifestation_diagnostics","emission_diagnostics","emission_sync","partner_renewal"]);
const uuid=/^[0-9a-f-]{36}$/i;
const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
Deno.serve(async request=>{
 if(request.method!=="POST")return reply(405,{error:"METHOD_NOT_ALLOWED"});
 const key=request.headers.get("x-fiscal-worker-key");
 if(!key||!/^[0-9a-f]{64}$/.test(key))return reply(401,{error:"UNAUTHENTICATED"});
 const url=Deno.env.get("SUPABASE_URL"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!service)return reply(503,{error:"FISCAL_UNAVAILABLE"});
 const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
 const verified=await admin.rpc("verify_fiscal_capture_worker_token",{p_token:key});
 if(verified.error||verified.data!==true)return reply(403,{error:"ACCESS_DENIED"});
 let bindingIdForLease:string|null=null,leaseToken:string|null=null;
 const resolveSecret=async({accountId,credentialRef}:{accountId:string;credentialRef:string})=>{
  if(/^vault_[0-9a-f-]{36}$/.test(credentialRef)){
   const r=await admin.rpc("fiscal_read_provider_session",{p_account:accountId});
   if(!r.error&&typeof r.data==="string")return r.data;
  }else if(/^FISCAL_FISCONTROLE_TOKEN_[A-Z0-9_]{1,64}$/.test(credentialRef)){
   const token=Deno.env.get(credentialRef);if(token)return token;
  }
  throw Error("FISCAL_SECRET_UNAVAILABLE");
 };
 try{
  const raw=await request.text();if(raw.length>1024)return reply(400,{error:"INVALID_REQUEST"});
  const {bindingId,type}=JSON.parse(raw);
  if(typeof bindingId!=="string"||!uuid.test(bindingId)||!types.has(type))return reply(400,{error:"INVALID_REQUEST"});
  // A renovação das chaves parceiras tem trava própria e não depende da captura.
  if(type==="partner_renewal"){
   if(Deno.env.get("FISCAL_PARTNER_RENEWAL_ENABLED")==="false")return reply(503,{error:"FISCAL_UNAVAILABLE"});
   const outcome=await renewBindingPartners({admin,bindingId,resolveToken:resolveSecret,createProvider:createFiscontroleProvider});
   console.info(JSON.stringify({event:"fiscal_partner_renewal",bindingId,...outcome}));
   return reply(200,outcome);
  }
  if(Deno.env.get("FISCAL_SYNC_ENABLED")==="false")return reply(503,{error:"FISCAL_UNAVAILABLE"});
  leaseToken=crypto.randomUUID();
  const claim=await admin.rpc("fiscal_capture_claim",{p_binding:bindingId,p_token:leaseToken});
  if(claim.error)return reply(503,{error:"FISCAL_LEASE_UNAVAILABLE"});
  if(claim.data!==true)return reply(200,{deferred:true});
  bindingIdForLease=bindingId;
  const started=Date.now();
  const sync=createSupabaseFiscalSync({admin,timeoutMs:12000,resolveSecret});
  // Reuse the existing verified binding, cursor, immutable XML and atomic commit.
  let captureFailed=false,processed=0,hasMore=false;
  let recovery:{processed:number;hasMore:boolean;error?:string}|null=null;
  let captureError:string|null=null;
  try{if(type!=="pending"&&type!=="manifestation_diagnostics"&&type!=="emission_diagnostics"&&type!=="emission_sync"){const result=await sync({bindingId,type,limit:type==="eventocte"?1:2});processed=result.processed;hasMore=result.hasMore;}}
  catch(error){captureFailed=true;captureError=captureErrorCode(error);console.warn(JSON.stringify({event:"fiscal_capture_failure",type,code:captureError}));}
  // A provider may expose late or out-of-order NFS-e below the global cursor.
  // Reuse immutable XML validation, same tenant lease and a separate date cursor.
  if(type==="nfse"&&!captureFailed&&!hasMore&&Date.now()-started<12000){
   try{
    const result=await sync({bindingId,type,filters:nfseRecoveryFilters(),limit:1});
    recovery={processed:result.processed,hasMore:result.hasMore};
    processed+=result.processed;hasMore=result.hasMore;
   }catch(error){recovery={processed:0,hasMore:false,error:captureErrorCode(error)};console.warn(JSON.stringify({event:"fiscal_nfse_recovery_failure",type,code:recovery.error}));}
  }
  // Backfill original XMLs without calling the external provider again.
  const binding=await admin.from("fiscal_organization_bindings").select("id,organization_id,account_id,cnpj,sync_enabled,external_company_id").eq("id",bindingId).eq("is_enabled",true).eq("sync_enabled",true).maybeSingle();
  if(binding.error||!binding.data)return reply(503,{error:"FISCAL_SCOPE_UNAVAILABLE"});
  const b=binding.data;
  const [org,module,account,inventory]=await Promise.all([
   admin.from("organizations").select("document").eq("id",b.organization_id).eq("status","active").maybeSingle(),
   admin.from("organization_modules").select("module_key").eq("organization_id",b.organization_id).eq("module_key","fiscal").eq("is_enabled",true).maybeSingle(),
   admin.from("fiscal_provider_accounts").select("id,inventory_verified_at,session_revision,credential_ref").eq("id",b.account_id).eq("is_active",true).eq("provider","fiscontrole").maybeSingle(),
   admin.from("fiscal_account_cnpjs").select("verified_at").eq("account_id",b.account_id).eq("cnpj",b.cnpj).maybeSingle()
  ]);
  if([org,module,account,inventory].some(r=>r.error)||org.data?.document?.replace(/\D/g,"")!==b.cnpj||!module.data||!account.data?.inventory_verified_at||!inventory.data?.verified_at)return reply(403,{error:"ACCESS_DENIED"});
  if(type==="emission_sync")return reply(200,await syncPortalIssued({admin,binding:b,account:account.data,token:await resolveSecret({accountId:b.account_id,credentialRef:account.data.credential_ref}),deadline:started+50000}));
  if(type==="emission_diagnostics")return reply(200,await inspectEmission({admin,binding:b,account:account.data,token:await resolveSecret({accountId:b.account_id,credentialRef:account.data.credential_ref})}));
  if(type==="manifestation_diagnostics"){
   const configured=!!await resolveServiceCredential(admin,b,account.data,(key:string)=>Deno.env.get(key));
   const rows=await admin.from("fiscal_captured_documents").select("fiscal_key").eq("binding_id",b.id).eq("organization_id",b.organization_id).eq("account_id",b.account_id).eq("cnpj",b.cnpj).eq("document_type","nfe").in("fiscal_direction",["received","both"]).limit(20);
   if(rows.error)return reply(503,{error:"FISCAL_PERSISTENCE_UNAVAILABLE"});
   const keys=rows.data.map(row=>row.fiscal_key).filter(validNfeKey);
   const evidence=Object.values(await readManifestationEvidence(admin,b,keys)).flat();
   return reply(200,{configured,checked:keys.length,authorized:evidence.filter(e=>e.state==="authorized").length,unverified:evidence.filter(e=>e.state==="captured_unverified").length});
  }
  if(type==="pending"){
   const outcome=await syncPendingStatus({admin,binding:b,account:account.data,actorId:null,resolveToken:()=>resolveSecret({accountId:b.account_id,credentialRef:account.data.credential_ref})});
   return reply(outcome.unavailable?503:200,outcome);
  }
  let portal=null;
  if(type==="nfse"&&Date.now()-started<17000){
   try{portal=await syncPortalIssued({admin,binding:b,account:account.data,token:await resolveSecret({accountId:b.account_id,credentialRef:account.data.credential_ref}),limit:2,deadline:started+42000});}
   catch(e){portal={unavailable:true};console.warn(JSON.stringify({event:"fiscal_portal_sync_unavailable",status:(e as any)?.status??0}));}
  }
  const rows=await admin.from("fiscal_captured_documents").select("id,organization_id,binding_id,account_id,document_type,fiscal_key,storage_key,sha256").eq("binding_id",b.id).eq("organization_id",b.organization_id).eq("account_id",b.account_id).eq("cnpj",b.cnpj).eq("document_type",type).is("direction_checked_at",null).order("captured_at").limit(30);
  if(rows.error)return reply(503,{error:"FISCAL_PERSISTENCE_UNAVAILABLE"});
  let classified=0;
  for(let i=0;i<rows.data.length&&Date.now()-started<45000;i+=3){
   const results=await Promise.allSettled(rows.data.slice(i,i+3).map(row=>refreshCapturedMetadata(admin,row,b.cnpj)));
   classified+=results.filter(r=>r.status==="fulfilled"&&r.value).length;
  }
  // Participantes para a busca por cliente, também lidos só dos XMLs guardados.
  if(Date.now()-started<45000)await indexPendingParties(admin,b,150,started+50000);
  const reported=await admin.rpc("fiscal_capture_report",{p_binding:bindingId,p_type:type,p_token:leaseToken,p_processed:processed,p_classified:classified,p_more:hasMore,p_failed:captureFailed,p_backlog:rows.data.length===30||classified<rows.data.length});
  if(reported.error)return reply(503,{error:"FISCAL_REPORT_UNAVAILABLE"});
  return reply(captureFailed?503:200,{processed,hasMore,classified,captureFailed,captureError,recovery,portal});
 }catch{return reply(503,{error:"FISCAL_WORKER_UNAVAILABLE"});}
 finally{if(bindingIdForLease&&leaseToken)await admin.rpc("fiscal_capture_release",{p_binding:bindingIdForLease,p_token:leaseToken});}
});
