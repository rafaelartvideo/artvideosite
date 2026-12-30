import test from "node:test";
import assert from "node:assert/strict";
import {normalizeContactEmail,normalizeContactPhone,withCustomerContacts,registryContacts,alignContacts,contactPhoneDigits,pickContacts} from "./customer-contacts.mjs";
import {inspectEditableDraft,matchProductionRecovery} from "./fiscal-api-contract.mjs";
import {reconcileStandaloneNfseTexts} from "./nfe-admin-service.mjs";
import {handleTenantFiscal} from "./tenant-workspace.mjs";
import {buildRemoteEdit} from "./remote-draft-actions.mjs";
import {partitionNfseBatch} from "./nfse-batch.mjs";

const address={street:"Rua de Teste",number:"1",district:"Centro",city:"Aracaju",uf:"SE",municipality:"2800308",postal_code:"49000000"};
const base={name:"Cliente de Teste",tax_id:"12345678901",address};

test("e-mail é um único endereço de até 80 caracteres",()=>{
 assert.equal(normalizeContactEmail("  Financeiro@Empresa.COM.br "),"financeiro@empresa.com.br");
 for(const empty of [undefined,null,"","   "])assert.equal(normalizeContactEmail(empty),"");
 for(const bad of ["a@b","a b@c.com","a@c.com;d@e.com","a@c.com, d@e.com","<a@c.com>","joão@c.com",7,{}])assert.equal(normalizeContactEmail(bad),null,String(bad));
 assert.equal(normalizeContactEmail("a".repeat(70)+"@exemplo.com"),null);
 assert.equal(normalizeContactEmail("a".repeat(68)+"@exemplo.com").length,80);
});
test("telefone é enviado como DDD e número, só dígitos",()=>{
 assert.equal(normalizeContactPhone("(79) 9 9999-8888"),"79999998888");
 assert.equal(normalizeContactPhone("(79) 3214-5678"),"7932145678");
 assert.equal(normalizeContactPhone("+55 79 99999-8888"),"79999998888");
 assert.equal(normalizeContactPhone("079 99999-8888"),"79999998888");
 assert.equal(normalizeContactPhone("5532145678"),"5532145678");
 assert.equal(normalizeContactPhone(""),"");
 for(const bad of ["99999-8888","0000000000","123","79 9999x8888","799999988887777"])assert.equal(normalizeContactPhone(bad),null,bad);
});
test("campos vazios são omitidos, NF-e não recebe contatos e rascunho antigo não muda",()=>{
 assert.deepEqual(withCustomerContacts(base,{email:"",phone:""},"NFSE"),base);
 assert.deepEqual(withCustomerContacts(base,undefined,"NFSE"),base);
 assert.deepEqual(withCustomerContacts(base,{email:"a@b.com",phone:"79999998888"},"55"),base);
 assert.deepEqual(withCustomerContacts({...base,email:"old@b.com",phone:"79999990000"},{email:""},"NFSE"),base);
 assert.throws(()=>withCustomerContacts(base,{email:"x"},"NFSE"),/INVALID_CUSTOMER_EMAIL/);
 assert.throws(()=>withCustomerContacts(base,{phone:"1"},"NFSE"),/INVALID_CUSTOMER_PHONE/);
});
test("cadastro sugere contatos válidos e ignora os inválidos",()=>{
 assert.deepEqual(registryContacts({email:"A@B.com",phone:"sem telefone",whatsapp:"(79) 99999-8888"}),{email:"a@b.com",phone:"79999998888"});
 assert.deepEqual(registryContacts({email:"a@b.com; c@d.com",phone:null}),{});
 assert.deepEqual(registryContacts(null),{});
});

