import test from "node:test";import assert from "node:assert/strict";import {partnerPayload,handlePartnerManagement} from "./partner-management.mjs";
const product={catalog_code:"PROD-001",description:"Teste",quantity:"1",unit_price:"10.00",discount:"0.00",unit:"UN"};
test("explicit confirmed product contract",()=>{assert.deepEqual(partnerPayload("partner_product_create",{confirm:true,product}),{kind:"55",confirmed:true,data:product});assert.throws(()=>partnerPayload("partner_product_create",{product}),/CONFIRMATION_REQUIRED/);});
test("no credential or unavailable capability cannot write",async()=>{assert.deepEqual(await handlePartnerManagement({action:"partner_status",body:{}}),{configured:false,operations:[]});let calls=0;await assert.rejects(handlePartnerManagement({action:"partner_product_create",body:{confirm:true,product},company:2541,environment:2,provider:{emission:async()=>{calls++;return {operations:[]}}}}),/FISCAL_PARTNER_OPERATION_UNAVAILABLE/);assert.equal(calls,1);});

test("product updates and archives require an explicit revision and identity",()=>{
 const body={confirm:true,id:"product-1",expectedUpdatedAt:"2026-12-02T12:00:00Z",product};
 assert.deepEqual(partnerPayload("partner_product_update",body),{kind:"55",confirmed:true,id:"product-1",expected_updated_at:body.expectedUpdatedAt,data:product});
 assert.deepEqual(partnerPayload("partner_product_archive",body).data,{active:false});
 assert.throws(()=>partnerPayload("partner_product_update",{...body,expectedUpdatedAt:""}),/INVALID_FIELD/);
 assert.throws(()=>partnerPayload("partner_product_archive",{...body,confirm:false}),/CONFIRMATION_REQUIRED/);
});
test("product listing exposes editable data only with a recognized revision",async()=>{
 const provider={emission:async({operation})=>operation==="partner_capabilities"?{operations:["partner_catalog_search"]}:{entries:[{id:"p1",updated_at:"2026-12-02T12:00:00Z",...product},{id:"p2",...product}]}};
 const r=await handlePartnerManagement({action:"partner_catalog_search",body:{kind:"55",query:""},company:2541,environment:2,provider});
 assert.deepEqual(r.entries[0].product,product);assert.equal(r.entries[1].product,undefined);
});

test("updated classification kinds use documented payload and reject invalid offsets",()=>{for(const kind of ["NCM","CEST","IPI","IBSCBS"])assert.deepEqual(partnerPayload("partner_classifications",{kind,query:"8528",offset:0}),{kind,query:"8528",offset:0});assert.throws(()=>partnerPayload("partner_classifications",{kind:"CEST",query:"",offset:-1}),/INVALID_FIELD/);assert.throws(()=>partnerPayload("partner_classifications",{kind:"unknown",query:"",offset:0}),/INVALID_FIELD/);});

test("classification descriptions do not repeat codes, preserve descriptive aliases and CEST metadata",async()=>{const {classificationEntry}=await import("./partner-management.mjs");assert.equal(classificationEntry({code:"85287200",label:"85287200",name:"Aparelhos de televisão em cores"}).label,"Aparelhos de televisão em cores");assert.equal(classificationEntry({code:"85287200",label:"8528.72.00"}).label,null);const c=classificationEntry({code:"2100100",descricao:"Televisores",ncm:"85287200",status:"historical"});assert.equal(c.label,"Televisores");assert.equal(c.ncm,"85287200");assert.equal(c.status,"historical");});

test("catalog archival requires confirmed kind, identity and revision without editing fiscal fields",()=>{const body={confirm:true,kind:"NFSE",id:"service-1",expectedUpdatedAt:"2026-12-02T12:00:00Z"};for(const kind of ["55","NFSE","customer"])assert.deepEqual(partnerPayload("partner_catalog_archive",{...body,kind}),{kind,id:body.id,expected_updated_at:body.expectedUpdatedAt,confirmed:true,data:{active:false}});for(const extra of [{confirm:false},{kind:"unknown"},{expectedUpdatedAt:""},{id:""}])assert.throws(()=>partnerPayload("partner_catalog_archive",{...body,...extra}),/CONFIRMATION_REQUIRED/);});
test("profile list preserves validity and responsible party",async()=>{const provider={emission:async({operation})=>operation==="partner_capabilities"?{operations:["partner_profile_list"]}:{profiles:[{id:"p1",model:"55",version:2,label:"Venda",valid_from:"2026-12-01",valid_until:"2027-01-01",responsible:"Fiscal"}]}};const r=await handlePartnerManagement({action:"partner_profile_list",body:{},company:2541,environment:2,provider});assert.equal(r.entries[0].validUntil,"2027-01-01");assert.equal(r.entries[0].responsible,"Fiscal");});

test("partner profile writes require a complete confirmed revision",()=>{assert.throws(()=>partnerPayload("partner_profile_save",{model:"55",fields:{},expectedVersion:1}),/CONFIRMATION_REQUIRED/);assert.throws(()=>partnerPayload("partner_profile_save",{model:"65",fields:{},expectedVersion:1,confirm:true}),/INVALID_MODEL/);assert.deepEqual(partnerPayload("partner_profile_save",{model:"55",fields:{},expectedVersion:1,confirm:true}),{model:"55"});});
test("unrecognized profile options never reach profile save",async()=>{let writes=0;const provider={emission:async({operation})=>{if(operation==="partner_capabilities")return {operations:["partner_profile_options","partner_profile_save"]};if(operation==="partner_profile_options")return {company:{cnpj:"12345678901234"},environment:2,model:"55",fiscal_admin:true,expected_version:1,fields:{model:"55",series:"889",next_number:"1",operation_confirmed:true,fiscal_confirmed:true,numbering_confirmed:true,unknown:"x"}};writes++;return {};}};await assert.rejects(handlePartnerManagement({action:"partner_profile_save",body:{model:"55",fields:{},expectedVersion:1,confirm:true},company:2541,environment:2,provider,cnpj:"12345678901234"}),/SCHEMA_UNVERIFIED/);assert.equal(writes,0);});

test("catalog mutation is confirmed only by matching readback without repeating writes",async()=>{
 let writes=0,reads=0;
 const provider={emission:async({operation,payload})=>{
  if(operation==="partner_capabilities")return {operations:["partner_catalog_save","partner_catalog_search"]};
  if(operation==="partner_catalog_save"){writes++;return {entry:{id:"p1",catalog_code:product.catalog_code}};}
  assert.equal(operation,"partner_catalog_search");assert.equal(payload.kind,"55");reads++;
  return {entries:[{id:"p1",updated_at:"2026-12-09T12:00:00Z",active:true,...product}]};
 }};
 const input={action:"partner_product_create",body:{confirm:true,product},company:2541,environment:2,provider};
 assert.equal((await handlePartnerManagement(input)).verified,true);
 assert.equal(writes,1);assert.equal(reads,1);
 const unknown={emission:async args=>args.operation==="partner_catalog_search"?{entries:[]}:provider.emission(args)};
 const result=await handlePartnerManagement({...input,provider:unknown});
 assert.equal(result.accepted,true);assert.equal(result.verified,false);assert.equal(writes,2);
});
