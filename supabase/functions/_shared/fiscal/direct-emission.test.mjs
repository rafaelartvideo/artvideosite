import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {handleDirectEmission,projectDirectDetail,nextDirectState} from "./direct-emission.mjs";
import {activeSaleNfce} from "./direct-sources.mjs";
import {buildCteCommercial,buildCteCorrection,buildCancelEvent,buildNfceCommercial} from "./direct-payloads.mjs";
import {buildCtePreparation,buildNfcePreparation,cteFormDefinition,directForm,nfceFormDefinition} from "./direct-forms.mjs";
import {createFiscontroleProvider} from "./fiscontrole-provider.mjs";
import {tenantPermission} from "./tenant-workspace.mjs";
import {fiscalActionPermission} from "./granular-permissions.mjs";
import {productRaw} from "./preparation-forms.fixtures.mjs";

const ORG="11111111-1111-4111-8111-111111111111",OTHER_ORG="99999999-9999-4999-8999-999999999999";
const REMOTE="22222222-2222-4222-8222-222222222222",ACTOR="33333333-3333-4333-8333-333333333333";
const CNPJ="12345678000199",TODAY="2026-12-30";
// Chave no leiaute oficial: UF, AAMM, CNPJ, modelo, série, número, tipo, código e dígito.
function keyFor(model,number=10,cnpj=CNPJ){
 const head="28"+"2612"+cnpj+model+"001"+String(number).padStart(9,"0")+"1"+"12345678";
 const rem=[...head].reverse().reduce((s,v,i)=>s+Number(v)*(2+i%8),0)%11;
 return head+(rem<2?0:11-rem);
}
const KEY=keyFor("65");
const binding={id:"44444444-4444-4444-8444-444444444444",organization_id:ORG,account_id:"55555555-5555-4555-8555-555555555555",cnpj:CNPJ};
const account={id:binding.account_id,session_revision:3};
const uuid=()=>crypto.randomUUID();

// Banco em memória com o subconjunto usado pelo fluxo, inclusive a unicidade do pedido.
function fakeDb(seed={}){
 const tables={fiscal_homologation_issuers:[{binding_id:binding.id,organization_id:ORG,account_id:binding.account_id,cnpj:CNPJ,external_company_id:2541,session_revision:3}],fiscal_direct_documents:[],...seed};
 let clock=0;
 const from=name=>{
  const table=tables[name]??=[];
  const filters=[];let range=null,mode="select",patch=null,value=null;
  const match=()=>table.filter(r=>filters.every(f=>f(r)));
  const run=()=>{
   if(mode==="insert"){
    if(name==="fiscal_direct_documents"&&table.some(r=>r.binding_id===value.binding_id&&r.environment===value.environment&&r.request_key===value.request_key&&r.state!=="discarded"))return {data:null,error:{code:"23505"}};
    const row={id:uuid(),issue_key:uuid(),created_at:"t"+clock,updated_at:"t"+(clock++),issue_requested_at:null,event_state:null,event_kind:null,official_number:null,access_key:null,protocol:null,remote_id:null,authorized_at:null,source_type:null,source_id:null,...value};
    table.push(row);return {data:{...row},error:null};
   }
   const found=match();
   if(mode==="update"){for(const r of found)Object.assign(r,patch);return {data:found.map(r=>({...r})),error:null};}
   return {data:(range?found.slice(range[0],range[1]+1):found).map(r=>({...r})),error:null};
  };
  const builder={
   select:()=>builder,order:()=>builder,
   eq:(k,v)=>(filters.push(r=>r[k]===v),builder),neq:(k,v)=>(filters.push(r=>r[k]!==v),builder),
   is:(k,v)=>(filters.push(r=>(r[k]??null)===v),builder),in:(k,v)=>(filters.push(r=>v.includes(r[k])),builder),
   limit:n=>(range=[0,n-1],builder),range:(a,b)=>(range=[a,b],builder),
   insert:v=>(mode="insert",value=v,builder),update:v=>(mode="update",patch=v,builder),
   single:async()=>{const r=run();return Array.isArray(r.data)?{data:r.data[0]??null,error:r.error}:r;},
   maybeSingle:async()=>{const r=run();return Array.isArray(r.data)?{data:r.data[0]??null,error:r.error}:r;},
   then:(ok,no)=>Promise.resolve(run()).then(ok,no),
  };
  return builder;
 };
 return {from,tables};
}

