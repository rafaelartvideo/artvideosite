import test from "node:test";
import assert from "node:assert/strict";
import {nfseCancellationReasons,buildNfseCancelEvent,normalizeNfeProfiles,selectNfeProfile,describeNfeProductSchema,projectNfseReview,buildNfsePreparationPayload,projectGoodsPreparation,buildGoodsPreparationPayload} from "./nfe-admin-service.mjs";

const profile={id:7,version:2,model:"55",label:"Venda de teste"};
test("reads the nested product code from current bootstrap profiles",()=>{
 const rows=normalizeNfeProfiles([{...profile,products:[{code:"7870",description:"Painel de teste"}]}]);
 assert.deepEqual(rows,[{id:7,version:2,model:"55",catalogCode:"7870",label:"Venda de teste",description:"Painel de teste"}]);
 assert.equal(selectNfeProfile(rows,7,2).catalogCode,"7870");
});
test("multiple products require explicit code and never select the first arbitrarily",()=>{
 const rows=normalizeNfeProfiles([{...profile,products:[{catalog_code:"7870"},{catalog_code:"7871"}]}]);
 assert.equal(rows.length,2);
 assert.equal(selectNfeProfile(rows,7,2),null);
 assert.equal(selectNfeProfile(rows,7,2,"7871").catalogCode,"7871");
 assert.equal(selectNfeProfile(rows,7,2,"missing"),null);
 assert.equal(selectNfeProfile(rows,7,3,"7871"),null);
});
test("keeps legacy top-level catalog code and does not use IDs or NCM as codes",()=>{
 assert.equal(normalizeNfeProfiles([{...profile,catalog_code:"7870"}])[0].catalogCode,"7870");
 assert.equal(normalizeNfeProfiles([{...profile,products:[{id:7870,ncm:"85299020"}]}]).length,0);
 assert.equal(normalizeNfeProfiles([{...profile,model:"65",products:[{code:"7870"}]}]).length,0);
 assert.equal(normalizeNfeProfiles([{...profile,products:[{code:"7870",catalog_code:"other"}]}]).length,0);
});
test("unrecognized product fields are diagnosed by key only",()=>{
 const schema=describeNfeProductSchema([{...profile,products:[{unknown_code:"7870",token:"secret-value"}]}]);
 assert.deepEqual(schema,[{model:"55",count:1,productFields:["unknown_code","token"]}]);
 assert.equal(JSON.stringify(schema).includes("secret-value"),false);
});

test("NFS-e review projects only homologation fields without credentials",()=>{
 const options={environment:2,expected_version:3,fiscal_admin:true,state:"pending",fields:{im:"123",iss_rate:"5.0000",series:"53",fiscal_confirmed:false,token:"SECRET",responsible:"Bearer SECRET"},definition:{fields:[{name:"im",required:true}]}};
 const result=projectNfseReview(options);
 assert.equal(result.sections.length,3);
 assert.equal(result.sections[0].fields[0].required,true);
 assert.equal(result.sections[0].fields[0].value,"123");
 assert.equal(result.sections[2].fields.find(f=>f.name==="fiscal_confirmed").value,false);
 assert.equal(result.expectedVersion,3);
 assert.equal(JSON.stringify(result).includes("SECRET"),false);
 assert.equal(projectNfseReview({...options,environment:1}),null);
 assert.equal(projectNfseReview({fields:{im:"123"}}),null);
});

test("NFS-e preparation requires fresh version, four explicit attestations and unchanged numbering",()=>{
 const declarations={municipal_habilitation_declared:true,operation_confirmed:true,fiscal_confirmed:true,numbering_confirmed:true};
 const options={environment:2,fiscal_admin:true,expected_version:3,fields:{series:"53",next_number:"53",service_code:"140201",...Object.fromEntries(Object.keys(declarations).map(k=>[k,false]))}};
 const payload=buildNfsePreparationPayload(options,{...declarations,service_code:"140201"},3,true);
 assert.deepEqual(payload,{model:"NFSE",expected_version:3,fields:{...options.fields,...declarations}});
 assert.throws(()=>buildNfsePreparationPayload(options,declarations,2,true),/VERSION_CHANGED/);
 assert.throws(()=>buildNfsePreparationPayload(options,{},3,true),/CONFIRMATION_REQUIRED/);
 assert.throws(()=>buildNfsePreparationPayload(options,{...declarations,next_number:"1"},3,true),/NUMBERING_LOCKED/);
 assert.throws(()=>buildNfsePreparationPayload(options,{...declarations,token:"secret"},3,true),/SCHEMA_UNRECOGNIZED/);
 assert.throws(()=>buildNfsePreparationPayload({...options,environment:1},declarations,3,true),/CONFIRMATION_REQUIRED/);
});

