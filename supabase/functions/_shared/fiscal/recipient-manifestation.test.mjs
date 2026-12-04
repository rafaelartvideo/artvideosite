import test from "node:test";import assert from "node:assert/strict";
import {buildManifestation,validNfeKey,serviceCredentials,submitManifestation,verifyRecipient,mergeManifestationHistory,canSendManifestation} from "./recipient-manifestation.mjs";
import {tenantPermission} from "./tenant-workspace.mjs";
const prefix="2826121234567800019955001000000123112345678",rem=[...prefix].reverse().reduce((s,n,i)=>s+Number(n)*(2+i%8),0)%11,key=prefix+String(rem<2?0:11-rem),cnpj="12345678000199";
test("manifestation contract, checksum and justification",()=>{assert.equal(validNfeKey(key),true);assert.deepEqual(buildManifestation({cnpj,key,manifestation:210210}),{cnpj,chaves:[key],manifestacao:210210,justificativa:""});assert.throws(()=>buildManifestation({cnpj,key,manifestation:210240}),/INVALID_MANIFESTATION/);assert.throws(()=>buildManifestation({cnpj,key,manifestation:"210210"}));assert.throws(()=>buildManifestation({cnpj,key:key.slice(0,-1)+(Number(key.at(-1))+1)%10,manifestation:210210}));assert.equal(serviceCredentials('{"dominio":"a","senha":"b","token":"c"}'),null);});
test("service call never combines token and password or treats HTTP 200 as authorization",async()=>{const payload=buildManifestation({cnpj,key,manifestation:210210}),calls=[];const r=await submitManifestation({dominio:"example",senha:"secret"},payload,async(url,options)=>{calls.push({url,options});return {ok:true,status:200}});assert.equal(r.state,"submitted_unverified");assert.equal(calls.length,1);assert.equal(calls[0].options.headers.Authorization,undefined);assert.deepEqual(JSON.parse(calls[0].options.body),{...payload,dominio:"example",senha:"secret"});assert.equal((await submitManifestation({dominio:"a",senha:"b"},payload,async()=>{throw Error("timeout")})).state,"uncertain");});
test("recipient must be verified by exact model and DEST cursor",async()=>{const d={document_type:"nfe",provider_id:23,fiscal_key:key};const provider={listDocuments:async arg=>{assert.deepEqual(arg,{type:"nfe",cnpj,cursor:22,limit:1,filters:{ator:"DEST"}});return {escopo:"xmls_armazenados",data:[{id:23,tipo:"nfe",chave:key}],paginacao:{quantidade:1,ultimo_id:23}}}};assert.equal(await verifyRecipient(provider,d,cnpj),true);await assert.rejects(verifyRecipient({listDocuments:async()=>({data:[]})},d,cnpj));});
test("manifestation permission is explicit",()=>{const p=new Set(["fiscal.documents.view","fiscal.settings.manage"]);assert.equal(tenantPermission("manifestation_send",k=>p.has(k)),false);p.add("fiscal.homologation.events");assert.equal(tenantPermission("manifestation_send",k=>p.has(k)),true);});

test("only authorized science permits a later final manifestation",()=>{
 const local={id:"a",manifestation:210210,state:"submitted_unverified",created_at:"2026-12-01"};
 assert.equal(canSendManifestation([local],210200),false);
 assert.equal(canSendManifestation([local],210210),false);
 const official={id:"b",manifestation:210210,state:"authorized",protocol:"123456789012345",created_at:"2026-12-02",updated_at:"2026-12-02"};
 const merged=mergeManifestationHistory([local],[official]);
 assert.equal(merged.length,1);assert.equal(merged[0].state,"authorized");assert.equal(merged[0].protocol,official.protocol);
 assert.equal(canSendManifestation(merged,210200),true);assert.equal(canSendManifestation(merged,210210),false);
 assert.equal(canSendManifestation([{manifestation:210220,state:"authorized"}],210200),false);
 assert.equal(canSendManifestation([{manifestation:210210,state:"captured_unverified"}],210200),false);
});

import {verifyServiceCredential,resolveServiceCredential} from "./manifestation-service-config.mjs";
test("service credential validation only lists companies and checks exact CNPJ",async()=>{
 const credential={dominio:"example",senha:"service"};let called=false;
 assert.equal(await verifyServiceCredential(credential,cnpj,async(url,opts)=>{called=true;assert.ok(url.endsWith("/listadfe/empresa"));assert.deepEqual(JSON.parse(opts.body),credential);assert.equal(opts.headers.Authorization,undefined);return {ok:true,json:async()=>({empresas:[{cnpj}]})};}),true);assert.equal(called,true);
 assert.equal(await verifyServiceCredential(credential,cnpj,async()=>({ok:true,json:async()=>({empresas:[]})})),false);
 const binding={id:"binding"},account={id:"account",session_revision:2};
 assert.equal(await resolveServiceCredential({rpc:async()=>({data:{managed:true,credential:null}})},binding,account,()=>undefined),null);
 assert.deepEqual(await resolveServiceCredential({rpc:async()=>({data:{managed:true,credential:JSON.stringify(credential)}})},binding,account,()=>undefined),credential);
});

test("normal login follows the documented dominio contract without hashing the password",async()=>{
 const credential={dominio:"operador@example.invalid",senha:"Senha normal! 123"};
 assert.deepEqual(serviceCredentials(JSON.stringify(credential)),credential);
 const payload=buildManifestation({cnpj,key,manifestation:210210});
 const verify=async(url,opts)=>{assert.ok(url.endsWith("/listadfe/empresa"));assert.deepEqual(JSON.parse(opts.body),credential);assert.equal(opts.headers.Authorization,undefined);return {ok:true,json:async()=>({empresas:[{cnpj}]})};};
 assert.equal(await verifyServiceCredential(credential,cnpj,verify),true);
 const result=await submitManifestation(credential,payload,async(url,opts)=>{assert.ok(url.endsWith("/listadfe/nfe/manifestar"));assert.deepEqual(JSON.parse(opts.body),{...payload,...credential});assert.equal(opts.headers.Authorization,undefined);return {ok:true,status:200};});
 assert.equal(result.state,"submitted_unverified");
});
