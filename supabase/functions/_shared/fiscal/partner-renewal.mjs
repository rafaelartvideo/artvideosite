// Renovação das chaves parceiras. Usado pelo botão da tela (fiscal-admin) e pela rotina diária
// (fiscal-capture-worker). Ordem obrigatória: registrar, validar a nova, ativar e só então revogar
// a anterior. Nunca devolve nem registra token.
import {partnerManagementScopes,partnerRegistrationPayload,partnerRegistrationResult,projectPartnerGrants,partnerTerminalReason} from "./partner-authorization.mjs";
import {partnerCapability} from "./partner-management.mjs";
import {summarizeEmissionBootstrap} from "./emission-diagnostics.mjs";

export const RENEW_BEFORE_DAYS=15;
const DAY=86400000,HOUR=3600000;
export function nextRenewalAt(expiresAt){
 const t=Date.parse(expiresAt??"");
 return Number.isFinite(t)?new Date(t-RENEW_BEFORE_DAYS*DAY).toISOString():null;
}
/** 1h, 2h, 4h, 8h, 16h e depois uma vez por dia. */
export const backoffMs=attempts=>Math.min(2**Math.max(0,attempts-1),24)*HOUR;
const providerFailure=e=>e instanceof Error&&e.name==="FiscalProviderError";
export function partnerErrorCode(e,fallback="FISCAL_PARTNER_RENEWAL_FAILED"){
 if(providerFailure(e)){
  if(e.status===401||e.status===403)return "FISCAL_SESSION_RECONNECT_REQUIRED";
  if(e.status===402)return "FISCAL_PROVIDER_BILLING_REQUIRED";
  return fallback;
 }
 return e instanceof Error&&/^FISCAL_PARTNER_[A-Z_]{1,60}$/.test(e.message)?e.message:fallback;
}
// Falha passageira não descarta a candidata: ela é validada de novo na próxima tentativa.
const transient=e=>providerFailure(e)&&(!e.status||e.status===408||e.status===429||e.status>=500);

export async function validatePartnerToken(provider,company,environment){
 const capabilities=await provider.emission({operation:"partner_capabilities",company,environment});
 if(!["partner_profile_list","partner_classifications"].every(op=>partnerCapability(capabilities,op)))throw Error("FISCAL_PARTNER_VALIDATION_FAILED");
 const profiles=await provider.emission({operation:"partner_profile_list",company,environment});
 if(!Array.isArray(profiles?.profiles))throw Error("FISCAL_PARTNER_VALIDATION_FAILED");
}
function checkCandidate(grant,environment,now){
 if(!grant||grant.label!=="Union World"||grant.environment!=null&&grant.environment!==environment||partnerTerminalReason(grant,now))throw Error("FISCAL_PARTNER_VALIDATION_FAILED");
 // Exatamente os sete escopos: nenhum a mais (emissão/eventos) e nenhum a menos.
 if(grant.scopes.length!==partnerManagementScopes.length||!partnerManagementScopes.every(s=>grant.scopes.includes(s)))throw Error("FISCAL_PARTNER_SCOPES_MISMATCH");
 if(!grant.expiresAt)throw Error("FISCAL_PARTNER_EXPIRY_UNKNOWN");
}

export function partnerManager(provider,company,environment){
 return {
  grants:async()=>projectPartnerGrants(await provider.emission({operation:"partner_grants",company,environment}),environment),
  register:()=>provider.emission({operation:"partner_register",company,environment,payload:partnerRegistrationPayload(true),confirm:true}),
  revoke:id=>provider.emission({operation:"partner_revoke",company,environment,payload:{id},confirm:true})
 };
}

