import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";
const source=readFileSync("src/features/orders/domain/order-label-print.ts","utf8");
async function render(order,numberMode) {
  const built=await transformWithEsbuild(source,"order-label-print.ts",{loader:"ts",format:"esm"});
  const module=await import("data:text/javascript;base64,"+Buffer.from(built.code).toString("base64"));
  const original=globalThis.window;
  const writes=[];
  globalThis.window={localStorage:{getItem:()=>null}};
  try {
    module.renderServiceOrderLabel({document:{
      open(){},write(html){writes.push(html);},close(){}
    }},order,undefined,numberMode);
  }finally{
    if(original===undefined)delete globalThis.window;
    else globalThis.window=original;
  }
  assert.equal(writes.length,1);
  return writes[0];
}
test("OS com número externo permite ambos os números ou somente a externa antes da impressão",async()=>{
  const html=await render({os_number:"00126",external_os_number:"EX-0087"});
  assert.match(html,/name="number-mode" value="both" checked/);
  assert.match(html,/OS interna \+ externa/);
  assert.match(html,/name="number-mode" value="external-only"/);
  assert.match(html,/Somente OS externa/);
  assert.match(html,/sheet\.classList\.toggle\("external-only"/);
  assert.match(html,/\.sheet\.external-only \.order-number \{ display: none; \}/);
  assert.match(html,/\.sheet\.external-only \.external/);
  assert.match(html,/OS 00126/);
  assert.match(html,/EX-0087/);
  assert.doesNotMatch(html,/window\.addEventListener\("load", function \(\) \{ window\.focus\(\); window\.print\(\); \}\)/);
  assert.match(html,/printButton\.addEventListener\("click"/);
  assert.equal((html.match(/data-index="[123]"/g)||[]).length,3);
  assert.match(html,/@page \{ size: 104mm 23mm; margin: 0; \}/);
});
test("Sem OS externa mantém impressão automática e nenhuma escolha adicional",async()=>{
  const html=await render({os_number:"00126",external_os_number:"  "});
  assert.doesNotMatch(html,/name="number-mode"/);
  assert.doesNotMatch(html,/Somente OS externa/);
  assert.match(html,/window\.addEventListener\("load", function \(\) \{ window\.focus\(\); window\.print\(\); \}\)/);
  assert.match(html,/OS 00126/);
  assert.equal((html.match(/data-index="[123]"/g)||[]).length,3);
});
test("Caracteres do número externo são escapados no HTML",async()=>{
  const html=await render({os_number:"1",external_os_number:"<& EX-39"});
  assert.match(html,/&lt;&amp; EX-39/);
  assert.doesNotMatch(html,/class="external"[^>]*><&/);
});

test("modo explícito do CRM imprime sem segunda escolha",async()=>{
 const order={os_number:"00126",external_os_number:"EX-0087"};
 const both=await render(order,"both"),external=await render(order,"external-only");
 assert.doesNotMatch(both,/name="number-mode"/);
 assert.match(both,/class="sheet" id="sheet"/);
 assert.match(external,/class="sheet external-only" id="sheet"/);
 for(const html of [both,external])assert.match(html,/window\.addEventListener\("load", function \(\) \{ window\.focus\(\); window\.print\(\); \}\)/);
 const direct=readFileSync("src/features/print-center/application/print-order-label-direct.ts","utf8");
 assert.doesNotMatch(direct,/window\.confirm/);
 const page=readFileSync("src/features/orders/presentation/OrderDetailsPage.tsx","utf8");
 assert.match(page,/fiscalOrderAccess = Boolean\(detail\?\.completed_at/);
 assert.match(page,/enabled:Boolean\(visible&&printMenuOpen&&canPrintFiscalFiles&&detail\?\.id\)/);
});


test("descarte, devolução e retorno conservam os dois números em três linhas",async()=>{
 const examples=[
  [{service_type:{is_disposal:true}},"DESCARTE"],
  [{closure_outcome:"disposal_confirmed"},"DESCARTE"],
  [{situation:{name:"Aguardando retirada sem reparo"}},"DEVOLUÇÃO"],
  [{situation:{name:"Equipamento Devolvido Sem Reparo"}},"DEVOLUÇÃO"],
  [{situation:{slug:"equipamento-devolvido-sem-reparo"}},"DEVOLUÇÃO"],
  [{closure_outcome:"returned_unrepaired",return_root_id:"root"},"DEVOLUÇÃO"],
  [{closure_outcome:"rejected_quote_return"},"DEVOLUÇÃO"],
  [{return_root_id:"root",return_sequence:1},"RETORNO"]
 ];
 for(const [fields,heading] of examples){
  const order={os_number:"709R1",external_os_number:"EXT-123",...fields};
  const html=await render(order,"external-only");
  assert.match(html,new RegExp('special-line[^>]*>'+heading+'</div>.*special-line[^>]*>OS 709R1</div>.*special-line[^>]*>EXT-123</div>'));
  assert.doesNotMatch(html,/name="number-mode"/);
  assert.match(html,/class="sheet" id="sheet"/);
  const noExternal=await render({...order,external_os_number:null});
  assert.equal((noExternal.match(/class="special-line"/g)||[]).length,6);
 }
 const regular=await render({os_number:"709"});
 assert.doesNotMatch(regular,/class="label-content special-label"/);
 const compiled=await transformWithEsbuild(source,"order-label-print.ts",{loader:"ts",format:"esm"});
 const m=await import("data:text/javascript;base64,"+Buffer.from(compiled.code).toString("base64"));
 const lines=m.specialOrderLabelLines({os_number:"709R1",external_os_number:"EXT-123",return_root_id:"root"},32,23);
 assert.deepEqual(lines.map(l=>l.value),["RETORNO","OS 709R1","EXT-123"]);
 assert.ok(lines.at(-1).y+lines.at(-1).h+4<=23);
 const direct=readFileSync("src/features/print-center/application/print-order-label-direct.ts","utf8");
 assert.match(direct,/specialOrderLabelLines\(order,paper.width,paper.height\)/);
});


test("etiqueta da OS não faz fallback automático para a impressora do Windows",()=>{
 const direct=readFileSync("src/features/print-center/application/print-order-label-direct.ts","utf8");
 assert.doesNotMatch(direct,/onDetectionIssue|localPrintProbeMessage/);
 assert.match(direct,/availableLabelPrinter\(stationScopedServers\(servers,saved,local,mobile\),destination\)/);
 assert.doesNotMatch(direct,/isUnavailableQueueRejection/);
 for(const path of ["src/features/orders/presentation/OrdersTable.tsx","src/features/orders/presentation/OrderDetailsPage.tsx"]){
  const source=readFileSync(path,"utf8");
  assert.match(source,/await printOrderLabelDirect\([^\n]+,stationProbe\);/);
  assert.doesNotMatch(source,/renderOrderLabelForBrowser/);
 }
 const manual=readFileSync("src/features/print-center/presentation/PrintServersPanel.tsx","utf8");
 assert.match(manual,/localPrintProbeMessage\(/);
});

test("retorno e descarte destacam a OS como na etiqueta normal e preservam a externa",async()=>{
 const compiled=await transformWithEsbuild(source,"order-label-print.ts",{loader:"ts",format:"esm"});
 const m=await import("data:text/javascript;base64,"+Buffer.from(compiled.code).toString("base64"));
 for(const fields of [{return_root_id:"root"},{service_type:{is_disposal:true}}]){
  for(const external of [null,"EXT-123"]){
   const order={os_number:"549R1",external_os_number:external,...fields};
   const lines=m.specialOrderLabelLines(order,32,23);
   assert.equal(lines[1].font,17);
   assert.ok(lines[0].font<lines[1].font);
   assert.equal(lines[1].value,"OS 549R1");
   if(external)assert.equal(lines[2].value,external);
   assert.ok(lines[0].y>=4-1e-9);
   assert.ok(Math.abs(lines[0].y+lines.at(-1).y+lines.at(-1).h-23)<1e-9);
   for(const line of lines)assert.ok(line.h>=line.font*25.4/72*1.22+.35);
   const html=await render(order,"external-only");
   assert.match(html,/font-size:17pt;height:[^"]+font-weight:900">OS 549R1/);
   assert.match(html,/class="sheet" id="sheet"/);
  }
  const long=m.specialOrderLabelLines({os_number:"123456789012345R12",...fields},32,23);
  assert.ok(long[1].font<17);
  assert.equal(long[1].value,"OS 123456789012345R12");
  const narrow=m.specialOrderLabelLines({os_number:"549R1",external_os_number:"EXT-123",...fields},15,15);
  assert.ok(narrow[1].font<17);
  assert.ok(narrow.every(l=>l.y>=0&&l.y+l.h<=15+1e-9&&l.font>=4));
 }
 const normal=await render({os_number:"549"});
 assert.match(normal,/font-size: 17pt">OS 549/);
 const devolucao=m.specialOrderLabelLines({os_number:"549",closure_outcome:"returned_unrepaired"},32,23);
 assert.equal(devolucao[1].h,23*.18);
 assert.ok(devolucao[1].font<12);
});
