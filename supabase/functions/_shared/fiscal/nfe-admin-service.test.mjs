import test from "node:test";
import assert from "node:assert/strict";
import {normalizeNfeProfiles,selectNfeProfile,describeNfeProductSchema,projectNfseReview,buildNfsePreparationPayload,projectGoodsPreparation,buildGoodsPreparationPayload} from "./nfe-admin-service.mjs";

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
