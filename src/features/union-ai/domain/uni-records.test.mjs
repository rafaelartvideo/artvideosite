// Registros da OS oferecidos ao Uni e o catálogo de recursos contratáveis.
import test from "node:test";
import assert from "node:assert/strict";
import {functionModule} from "./uni-function-modules.mjs";

const records=await functionModule("uni-records.ts");
const licensing=await functionModule("uni-licensing.ts");
const tools=await functionModule("uni-tools.ts");
const ORG="0ab78b69-3448-4e1f-93b5-3893031d57b0",ORDER="11111111-1111-4111-8111-111111111111",USER="22222222-2222-4222-8222-222222222222";

function client(tables,seen=[]){
 return {async rpc(name,args){
  seen.push({table:"rpc:"+name,filters:{...args}});
  return tables["rpc:"+name]==="error"?{data:null,error:{message:"x"}}:{data:tables["rpc:"+name]||[],error:null};
 },from(table){
  const filters={};const query={};
  let columns="";query.select=value=>{columns=String(value);return query;};query.limit=()=>query;query.order=()=>query;
  query.eq=(column,value)=>{filters[column]=value;return query;};
  query.in=(column,values)=>{filters[column]=values;return query;};
  const result=()=>{
   seen.push({table,filters:{...filters},columns});
   if(tables[table]==="error")return {data:null,error:{message:"x"}};
   return {data:tables[table]||[],error:null};
  };
  query.maybeSingle=async()=>({data:result().data?.[0]||null,error:null});
  query.then=(ok,fail)=>Promise.resolve(result()).then(ok,fail);
  return query;
 }};
}
const media=(path,mime="image/jpeg",bucket="service-images")=>({file_name:path,mime_type:mime,bucket_id:bucket,storage_path:path,file_size:1000,created_at:"2026-12-01T10:00:00Z"});
const TABLES={
 service_orders:[{id:ORDER,os_number:"OS-10"}],
 service_order_media:[{id:"a1",sort_order:0,media:media("sintoma.jpg")},{id:"a2",sort_order:500,media:media("etiqueta.jpg")},{id:"a3",sort_order:1000,media:media("solucao.jpg")}],
 service_order_situation_media:[{id:"b1",attachment_type:{name:"Evidência de entrega"},media:media("entrega.jpg")},{id:"b2",attachment_type:{name:"Laudo"},media:media("laudo.pdf","application/pdf")}],
 financial_entries:[{id:"e1",description:"Peça"}],
 financial_attachments:[{id:"f1",financial_entry_id:"e1",storage_bucket:"financial-documents",storage_path:"r.pdf",file_name:"recibo.pdf",mime_type:"application/pdf",size_bytes:10}],
 order_invoice_usages:[{import_id:"i1"}],
 order_invoice_imports:[{id:"i1",pdf_path:"nf.pdf",xml_path:"nf.xml",imported_at:"2026-12-02T10:00:00Z"}],
 "rpc:list_order_service_task_photos_v1":[{id:"t1",item_id:"s1",path:"org/s1/foto.webp",created_at:"2026-12-03T10:00:00Z"}],
};
const load=(permissions,extra={},seen=[])=>records.loadOrderRecords({db:client({...TABLES,...extra},seen),userClient:client({...TABLES,...extra},seen),organizationId:ORG,userId:USER,orderId:ORDER,
 permissions:new Set(permissions),invoiceLookup:true});

test("os registros vêm agrupados pela origem e sempre filtrados pela empresa",async()=>{
 const seen=[];
 const found=await load(["orders.view","orders.details.view","orders.edit","finance.documents.view"],{},seen);
 const groups=Object.fromEntries(found.records.map(r=>[r.name,r.group]));
 assert.equal(groups["sintoma.jpg"],"symptom");
 assert.equal(groups["etiqueta.jpg"],"label");
 assert.equal(groups["solucao.jpg"],"solution");
 assert.equal(groups["entrega.jpg"],"evidence");
 assert.equal(groups["laudo.pdf"],"documents");
 assert.equal(groups["recibo.pdf"],"receipts");
 assert.equal(groups["DANFE.pdf"],"invoices");
 assert.equal(found.order.number,"OS-10");
 for(const call of seen)if(call.table!=="service_order_solution_attempt_media"&&!call.table.startsWith("rpc:"))assert.equal(call.filters.organization_id,ORG,call.table);
 // Nomes conferidos no banco: a tabela das fotos do técnico não tem leitura direta e a nota usa imported_at.
 assert.equal(groups["Foto do técnico 1"],"technician");
 assert.ok(!seen.some(call=>call.table==="service_order_item_task_photos"));
 assert.deepEqual(seen.find(call=>call.table==="rpc:list_order_service_task_photos_v1").filters,{p_service_order_id:ORDER});
 assert.match(seen.find(call=>call.table==="order_invoice_imports").columns,/imported_at/);
 assert.equal(found.records.find(r=>r.name==="DANFE.pdf").date,"2026-12-02T10:00:00Z");
});