// Provedor simulado com os contratos documentados.
function fakeProvider({fail={}}={}){
 const calls=[];
 const state={detail:{id:REMOTE,state:"draft",revision:1,events:[]},versions:{"65":0,"57":0}};
 const fetchImpl=async(url,init)=>{
  const operation=url.split("/").pop(),body=JSON.parse(init.body);
  calls.push({operation,body,key:init.headers["Idempotency-Key"]});
  const reply=(data,status=200)=>({ok:status<300,status,json:async()=>status<300?(operation==="empresa"?data:{ok:true,data}):{ok:false,error:{message:"Campo recusado"}}});
  if(fail[operation]){const f=fail[operation];if(f==="network")throw Error("offline");return reply(null,f);}
  const p=body.payload;
  if(operation==="empresa")return reply({empresas:[{cnpj:CNPJ}]});
  if(operation==="bootstrap")return reply({company:{id:2541,cnpj:CNPJ},launch:{diagnosis:{models:{"65":{available:true,status:"ready",series:[{series:"1"}]}}}},catalog:{profiles:[{id:"p65",version:2,model:"65",label:"Balcão",products:[{product_code:"P1",name:"Produto"}]}]}});
  if(operation==="cte_start")return reply({ready:true,issues:[],profile:{id:"p57",version:1,series:"1",rntrc:"12345678",treatments:[{id:"t-int",label:"Interna 17%",applies_to:"internal",cst:"00",rate:"17"}]},correction_fields:["obs","xObs"]});
  if(operation==="cte_status")return reply({authorizer:"SVRS",online:true,service:{code:107,message:"Servico em Operacao"},token:"nao-pode",chave_acesso:"123",history:[1]});
  if(operation==="nfe_preparation_options")return reply(productRaw({environment:body.environment}));
  if(operation==="partner_profile_options")return reply({version:state.versions["65"],fields:{}});
  if(operation==="partner_profile_save"){state.versions["65"]++;return reply({saved:true});}
  if(operation==="cte_preparation_options")return reply({version:state.versions["57"],fields:{}});
  if(operation==="cte_prepare"){state.versions["57"]++;return reply({saved:true});}
  if(operation==="company_csc")return reply({company:2541,csc:{environment:body.environment,csc_id:p.csc_id}});
  if(operation==="create"){state.detail={...state.detail,id:REMOTE,company_id:2541,environment:body.environment,model:p.model,series:p.series,commercial:p.commercial};return reply({id:REMOTE,revision:1});}
  if(operation==="save"){state.detail={...state.detail,state:"draft",revision:state.detail.revision+1,commercial:p.commercial};return reply({id:REMOTE});}
  if(operation==="validate"){state.detail={...state.detail,state:"validated",profile_id:p.profile_id,profile_version:p.profile_version};return reply({id:REMOTE});}
  if(operation==="issue"){state.detail={...state.detail,state:"queued",number:10};return reply({id:REMOTE});}
  if(operation==="process_pending"){
   const pending=state.detail.events.find(e=>e.state==="queued");
   if(pending){Object.assign(pending,{state:"authorized",protocol:"223456789012345",official_code:"135"});if(pending.kind==="cancel")state.detail={...state.detail,state:"cancelled"};}
   else if(state.detail.state==="queued")state.detail={...state.detail,state:"authorized",number:10,access_key:keyFor(state.detail.model??"65"),protocol:"123456789012345"};
   return reply({processed:true});
  }
  if(operation==="cte_reconcile")return reply({id:REMOTE});
  if(operation==="detail")return reply(state.detail);
  // O CT-e devolve só o que o contrato documenta: sem conteúdo, identidade nem revisão.
  if(operation==="cte_detail"){const d=state.detail;return reply({state:d.state,number:d.number,series:d.series,key:d.access_key,protocol:d.protocol,events:d.events});}
  if(operation==="event"||operation==="cte_event"){state.detail.events.push({kind:p.kind,state:"queued",sequence:state.detail.events.length+1,idempotency_key:init.headers["Idempotency-Key"]});return reply({id:REMOTE});}
  throw Error("sem resposta simulada: "+operation);
 };
 const make=flags=>createFiscontroleProvider({token:"sessao",fetchImpl,allowDirectEmission:flags?.write===true});
 return {calls,state,session:async flags=>make(flags),partner:async flags=>make(flags),count:op=>calls.filter(c=>c.operation===op).length};
}

const address={street:"Rua A",number:"10",district:"Centro",city:"Aracaju",uf:"SE",municipality:"2800308",postal_code:"49000-000"};
const nfce={customer:{name:"Cliente Teste",tax_id:"123.456.789-09",address},items:[{catalog_code:"P1",description:"Produto",quantity:"2",unit_price:"10.00",discount:"1.00"}],payments:[{type:"01",amount:"19.00"}]};
const party={name:"Empresa A",tax_id:"12345678000195",ie_indicator:"9",address};
const cte={type:"0",service:"0",modal:"01",taker_role:"0",origin:{uf:"SE",municipality:"2800308",city:"Aracaju"},destination:{uf:"BA",municipality:"2927408",city:"Salvador"},
 parties:{sender:party,recipient:{...party,name:"Empresa B",email:"Fiscal@Empresa.com",phone:"(79) 99999-0000"}},
 amount:{total:"150.00",receive:"150.00",components:[{name:"Frete peso",value:"120.00"},{name:"Pedagio",value:"30.00"}]},
 treatment:"t-int",cargo:{value:"5000.00",product:"Moveis",measures:[{unit:"01",kind:"PESO BRUTO",quantity:"1250.5"}]},documents:{kind:"nfe",items:[{key:"2".repeat(44)}]}};

const all=()=>true;
function harness({model="65",permitted=all,allowWrites=false,allowProduction=true,db=fakeDb(),provider=fakeProvider(),links=[]}={}){
 // A tela confirma sempre a versão que está mostrando.
 const shown=(action,extra)=>action==="direct_issue"?{expectedUpdatedAt:db.tables.fiscal_direct_documents.find(r=>r.id===extra.documentId)?.updated_at}:{};
 const run=(action,extra={})=>handleDirectEmission({admin:db,acting:db,account,binding,actorId:ACTOR,permitted,allowWrites,allowProduction,session:provider.session,partner:provider.partner,resolveLinks:async()=>links,now:()=>new Date(TODAY+"T12:00:00Z"),body:{action,model,environment:1,organizationId:ORG,...shown(action,extra),...extra}});
 return {run,db,provider};
}
const selection=(model)=>model==="65"?{profileId:"p65",profileVersion:2,commercial:nfce}:{profileId:"p57",profileVersion:1,commercial:cte};
async function created(h,model="65",extra={}){
 const input={...selection(model),draftId:uuid(),...extra};
 const preview=await h.run("direct_preview",input);
 return h.run("direct_create",{...input,confirm:true,requestKey:preview.fingerprint});
}
async function authorized(h,model="65"){
 let doc=await created(h,model);
 doc=await h.run("direct_validate",{documentId:doc.id});
 doc=await h.run("direct_issue",{documentId:doc.id,confirm:true});
 return h.run("direct_process",{documentId:doc.id,confirm:true});
}

