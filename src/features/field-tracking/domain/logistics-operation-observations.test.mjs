import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";
import { getOperationObservations } from "./logistics-operation-observations.mjs";

test("observação do motorista da coleta permanece depois que a assistência recebe",()=>{
 const job={kind:"pickup",status:"received",notes:"Conferido na assistência",events:[
   {status:"collected",notes:"  Cliente informou defeito adicional.\nControle entregue.  ",source:"driver_app",at:"2026-12-29T10:00:00Z",actor:"motorista"},
   {status:"received",notes:"Conferido na assistência",actor:"recepcao"}
 ]};
 assert.deepEqual(getOperationObservations(job),[{text:"Cliente informou defeito adicional.\nControle entregue.",at:"2026-12-29T10:00:00Z",actor:"motorista",fromDriverApp:true}]);
});
test("entrega registra observação própria sem misturar reagendamento/cancelamento",()=>{
 const job={kind:"delivery",status:"delivered",notes:"Entregue à mãe",events:[
   {status:"assigned",action:"rescheduled",notes:"Chuva"},
   {status:"delivered",notes:"Entregue à mãe",source:"driver_app"},
   {status:"delivered",action:"edited",notes:"Outra informação"}
 ]};
 assert.deepEqual(getOperationObservations(job).map(x=>x.text),["Entregue à mãe"]);
 assert.deepEqual(getOperationObservations({kind:"pickup",status:"received",notes:"Nota da recepção"}),[]);
 assert.deepEqual(getOperationObservations({kind:"delivery",status:"cancelled",notes:"Cancelado"}),[]);
 assert.deepEqual(getOperationObservations({kind:"delivery",status:"delivered",notes:"  "}),[]);
 assert.deepEqual(getOperationObservations({kind:"delivery",status:"delivered",notes:"Nota antiga"}).map(x=>x.text),["Nota antiga"]);
});
test("observações aparecem no resumo da OS, histórico e detalhes de logística",async()=>{
 const workspace=readFileSync("src/features/field-tracking/presentation/LogisticsJobsWorkspace.tsx","utf8");
 const repo=readFileSync("src/features/field-tracking/infrastructure/logistics-jobs.repository.ts","utf8");
 assert.match(workspace,/<LogisticsOperationObservations job=\{latest\}/);
 assert.match(workspace,/<LogisticsOperationObservations job=\{detail\}/);
 assert.match(workspace,/<LogisticsOperationObservations job=\{job\}/);
 assert.match(repo,/const orderHistoryFields=fields\+"[^"]*events"/);
 assert.match(repo,/select\(orderHistoryFields,\{count:"exact"\}\)/);
 assert.ok((await transformWithEsbuild(workspace,"LogisticsJobsWorkspace.tsx",{loader:"tsx"})).code);
 assert.ok((await transformWithEsbuild(repo,"logistics-jobs.repository.ts",{loader:"ts"})).code);
});
test("aviso de bloqueio de conclusão aparece no cabeçalho sem duplicar no conteúdo",async()=>{
 const modal=readFileSync("src/features/orders/presentation/OrderCompletionModal.tsx","utf8");
 const section=readFileSync("src/features/orders/presentation/OrderCompletionPaymentSection.tsx","utf8");
 assert.match(modal,/<Section title="Evidências de conclusão" actions=\{[\s\S]*?description=\{completion.paymentProofRequirementError \? <span role="alert"/);
 assert.doesNotMatch(section,/role="alert"[^\n]*\{completion.paymentProofRequirementError\}/);
 assert.ok((await transformWithEsbuild(modal,"OrderCompletionModal.tsx",{loader:"tsx"})).code);
 assert.ok((await transformWithEsbuild(section,"OrderCompletionPaymentSection.tsx",{loader:"tsx"})).code);
});