// Banco falso: só o suficiente para as ações que não chamam o provedor.
const ids={org:"11111111-1111-4111-8111-111111111111",draft:"22222222-2222-4222-8222-222222222222"};
function fakeDb(tables){
 const writes=[];
 const from=name=>{
  let rows=[...(tables[name]??[])],pending=null;
  const q={
   select:()=>q,order:()=>q,limit:()=>q,is:()=>q,neq:()=>q,
   eq:(k,v)=>{rows=rows.filter(r=>r[k]===undefined||r[k]===v);return q;},
   in:(k,v)=>{rows=rows.filter(r=>v.includes(r[k]));return q;},
   insert:value=>{pending={created_at:"2026-12-30T00:00:00Z",local_revision:0,...value};writes.push({table:name,value});return q;},
   update:value=>{pending={...rows[0],...value};writes.push({table:name,value});return q;},
   maybeSingle:async()=>({data:pending??rows[0]??null,error:null}),
   single:async()=>({data:pending??rows[0]??null,error:null}),
   then:(ok,no)=>Promise.resolve({data:pending??rows,error:null}).then(ok,no),
  };
  return q;
 };
 return {from,writes};
}
const run=(db,body,extra={})=>handleTenantFiscal({admin:db,acting:db,account:{id:"acc",session_revision:1},binding:{id:"bind",organization_id:ids.org,account_id:"acc",cnpj:"00000000000000"},body:{organizationId:ids.org,...body},actorId:"actor",permitted:()=>true,allowWrites:false,resolveToken:async()=>{throw Error("PROVIDER_NOT_EXPECTED")},...extra});
const create=(model,customer)=>({action:"avulsa_create",draftId:ids.draft,model,series:"1",profileId:"p",profileVersion:1,confirm:true,commercial:{customer,items:[{description:"Item",quantity:"1",unit_price:"10.00",discount:"0.00",catalog_code:"A"}],...(model==="NFSE"?{competence:"2026-12-01"}:{})}});

test("rascunho avulso de NFS-e grava os contatos normalizados e a NF-e não os grava",async()=>{
 const service=fakeDb({});
 const saved=await run(service,create("NFSE",{...base,email:" Fin@Empresa.com ",phone:"(79) 9 9999-8888"}));
 assert.equal(service.writes[0].value.commercial.customer.email,"fin@empresa.com");
 assert.equal(service.writes[0].value.commercial.customer.phone,"79999998888");
 assert.equal(saved.commercial.customer.email,"fin@empresa.com");
 const goods=fakeDb({});
 await run(goods,create("55",{...base,email:"a@b.com",phone:"79999998888"}));
 assert.equal("email" in goods.writes[0].value.commercial.customer,false);
 assert.equal("phone" in goods.writes[0].value.commercial.customer,false);
 const without=fakeDb({});
 await run(without,create("NFSE",{...base,email:"",phone:""}));
 assert.deepEqual(Object.keys(without.writes[0].value.commercial.customer).sort(),["address","name","tax_id"]);
});
test("e-mail ou telefone inválido impede gravar o rascunho",async()=>{
 const db=fakeDb({});
 await assert.rejects(()=>run(db,create("NFSE",{...base,email:"a@b.com;c@d.com"})),/INVALID_CUSTOMER_EMAIL/);
 await assert.rejects(()=>run(db,create("NFSE",{...base,phone:"123"})),/INVALID_CUSTOMER_PHONE/);
 assert.equal(db.writes.length,0);
});
test("reabrir mostra os contatos confirmados no provedor, inclusive quando removidos",async()=>{
 const local={id:ids.draft,organization_id:ids.org,binding_id:"bind",account_id:"acc",cnpj:"00000000000000",model:"NFSE",series:"1",total_cents:1000,local_revision:0,session_revision:1,created_at:"2026-12-30T00:00:00Z",commercial:{customer:{...base,email:"antigo@b.com",phone:"79999990000"},items:[{description:"Item",quantity:"1",unit_price:"10.00",discount:"0.00"}]}};
 const remote=customer=>({fiscal_standalone_drafts:[local],fiscal_nfse_production_drafts:[{id:"op",standalone_id:ids.draft,state:"draft",remote_revision:1,payload:{model:"NFSE",commercial:{...local.commercial,customer}}}]});
 const edited=await run(fakeDb(remote({...base,email:"novo@b.com"})),{action:"avulsa_get",draftId:ids.draft});
 assert.equal(edited.commercial.customer.email,"novo@b.com");
 assert.equal("phone" in edited.commercial.customer,false);
 const untouched=await run(fakeDb({fiscal_standalone_drafts:[local]}),{action:"avulsa_get",draftId:ids.draft});
 assert.equal(untouched.commercial.customer.phone,"79999990000");
});
test("edição do rascunho remoto mantém, altera e remove contatos",()=>{
 const row={payload:{model:"NFSE",commercial:{customer:{...base,email:"a@b.com",phone:"79999998888"},items:[{description:"Item"}]}}};
 const input={name:base.name,tax_id:base.tax_id,address:{...address}};
 assert.equal(buildRemoteEdit(row,{customer:input},false).commercial.customer.email,"a@b.com");
 const changed=buildRemoteEdit(row,{customer:{...input,email:"c@d.com",phone:""}},false).commercial.customer;
 assert.equal(changed.email,"c@d.com");
 assert.equal("phone" in changed,false);
 assert.throws(()=>buildRemoteEdit(row,{customer:{...input,email:"ruim"}},false),/INVALID_CUSTOMER_EMAIL/);
 const goods={payload:{model:"55",commercial:{customer:base,items:[]}}};
 assert.equal("email" in buildRemoteEdit(goods,{customer:{...input,email:"c@d.com"}},false).commercial.customer,false);
});
test("emissão fracionada por perfil preserva os contatos em cada nota",()=>{
 const commercial={customer:{...base,email:"a@b.com",phone:"79999998888"},items:[{description:"A",quantity:"1",unit_price:"5.00",discount:"0.00"},{description:"B",quantity:"1",unit_price:"5.00",discount:"0.00"}]};
 const drafts=partitionNfseBatch(commercial,[{draftId:ids.draft,profileId:"p1",profileVersion:1,itemIndexes:[0]},{draftId:ids.org,profileId:"p2",profileVersion:1,itemIndexes:[1]}]);
 for(const draft of drafts)assert.deepEqual(draft.commercial.customer,commercial.customer);
});