test("NFC-e percorre criação, validação, transmissão e autorização com protocolo",async()=>{
 const h=harness();
 const draft=await created(h);
 assert.equal(draft.state,"draft");assert.equal(draft.totalCents,1900);
 const validated=await h.run("direct_validate",{documentId:draft.id});
 assert.equal(validated.state,"validated");
 const queued=await h.run("direct_issue",{documentId:draft.id,confirm:true});
 assert.equal(queued.state,"queued");assert.equal(queued.accessKey,null,"fila não é autorização");
 const done=await h.run("direct_process",{documentId:draft.id,confirm:true});
 assert.equal(done.state,"authorized");assert.equal(done.accessKey,KEY);assert.equal(done.number,"10");
 assert.equal(h.provider.calls.find(c=>c.operation==="issue").key,h.db.tables.fiscal_direct_documents[0].issue_key);
 assert.equal(h.provider.calls.find(c=>c.operation==="create").body.payload.model,"65");
});

test("CT-e usa as rotas próprias de detalhe e evento e grava o payload documentado",async()=>{
 const h=harness({model:"57"});
 const done=await authorized(h,"57");
 assert.equal(done.state,"authorized");
 assert.ok(h.provider.count("cte_detail")>0);assert.equal(h.provider.count("detail"),0);
 const sent=h.provider.calls.find(c=>c.operation==="create").body.payload.commercial;
 assert.deepEqual(sent.customer,{name:"Empresa A",tax_id:"12345678000195"});
 assert.equal(sent.parties.recipient.email,"fiscal@empresa.com","e-mail normalizado");assert.equal(sent.parties.recipient.phone,"79999990000");
});

test("resultado incerto na transmissão repete com a mesma chave, sem novo documento",async()=>{
 const provider=fakeProvider({fail:{issue:503}});
 const h=harness({provider});
 const draft=await created(h);
 await h.run("direct_validate",{documentId:draft.id});
 const uncertain=await h.run("direct_issue",{documentId:draft.id,confirm:true});
 assert.equal(uncertain.state,"issue_uncertain");
 await assert.rejects(h.run("direct_discard",{documentId:draft.id,confirm:true}),/OPERATION_CONFLICT/);
 await assert.rejects(h.run("direct_save",{documentId:draft.id,confirm:true,expectedUpdatedAt:uncertain.updatedAt,commercial:nfce}),/FISCAL_DRAFT_EDIT_UNAVAILABLE/);
 await h.run("direct_issue",{documentId:draft.id,confirm:true});
 const keys=provider.calls.filter(c=>c.operation==="issue").map(c=>c.key);
 assert.equal(keys.length,2);assert.equal(keys[0],keys[1]);assert.equal(provider.count("create"),1);
});

test("recusa definida na transmissão devolve o rascunho validado",async()=>{
 const h=harness({provider:fakeProvider({fail:{issue:422}})});
 const draft=await created(h);
 await h.run("direct_validate",{documentId:draft.id});
 const back=await h.run("direct_issue",{documentId:draft.id,confirm:true});
 assert.equal(back.state,"validated");assert.equal(back.errorCode,"FISCAL_PROVIDER_VALIDATION_REJECTED");
});

test("clique repetido não cria outro rascunho; venda igual em outra tela cria",async()=>{
 const h=harness();
 const input={...selection("65"),draftId:uuid()};
 const {fingerprint}=await h.run("direct_preview",input);
 await h.run("direct_create",{...input,confirm:true,requestKey:fingerprint});
 await assert.rejects(h.run("direct_create",{...input,confirm:true,requestKey:fingerprint}),/FISCAL_DRAFT_ALREADY_LINKED/);
 await assert.rejects(h.run("direct_create",{...input,confirm:true,requestKey:"0".repeat(64)}),/CONFIRMATION_REQUIRED/);
 await created(h);
 assert.equal(h.provider.count("create"),2);
});

test("edição confere o conteúdo do provedor e a versão lida pela tela",async()=>{
 const h=harness();
 const draft=await created(h);
 await assert.rejects(h.run("direct_save",{documentId:draft.id,confirm:true,expectedUpdatedAt:"antigo",commercial:nfce}),/OPERATION_CONFLICT/);
 const changed={...nfce,payments:[{type:"17",amount:"19.00"}]};
 const saved=await h.run("direct_save",{documentId:draft.id,confirm:true,expectedUpdatedAt:draft.updatedAt,commercial:changed});
 assert.equal(saved.state,"draft");assert.equal(saved.commercial.payments[0].type,"17");
 // Conteúdo alterado fora do CRM: a edição não sobrescreve sem conferência.
 h.provider.state.detail={...h.provider.state.detail,revision:9,commercial:{...h.provider.state.detail.commercial,payments:[{type:"03",amount:"19.00"}]}};
 await assert.rejects(h.run("direct_save",{documentId:draft.id,confirm:true,expectedUpdatedAt:saved.updatedAt,commercial:nfce}),/FISCAL_DRAFT_EDIT_CONFLICT/);
});

