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
 const entries=Array.isArray(raw)?raw:raw?.grants;
 if(!Array.isArray(entries))fail("FISCAL_PARTNER_RESPONSE_UNRECOGNIZED");
 return entries.filter(e=>uuid.test(e?.id??"")).slice(0,100).map(e=>({id:e.id,label:typeof e.label==="string"?e.label.slice(0,120):null,scopes:Array.isArray(e.scopes)?e.scopes.filter(s=>[...partnerManagementScopes,"issue","events.write"].includes(s)):[],active:typeof e.active==="boolean"?e.active:null,expiresAt:typeof e.expires_at==="string"&&Number.isFinite(Date.parse(e.expires_at))?e.expires_at:null,revokedAt:typeof e.revoked_at==="string"&&Number.isFinite(Date.parse(e.revoked_at))?e.revoked_at:null}));
}