export function partnerStore(admin,{bindingId,environment,revision}){
 const rpc=async(name,args)=>{const r=await admin.rpc(name,args);if(r.error)throw Error("FISCAL_PARTNER_STORAGE_UNAVAILABLE");return r.data;};
 const all=async()=>{const rows=await rpc("fiscal_partner_state",{p_binding:bindingId});return Array.isArray(rows)?rows:[];};
 return {
  state:async()=>(await all()).filter(r=>r.environment===environment),
  // Chaves dos dois ambientes: nenhuma delas é "desconhecida".
  known:async()=>new Set((await all()).map(r=>r.grant_id).filter(Boolean)),
  reserve:(actor,expected)=>rpc("fiscal_partner_reserve",{p_binding:bindingId,p_environment:environment,p_revision:revision,p_actor:actor,p_expected:expected}),
  candidate:slot=>rpc("fiscal_partner_candidate",{p_slot:slot}),
  complete:(slot,grantId,token)=>rpc("fiscal_partner_complete",{p_slot:slot,p_grant:grantId,p_token:token}),
  activate:(slot,actor,expiresAt,replaces)=>rpc("fiscal_partner_activate",{p_slot:slot,p_actor:actor,p_expires:expiresAt,p_replaces:replaces}),
  abandon:(slot,actor,revoked,orphan=null)=>rpc("fiscal_partner_abandon",{p_slot:slot,p_actor:actor,p_revoked:revoked,p_orphan:orphan}),
  retire:(grantId,actor,reason)=>rpc("fiscal_partner_retire",{p_binding:bindingId,p_environment:environment,p_revision:revision,p_grant:grantId,p_actor:actor,p_reason:reason}),
  note:(slot,{expiresAt=null,error=null,nextAttemptAt=null,attempts=null,release=false})=>rpc("fiscal_partner_note",{p_slot:slot,p_expires:expiresAt,p_error:error,p_next:nextAttemptAt,p_attempts:attempts,p_release:release}),
  remoteRevoked:grantId=>rpc("fiscal_partner_remote_revoked",{p_grant:grantId})
 };
}

/** Revoga e confirma lendo a lista. Sem confirmação, devolve false. */
async function revokeConfirmed(manager,id,now){
 let accepted=true;
 try{await manager.revoke(id);}catch{accepted=false;}
 try{
  const found=(await manager.grants()).find(g=>g.id===id);
  return found?!!partnerTerminalReason(found,now):accepted;
 }catch{return false;}
}

/**
 * mode "auto": mantém o que já foi autorizado; nunca cria a primeira autorização nem recria o que
 * foi revogado no provedor. mode "manual": pedido confirmado por um operador da plataforma.
 */
