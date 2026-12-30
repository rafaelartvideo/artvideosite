import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runPartnerRenewal,partnerOverview,renewBindingPartners,backoffMs,nextRenewalAt} from "./partner-renewal.mjs";
import {partnerManagementScopes} from "./partner-authorization.mjs";

const NOW=Date.parse("2026-12-29T12:00:00Z"),DAY=86400000;
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const inDays=d=>new Date(NOW+d*DAY).toISOString();
const providerError=status=>Object.assign(new Error("remote"),{name:"FiscalProviderError",status});
const grant=(n,extra={})=>({environment:2,id:id(n),label:"Union World",scopes:[...partnerManagementScopes],active:true,expiresAt:inDays(90),revokedAt:null,...extra});

// Mesmas regras de unicidade do banco: um vigente e uma candidata.
function fakeStore(initial=[]){
 const rows=initial.map(r=>({...r}));const tokens=new Map();let seq=100;const log=[];
 const active=()=>rows.find(r=>!r.retired_at&&r.activated_at),pending=()=>rows.find(r=>!r.retired_at&&!r.activated_at);
 const by=slot=>rows.find(r=>r.id===slot);
 return {rows,tokens,log,
  state:async()=>rows.map(r=>({...r})),
  known:async()=>new Set(rows.map(r=>r.grant_id).filter(Boolean)),
  reserve:async(_actor,expected)=>{log.push("reserve");if((active()?.id??null)!==expected)return null;const p=pending();if(p){if(p.lease)return null;if(p.grant_id){p.lease=true;return p.id;}p.retired_at=inDays(0);}const slot="slot"+(seq++);rows.push({id:slot,actor_id:_actor,lease:true});return slot;},
  candidate:async slot=>{const r=by(slot);return r.grant_id?{grantId:r.grant_id,token:tokens.get(slot)}:null;},
  complete:async(slot,grantId,token)=>{by(slot).grant_id=grantId;tokens.set(slot,token);return true;},
  activate:async(slot,_actor,expiresAt,replaces)=>{log.push("activate");const old=active();if((old?.id??null)!==replaces)return false;if(old){old.retired_at=inDays(0);old.retirement_reason="replaced";}Object.assign(by(slot),{activated_at:inDays(0),expires_at:expiresAt,lease:false});return true;},
  abandon:async(slot,_actor,revoked,orphan=null)=>{log.push("abandon");const r=by(slot);if(r.retired_at||r.activated_at)return false;Object.assign(r,{retired_at:inDays(0),retirement_reason:"abandoned",remote_revoked_at:revoked||!r.grant_id&&!orphan?inDays(0):null,grant_id:r.grant_id??orphan??undefined});return true;},
  retire:async(grantId,_actor,reason)=>{const r=rows.find(x=>x.grant_id===grantId&&!x.retired_at);const waiting=pending();if(waiting&&reason!=="expired")Object.assign(waiting,{retired_at:inDays(0),retirement_reason:"abandoned"});Object.assign(r,{retired_at:inDays(0),retirement_reason:reason,remote_revoked_at:inDays(0)});return true;},
  note:async(slot,n)=>{const r=by(slot);Object.assign(r,{last_error:n.error??null,next_attempt_at:n.nextAttemptAt??null,attempts:n.attempts??r.attempts,expires_at:n.expiresAt??r.expires_at});if(n.release)r.lease=false;},
  remoteRevoked:async grantId=>{const r=rows.find(x=>x.grant_id===grantId&&x.retired_at);if(r)r.remote_revoked_at=inDays(0);}
 };
}
function fakeProvider({grants=[],next=2,register,validate}={}){
 const list=grants.map(g=>({...g}));const log=[];
 const manager={
  grants:async()=>list.map(g=>({...g})),
  register:async()=>{log.push("register");if(register)return register(list);list.push(grant(next));return {id:id(next),application_token:"token-"+next};},
  revoke:async grantId=>{log.push("revoke:"+grantId.slice(-2));const g=list.find(x=>x.id===grantId);if(g)g.revokedAt=inDays(0);}
 };
 const partnerFor=token=>({emission:async({operation,environment})=>{log.push("validate:"+operation+":"+environment+":"+token);if(validate)validate(operation);return operation==="partner_capabilities"?{operations:{partner_profile_list:true,partner_classifications:{available:true}}}:{profiles:[]};}});
 return {manager,partnerFor,list,log};
}
const activeRow=(days,extra={})=>({id:"old",grant_id:id(1),actor_id:"actor",activated_at:inDays(days-90),expires_at:inDays(days),attempts:0,...extra});
const run=(store,provider,extra={})=>runPartnerRenewal({store,manager:provider.manager,partnerFor:provider.partnerFor,company:2541,environment:2,now:NOW,...extra});