test("goods preparation separates models and never projects secret values or unknown configuration",()=>{
 const raw={model:"55",environment:2,expected_version:4,fiscal_admin:true,fields:{series:"889",next_number:"8",crt:"1",cfop:"5102",operation_confirmed:false,fiscal_confirmed:false,numbering_confirmed:false}};
 assert.equal(projectGoodsPreparation(raw,"55").canPrepare,true);
 assert.equal(projectGoodsPreparation(raw,"65"),null);
 assert.equal(projectGoodsPreparation({...raw,environment:1},"55"),null);
 assert.equal(projectGoodsPreparation({...raw,model:"65"},"65").canPrepare,false);
 assert.equal(projectGoodsPreparation({...raw,model:undefined},"55").canPrepare,false);
 const withSecret=projectGoodsPreparation({...raw,fields:{...raw.fields,csc:"SECRET",password:"PRIVATE"}},"55");
 assert.equal(withSecret.canPrepare,false);
 assert.equal(JSON.stringify(withSecret).includes("SECRET"),false);
 assert.equal(JSON.stringify(withSecret).includes("PRIVATE"),false);
 const declarations={operation_confirmed:true,fiscal_confirmed:true,numbering_confirmed:true};
 assert.deepEqual(buildGoodsPreparationPayload(raw,"55",{...declarations,cfop:"5102"},4,true),{model:"55",expected_version:4,fields:{...raw.fields,...declarations}});
 assert.throws(()=>buildGoodsPreparationPayload(raw,"55",declarations,3,true),/VERSION_CHANGED/);
 assert.throws(()=>buildGoodsPreparationPayload(raw,"55",{...declarations,next_number:"1"},4,true),/LOCKED_FIELD/);
 assert.throws(()=>buildGoodsPreparationPayload(raw,"55",{},4,true),/NOT_CONFIRMED/);
 assert.throws(()=>buildGoodsPreparationPayload({...raw,model:"65"},"65",declarations,4,true),/NOT_CONFIRMED/);
});

test("observed NF-e options expose actual fiscal scalar fields without treating version as write revision",()=>{
 const raw={version:1,environment:2,saved:true,company:{cnpj:"30349123000101"},expanded:{version:"1",cfops:{sale:{}}},scope:"test",fields:{ie:"123",crt:"1",ncm:"85299020",pis:"99",cest:"2111200",cfop:"5102",unit:"UN",difal:false,cofins:"99",nature:"Venda",origin:"0",series:"889",cbs_rate:"0.9",evidence:"PRIVATE_EVIDENCE",ipi_code:"53",pis_rate:"0",ibs_class:"000001",icms_code:"102",cofins_rate:"0",ibs_uf_rate:"0.1",next_number:"8",responsible:"Contador",valid_until:"2027-10-21",benefit_code:"",ibs_mun_rate:"0",product_code:"7870",product_name:"Painel",final_consumer:"1",fiscal_version:"1",operation_kind:"sale",payment_policy:"cash",recipient_kind:"noncontributor"}};
 const review=projectGoodsPreparation(raw,"55");
 assert.equal(review.providerVersion,1);
 assert.equal(review.expectedVersion,null);
 assert.equal(review.providerSaved,true);
 assert.equal(review.canPrepare,false);
 assert.equal(review.reviewReason,"expanded_contract");
 assert.equal(review.evidencePresent,true);
 const fields=review.sections.flatMap(s=>s.fields);
 assert.equal(fields.length,Object.keys(raw.fields).length-1);
 assert.equal(fields.find(f=>f.name==="icms_code").value,"102");
 assert.equal(fields.find(f=>f.name==="difal").value,false);
 assert.equal(JSON.stringify(review).includes("PRIVATE_EVIDENCE"),false);
 assert.throws(()=>buildGoodsPreparationPayload(raw,"55",{},1,true),/NOT_CONFIRMED/);
});

test("NFC-e never displays shared NF-e preparation when model identity is absent or mismatched",()=>{
 const raw={environment:2,version:10,saved:true,expanded:{},fields:{series:"889",crt:"1"}};
 assert.equal(projectGoodsPreparation(raw,"65"),null);
 assert.equal(projectGoodsPreparation({...raw,model:"55"},"65"),null);
 assert.equal(projectGoodsPreparation({...raw,model:"65"},"65").canPrepare,false);
 assert.equal(projectGoodsPreparation(raw,"55").providerVersion,10);
});

test("NFS-e municipality options require explicit declarations and reject reference-only reasons",()=>{
 const note={model:"NFSE",environment:1,provider:"webiss",available_events:["cancel"],event_options:{model:"NFSE",environment:1,provider:"webiss",cancel:{supported:true,available:true,blocking_reasons:[],reason_codes_status:"enabled",reason_codes:[{code:"1",name:"Erro na emissão"},{code:"2",name:"Serviço não prestado"},{code:"4",name:"Duplicidade"},{code:"9",name:"Outros"}]}}};
 const reasons=nfseCancellationReasons(note,"2800308");
 assert.deepEqual(reasons.map(r=>r.code),["1","2","4"]);
 const body={attest:true,municipalRequirementsConfirmed:true,eventText:"Justificativa administrativa confirmada"};
 assert.deepEqual(buildNfseCancelEvent(reasons[0],body),{text:body.eventText,reason_code:1,municipal_requirements_confirmed:true});
 assert.throws(()=>buildNfseCancelEvent(reasons[1],body),/FISCAL_EVENT_NOT_AVAILABLE/);
 assert.equal(buildNfseCancelEvent(reasons[1],{...body,operationNotCompleted:true}).operation_not_completed,true);
 assert.throws(()=>buildNfseCancelEvent(reasons[2],{...body,municipalRequirementsConfirmed:false}),/FISCAL_EVENT_NOT_AVAILABLE/);
 assert.throws(()=>buildNfseCancelEvent(reasons[0],{...body,eventText:"é".repeat(128)}),/FISCAL_EVENT_NOT_AVAILABLE/);
 note.event_options.cancel.reason_codes_status="reference_only_not_enabled";
 assert.deepEqual(nfseCancellationReasons(note,"2800308"),[]);
 note.event_options.cancel.reason_codes_status="enabled";
 note.provider=note.event_options.provider="national";
 const national=nfseCancellationReasons(note,"9999999").find(r=>r.code==="9");
 assert.ok(national);
 assert.deepEqual(buildNfseCancelEvent(national,{...body,operationNotCompleted:true}),{text:body.eventText,reason_code:"9",operation_not_completed:true});
});