export async function runPartnerRenewal({store,manager,partnerFor,company,environment,actorId=null,mode="auto",replaceUnmanaged=false,now=Date.now()}){
 const rows=await store.state();
 let active=rows.find(r=>!r.retired_at&&r.activated_at)??null;
 const pending=rows.find(r=>!r.retired_at&&!r.activated_at)??null;
 const resumable=pending?.grant_id?pending:null;
 const stale=rows.filter(r=>r.retired_at&&!r.remote_revoked_at&&r.grant_id);
 if(mode==="auto"&&!active&&!resumable&&!stale.length)return {status:"not_authorized"};
 const actor=actorId??active?.actor_id??resumable?.actor_id??stale[0]?.actor_id;

 // Registra a falha no registro vigente (e na candidata) com a próxima tentativa.
 const failed=async(code,{slot=null}={})=>{
  const attempts=(active?.attempts??pending?.attempts??0)+1;
  const nextAttemptAt=new Date(now+backoffMs(attempts)).toISOString();
  if(active)await store.note(active.id,{error:code,nextAttemptAt,attempts});
  const waiting=slot??(active?null:pending?.id);
  if(waiting)await store.note(waiting,{error:code,nextAttemptAt,attempts,release:!!slot});
  return {status:"failed",code,nextAttemptAt};
 };

 let grants;
 try{grants=await manager.grants();}
 catch(e){return failed(partnerErrorCode(e,"FISCAL_PARTNER_GRANTS_UNAVAILABLE"));}

 const known=await store.known();
 // Chaves já substituídas cuja revogação não foi confirmada.
 for(const row of stale){
  const found=grants.find(g=>g.id===row.grant_id);
  // A ausência só conta como revogada se a lista trouxer outra chave conhecida (lista confiável).
  if(found&&partnerTerminalReason(found,now)||await revokeConfirmed(manager,row.grant_id,now)||!found&&grants.some(g=>g.id!==row.grant_id&&known.has(g.id)))await store.remoteRevoked(row.grant_id);
  else await store.note(row.id,{error:"FISCAL_PARTNER_REVOCATION_PENDING",nextAttemptAt:new Date(now+6*HOUR).toISOString()});
 }

 let replaced=null;
 if(active){
  const current=grants.find(g=>g.id===active.grant_id);
  const reason=current?partnerTerminalReason(current,now):null;
  if(reason==="revoked"||reason==="inactive"){
   // Encerrada no provedor por alguém: não recriar sozinho.
   if(!await store.retire(active.grant_id,actor,reason))return failed("FISCAL_PARTNER_ACTOR_UNAVAILABLE");
   active=null;
   if(mode==="auto")return {status:"revoked_externally"};
  }else{
   if(mode==="auto"&&!current)return failed("FISCAL_PARTNER_GRANT_NOT_FOUND");
   if(mode==="auto"&&!current.expiresAt)return failed("FISCAL_PARTNER_EXPIRY_UNKNOWN");
   const due=mode==="manual"||!!resumable||Date.parse(current.expiresAt)-now<=RENEW_BEFORE_DAYS*DAY;
   if(!due){
    await store.note(active.id,{expiresAt:current.expiresAt,attempts:0});
    return {status:"ok",expiresAt:current.expiresAt,nextRenewalAt:nextRenewalAt(current.expiresAt)};
   }
   replaced=current??null;
  }
 }else if(mode==="auto"&&!resumable)return {status:"not_authorized"};

 // Chaves "Union World" ativas cujo token o CRM não guarda (criação interrompida). Só são tocadas
 // quando o provedor diz explicitamente que são deste ambiente.
 const ours=g=>g.label==="Union World"&&g.environment===environment&&!known.has(g.id)&&!partnerTerminalReason(g,now);
 const unmanaged=grants.filter(ours);
 if(mode==="manual"&&!active&&!resumable&&unmanaged.length&&!replaceUnmanaged)return {status:"unmanaged_grant",code:"FISCAL_PARTNER_ACTIVE_GRANT"};

 let slot,candidate;
 try{
  slot=await store.reserve(actor,active?.id??null);
  if(!slot)return {status:"busy",code:"FISCAL_PARTNER_RENEWAL_IN_PROGRESS"};
  candidate=await store.candidate(slot);
 }catch(e){return failed(partnerErrorCode(e,"FISCAL_PARTNER_STORAGE_UNAVAILABLE_OR_PENDING"));}
 if(!candidate&&resumable?.id===slot){
  // Candidata sem o segredo no cofre: aposentar (a chave fica na fila de revogação) e recomeçar depois.
  await store.abandon(slot,actor,false);
  return failed("FISCAL_PARTNER_REGISTRATION_UNCERTAIN");
 }
 if(!candidate){
  const before=new Set(grants.map(g=>g.id));
  let registered;
  try{registered=partnerRegistrationResult(await manager.register());}
  catch(e){
   // A resposta pode ter se perdido depois de o provedor criar a chave: revogar a que surgiu agora.
   let orphan=null;
   try{for(const g of (await manager.grants()).filter(g=>!before.has(g.id)&&ours(g)).slice(0,3))if(!await revokeConfirmed(manager,g.id,now))orphan=g.id;}catch{/* Sem a lista, a chave aparece no diagnóstico como sem registro. */}
   await store.abandon(slot,actor,!orphan,orphan);
   return failed(partnerErrorCode(e,"FISCAL_PARTNER_REGISTRATION_UNCERTAIN"));
  }
  let stored=false;
  try{stored=await store.complete(slot,registered.grantId,registered.token)===true;}catch{/* Sem guardar o token, a chave é inútil. */}
  if(!stored){
   const revoked=await revokeConfirmed(manager,registered.grantId,now);
   await store.abandon(slot,actor,revoked,revoked?null:registered.grantId);
   return failed("FISCAL_PARTNER_REGISTRATION_UNCERTAIN");
  }
  candidate=registered;
 }

 let fresh;
 try{
  fresh=(await manager.grants()).find(g=>g.id===candidate.grantId);
  checkCandidate(fresh,environment,now);
  await validatePartnerToken(partnerFor(candidate.token),company,environment);
 }catch(e){
  const code=providerFailure(e)?"FISCAL_PARTNER_VALIDATION_FAILED":partnerErrorCode(e,"FISCAL_PARTNER_VALIDATION_FAILED");
  if(transient(e))return failed(code,{slot});
  // Primeiro encerrar no banco: se outra execução já ativou esta candidata, ela não é revogada.
  if(await store.abandon(slot,actor,false)===true&&await revokeConfirmed(manager,candidate.grantId,now))await store.remoteRevoked(candidate.grantId);
  return failed(code);
 }
 if(await store.activate(slot,actor,fresh.expiresAt,active?.id??null)!==true)return failed("FISCAL_PARTNER_ACTIVATION_FAILED",{slot});

 // A nova já está em uso; agora as anteriores podem ser revogadas.
 let revocationPending=false;
 const previous=new Set([...(replaced&&!partnerTerminalReason(replaced,now)?[replaced.id]:[]),...(replaceUnmanaged?unmanaged.map(g=>g.id):[])]);
 previous.delete(candidate.grantId);
 for(const id of previous){
  if(await revokeConfirmed(manager,id,now))await store.remoteRevoked(id);else revocationPending=true;
 }
 if(replaced&&partnerTerminalReason(replaced,now))await store.remoteRevoked(replaced.id);
 return {status:rows.some(r=>r.activated_at)?"renewed":"registered",expiresAt:fresh.expiresAt,nextRenewalAt:nextRenewalAt(fresh.expiresAt),revocationPending};
}