test("com mais de 15 dias apenas verifica e guarda o vencimento",async()=>{
 const store=fakeStore([activeRow(40)]),p=fakeProvider({grants:[grant(1,{expiresAt:inDays(40)})]});
 assert.equal((await run(store,p)).status,"ok");
 assert.deepEqual(p.log,[]);assert.deepEqual(store.log,[]);
});
test("a 15 dias renova: registra, valida, ativa e só então revoga a anterior",async()=>{
 const store=fakeStore([activeRow(15)]),p=fakeProvider({grants:[grant(1,{expiresAt:inDays(15)})]});
 const result=await run(store,p);
 assert.equal(result.status,"renewed");assert.equal(result.revocationPending,false);
 assert.deepEqual(p.log,["register","validate:partner_capabilities:2:token-2","validate:partner_profile_list:2:token-2","revoke:01"]);
 assert.equal(store.rows.filter(r=>!r.retired_at).length,1);
 assert.equal(store.rows[0].retirement_reason,"replaced");assert.ok(store.rows[0].remote_revoked_at);
 assert.ok(!JSON.stringify(result).includes("token-2"));
});
test("chave vencida por falha anterior é renovada sem tentar revogar a vencida",async()=>{
 const store=fakeStore([activeRow(-1)]),p=fakeProvider({grants:[grant(1,{expiresAt:inDays(-1),active:false})]});
 assert.equal((await run(store,p)).status,"renewed");
 assert.ok(!p.log.some(x=>x.startsWith("revoke:01")));assert.ok(store.rows[0].remote_revoked_at);
});
test("validação recusada revoga só a nova e mantém a anterior",async()=>{
 const store=fakeStore([activeRow(10)]),p=fakeProvider({grants:[grant(1,{expiresAt:inDays(10)})],validate:()=>{throw providerError(403);}});
 const result=await run(store,p);
 assert.equal(result.status,"failed");assert.equal(result.code,"FISCAL_PARTNER_VALIDATION_FAILED");
 assert.deepEqual(p.log.filter(x=>x.startsWith("revoke")),["revoke:02"]);
 assert.equal(store.rows.find(r=>!r.retired_at).id,"old");
 assert.equal(Date.parse(result.nextAttemptAt)-NOW,backoffMs(1));
});
test("chave com escopo de emissão é recusada e revogada",async()=>{
 const store=fakeStore([activeRow(10)]);
 const p=fakeProvider({grants:[grant(1,{expiresAt:inDays(10)})],register:list=>{list.push(grant(2,{scopes:[...partnerManagementScopes,"issue"]}));return {id:id(2),application_token:"token-2"};}});
 assert.equal((await run(store,p)).code,"FISCAL_PARTNER_SCOPES_MISMATCH");
 assert.ok(p.log.includes("revoke:02"));assert.ok(!store.log.includes("activate"));
});
test("falha passageira guarda a candidata e a retoma sem criar outra",async()=>{
 const store=fakeStore([activeRow(10)]);let down=true;
 const p=fakeProvider({grants:[grant(1,{expiresAt:inDays(10)})],validate:()=>{if(down)throw providerError(503);}});
 assert.equal((await run(store,p)).status,"failed");
 assert.ok(!p.log.some(x=>x.startsWith("revoke")));assert.equal(store.rows.filter(r=>!r.retired_at).length,2);
 down=false;
 assert.equal((await run(store,p)).status,"renewed");
 assert.equal(p.log.filter(x=>x==="register").length,1);
});
test("resposta perdida no registro revoga a chave criada e libera nova tentativa",async()=>{
 const store=fakeStore([activeRow(10)]);let lost=true;
 const p=fakeProvider({grants:[grant(1,{expiresAt:inDays(10)})],register:list=>{if(lost){list.push(grant(7));throw providerError(0);}list.push(grant(8));return {id:id(8),application_token:"token-8"};}});
 assert.equal((await run(store,p)).status,"failed");
 assert.deepEqual(p.log.filter(x=>x.startsWith("revoke")),["revoke:07"]);
 assert.equal(store.rows.filter(r=>!r.retired_at).length,1);
 lost=false;
 assert.equal((await run(store,p)).status,"renewed");
});
test("registro pendente sem credencial não bloqueia a próxima tentativa",async()=>{
 const store=fakeStore([{id:"orphan",actor_id:"actor"}]),p=fakeProvider();
 assert.equal((await run(store,p,{mode:"manual",actorId:"actor"})).status,"registered");
 assert.ok(store.rows[0].retired_at);
});
test("execução simultânea não cria segunda chave",async()=>{
 const store=fakeStore([activeRow(10),{id:"busy",actor_id:"actor",lease:true}]),p=fakeProvider({grants:[grant(1,{expiresAt:inDays(10)})]});
 assert.equal((await run(store,p)).status,"busy");assert.ok(!p.log.includes("register"));
});
test("rotina automática não cria a primeira autorização nem recria a revogada",async()=>{
 const empty=fakeStore(),p=fakeProvider();
 assert.equal((await run(empty,p)).status,"not_authorized");
 const store=fakeStore([activeRow(10)]),revoked=fakeProvider({grants:[grant(1,{revokedAt:inDays(-1)})]});
 assert.equal((await run(store,revoked)).status,"revoked_externally");
 assert.equal((await run(store,revoked)).status,"not_authorized");
 assert.ok(![...p.log,...revoked.log].includes("register"));
});
test("sessão principal expirada pede reconexão e não mexe nas chaves",async()=>{
 const store=fakeStore([activeRow(5)]),p=fakeProvider();p.manager.grants=async()=>{throw providerError(401);};
 assert.equal((await run(store,p)).code,"FISCAL_SESSION_RECONNECT_REQUIRED");
 assert.equal(store.rows[0].last_error,"FISCAL_SESSION_RECONNECT_REQUIRED");assert.ok(!store.rows[0].retired_at);
});
test("chave ativa sem registro no CRM exige confirmação para ser substituída",async()=>{
 const store=fakeStore(),p=fakeProvider({grants:[grant(5)]});
 assert.equal((await run(store,p,{mode:"manual",actorId:"actor"})).status,"unmanaged_grant");
 assert.equal((await run(store,p,{mode:"manual",actorId:"actor",replaceUnmanaged:true})).status,"registered");
 assert.ok(p.log.indexOf("revoke:05")>p.log.findIndex(x=>x.startsWith("validate")));
});
test("renovação manual troca a chave mesmo longe do vencimento",async()=>{
 const store=fakeStore([activeRow(80)]),p=fakeProvider({grants:[grant(1,{expiresAt:inDays(80)})]});
 assert.equal((await run(store,p,{mode:"manual",actorId:"actor"})).status,"renewed");
});
test("revogação não confirmada fica pendente e é repetida",async()=>{
 const store=fakeStore([activeRow(10)]),p=fakeProvider({grants:[grant(1,{expiresAt:inDays(10)})]});
 const revoke=p.manager.revoke;p.manager.revoke=async()=>{throw providerError(503);};
 assert.equal((await run(store,p)).revocationPending,true);assert.ok(!store.rows[0].remote_revoked_at);
 p.manager.revoke=revoke;
 await run(store,p);assert.ok(store.rows[0].remote_revoked_at);
});
test("revogação explícita encerra a candidata pendente e a rotina não a ativa",async()=>{
 const store=fakeStore([activeRow(10),{id:"cand",actor_id:"actor",grant_id:id(2)}]);
 const p=fakeProvider({grants:[grant(1,{revokedAt:inDays(-1)}),grant(2)]});
 assert.equal((await run(store,p)).status,"revoked_externally");
 assert.equal((await run(store,p)).status,"not_authorized");
 assert.ok(!store.log.includes("activate"));assert.ok(p.log.includes("revoke:02"));assert.ok(!p.log.includes("register"));
});
test("falha ao reservar fica registrada com nova tentativa",async()=>{
 const store=fakeStore([activeRow(10)]),p=fakeProvider({grants:[grant(1,{expiresAt:inDays(10)})]});
 store.reserve=async()=>{throw Error("FISCAL_PARTNER_STORAGE_UNAVAILABLE");};
 assert.equal((await run(store,p)).status,"failed");
 assert.equal(store.rows[0].last_error,"FISCAL_PARTNER_STORAGE_UNAVAILABLE");assert.ok(store.rows[0].next_attempt_at);
});
test("candidata já ativada por outra execução não é revogada",async()=>{
 const store=fakeStore([activeRow(10)]),p=fakeProvider({grants:[grant(1,{expiresAt:inDays(10)})],validate:()=>{const c=store.rows.find(r=>r.grant_id===id(2));c.activated_at=inDays(0);throw providerError(403);}});
 await run(store,p);
 assert.ok(!p.log.includes("revoke:02"));
});
test("chave de outro ambiente ou sem ambiente informado nunca é revogada",async()=>{
 for(const environment of [1,null]){
  const store=fakeStore(),p=fakeProvider({grants:[grant(5,{environment})]});
  await run(store,p,{mode:"manual",actorId:"actor",replaceUnmanaged:true});
  assert.ok(!p.log.includes("revoke:05"));
 }
});
test("chave criada cujo token não foi guardado continua na fila de revogação",async()=>{
 const store=fakeStore([activeRow(10)]),p=fakeProvider({grants:[grant(1,{expiresAt:inDays(10)})]});
 store.complete=async()=>false;p.manager.revoke=async()=>{throw providerError(503);};
 assert.equal((await run(store,p)).status,"failed");
 const orphan=store.rows.find(r=>r.grant_id===id(2));
 assert.ok(orphan.retired_at);assert.ok(!orphan.remote_revoked_at);
});
test("visão da tela separa ambientes e calcula a próxima renovação",()=>{
 const [production,homologation]=partnerOverview([{environment:2,activated_at:inDays(-10),expires_at:inDays(80),created_at:inDays(-10),grant_id:id(1)}]);
 assert.equal(production.authorized,false);assert.equal(homologation.authorized,true);
 assert.equal(homologation.nextRenewalAt,nextRenewalAt(inDays(80)));assert.equal(Date.parse(homologation.nextRenewalAt),NOW+65*DAY);
 assert.ok(!JSON.stringify(homologation).includes(id(1)));
});
test("rotina da empresa não usa credencial quando o CNPJ diverge ou a conta está desconectada",async()=>{
 const rpcs=[];
 const admin=values=>({rpc:async(name,args)=>{rpcs.push([name,args.p_error]);return {data:name==="fiscal_partner_state"?[{id:"old",environment:2,grant_id:id(1),activated_at:inDays(-1)}]:null};},
  from:table=>{const q={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:values[table]})};return q;}});
 const base={fiscal_organization_bindings:{id:"b",organization_id:"o",account_id:"a",cnpj:"11111111111111"},organizations:{document:"11.111.111/1111-11"},organization_modules:{module_key:"fiscal"},fiscal_provider_accounts:{id:"a",is_active:true,inventory_verified_at:inDays(-1),session_revision:1,credential_ref:"ref"},fiscal_homologation_issuers:{cnpj:"11111111111111",external_company_id:2541}};
 const never={resolveToken:async()=>assert.fail("token"),createProvider:()=>assert.fail("provider"),bindingId:"b",now:NOW};
 assert.equal((await renewBindingPartners({...never,admin:admin({...base,organizations:{document:"22222222222222"}})})).skipped,"FISCAL_SCOPE_UNAVAILABLE");
 assert.equal((await renewBindingPartners({...never,admin:admin({...base,fiscal_provider_accounts:{...base.fiscal_provider_accounts,is_active:false}})})).skipped,"FISCAL_SESSION_RECONNECT_REQUIRED");
 assert.ok(rpcs.some(([name,code])=>name==="fiscal_partner_note"&&code==="FISCAL_SESSION_RECONNECT_REQUIRED"));
});
test("migration mantém credenciais no cofre, restritas ao servidor e isoladas por ambiente",()=>{
 const sql=readFileSync("supabase/migrations/20261231140000_fiscal_partner_auto_renewal.sql","utf8");
 assert.ok(!/create table/i.test(sql));assert.ok(!/drop table|truncate|delete from private/i.test(sql));
 assert.ok(sql.includes("(binding_id, environment)\n  where retired_at is null and activated_at is not null")||sql.includes("(binding_id, environment)\r\n  where retired_at is null and activated_at is not null"));
 assert.ok(sql.includes("grant execute on function %s to service_role"));assert.ok(!/to (authenticated|anon)\b/i.test(sql));
 assert.ok(sql.includes("cron.schedule('fiscal-partner-renewal'"));
});
test("confirmação da autorização não usa o rótulo de exclusão",()=>{
 const panel=readFileSync("src/features/fiscal/presentation/FiscalIntegrationPanel.tsx","utf8");
 assert.ok(panel.includes("<ConfirmDialog {...dialog[confirm.kind]}"));
 for(const label of ["Autorizar","Renovar","Revogar","Substituir"])assert.ok(panel.includes('confirmLabel:"'+label+'"'));
});