test("permissões: transmitir exige o modelo e cada evento a sua permissão",async()=>{
 const without=key=>k=>k!==key;
 const h=harness({permitted:without("fiscal.issue.product")});
 const draft=await created(h);
 await h.run("direct_validate",{documentId:draft.id});
 await assert.rejects(h.run("direct_issue",{documentId:draft.id,confirm:true}),/FISCAL_ACCESS_DENIED/);
 assert.equal(h.provider.count("issue"),0);
 const c=harness({model:"57",permitted:without("fiscal.events.cancel")});
 const done=await authorized(c,"57");
 await assert.rejects(c.run("direct_event_send",{documentId:done.id,kind:"cancel",eventText:"Justificativa do cancelamento",attest:true,confirm:true}),/FISCAL_ACCESS_DENIED/);
 assert.equal(c.provider.count("cte_event"),0);
 for(const [action,key] of [["direct_create","fiscal.drafts.create"],["direct_save","fiscal.drafts.edit"],["direct_discard","fiscal.drafts.discard"],["direct_reconcile","fiscal.recovery.manage"],["direct_download","fiscal.documents.download"]])assert.equal(fiscalActionPermission(action),key);
 assert.equal(tenantPermission("direct_prepare",without("fiscal.settings.manage")),false);
 assert.equal(tenantPermission("nfce_csc_save",without("fiscal.settings.manage")),false);
 assert.equal(tenantPermission("direct_issue",without("fiscal.homologation.issue")),false);
 assert.equal(tenantPermission("direct_create",without("fiscal.documents.view")),false);
 assert.equal(tenantPermission("direct_list",k=>k==="fiscal.documents.view"),true);
});

test("outra empresa não alcança o documento e a homologação exige habilitação",async()=>{
 const h=harness();
 const draft=await created(h);
 const foreign={...binding,organization_id:OTHER_ORG,id:uuid()};
 h.db.tables.fiscal_homologation_issuers.push({binding_id:foreign.id,organization_id:OTHER_ORG,account_id:foreign.account_id,cnpj:CNPJ,external_company_id:999,session_revision:3});
 await assert.rejects(handleDirectEmission({admin:h.db,acting:h.db,account,binding:foreign,actorId:ACTOR,permitted:all,allowWrites:false,session:h.provider.session,partner:h.provider.partner,body:{action:"direct_check",documentId:draft.id}}),/OPERATION_NOT_AVAILABLE/);
 await assert.rejects(h.run("direct_create",{environment:2,...selection("65"),draftId:uuid()}),/NFE_HOMOLOGATION_DISABLED/);
 const listed=await h.run("direct_list",{environment:2});
 assert.equal(listed.rows.length,0,"cada ambiente tem a sua lista");
});

test("cancelamento só vale depois do evento autorizado",async()=>{
 const h=harness();
 const done=await authorized(h);
 await assert.rejects(h.run("direct_event_send",{documentId:done.id,kind:"cancel",eventText:"curto",attest:true,confirm:true}),/FISCAL_DIRECT_EVENT_INVALID/);
 await assert.rejects(h.run("direct_event_send",{documentId:done.id,kind:"correct",confirm:true}),/FISCAL_EVENT_NOT_AVAILABLE/);
 const sent=await h.run("direct_event_send",{documentId:done.id,kind:"cancel",eventText:"Venda desfeita pelo cliente",attest:true,confirm:true});
 assert.equal(sent.state,"authorized");assert.equal(sent.event.state,"queued");
 await assert.rejects(h.run("direct_event_send",{documentId:done.id,kind:"cancel",eventText:"Venda desfeita pelo cliente",attest:true,confirm:true}),/FISCAL_EVENT_PENDING/);
 const cancelled=await h.run("direct_event_process",{documentId:done.id,confirm:true});
 assert.equal(cancelled.state,"cancelled");assert.equal(cancelled.accessKey,KEY);
 assert.deepEqual(h.provider.calls.find(c=>c.operation==="event").body.payload.event,{text:"Venda desfeita pelo cliente",operation_not_completed:true});
});

test("evento incerto é reenviado com a mesma chave e o mesmo texto",async()=>{
 const fail={event:503};
 const h=harness({provider:fakeProvider({fail})});
 const done=await authorized(h);
 const text="Venda desfeita pelo cliente";
 const uncertain=await h.run("direct_event_send",{documentId:done.id,kind:"cancel",eventText:text,attest:true,confirm:true});
 assert.equal(uncertain.event.state,"uncertain");assert.equal(uncertain.state,"authorized");
 delete fail.event;
 await h.run("direct_event_send",{documentId:done.id,kind:"cancel",eventText:"Outro texto qualquer informado",attest:true,confirm:true});
 const [a,b]=h.provider.calls.filter(c=>c.operation==="event");
 assert.equal(a.key,b.key);assert.equal(b.body.payload.event.text,text);
});

test("CT-e com carta de correção não pode ser cancelado, nem após 7 dias",async()=>{
 const h=harness({model:"57"});
 const done=await authorized(h,"57");
 await h.run("direct_event_send",{documentId:done.id,kind:"correct",corrections:[{field:"obs",value:"Entregar pela manhã"}],attest:true,confirm:true});
 await h.run("direct_event_process",{documentId:done.id,confirm:true});
 await assert.rejects(h.run("direct_event_send",{documentId:done.id,kind:"cancel",eventText:"Justificativa do cancelamento",attest:true,confirm:true}),/FISCAL_EVENT_NOT_AVAILABLE/);
 const late=harness({model:"57"});
 const old=await authorized(late,"57");
 late.db.tables.fiscal_direct_documents[0].authorized_at="2026-12-01T00:00:00Z";
 await assert.rejects(late.run("direct_event_send",{documentId:old.id,kind:"cancel",eventText:"Justificativa do cancelamento",attest:true,confirm:true}),/FISCAL_EVENT_NOT_AVAILABLE/);
});

