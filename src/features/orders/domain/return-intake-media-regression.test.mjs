import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = path => readFileSync(path,"utf8");
const rulesPath = "src/features/orders/domain/order-rules.ts";
const repositoryPath = "src/features/orders/infrastructure/order-rules-validation.repository.ts";
const rulesCode = (await transformWithEsbuild(read(rulesPath),rulesPath,{loader:"ts"})).code;
const rulesUrl = "data:text/javascript;base64,"+Buffer.from(rulesCode).toString("base64");
const rules = await import(rulesUrl);

test("retorno lê fotos da raiz na mesma empresa; OS comum lê as próprias fotos",async()=>{
 const calls=[];
 const config=rules.resolveRules([]);
 let order={order_rules_snapshot:config,customer_notes:"Defeito",diagnosis:"Falha",solution:"Reparo",return_root_id:"raiz"};
 let media=[{sort_order:500}];
 const supabase={from(table){
  const q={select(){return q},eq(key,value){calls.push([table,key,value]);return q},gte(key,value){calls.push([table,key,value]);return q},lt(key,value){calls.push([table,key,value]);return q},single:async()=>({data:order,error:null}),then(resolve){resolve({data:media,error:null})}};
  return q;
 }};
 const mockKey=Symbol.for("return-intake-media-regression.supabase");
 globalThis[mockKey]=supabase;
 let source=read(repositoryPath).replace('import { supabase } from "@/lib/supabase";','const supabase=globalThis[Symbol.for("return-intake-media-regression.supabase")];').replace('"../domain/order-rules"',JSON.stringify(rulesUrl));
 let assertOrderRulesForStage;
 try {
  const code=(await transformWithEsbuild(source,repositoryPath,{loader:"ts"})).code;
  ({assertOrderRulesForStage}=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64")));
 } finally { delete globalThis[mockKey]; }
 await assertOrderRulesForStage("empresa-a","retorno","finish");
 assert.ok(calls.some(c=>c[0]==="service_order_media"&&c[1]==="service_order_id"&&c[2]==="raiz"));
 assert.ok(calls.some(c=>c[0]==="service_order_media"&&c[1]==="organization_id"&&c[2]==="empresa-a"));
 assert.ok(calls.some(c=>c[0]==="service_order_media"&&c[1]==="sort_order"&&c[2]===1000));
 calls.length=0;order={...order,return_root_id:null};media=[];
 await assert.rejects(assertOrderRulesForStage("empresa-a","normal","finish"),/Foto da etiqueta/);
 assert.ok(calls.some(c=>c[0]==="service_order_media"&&c[1]==="service_order_id"&&c[2]==="normal"));
 order={...order,return_root_id:"raiz",diagnosis:""};media=[{sort_order:500}];
 await assert.rejects(assertOrderRulesForStage("empresa-a","retorno","finish"),/Diagnóstico/);
});

test("SQL mantém o isolamento e não desativa as regras de foto",()=>{
 const sql=read("supabase/migrations/20261228202432_return_reuse_root_intake_media.sql");
 assert.match(sql,/where service_order_id=coalesce\(v_order.return_root_id,p_order_id\) and organization_id=p_org;/);
 assert.match(sql,/Unexpected validate_order_rules_v1 definition/);
});

test("editor técnico tem linhas divididas, três campos e lixeira padrão",async()=>{
 const file="src/features/orders/presentation/OrderTechnicalCatalogField.tsx";
 const source=read(file);
 assert.ok((await transformWithEsbuild(source,file,{loader:"tsx"})).code);
 assert.match(source,/divide-y divide-border rounded-lg border border-border/);
 assert.match(source,/lg:grid-cols-\[minmax\(0,1fr\)_minmax\(0,1fr\)_minmax\(0,1fr\)_auto\]/);
 assert.match(source,/<AdminIconButton type="button" variant="danger" title="Excluir diagnóstico"/);
 assert.match(source,/<Trash2 size=\{15\}/);
 assert.match(source,/commit\(parsed.pairs.filter\(\(_,i\)=>i!==index\)\)/);
});
