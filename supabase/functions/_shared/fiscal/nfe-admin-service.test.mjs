import test from "node:test";
import assert from "node:assert/strict";
import {normalizeNfeProfiles,selectNfeProfile,describeNfeProductSchema} from "./nfe-admin-service.mjs";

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