test("reconciliação é exclusiva do CT-e incerto e não transmite de novo",async()=>{
 const h=harness({model:"57",provider:fakeProvider({fail:{issue:"network"}})});
 const draft=await created(h,"57");
 await h.run("direct_validate",{documentId:draft.id});
 await h.run("direct_issue",{documentId:draft.id,confirm:true});
 h.provider.state.detail={...h.provider.state.detail,state:"queued"};
 const doc=await h.run("direct_reconcile",{documentId:draft.id,confirm:true});
 assert.equal(doc.state,"authorized");assert.equal(h.provider.count("issue"),1);
 assert.equal(h.provider.calls.find(c=>c.operation==="cte_reconcile").key,undefined);
});

test("CSC segue ao provedor e não é gravado nem devolvido",async()=>{
 const h=harness();
 const result=await h.run("nfce_csc_save",{cscId:"1",csc:"ABCDEF12-3456",confirm:true});
 assert.deepEqual(result,{saved:true,environment:1,cscId:"1"});
 assert.equal(JSON.stringify(h.db.tables).includes("ABCDEF12-3456"),false);
 await assert.rejects(h.run("nfce_csc_save",{cscId:"1",csc:"x",confirm:true}),/FISCAL_CSC_INVALID/);
 const denied=harness({provider:fakeProvider({fail:{company_csc:422}})});
 await assert.rejects(denied.run("nfce_csc_save",{cscId:"1",csc:"ABCDEF12-3456",confirm:true}),error=>error.message==="FISCAL_CSC_INVALID");
});

test("preparações conferem versão, confirmações e releitura",async()=>{
 const h=harness();
 const {form}=await h.run("direct_preparation");
 assert.equal(form.values.recipient_kind,"9");
 assert.ok(Object.keys(form.definition.fields.find(f=>f.name==="cfop").options).every(c=>c.startsWith("5")));
 assert.ok(!form.definition.fields.some(f=>f.name==="ipi_code"||f.name==="destination_rate"));
 await assert.rejects(h.run("direct_prepare",{fields:{},expectedVersion:5,confirm:true}),/FISCAL_DIRECT_VERSION_CHANGED/);
 assert.equal(h.provider.count("partner_profile_save"),0);
 const c=harness({model:"57"});
 const answers={ie:"123456789",crt:"3",rntrc:"12345678",series:"1",next_number:"1",nature:"PRESTACAO DE SERVICO DE TRANSPORTE",t1_label:"Interna 17%",t1_applies_to:"internal",t1_cst:"00",t1_rate:"17",ibs_mode:"none",responsible:"Contador",valid_until:"2027-06-30",evidence:"Orientação de 30/12/2026",confirmed_tax:true,confirmed_numbering:true,confirmed_habilitation:true,confirmed_scope:true};
 const saved=await c.run("direct_prepare",{fields:answers,expectedVersion:0,confirm:true});
 assert.equal(saved.saved,true);
 const payload=c.provider.calls.find(x=>x.operation==="cte_prepare").body.payload;
 assert.deepEqual(payload.treatments,[{label:"Interna 17%",applies_to:"internal",cst:"00",rate:"17"}]);
 assert.deepEqual(payload.ibs,{mode:"none"});
 const definition=cteFormDefinition();
 assert.throws(()=>buildCtePreparation({definition,answers:{...answers,valid_until:"2028-12-31"},expectedVersion:0,version:0,confirm:true,today:TODAY}),/FISCAL_DIRECT_INVALID_FIELDS/);
 assert.throws(()=>buildCtePreparation({definition,answers:{...answers,ibs_mode:"simples",ibs_cst:"000",ibs_class:"000001"},expectedVersion:0,version:0,confirm:true,today:TODAY}),/FISCAL_DIRECT_IBS_MODE_INVALID/);
 assert.equal(directForm("57",{definition,version:null}),null);
});

test("perfil de NFC-e segue o contrato plano do modelo 65",()=>{
 const definition=nfceFormDefinition(productRaw());
 const answers=directForm("65",{definition,version:0,saved:productRaw().fields,today:TODAY}).values;
 Object.assign(answers,{confirmed_tax:true,confirmed_numbering:true,confirmed_habilitation:true,confirmed_expanded:true});
 const payload=buildNfcePreparation({definition,answers,expectedVersion:0,version:0,confirm:true,today:TODAY});
 assert.equal(payload.model,"65");assert.equal(payload.fiscal_version,"domestic-20261125");
 assert.equal(payload.recipient_kind,"9");assert.equal(payload.ipi_code,"53");
});

