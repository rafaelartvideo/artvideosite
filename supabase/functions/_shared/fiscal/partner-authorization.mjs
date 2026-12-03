export const partnerManagementScopes=Object.freeze(["read","documents.read","catalog.read","catalog.write","profile.read","profile.write","draft.write"]);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=code=>{throw Error(code)};
export function partnerRegistrationPayload(confirmed){
 if(confirmed!==true)fail("CONFIRMATION_REQUIRED");
 return {label:"Union World",scopes:[...partnerManagementScopes],valid_days:30,confirmed:true};
}
export function partnerRegistrationResult(raw){
 if(!uuid.test(raw?.id??"")||typeof raw.application_token!=="string"||!raw.application_token||raw.application_token.length>8192||/\s/.test(raw.application_token))fail("FISCAL_PARTNER_REGISTRATION_UNCERTAIN");
 return {grantId:raw.id,token:raw.application_token};
}
export function projectPartnerGrants(raw){
 const arrays=Array.isArray(raw)?[raw]:[raw?.grants,raw?.applications,raw?.entries,raw?.items,raw?.rows,raw?.data].filter(Array.isArray);
 if(arrays.length!==1||arrays[0].length>100||arrays[0].some(e=>!uuid.test(e?.id??"")))fail("FISCAL_PARTNER_RESPONSE_UNRECOGNIZED");
 const entries=arrays[0];
 return entries.map(e=>({id:e.id,label:typeof e.label==="string"?e.label.slice(0,120):null,scopes:Array.isArray(e.scopes)?e.scopes.filter(s=>[...partnerManagementScopes,"issue","events.write"].includes(s)):[],active:typeof e.active==="boolean"?e.active:null,expiresAt:typeof e.expires_at==="string"&&Number.isFinite(Date.parse(e.expires_at))?e.expires_at:null,revokedAt:typeof e.revoked_at==="string"&&Number.isFinite(Date.parse(e.revoked_at))?e.revoked_at:null}));
}

/** Bounded, sequential, read-only probes. Do not return provider payloads. */
export async function diagnosePartnerRoutes(provider,company,environment){
 if(!Number.isSafeInteger(company)||company<1||![1,2].includes(environment))fail("INVALID_CONFIGURATION");
 const probes=[["bootstrap",{}],["partner_grants",{}],["partner_capabilities",{}],["partner_profile_list",{}],["partner_classifications",{kind:"NCM",query:"8528",offset:0}]];
 const results=[];
 for(const [operation,payload] of probes){
  const started=Date.now();
  try{
   await provider.emission({operation,company,environment,payload});
   results.push({operation,ok:true,status:null,code:null,phase:null,elapsedMs:Date.now()-started});
  }catch(e){
   const remote=e instanceof Error&&e.name==="FiscalProviderError";
   const status=remote&&Number.isInteger(e.status)&&e.status>=100&&e.status<=599?e.status:null;
   const code=remote&&typeof e.providerCode==="string"&&/^[A-Za-z0-9_-]{1,40}$/.test(e.providerCode)?e.providerCode:null;
   const phase=remote&&["http","response_json","response_shape","provider_error","transport"].includes(e.phase)?e.phase:null;
   results.push({operation,ok:false,status,code,phase,elapsedMs:Date.now()-started});
   if(status===429||status===401){for(const [remaining] of probes.slice(results.length))results.push({operation:remaining,ok:false,status:null,code:"not_tested",phase:null,elapsedMs:0});break;}
  }
 }
 return {environment,results};
}

// Unknown status or an absent grant never permits a replacement.
export function partnerTerminalReason(grant,now=Date.now()){
 if(!grant)return null;
 if(grant.revokedAt)return "revoked";
 if(grant.expiresAt&&Number.isFinite(Date.parse(grant.expiresAt))&&Date.parse(grant.expiresAt)<=now)return "expired";
 if(grant.active===false)return "inactive";
 return null;
}
