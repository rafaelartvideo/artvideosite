import test from "node:test";
import assert from "node:assert/strict";
import {normalizeGtin,projectGtin,lookupGtin} from "./gtin-lookup.mjs";
import {tenantPermission,tenantFiscalActions} from "./tenant-workspace.mjs";
import {createFiscontroleProvider} from "./fiscontrole-provider.mjs";

const gtin="7894900011517";
const found={gtin,found:true,status_code:"9490",status_message:"ok",description:"Refrigerante",ncm:"22021000",cest:["0300700"],source:"SVRS"};
test("GTIN exige tamanho e dígito verificador válidos",()=>{
 assert.equal(normalizeGtin(" 789-4900011517 "),gtin);
 assert.equal(normalizeGtin("96385074"),"96385074");
 for(const value of ["7894900011518","123","ABC4900011517","",null,7894900011517])assert.equal(normalizeGtin(value),null);
});
test("a resposta é reduzida a descrição, NCM e CEST do próprio GTIN",()=>{
 const result=projectGtin({...found,icms_rate:"18",certificate:"x"},gtin);
 assert.deepEqual(result,{gtin,found:true,statusCode:"9490",statusMessage:"ok",description:"Refrigerante",ncm:"22021000",cest:["0300700"],source:"SVRS"});
 assert.equal(projectGtin({...found,gtin:"96385074"},gtin),null);
 assert.deepEqual(projectGtin({gtin,found:false,status_code:"9498"},gtin).cest,[]);
});
test("consulta usa a rota do provedor como leitura em produção",async()=>{
 const requests=[];
 const provider=createFiscontroleProvider({token:"t",fetchImpl:async(url,init)=>{requests.push({url,body:JSON.parse(init.body)});return new Response(JSON.stringify({ok:true,data:found}),{status:200,headers:{"content-type":"application/json"}});}});
 const result=await lookupGtin({provider,company:2,gtin});
 assert.equal(result.ncm,"22021000");
 assert.match(requests[0].url,/\/emissao-api\/v1\/product_gtin$/);
 assert.deepEqual(requests[0].body,{company:2,environment:1,payload:{gtin}});
});
test("falhas do provedor viram códigos legíveis",async()=>{
 const failing=status=>({emission:async()=>{throw Object.assign(Error("x"),{status});}});
 for(const [status,code] of [[422,"INVALID_GTIN"],[403,"FISCAL_GTIN_NOT_AUTHORIZED"],[429,"FISCAL_GTIN_RATE_LIMITED"],[503,"FISCAL_GTIN_UNAVAILABLE"]]){
  await assert.rejects(()=>lookupGtin({provider:failing(status),company:2,gtin}),new RegExp(code));
 }
 await assert.rejects(()=>lookupGtin({provider:{emission:async()=>({})},company:2,gtin}),/FISCAL_GTIN_UNAVAILABLE/);
});
test("consulta exige acesso fiscal e gestão das configurações",()=>{
 assert.ok(tenantFiscalActions.includes("product_gtin"));
 const only=keys=>key=>keys.includes(key);
 assert.equal(tenantPermission("product_gtin",only(["fiscal.documents.view"])),false);
 assert.equal(tenantPermission("product_gtin",only(["fiscal.settings.manage"])),false);
 assert.equal(tenantPermission("product_gtin",only(["fiscal.documents.view","fiscal.settings.manage"])),true);
});