test("dados comerciais inválidos são recusados no servidor",()=>{
 assert.throws(()=>buildNfceCommercial({...nfce,payments:[{type:"01",amount:"20.00"}]}),/FISCAL_PAYMENT_REVIEW_REQUIRED/);
 assert.throws(()=>buildNfceCommercial({...nfce,payments:[{type:"90",amount:"0.00"}]}),/FISCAL_PAYMENT_REVIEW_REQUIRED/);
 assert.throws(()=>buildNfceCommercial({...nfce,customer:{...nfce.customer,tax_id:""}}),/FISCAL_DIRECT_RECIPIENT_REQUIRED/);
 assert.throws(()=>buildCteCommercial({...cte,amount:{...cte.amount,total:"151.00"}}),/FISCAL_DIRECT_COMPONENTS_MISMATCH/);
 assert.throws(()=>buildCteCommercial({...cte,taker_role:"4"}),/FISCAL_DIRECT_PARTY_INVALID/);
 assert.throws(()=>buildCteCommercial({...cte,documents:{kind:"nfe",items:[{key:"1"}]}}),/FISCAL_DIRECT_DOCUMENTS_INVALID/);
 assert.throws(()=>buildCteCommercial({...cte,type:"1"}),/FISCAL_DIRECT_REFERENCE_INVALID/);
 assert.throws(()=>buildCancelEvent({eventText:"Justificativa suficiente"}),/FISCAL_DIRECT_EVENT_INVALID/);
 assert.throws(()=>buildCteCorrection({attest:true,corrections:[{field:"vPrest",value:"1"}]},["obs"]),/FISCAL_DIRECT_EVENT_INVALID/);
});

test("venda do PDV preenche a NFC-e e é conferida antes de emitir",async()=>{
 const sale=uuid(),item=uuid(),customer=uuid();
 const db=fakeDb({
  pdv_sales:[{id:sale,organization_id:ORG,sale_number:7,status:"completed",customer_id:customer,subtotal:"20.00",discount_amount:"1.00",surcharge_amount:"0.00",total_amount:"19.00",sold_at:TODAY,cancelled_at:null}],
  pdv_sale_items:[{id:uuid(),organization_id:ORG,sale_id:sale,inventory_item_id:item,product_name_snapshot:"Produto",quantity:"2.0000",unit_price:"10.00",line_subtotal:"20.00",discount_amount:"1.00",line_total:"19.00"}],
  pdv_sale_payments:[{id:uuid(),organization_id:ORG,sale_id:sale,method_type_snapshot:"pix",amount:"19.00"}],
  customers:[{id:customer,organization_id:ORG,customer_type:"PF",full_name:"Cliente Teste",document:"123.456.789-09",addresses:[{street:"Rua A",number:"10",neighborhood:"Centro",city:"Aracaju",state:"SE",zip_code:"49000-000"}]}],
 });
 const h=harness({db,links:[{target_id:item,catalog_code:"P1",profile_id:"p65"}]});
 const source=await h.run("direct_source",{sourceKind:"pdv",sourceId:sale});
 assert.equal(source.totalCents,1900);assert.equal(source.items[0].catalog_code,"P1");assert.deepEqual(source.payments,[{type:"17",amount:"19.00"}]);
 assert.equal(source.customer.tax_id,"12345678909");
 const draft=await created(h,"65",{sourceKind:"pdv",sourceId:sale,commercial:{...nfce,payments:[{type:"17",amount:"19.00"}]}});
 assert.equal(draft.sourceType,"pdv");
 await h.run("direct_validate",{documentId:draft.id});
 db.tables.pdv_sales[0].cancelled_at=TODAY;
 await assert.rejects(h.run("direct_issue",{documentId:draft.id,confirm:true}),/FISCAL_SALE_REVIEW_REQUIRED/);
 assert.equal(h.provider.count("issue"),0);
 const blind=harness({db,permitted:k=>k!=="pdv.view"});
 await assert.rejects(blind.run("direct_source",{sourceKind:"pdv",sourceId:sale}),/FISCAL_ACCESS_DENIED/);
});

test("operação interrompida vira resultado incerto depois de dois minutos",async()=>{
 const h=harness();
 const draft=await created(h);
 await h.run("direct_validate",{documentId:draft.id});
 const row=h.db.tables.fiscal_direct_documents[0];
 Object.assign(row,{state:"issuing",issue_requested_at:TODAY+"T11:59:00Z",updated_at:TODAY+"T11:59:30Z"});
 assert.equal((await h.run("direct_check",{documentId:draft.id})).state,"issuing");
 row.updated_at=TODAY+"T11:00:00Z";
 assert.equal((await h.run("direct_check",{documentId:draft.id})).state,"issue_uncertain");
 await h.run("direct_issue",{documentId:draft.id,confirm:true});
 assert.equal(h.provider.calls.find(c=>c.operation==="issue").key,row.issue_key);
});

test("autorização exige chave e protocolo e nunca é rebaixada",()=>{
 const row={remote_id:REMOTE,environment:1,model:"65",series:"1",cnpj:CNPJ,state:"queued",issue_requested_at:"x",remote_revision:1,access_key:null};
 const base={id:REMOTE,company_id:2541,environment:1,model:"65",state:"authorized",number:10,protocol:"123456789012345"};
 assert.equal(projectDirectDetail({...base,access_key:KEY},row,2541).proven,true);
 // Chave de outro emitente, de outro modelo ou de outro número não prova nada.
 for(const wrong of [keyFor("65",10,"99999999000199"),keyFor("57"),keyFor("65",11),"1".repeat(44)])assert.equal(projectDirectDetail({...base,access_key:wrong},row,2541).proven,false,wrong);
 const partial=projectDirectDetail({...base,protocol:undefined},row,2541);
 assert.equal(nextDirectState(row,partial),null);
 assert.equal(nextDirectState({...row,state:"authorized",access_key:KEY},{state:"processing"}),null);
 assert.equal(projectDirectDetail({...base,id:uuid()},row,2541),null);
 assert.equal(projectDirectDetail({...base,company_id:1},row,2541),null);
 assert.equal(projectDirectDetail({id:REMOTE,state:"draft"},row,2541),null,"NFC-e sem identidade não é aceita");
});