const sent={customer:{...base,email:"a@b.com",phone:"79999998888"},items:[{description:"Item",quantity:"1",unit_price:"5.00",discount:"0.00"}]};
const row={standalone_id:ids.org,state:"draft",remote_id:ids.draft,remote_revision:1,profile_id:"p",profile_version:"1",payload:{model:"NFSE",series:"53",commercial:sent}};
const doc=(customer,revision=1)=>({id:ids.draft,company_id:2541,environment:1,model:"NFSE",series:"53",state:"draft",revision,profile_id:"p",profile_version:"1",number:null,official_id:null,access_key:null,protocol:null,events:[],commercial:{...sent,customer}});
test("contato omitido, vazio ou mascarado pelo provedor não trava o rascunho",()=>{
 for(const customer of [base,{...base,email:null,phone:null},{...base,email:"",phone:""},{...base,email:"A@B.com",phone:"(79) 9 9999-8888"}]){
  assert.deepEqual(inspectEditableDraft(doc(customer),row,2541),{revision:1});
 }
 // Rascunho sem contatos continua igual quando o provedor devolve chaves nulas.
 const plain={...row,payload:{...row.payload,commercial:{...sent,customer:base}}};
 assert.deepEqual(inspectEditableDraft(doc({...base,email:null,phone:""}),plain,2541),{revision:1});
 const [left,right]=alignContacts(sent,{...sent,customer:{...base,phone:"(79) 9 9999-8888"}});
 assert.deepEqual(left,right);
});
test("contato diferente no provedor continua divergindo",()=>{
 assert.equal(inspectEditableDraft(doc({...sent.customer,email:"outro@b.com"}),row,2541),null);
 assert.equal(inspectEditableDraft(doc({...sent.customer,phone:"79999990000"}),row,2541),null);
 const plain={...row,payload:{...row.payload,commercial:{...sent,customer:base}}};
 assert.equal(inspectEditableDraft(doc(sent.customer),plain,2541),null);
 assert.equal(matchProductionRecovery(doc({...sent.customer,email:"outro@b.com"}),row,ids.draft,2541),null);
});
test("contato corrigido no portal é aceito só em revisão nova e válido",()=>{
 const corrected={...sent.customer,email:"novo@b.com",phone:"(79) 3222-1111"};
 const patch=reconcileStandaloneNfseTexts(doc(corrected,2),row,2541);
 assert.equal(patch.payload.commercial.customer.email,"novo@b.com");
 assert.equal(patch.payload.commercial.customer.phone,"7932221111");
 assert.equal(reconcileStandaloneNfseTexts(doc(corrected,1),row,2541),null);
 assert.equal(reconcileStandaloneNfseTexts(doc({...sent.customer,email:"ruim"},2),row,2541),null);
});
test("digitar um algarismo a mais no DDD 55 não remove o código de área",()=>{
 assert.equal(contactPhoneDigits("(55) 9 9999-88881","(55) 9 9999-8888"),"559999988881");
 assert.equal(contactPhoneDigits("+55 79 3222-1111",""),"7932221111");
 assert.equal(contactPhoneDigits("5579999998888",""),"79999998888");
 assert.equal(contactPhoneDigits("557932221111",""),"7932221111");
 assert.equal(contactPhoneDigits("55999998888",""),"55999998888");
 assert.deepEqual(pickContacts({name:"x",email:"a@b.com",phone:""}),{email:"a@b.com"});
 assert.deepEqual(pickContacts(undefined),{});
});
