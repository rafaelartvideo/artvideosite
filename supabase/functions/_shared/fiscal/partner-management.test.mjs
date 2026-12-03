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