test("as escritas novas continuam bloqueadas fora do fluxo próprio",async()=>{
 const provider=createFiscontroleProvider({token:"x",fetchImpl:async()=>{throw Error("não deveria chamar")}});
 for(const call of [{operation:"cte_prepare",payload:{},confirm:true},{operation:"company_csc",payload:{csc:"a",csc_id:"1"},confirm:true},{operation:"cte_event",payload:{id:REMOTE,kind:"cancel",event:{}},confirm:true,key:uuid()},{operation:"create",payload:{model:"65",series:"1",commercial:{}}}])
  assert.throws(()=>provider.emission({company:2541,environment:1,...call}),/bloqueadas/);
 const open=createFiscontroleProvider({token:"x",allowDirectEmission:true,fetchImpl:async()=>{throw Error("offline")}});
 assert.throws(()=>open.emission({company:2541,environment:1,operation:"create",payload:{model:"55",series:"1",commercial:{}}}),/bloqueadas/);
});

test("tabela nova é privada e a função aceita os campos usados",()=>{
 const sql=readFileSync("supabase/migrations/20261231200000_fiscal_direct_documents.sql","utf8");
 assert.match(sql,/enable row level security/);
 assert.match(sql,/revoke all on table public\.fiscal_direct_documents from public, anon, authenticated/);
 assert.equal(/create policy|drop table|delete from/i.test(sql),false);
 const read=readFileSync("supabase/functions/fiscal-read/index.ts","utf8");
 for(const key of ["sourceKind","sourceId","cscId","csc","corrections","draftId","documentId","expectedUpdatedAt"])assert.ok(read.includes('"'+key+'"'),key);
});

test("produção da NFC-e e do CT-e fica bloqueada até ser habilitada",async()=>{
 const h=harness({allowProduction:false});
 const draft=await created(h);
 await h.run("direct_validate",{documentId:draft.id});
 await assert.rejects(h.run("direct_issue",{documentId:draft.id,confirm:true}),/FISCAL_DIRECT_PRODUCTION_DISABLED/);
 assert.equal(h.provider.count("issue"),0);
 assert.equal((await h.run("direct_readiness")).productionIssueEnabled,false);
});

test("transmite somente o que o CRM mostra e que foi confirmado",async()=>{
 const h=harness();
 const draft=await created(h);
 await h.run("direct_validate",{documentId:draft.id});
 await assert.rejects(h.run("direct_issue",{documentId:draft.id,confirm:true,expectedUpdatedAt:"antigo"}),/OPERATION_CONFLICT/);
 // Alteração feita no portal do provedor.
 h.provider.state.detail.commercial={...h.provider.state.detail.commercial,payments:[{type:"17",amount:"19.00"}]};
 await assert.rejects(h.run("direct_issue",{documentId:draft.id,confirm:true}),/FISCAL_DRAFT_EDIT_CONFLICT/);
 assert.equal(h.provider.count("issue"),0);
});

test("alteração sem resposta continua incerta até aparecer no provedor",async()=>{
 const fail={save:"network"};
 const h=harness({provider:fakeProvider({fail})});
 const draft=await created(h);
 const changed={...nfce,items:[{...nfce.items[0],quantity:"3"}],payments:[{type:"01",amount:"29.00"}]};
 const saved=await h.run("direct_save",{documentId:draft.id,confirm:true,expectedUpdatedAt:draft.updatedAt,commercial:changed});
 assert.equal(saved.state,"edit_uncertain");assert.equal(saved.totalCents,1900);
 assert.equal((await h.run("direct_check",{documentId:draft.id})).state,"edit_uncertain","não volta a rascunho só porque nada mudou ainda");
 const pending=h.db.tables.fiscal_direct_documents[0].pending_commercial;
 h.provider.state.detail={...h.provider.state.detail,revision:2,commercial:pending.commercial};
 const done=await h.run("direct_check",{documentId:draft.id});
 assert.equal(done.state,"draft");assert.equal(done.totalCents,2900,"o total acompanha o conteúdo aplicado");
});

test("carta de correção perdida não é confirmada pela anterior",async()=>{
 const fail={};
 const h=harness({model:"57",provider:fakeProvider({fail})});
 const done=await authorized(h,"57");
 const send=value=>h.run("direct_event_send",{documentId:done.id,kind:"correct",corrections:[{field:"obs",value}],attest:true,confirm:true});
 await send("Primeira correção registrada");
 assert.equal((await h.run("direct_event_process",{documentId:done.id,confirm:true})).event.state,"authorized");
 fail.cte_event="network";
 assert.equal((await send("Segunda correção perdida")).event.state,"uncertain");
 assert.equal((await h.run("direct_check",{documentId:done.id})).event.state,"uncertain");
 // O reenvio recusado não desmente o primeiro envio.
 fail.cte_event=422;
 assert.equal((await send("Segunda correção perdida")).event.state,"uncertain");
});