test("sem a permissão da origem os registros nem são consultados",async()=>{
 const seen=[];
 const found=await load(["orders.view","orders.details.view"],{},seen);
 assert.ok(!found.records.some(r=>["receipts","invoices","signatures"].includes(r.group)));
 assert.ok(!seen.some(call=>["financial_entries","order_invoice_usages","document_signature_requests"].includes(call.table)));
 await assert.rejects(load(["orders.view"]),records.RecordsDenied);
 await assert.rejects(load(["orders.view","orders.details.view"],{service_orders:[]}),/não disponível/);
});

test("uma origem com falha é informada sem esconder as demais",async()=>{
 const found=await load(["orders.view","orders.details.view"],{service_order_situation_media:"error"});
 assert.deepEqual(found.unavailable,["Documentos da OS"]);
 assert.ok(found.records.some(r=>r.name==="sintoma.jpg"));
});

test("vídeo não é analisado, o XML da nota perde os dados do comprador e o limite é respeitado",async()=>{
 assert.equal(records.recordType("","x.mp4").type,"video");
 const xml="<NFe><emit><xNome>Loja</xNome><CNPJ>1</CNPJ></emit><dest><xNome>Maria</xNome><CPF>123</CPF></dest><det><xProd>TV</xProd></det></NFe>";
 const clean=records.redactInvoiceXml(xml);
 assert.ok(clean.includes("TV")&&clean.includes("Loja"));
 assert.ok(!clean.includes("Maria")&&!clean.includes("123")&&!clean.includes("<CNPJ>"));
 const storage={storage:{from:()=>({download:async()=>({data:new Blob([new Uint8Array(9_000_000)]),error:null})})}};
 await assert.rejects(records.recordParts({db:storage,userClient:storage},[{type:"image",name:"a",origin:"x",bucket:"b",path:"p",mime:"image/jpeg",size:null}]),records.RecordsInvalid);
 await assert.rejects(records.recordParts({db:storage,userClient:storage},[{type:"video",name:"v",origin:"x",bucket:"b",path:"p"}]),/não pode ser analisado/);
});

test("nada que gere custo novo entra ligado e a empresa só restringe o que foi contratado",()=>{
 const features=licensing.effectiveFeatures({allow_advanced:false},USER);
 for(const key of ["read_aloud","realtime_voice","document_analysis","advanced_models","web_search"])assert.equal(features[key],false,key);
 for(const key of ["chat_text","dictation","image_analysis","finance_query"])assert.equal(features[key],true,key);
 const entitlement={features:{realtime_voice:true},company_rules:{disabled:["dictation"],users:{finance_query:[],realtime_voice:[USER]}}};
 const mine=licensing.effectiveFeatures(entitlement,USER);
 assert.equal(mine.realtime_voice,true);
 assert.equal(mine.dictation,false);
 assert.equal(mine.finance_query,false);
 assert.equal(licensing.effectiveFeatures(entitlement,"outro").realtime_voice,false);
 assert.match(licensing.featureDenial(entitlement,USER,"dictation"),/não liberado/);
 assert.match(licensing.featureDenial(entitlement,USER,"read_aloud"),/não contratado/);
 const clean=licensing.cleanCompanyRules({disabled:["inexistente","dictation"],users:{read_aloud:[USER],realtime_voice:[USER,"estranho"]}},entitlement,new Set([USER]));
 assert.deepEqual(clean,{disabled:["dictation"],users:{realtime_voice:[USER]},limits:{}});
 const limited=licensing.cleanCompanyRules({limits:{monthly_budget_usd:100,daily_request_limit:10.9,voice_monthly_minutes:-1}},{monthly_budget_usd:5,daily_request_limit:40,voice_monthly_minutes:30},new Set());
 assert.deepEqual(limited.limits,{monthly_budget_usd:5,daily_request_limit:10});
 // Exceção da empresa vale sobre o plano.
 const plan={plan_features:{read_aloud:true,realtime_voice:true},features:{read_aloud:false}};
 assert.equal(licensing.licensedFeatures(plan).realtime_voice,true);
 assert.equal(licensing.licensedFeatures(plan).read_aloud,false);
});

test("ferramenta de recurso não contratado não é oferecida nem executada",async()=>{
 const permissions=new Set(["finance.payables.view","finance.receivables.view"]);
 const off=licensing.effectiveFeatures({features:{finance_query:false}},USER);
 assert.ok(tools.availableTools(permissions).some(t=>t.name==="consultar_financeiro"));
 assert.ok(!tools.availableTools(permissions,off).some(t=>t.name==="consultar_financeiro"));
 const outcome=await tools.runTool({permissions,features:off},"consultar_financeiro","{}");
 assert.equal(outcome.label,"Consulta não autorizada");
 for(const name of tools.availableTools(new Set(["orders.view","orders.details.view","orders.create","orders.edit","customers.view","inventory.view","products.view","finance.payables.view","finance.payables.create","field_tracking.view","uni.knowledge.read","uni.knowledge.manage","orders.history.create"])).map(t=>t.name))
  assert.ok(tools.TOOL_FEATURE[name],name+" sem recurso associado");
});
