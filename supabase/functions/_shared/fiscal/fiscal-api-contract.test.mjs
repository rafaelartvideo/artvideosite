import test from "node:test";import assert from "node:assert/strict";import {readStoredEmission,verifiedFiscalFile,projectCatalogTaxData,catalogCoverage} from "./fiscal-api-contract.mjs";import {tenantPermission} from "./tenant-workspace.mjs";
const id="11111111-2222-4333-8444-555555555555",cnpj="12345678000199";
const error=status=>Object.assign(Error("provider"),{name:"FiscalProviderError",status});
test("stored files and detail fallback never trigger a fiscal write",async()=>{
 const calls=[];const provider={emission:async x=>{calls.push(x);if(calls.length===1)throw error(503);return {ok:true}}};
 await readStoredEmission(provider,{company:2541,environment:1,id,kind:"event",sequence:2});
 assert.deepEqual(calls.map(x=>x.operation),["download","panel_download"]);assert.deepEqual(calls[1].payload,{id,kind:"event",sequence:2});assert.equal(calls[1].environment,1);
});
test("forbidden response and invalid event sequence are not retried",async()=>{
 let calls=0;const provider={emission:async()=>{calls++;throw error(403)}};
 await assert.rejects(readStoredEmission(provider,{company:2541,environment:1,id}),/provider/);
 await assert.rejects(readStoredEmission(provider,{company:2541,environment:1,id,kind:"event",sequence:0}),/INVALID_FILE_KIND/);assert.equal(calls,1);
});
test("event file checks digest and mime before returning original bytes",async()=>{
 const xml="<procEventoNFe><evento/></procEventoNFe>",bytes=new TextEncoder().encode(xml),checksum=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
 const file={content_base64:btoa(xml),checksum,mime:"application/xml"};
 assert.equal((await verifiedFiscalFile(file,"event","evento.xml")).contentBase64,file.content_base64);
 await assert.rejects(verifiedFiscalFile({...file,checksum:"0".repeat(64)},"event","evento.xml"),/CHECKSUM/);
 await assert.rejects(verifiedFiscalFile({...file,mime:"text/html"},"event","evento.xml"),/UNRECOGNIZED/);
});
test("catalog uses explicit codes and preserves only recognized tax values",()=>{
 const profiles=[{id:"p",version:2,model:"55",products:[{code:"abc",NCM:"85299020",cfop:"5102",csc:"SECRET",password:"private"},{id:1,ncm:"12345678"}]},{id:"s",version:1,model:"NFSE",service:{cNBS:"120018100",cTribNac:"140201"}}];
 const rows=projectCatalogTaxData(profiles);assert.equal(rows.length,2);assert.deepEqual(rows[0].productFields,{NCM:"85299020",cfop:"5102"});assert.equal(rows[1].serviceFields.cNBS,"120018100");
 assert.equal(catalogCoverage({company:{id:2541,cnpj},environment:1,profiles},rows,2541,cnpj,1).matchesBootstrap,true);
 assert.throws(()=>catalogCoverage({company:{id:2542,cnpj},profiles},rows,2541,cnpj,1),/EMITTER_ID_MISMATCH/);
});
test("event downloads require explicit download permission; bulk linking requires fiscal settings permission",()=>{
 const p=new Set(["fiscal.documents.view","fiscal.homologation.events","fiscal.homologation.issue"]);
 assert.equal(tenantPermission("nfe_event_download",k=>p.has(k)),false);p.add("fiscal.documents.download");assert.equal(tenantPermission("nfe_event_download",k=>p.has(k)),true);
 assert.equal(tenantPermission("catalog_link_bulk_save",k=>p.has(k)),false);p.add("fiscal.settings.manage");assert.equal(tenantPermission("catalog_link_bulk_save",k=>p.has(k)),true);
});