test("evento sem protocolo não conclui e o documento só cancela pela própria situação",async()=>{
 const h=harness();
 const done=await authorized(h);
 await h.run("direct_event_send",{documentId:done.id,kind:"cancel",eventText:"Venda desfeita pelo cliente",attest:true,confirm:true});
 h.provider.state.detail.events[0].state="authorized";
 let doc=await h.run("direct_check",{documentId:done.id});
 assert.equal(doc.event.state,"queued");assert.equal(doc.state,"authorized");
 Object.assign(h.provider.state.detail.events[0],{protocol:"223456789012345",official_code:"135"});
 doc=await h.run("direct_check",{documentId:done.id});
 assert.equal(doc.event.state,"queued","segue pendente até o documento confirmar");assert.equal(doc.state,"authorized");
 await assert.rejects(h.run("direct_event_send",{documentId:done.id,kind:"cancel",eventText:"Venda desfeita pelo cliente",attest:true,confirm:true}),/FISCAL_EVENT_PENDING/);
 h.provider.state.detail={...h.provider.state.detail,state:"cancelled"};
 doc=await h.run("direct_check",{documentId:done.id});
 assert.equal(doc.state,"cancelled");assert.equal(doc.event.state,"authorized");
});

test("lista sem permissão de rascunho não expõe documento, endereço nem contato",async()=>{
 const h=harness();
 await created(h);
 const viewer=harness({db:h.db,permitted:k=>k==="fiscal.documents.view"});
 const {rows:[row]}=await viewer.run("direct_list");
 assert.deepEqual(row.commercial,{customer:{name:"Cliente Teste"}});
 assert.equal(JSON.stringify(row).includes("12345678909"),false);
});

test("pedido devolvido ou não entregue não gera NFC-e",async()=>{
 const sale=uuid();
 const order={id:sale,organization_id:ORG,order_number:5,status:"confirmed",payment_status:"paid",fulfillment_status:"delivered",fulfilled_at:TODAY,customer_id:null,total_amount:"19.00",cancelled_at:null};
 const returned=harness({db:fakeDb({sales_orders:[order],sales_order_returns:[{organization_id:ORG,order_id:sale}]})});
 await assert.rejects(returned.run("direct_source",{sourceKind:"sale",sourceId:sale}),/FISCAL_SALE_REVIEW_REQUIRED/);
 const pending=harness({db:fakeDb({sales_orders:[{...order,fulfillment_status:"pending",fulfilled_at:null}]})});
 await assert.rejects(pending.run("direct_source",{sourceKind:"sale",sourceId:sale}),/FISCAL_SALE_REVIEW_REQUIRED/);
});

test("NF-e e NFC-e da mesma venda se excluem no servidor e no banco",async()=>{
 const sale=uuid();
 const row={organization_id:ORG,source_type:"sale",source_id:sale,environment:1,state:"authorized"};
 const query=db=>activeSaleNfce({admin:db,organizationId:ORG,saleIds:[sale]});
 assert.equal((await query(fakeDb({fiscal_direct_documents:[row]}))).length,1);
 for(const other of [{state:"discarded"},{state:"cancelled"},{environment:2},{organization_id:OTHER_ORG}])assert.equal((await query(fakeDb({fiscal_direct_documents:[{...row,...other}]}))).length,0,JSON.stringify(other));
 assert.match(readFileSync("supabase/functions/_shared/fiscal/tenant-workspace.mjs","utf8"),/activeSaleNfce\(\{admin,organizationId:org,saleIds:\[sale\.id\]\}\)\)\.length\)fail\("FISCAL_SALE_ALREADY_INVOICED"\)/);
 const sql=readFileSync("supabase/migrations/20261231200000_fiscal_direct_documents.sql","utf8");
 assert.equal(sql.match(/pg_advisory_xact_lock/g).length,2);
 assert.match(sql,/before insert on public\.fiscal_goods_production_operations/);
 assert.match(sql,/access_key is not null/);
});

test("edição de CT-e conclui pela confirmação da gravação; recusa volta ao conteúdo anterior",async()=>{
 const fail={};
 const h=harness({model:"57",provider:fakeProvider({fail})});
 const draft=await created(h,"57");
 const changed={...cte,cargo:{...cte.cargo,product:"Eletrônicos"}};
 const saved=await h.run("direct_save",{documentId:draft.id,confirm:true,expectedUpdatedAt:draft.updatedAt,commercial:changed});
 assert.equal(saved.state,"draft");assert.equal(saved.commercial.cargo.product,"Eletrônicos");
 fail.save=422;
 const refused=await h.run("direct_save",{documentId:draft.id,confirm:true,expectedUpdatedAt:saved.updatedAt,commercial:cte});
 assert.equal(refused.state,"draft");assert.equal(refused.commercial.cargo.product,"Eletrônicos");assert.equal(refused.errorCode,"FISCAL_PROVIDER_VALIDATION_REJECTED");
 fail.save="network";
 assert.equal((await h.run("direct_save",{documentId:draft.id,confirm:true,expectedUpdatedAt:refused.updatedAt,commercial:cte})).state,"edit_uncertain");
});

test("a liberação de produção é separada por modelo",async()=>{
 const h=harness({allowProduction:{"65":true,"57":false}});
 assert.equal((await h.run("direct_readiness")).productionIssueEnabled,true);
 assert.equal((await h.run("direct_readiness",{model:"57"})).productionIssueEnabled,false);
});

test("CT-e consulta a situação da SEFAZ sem repassar segredos nem gravar",async()=>{
 const h=harness({model:"57"});
 const status=await h.run("direct_service_status",{model:"57",environment:2});
 assert.deepEqual(status.fields,[{key:"authorizer",value:"SVRS"},{key:"online",value:"true"},{key:"service.code",value:"107"},{key:"service.message",value:"Servico em Operacao"}]);
 assert.equal(h.provider.count("cte_status"),1);
 assert.equal(h.db.tables.fiscal_direct_documents.length,0);
 await assert.rejects(harness().run("direct_service_status",{model:"65",environment:1}),/INVALID_MODEL/);
});