/** Situação para a tela, sem chamar o provedor. */
export function partnerOverview(rows){
 return [1,2].map(environment=>{
  const own=(rows??[]).filter(r=>r.environment===environment);
  const active=own.find(r=>!r.retired_at&&r.activated_at);
  const last=[...own].reverse().find(r=>r.retired_at&&r.activated_at);
  return {environment,authorized:!!active,renewedAt:active?.activated_at??null,expiresAt:active?.expires_at??null,
   nextRenewalAt:nextRenewalAt(active?.expires_at),checkedAt:active?.checked_at??null,nextAttemptAt:active?.next_attempt_at??null,
   error:active?.last_error??own.find(r=>!r.retired_at&&!r.activated_at)?.last_error??null,
   endedReason:!active&&["revoked","inactive","expired"].includes(last?.retirement_reason)?last.retirement_reason:null,
   pendingRevocations:own.filter(r=>r.retired_at&&!r.remote_revoked_at&&r.grant_id).length};
 });
}

/**
 * Rotina diária de uma empresa: isolada pelo vínculo (CNPJ) e por ambiente. Confere empresa,
 * módulo, conta principal, CNPJ visível no provedor e emitente antes de usar qualquer credencial.
 */
export async function renewBindingPartners({admin,bindingId,resolveToken,createProvider,now=Date.now()}){
 const binding=await admin.from("fiscal_organization_bindings").select("id,organization_id,account_id,cnpj").eq("id",bindingId).eq("is_enabled",true).maybeSingle();
 if(binding.error||!binding.data)return {skipped:"FISCAL_BINDING_REQUIRED"};
 const b=binding.data;
 const [org,module,account,issuer,state]=await Promise.all([
  admin.from("organizations").select("document").eq("id",b.organization_id).eq("status","active").maybeSingle(),
  admin.from("organization_modules").select("module_key").eq("organization_id",b.organization_id).eq("module_key","fiscal").eq("is_enabled",true).maybeSingle(),
  admin.from("fiscal_provider_accounts").select("id,is_active,inventory_verified_at,session_revision,credential_ref").eq("id",b.account_id).eq("provider","fiscontrole").maybeSingle(),
  admin.from("fiscal_homologation_issuers").select("cnpj,external_company_id,session_revision").eq("binding_id",b.id).eq("organization_id",b.organization_id).maybeSingle(),
  admin.rpc("fiscal_partner_state",{p_binding:b.id})
 ]);
 if([org,module,account,issuer,state].some(r=>r.error))return {skipped:"FISCAL_PERSISTENCE_UNAVAILABLE"};
 const company=Number(issuer.data?.external_company_id);
 const rows=Array.isArray(state.data)?state.data:[];
 const open=rows.filter(r=>!r.retired_at||!r.remote_revoked_at&&r.grant_id);
 const report=async code=>{
  for(const row of open){
   const attempts=(row.attempts??0)+1;
   await admin.rpc("fiscal_partner_note",{p_slot:row.id,p_expires:null,p_error:code,p_next:new Date(now+backoffMs(attempts)).toISOString(),p_attempts:attempts,p_release:false});
  }
  return {skipped:code};
 };
 const a=account.data;
 if(!module.data||String(org.data?.document??"").replace(/\D/g,"")!==b.cnpj)return report("FISCAL_SCOPE_UNAVAILABLE");
 if(!a?.is_active||!a.inventory_verified_at)return report("FISCAL_SESSION_RECONNECT_REQUIRED");
 if(issuer.data?.cnpj!==b.cnpj||!Number.isSafeInteger(company)||company<1)return report("FISCAL_PARTNER_EMITTER_REQUIRED");
 let session,manager;
 try{
  session=await resolveToken({accountId:a.id,credentialRef:a.credential_ref});
  const companies=await createProvider({token:session,timeoutMs:15000}).listCompanies();
  if((companies?.empresas??[]).filter(c=>String(c.cnpj??"").replace(/\D/g,"")===b.cnpj).length!==1)return report("FISCAL_PARTNER_CNPJ_UNAVAILABLE");
  // Sessão principal renovada depois da verificação do emitente: conferir de novo o ID antes de
  // criar ou revogar chave, para não agir sobre outra empresa.
  if(issuer.data.session_revision!==a.session_revision){
   const bootstrap=await createProvider({token:session,timeoutMs:15000}).emission({operation:"bootstrap",company,environment:2});
   if(summarizeEmissionBootstrap(bootstrap,b.cnpj,company).identity!=="confirmed")return report("FISCAL_PARTNER_EMITTER_REQUIRED");
  }
  manager=createProvider({token:session,timeoutMs:15000,allowPartnerAuthorization:true});
 }catch(e){return report(!providerFailure(e)&&!session?"FISCAL_SESSION_RECONNECT_REQUIRED":partnerErrorCode(e,"FISCAL_PARTNER_GRANTS_UNAVAILABLE"));}
 const results={};
 for(const environment of [2,1]){
  if(!rows.some(r=>r.environment===environment))continue;
  try{
   results[environment]=await runPartnerRenewal({
    store:partnerStore(admin,{bindingId:b.id,environment,revision:a.session_revision}),
    manager:partnerManager(manager,company,environment),
    partnerFor:token=>createProvider({token,timeoutMs:15000}),
    company,environment,mode:"auto",now});
  }catch(e){results[environment]={status:"failed",code:partnerErrorCode(e)};}
 }
 return {environments:results};
}
