import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {transformWithEsbuild} from "vite";
const root="src/features/print-center/";
const source=readFileSync(root+"domain/label-design.ts","utf8");
const compiled=await transformWithEsbuild(source,"label-design.ts",{loader:"ts"});
const m=await import("data:text/javascript;base64,"+Buffer.from(compiled.code).toString("base64"));
test("Elgin conserva 104 mm e posição inicial preserva etiquetas restantes",()=>{
 assert.equal(m.paperWidth(m.DEFAULT_PAPER),104);
 assert.equal(m.validPaper(m.DEFAULT_PAPER),true);
 assert.deepEqual(m.planRows(5,3,2),[[null,0,1],[2,3,4]]);
 assert.throws(()=>m.planRows(501,3,1));
 assert.equal(m.validPaper({...m.DEFAULT_PAPER,width:33}),false);
});
test("Code 39 tem margens, início/fim e rejeita caracteres não suportados",()=>{
 const b=m.barcode39("ABC-123");assert.ok(b);assert.equal(b.bars.length,45);assert.equal(b.bars[0].x,10);
 assert.ok(b.width>b.bars.at(-1).x+10);assert.equal(m.barcode39("A*B"),null);
});
test("CSV aceita aspas, delimitadores e mantém dados como texto",()=>{
 assert.deepEqual(m.parseBatch('produto;preco\n"TV; 55";0012\n"Placa ""A""";15'),[{produto:"TV; 55",preco:"0012"},{produto:'Placa "A"',preco:"15"}]);
 assert.throws(()=>m.parseBatch("a;a\n1;2"));
 assert.throws(()=>m.parseBatch("a;b\n1"));
 assert.equal(m.resolveVariables("{{produto}} - {{preco}}",{produto:"TV",preco:"10"}),"TV - 10");
});
test("valida limites e imagens, sem conteúdo HTML ativo",()=>{
 const design=m.initialDesign();assert.equal(m.validDesign(design),true);
 assert.equal(m.validDesign({...design,elements:[{...design.elements[0],w:100}]}),false);
 assert.equal(m.imageSource("data:image/svg+xml;base64,AAAA"),false);
 assert.equal(m.imageSource("https://example.com/image.png"),false);
});
test("rotas, ACL, editor e impressão usam os componentes do CRM",async()=>{
 const page=readFileSync(root+"presentation/PrintCenterPage.tsx","utf8");
 const canvas=readFileSync(root+"presentation/LabelCanvas.tsx","utf8");
 for(const [file,code] of [["PrintCenterPage.tsx",page],["LabelCanvas.tsx",canvas]])assert.ok((await transformWithEsbuild(code,file,{loader:"tsx"})).code);
 assert.match(page,/AdminSubsectionTabs/);assert.match(page,/AdminProgressiveTable/);
 assert.match(page,/documents\.print_center\.manage/);assert.match(page,/documents\.quick_print\.use/);
 assert.match(page,/eq\("organization_id",org\)/);
 assert.match(canvas,/QRCodeSVG/);assert.match(canvas,/renderToStaticMarkup/);
 const sql=readFileSync("supabase/migrations-archive/20261216191000_print_center.sql","utf8");
 for(const table of ["union_label_templates","union_print_jobs","union_printer_profiles"])assert.ok(sql.includes("alter table public."+table+" enable row level security"));
 assert.match(sql,/user_id=\(select auth.uid\(\)\)/);assert.match(sql,/private.can_manage_own_operation_config/);
});

test("servidor compartilhado usa fila durável, ACL de empresa e wake sem conteúdo",async()=>{
 const sql=readFileSync("supabase/migrations-archive/20261216195100_union_print_servers.sql","utf8");
 const agent=readFileSync("tools/print-agent/RemotePrintWorker.cs","utf8");
 const page=readFileSync(root+"presentation/PrintCenterPage.tsx","utf8");
 const panel=readFileSync(root+"presentation/PrintServersPanel.tsx","utf8");
 assert.ok((await transformWithEsbuild(panel,"PrintServersPanel.tsx",{loader:"tsx"})).code);
 assert.match(sql,/alter table private\.union_print_dispatch enable row level security/);
 assert.match(sql,/x\.organization_id=p_organization_id/);
 assert.match(sql,/s\.realtime_user_id=auth.uid\(\)/);
 assert.match(sql,/realtime\.send\('\{\}'::jsonb,'wake'/);
 assert.match(sql,/for update skip locked/);
 assert.match(sql,/status='uncertain',pages='\[\]'/);
 assert.match(agent,/TimeSpan\.FromMinutes\(5\)/);
 assert.match(agent,/TimeSpan\.FromSeconds\(25\)/);
 assert.match(agent,/AllowedPrinters/);
 assert.match(agent,/Channel\.CreateBounded/);
 assert.match(agent,/claim_union_fila_print_job/);
 assert.match(page,/queue_union_print_dispatch/);
 assert.match(page,/get_union_print_dispatch_status/);
});

test("etiqueta de estoque usa SKU próprio, preserva maiúsculas/minúsculas e suporta variantes",async()=>{
 const {build}=await import("esbuild");
 const {outputFiles}=await build({entryPoints:[root+"domain/inventory-label.ts"],bundle:true,format:"esm",platform:"node",write:false});
 const labels=await import("data:text/javascript;base64,"+Buffer.from(outputFiles[0].text).toString("base64"));
 const seed=labels.inventoryLabelSeed({name:"Placa",sku:"00012-02",manufacturer_code:"BN94",barcode:"7890001234567"},"Revisão V2");
 assert.equal(seed.values.sku,"00012-02");assert.equal(seed.values.variante,"Revisão V2");assert.equal(seed.values.codigo_produto,"BN94");assert.equal(seed.values.gtin,"7890001234567");
 const d=labels.inventoryLabelDesign(m.DEFAULT_PAPER,seed.values);assert.ok(m.validDesign(d,seed.values));assert.ok(d.elements.some(e=>e.kind==="qr"&&e.value==="{{sku}}"));
 const short=labels.inventoryLabelDesign(m.DEFAULT_PAPER,{sku:"1234",produto:"Placa"});assert.ok(short.elements.some(e=>e.kind==="barcode"));
 const mixed=labels.inventoryLabelDesign(m.DEFAULT_PAPER,{sku:"Ab12",produto:"Placa"});assert.ok(mixed.elements.some(e=>e.kind==="qr"));
 const ui=readFileSync(root+"presentation/InventoryLabelDialog.tsx","utf8");assert.match(ui,/listProductVariations/);assert.match(ui,/initialLabel=\{seed\}/);
 const stock=readFileSync("src/features/products/presentation/TabProducts.tsx","utf8");assert.match(stock,/ariaLabel="Imprimir etiqueta"/);assert.match(stock,/labelProduct.organizationId===activeOrganizationId/);
});

test("preferência da impressora é isolada por empresa e não redireciona impressora offline",async()=>{
 const code=readFileSync(root+"domain/printer-preference.ts","utf8");
 const compiled=await transformWithEsbuild(code,"printer-preference.ts",{loader:"ts"});
 const p=await import("data:text/javascript;base64,"+Buffer.from(compiled.code).toString("base64"));
 const storage=new Map();const previous=globalThis.localStorage;
 globalThis.localStorage={getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
 try{
  const server={id:"one",name:"Recepção",enabled:true,last_seen_at:new Date().toISOString(),printers:["L42"]};
  const chosen=JSON.stringify(["one","L42"]);
  assert.equal(p.defaultSharedPrinter([server],"none"),"none");
  assert.equal(p.defaultSharedPrinter([{...server,last_seen_at:null}],"none"),"none");
  assert.equal(p.defaultSharedPrinter([{...server,printers:["L42","A4"]}],"none"),"none");
  localStorage.setItem("union-print-destination:empresa1:user",JSON.stringify(["one","A4"]));
  assert.equal(p.readPreferredPrinter("empresa1","user"),"none");
  p.savePreferredPrinter("empresa1","user",chosen);
  assert.equal(p.readPreferredPrinter("empresa1","user"),chosen);
  assert.equal(p.readPreferredPrinter("empresa2","user"),"none");
  assert.equal(p.defaultSharedPrinter([],chosen),chosen);
 }finally{if(previous===undefined)delete globalThis.localStorage;else globalThis.localStorage=previous;}
 const ui=readFileSync(root+"presentation/InventoryLabelDialog.tsx","utf8");
 assert.ok((await transformWithEsbuild(ui,"InventoryLabelDialog.tsx",{loader:"tsx"})).code);
 assert.match(ui,/footer=\{/);assert.match(ui,/dispatchSharedLabel/);
});

test("histórico de impressão consulta trabalhos por data sem filtro archived",()=>{
 const page=readFileSync(root+"presentation/PrintCenterPage.tsx","utf8");
 assert.match(page,/useRows<Job>\("union_print_jobs",org,uid,allowed&&tab==="history",true\)/);
 assert.match(page,/if\(!history\)q=q\.eq\("archived",false\)/);
 assert.match(page,/order\(history\?"created_at":"name",\{ascending:!history\}\)/);
});

test("etiquetas usam navegador quando destino preferencial desativado, offline ou removido",async()=>{
 const code=readFileSync(root+"domain/printer-preference.ts","utf8");
 const compiled=await transformWithEsbuild(code,"printer-preference.ts",{loader:"ts"});
 const p=await import("data:text/javascript;base64,"+Buffer.from(compiled.code).toString("base64"));
 const server={id:"one",name:"Recepção",enabled:true,last_seen_at:new Date().toISOString(),printers:["L42"]};
 const chosen=JSON.stringify(["one","L42"]);
 assert.equal(p.resolveLabelDestination([server],chosen),chosen);
 assert.equal(p.resolveLabelDestination([{...server,enabled:false}],chosen),"browser");
 assert.equal(p.resolveLabelDestination([{...server,last_seen_at:null}],chosen),"browser");
 assert.equal(p.resolveLabelDestination([],chosen),"browser");
 assert.equal(p.resolveLabelDestination([{...server,printers:["A4"]}],chosen),"browser");
 assert.equal(p.resolveLabelDestination([server],"none"),"browser");
 assert.equal(p.isUnavailableQueueRejection({code:"P0001",message:"Printer unavailable"}),true);
 assert.equal(p.isUnavailableQueueRejection({code:"P0001",message:"Print server offline"}),true);
 assert.equal(p.isUnavailableQueueRejection({message:"Failed to fetch"}),false);
 assert.equal(p.isUnavailableQueueRejection({code:"P0001",message:"Print queue full"}),false);
});

test("etiquetas exigem destino explícito e nunca usam o padrão A4 do Windows",async()=>{
 const src=readFileSync(root+"domain/printer-preference.ts","utf8");const compiled=await transformWithEsbuild(src,"printer-preference.ts",{loader:"ts"});
 const p=await import("data:text/javascript;base64,"+Buffer.from(compiled.code).toString("base64"));
 const a={id:"a",name:"Recepção",enabled:true,last_seen_at:new Date().toISOString(),printers:["L42","A4","Office"],printer_media:{Office:{paper:m.PAPER_A4,horizontalOffset:0,dpi:300}}};
 const b={...a,id:"b"};
 const va=JSON.stringify(["a","L42"]),vb=JSON.stringify(["b","L42"]),a4=JSON.stringify(["a","A4"]);
 const local={serverId:"a",printer:"A4"};
 assert.equal(p.resolveStationDestination([a,b],"none",local),"choose");
 assert.equal(p.resolveStationDestination([a,b],a4,local),"choose");
 assert.equal(p.resolveStationDestination([a,b],va,local),va);
 assert.equal(p.resolveStationDestination([a,b],vb,local),"choose");
 assert.equal(p.resolveStationDestination([a,b],va,null),va);
 assert.equal(p.resolveStationDestination([{...a,enabled:false},b],va,local),"choose");
 assert.equal(p.resolveStationDestination([{...a,last_seen_at:null},b],va,local),"choose");
 assert.equal(p.resolveStationDestination([a,b],"none",null,true),"choose");
 assert.equal(p.resolveStationDestination([a,b],vb,null,true),vb);
 assert.equal(p.resolveStationDestination([{...a,printers:["A4"]}],"none",local),"choose");
 assert.deepEqual(p.labelPrinterOptions([a]).map(o=>o.value),[va]);
 assert.equal(p.canRememberStationPrinter(va,null,false),false);
 assert.equal(p.canRememberStationPrinter(va,{serverId:"b",printer:"L42"},false),false);
 assert.equal(p.canRememberStationPrinter(va,local,false),true);
 assert.equal(p.canRememberStationPrinter(va,null,true),true);
});

test("calibração compartilhada é isolada por impressora e não soma deslocamentos",async()=>{
 const code=readFileSync(root+"domain/printer-preference.ts","utf8");
 const compiled=await transformWithEsbuild(code,"printer-preference.ts",{loader:"ts"});
 const p=await import("data:text/javascript;base64,"+Buffer.from(compiled.code).toString("base64"));
 const d={paper:{offset:4,width:32},elements:[]};
 const s={id:"a",name:"Recepção",enabled:true,last_seen_at:null,printers:["L42","A4"],printer_offsets:{L42:4}};
 assert.equal(p.calibratedLabelDesign(d,s,"L42").paper.offset,4);
 assert.equal(p.calibratedLabelDesign({paper:{offset:0}},s,"L42").paper.offset,4);
 assert.equal(p.calibratedLabelDesign(d,{...s,printer_offsets:{L42:0}},"L42").paper.offset,0);
 assert.equal(p.calibratedLabelDesign(d,s,"A4"),d);
 assert.equal(p.calibratedLabelDesign(d,{...s,id:"b",printer_offsets:{}},"L42"),d);
 assert.equal(p.calibratedLabelDesign(d,{...s,printer_offsets:{L42:99}},"L42"),d);
 assert.equal(d.paper.offset,4);
 const direct=readFileSync(root+"application/shared-label-dispatch.ts","utf8");
 const editor=readFileSync(root+"presentation/PrintCenterPage.tsx","utf8");
 assert.match(direct,/preparePrinterLabel\(design,server,printer\)/);
 assert.match(editor,/preparePrinterLabel\(d,server,printer\)/);
});

test("todas as entradas de etiquetas usam a resolução da estação local",()=>{
 for(const path of ["application/print-order-label-direct.ts","presentation/InventoryLabelDialog.tsx","presentation/PrintCenterPage.tsx"]){
  const source=readFileSync(root+path,"utf8");
  assert.match(source,/resolveStationDestination\(/);
  assert.match(source,/detectLocalPrintStation|probeLocalPrintStation/);
 }
});

test("mídia adaptativa por impressora, área segura, texto e resolução",async()=>{
 const {build}=await import("esbuild");
 const {outputFiles}=await build({entryPoints:[root+"domain/adaptive-label.ts"],bundle:true,format:"esm",platform:"node",write:false});
 const a=await import("data:text/javascript;base64,"+Buffer.from(outputFiles[0].text).toString("base64"));
 const base=m.initialDesign(m.DEFAULT_PAPER);
 const target={width:50,height:30,columns:1,gap:0,margin:1,maxWidth:52,offset:0};
 const server={id:"a",name:"A",enabled:true,last_seen_at:null,printers:["L42","Zebra"],printer_offsets:{Zebra:4},printer_media:{Zebra:{paper:target,horizontalOffset:-2,dpi:300}}};
 const prepared=a.preparePrinterLabel(base,server,"Zebra");
 assert.equal(prepared.paper.width,50);assert.equal(prepared.paper.columns,1);assert.equal(prepared.paper.offset,4);assert.equal(prepared.paper.horizontalOffset,-2);assert.equal(prepared.paper.dpi,300);
 assert.equal(a.preparePrinterLabel(base,server,"L42").paper.width,32);
 for(const p of [m.DEFAULT_PAPER,target,m.PAPER_A4,{...m.DEFAULT_PAPER,width:20,height:15,columns:2,maxWidth:45}]){
  for(const offset of [-5,0,4,5]){
   const design=a.adaptDesignToPaper(base,{...p,offset,horizontalOffset:offset});
   const fitted=a.safePrintDesign(design);
   assert.equal(fitted.paper.offset,0);
   for(const e of fitted.elements){assert.ok(e.x>=0&&e.y>=0);assert.ok(e.x+e.w<=p.width+.001&&e.y+e.h<=p.height+.001);}
   const text=a.fitLabelText("Samsung Cabo USB-A para USB Tipo-C 1 Metro",fitted.elements[0]);
   assert.ok(text.font>0&&text.lines.length>0);
  }
 }
 const ratio=a.printRasterRatio(210,297,300);assert.ok(210*ratio<3000&&297*ratio<3500&&210*297*ratio*ratio<9000000);
 assert.equal(base.paper.width,32);
});

test("calibração não corta texto, QR ou código de estoque e preserva papel local por empresa",async()=>{
 const {build}=await import("esbuild");
 const {outputFiles}=await build({entryPoints:[root+"domain/adaptive-label.ts",root+"domain/inventory-label.ts"],bundle:true,format:"esm",platform:"node",write:false,outdir:"out"});
 const load=async(name)=>import("data:text/javascript;base64,"+Buffer.from(outputFiles.find(f=>f.path.endsWith(name+".js")).text).toString("base64"));
 const a=await load("adaptive-label"),inventory=await load("inventory-label");
 const d=m.initialDesign(m.DEFAULT_PAPER);
 const before=a.safePrintDesign(d);
 const after=a.safePrintDesign({...d,paper:{...d.paper,offset:4}});
 assert.ok(after.elements[0].y>before.elements[0].y);
 assert.equal(after.paper.offset,0);
 const values={produto:"Cabo Samsung USB-A para USB Tipo-C de 1 metro",sku:"1234",marca:"Samsung",codigo_produto:"GH39-02028A"};
 for(const p of [m.DEFAULT_PAPER,{width:40,height:30,columns:1,gap:0,margin:1,maxWidth:42,offset:0},{width:50,height:50,columns:1,gap:0,margin:1,maxWidth:52,offset:0}]){
  const stock=inventory.inventoryLabelDesign({...p,offset:4},values);
  assert.ok(m.validDesign(stock,values));
  const fitted=a.safePrintDesign(stock,values);
  assert.doesNotThrow(()=>a.assertPrintableCodes(fitted,values));
  for(const e of fitted.elements){assert.ok(e.x>=0&&e.y>=0&&e.x+e.w<=p.width+.001&&e.y+e.h<=p.height+.001);}
 }
 const data=new Map(),prior=globalThis.localStorage;
 globalThis.localStorage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
 try{a.saveBrowserLabelPaper("a",m.DEFAULT_PAPER);assert.equal(a.readBrowserLabelPaper("a").width,32);assert.equal(a.readBrowserLabelPaper("b"),null);a.saveBrowserLabelPaper("a",null);assert.equal(a.readBrowserLabelPaper("a"),null);}finally{if(prior===undefined)delete globalThis.localStorage;else globalThis.localStorage=prior;}
});

test("detecção local respeita permissões modernas e nunca infere estação pelo servidor online",async()=>{
 const src=readFileSync(root+"domain/printer-preference.ts","utf8");
 const compiled=await transformWithEsbuild(src,"printer-preference.ts",{loader:"ts"});
 const p=await import("data:text/javascript;base64,"+Buffer.from(compiled.code).toString("base64"));
 const oldNav=Object.getOwnPropertyDescriptor(globalThis,"navigator"),oldFetch=globalThis.fetch;
 let state="prompt",calls=0;
 const id="0e9d71f5-bb5e-4f64-bd3b-2f022b596aee";
 try{
  Object.defineProperty(globalThis,"navigator",{configurable:true,value:{userAgent:"Chrome",platform:"Win32",permissions:{query:async()=>({state})}}});
  globalThis.fetch=async(url,options)=>{calls++;assert.equal(url,"http://127.0.0.1:17631/station");assert.equal(options.targetAddressSpace,"loopback");return {ok:true,json:async()=>({ServerId:id,Printer:"L42"})};};
  assert.equal((await p.probeLocalPrintStation(false)).reason,"permission");assert.equal(calls,0);
  assert.equal((await p.probeLocalPrintStation()).station.serverId,id);assert.equal(calls,1);
  state="denied";assert.equal((await p.probeLocalPrintStation()).reason,"permission");assert.equal(calls,1);
  state="granted";globalThis.fetch=async()=>{throw new TypeError("Failed to fetch");};
  assert.equal((await p.probeLocalPrintStation()).reason,"unavailable");
  const server={id,name:"Recepção",enabled:true,last_seen_at:new Date().toISOString(),printers:["L42"]};
  assert.equal(p.resolveStationDestination([server],JSON.stringify([id,"L42"]),null),JSON.stringify([id,"L42"]));
  assert.equal(p.resolveStationDestination([server],"none",{serverId:id,printer:"L42"}),"choose");
 }finally{globalThis.fetch=oldFetch;if(oldNav)Object.defineProperty(globalThis,"navigator",oldNav);else delete globalThis.navigator;}
});


test("impressão rápida mantém ações distintas e navegação sem rodapé duplicado",async()=>{
 const page=readFileSync(root+"presentation/PrintCenterPage.tsx","utf8");
 const modal=readFileSync("src/shared/ui/admin/AdminSectionDialog.tsx","utf8");
 assert.match(page,/kinds\.map\(\(\{kind,label,Icon\}\)=> <AdminButton|kinds\.map\(\(\{kind,label,Icon\}\)=><AdminButton key=\{kind\} variant="secondary"/);
 assert.match(page,/design\.elements\.map[\s\S]*?variant="tertiary"[\s\S]*?aria-label=\{"Excluir elemento "\+\(i\+1\)\}[\s\S]*?bg-transparent text-destructive/);
 assert.doesNotMatch(page,/Elemento selecionado|Impressão automática · Windows se não houver agente local/);
 assert.match(page,/role="toolbar" aria-label="Formatação do conteúdo"/);
 assert.match(page,/key:"underline",label:"Sublinhado"/);
 assert.match(page,/footer=\{tab==="editor"\?/);
 assert.match(page,/\{quick\?vars\.length>0[\s\S]*?:<section[^>]+aria-label="Variáveis e lote"/);
 assert.match(page,/AdminFieldLabel label=\{element\.kind==="barcode"\?"Conteúdo \(Code 39\)":"Conteúdo"\}/);
 assert.match(page,/justify-center gap-1" role="toolbar"/);
 assert.match(page,/ariaLabel="Inserir variável"/);
 assert.match(page,/aria-expanded=\{sourceOpen\}/);
 assert.match(page,/aria-label="Remover lote"/);
 assert.match(modal,/Destacar janela/);
 assert.match(modal,/\{footer&&<div/);
 assert.ok((await transformWithEsbuild(modal,"AdminSectionDialog.tsx",{loader:"tsx"})).code);
});

test("personalização e configurações preservam a impressão direta",()=>{
 const d=m.initialDesign(), e=d.elements[0];
 assert.ok(m.validTemplate({...d,elements:[{...e,italic:true,underline:true}]}));
 assert.equal(m.validTemplate({...d,elements:[{...e,underline:"true"}]}),false);
 const page=readFileSync(root+"presentation/PrintCenterPage.tsx","utf8");
 const canvas=readFileSync(root+"presentation/LabelCanvas.tsx","utf8");
 assert.match(canvas,/textDecoration=\{e\.underline/);
 assert.match(page,/probeLocalPrintStation\(\)/);
 assert.match(page,/if\(actualPrinter==="choose"\)/);
 assert.match(page,/availableLabelPrinter\(stationScopedServers\(fresh,preferred,local,mobile\),actualPrinter\)/);
 assert.doesNotMatch(page,/openPrintWindow\(/);
 assert.match(page,/resolveQuickPrintDestination\(fresh,preferred,local,mobile\)/);
 assert.match(page,/if\(rememberDestination\)rememberPrinter\(actualPrinter\)/);
 assert.match(page,/Nenhuma impressão pelo navegador foi iniciada/);
 assert.match(page,/Configurações de impressão/);
 assert.match(page,/Novo modelo/);
 assert.match(page,/<table className=/);
});
test("exclusão lógica de servidor não remove o histórico",()=>{
 const panel=readFileSync(root+"presentation/PrintServersPanel.tsx","utf8");
 const dispatch=readFileSync(root+"application/shared-label-dispatch.ts","utf8");
 const sql=readFileSync("supabase/migrations/20261222132730_archive_print_servers.sql","utf8");
 assert.match(panel,/update\(\{enabled:false,archived:true\}\)\.eq\("organization_id",org\)/);
 assert.match(dispatch,/eq\("archived",false\)/);
 assert.match(sql,/check \(not archived or not enabled\)/);
 assert.doesNotMatch(sql,/delete from/i);
});

test("impressão rápida reutiliza preferência explícita apenas enquanto disponível e respeita identificação local",async()=>{
 const src=readFileSync(root+"domain/printer-preference.ts","utf8");
 const compiled=await transformWithEsbuild(src,"printer-preference.ts",{loader:"ts"});
 const p=await import("data:text/javascript;base64,"+Buffer.from(compiled.code).toString("base64"));
 const a={id:"a",name:"Recepção",enabled:true,last_seen_at:new Date().toISOString(),printers:["L42"]};
 const b={...a,id:"b",name:"Bancada"};
 const va=JSON.stringify(["a","L42"]),vb=JSON.stringify(["b","L42"]);
 assert.equal(p.resolveQuickPrintDestination([a,b],va,null),va);
 assert.equal(p.resolveQuickPrintDestination([a], "none",null),"choose");
 assert.equal(p.resolveQuickPrintDestination([a,b], "none",null),"choose");
 assert.equal(p.resolveQuickPrintDestination([a,b],va,{serverId:"b",printer:"L42"}),"choose");
 assert.equal(p.resolveQuickPrintDestination([a,b],va,{serverId:"foreign",printer:"L42"}),"choose");
 assert.equal(p.resolveQuickPrintDestination([{...a,enabled:false},b],va,null),"choose");
 assert.equal(p.resolveQuickPrintDestination([{...a,last_seen_at:null},b],va,null),"choose");
 assert.equal(p.resolveQuickPrintDestination([{...a,printers:["A4"]},b],va,null),"choose");
 assert.equal(p.resolveQuickPrintDestination([],va,null),"choose");
});


test("impressão rápida ajusta a altura ao editor e mantém o label junto ao campo",async()=>{
 const page=readFileSync(root+"presentation/PrintCenterPage.tsx","utf8");
 const modal=readFileSync("src/shared/ui/admin/AdminSectionDialog.tsx","utf8");
 const toolbar=page.indexOf('role="toolbar" aria-label="Formatação do conteúdo"');
 const label=page.indexOf('<AdminFieldLabel label={element.kind==="barcode"');
 const input=page.indexOf('<textarea id={"label-content-"+element.id}');
 assert.ok(toolbar>=0&&toolbar<label&&label<input);
 assert.match(page,/<AdminFieldLabel label=\{element\.kind==="barcode"\?"Conteúdo \(Code 39\)":"Conteúdo"\} htmlFor=\{"label-content-"\+element\.id\}\/><textarea id=\{"label-content-"\+element\.id\}/);
 assert.match(page,/rootTitle="Impressão rápida" fitContent=\{tab==="editor"\}/);
 assert.match(modal,/fitContent=false/);
 assert.match(modal,/fitContent\?"!max-w-\[1040px\] h-auto"/);
 assert.match(modal,/fitContent\?"!p-4 sm:!p-5 !flex-auto"/);
 for(const [name,source] of [["PrintCenterPage.tsx",page],["AdminSectionDialog.tsx",modal]])assert.ok((await transformWithEsbuild(source,name,{loader:"tsx"})).code);
});


test("impressão unificada usa o vínculo da estação e não cadastra mais o agente legado pela tela",async()=>{
 const page=readFileSync(root+"presentation/PrintCenterPage.tsx","utf8");
 const panel=readFileSync(root+"presentation/PrintServersPanel.tsx","utf8");
 const worker=readFileSync("tools/union-world-windows/src/UnionWorld.Agent/UnifiedPrintWorker.cs","utf8");
 const sql=readFileSync("supabase/migrations/20261229030000_workstation_unified_print.sql","utf8");
 assert.match(page,/DropdownMenuTrigger asChild/);
 assert.doesNotMatch(panel,/Agente legado|issue_union_print_pairing|Estações excluídas/);
 assert.match(worker,/int port = 17631\)/);
 assert.match(worker,/o\.Listen\(IPAddress\.Loopback, port\)/);
 assert.doesNotMatch(readFileSync("tools/union-world-windows/src/UnionWorld.Agent/Program.cs","utf8"),/UnifiedPrintWorker\([^;]*port:/);
 assert.match(worker,/context.Request.Headers.Origin.ToString\(\) != Origin/);
 assert.match(worker,/workstation_print_poll_v1/);
 assert.match(worker,/workstation_print_complete_v1/);
 assert.doesNotMatch(worker,/MapPost/);
 assert.match(sql,/x.device_user_id=auth.uid\(\)/);
 assert.match(sql,/to workstation_device/);
 assert.match(sql,/for update skip locked/);
 for(const [name,source] of [["PrintCenterPage.tsx",page],["PrintServersPanel.tsx",panel]])assert.ok((await transformWithEsbuild(source,name,{loader:"tsx"})).code);
});

test("padrão de etiquetas pertence à estação, funciona com vínculo explícito e ignora impressoras virtuais",async()=>{
 const compiled=await transformWithEsbuild(readFileSync(root+"domain/printer-preference.ts","utf8"),"printer-preference.ts",{loader:"ts"});
 const p=await import("data:text/javascript;base64,"+Buffer.from(compiled.code).toString("base64"));
 const server={id:"recepcao",name:"Recepção",enabled:true,last_seen_at:new Date().toISOString(),printers:["BTP-L42","Epson","AnyDesk Printer"],default_label_printer:"BTP-L42",printer_media:{Epson:{paper:m.PAPER_A4,horizontalOffset:0,dpi:300}}};
 const other={...server,id:"oficina",default_label_printer:"L42 oficina",printers:["L42 oficina"]};
 const saved=JSON.stringify(["recepcao","Epson"]),expected=JSON.stringify(["recepcao","BTP-L42"]),binding=JSON.stringify(["recepcao",""]);
 assert.equal(p.resolveStationDestination([server,other],saved,{serverId:"recepcao",printer:"Epson"}),expected);
 assert.equal(p.resolveStationDestination([server,other],binding,null),expected);
 assert.equal(p.resolveStationDestination([server,other],binding,{serverId:"oficina",printer:null}),JSON.stringify(["oficina","L42 oficina"]));
 assert.equal(p.resolveStationDestination([server,other],"none",null),"choose");
 assert.equal(p.resolveStationDestination([{...server,default_label_printer:"AnyDesk Printer"},other],binding,null),"choose");
 assert.equal(p.resolveStationDestination([{...server,enabled:false},other],binding,null),"choose");
 assert.equal(p.resolveStationDestination([{...server,printers:["Epson"]},other],binding,null),"choose");
 assert.deepEqual(p.stationScopedServers([server,other],binding,null).map(s=>s.id),["recepcao"]);
 assert.deepEqual(p.labelPrinterOptions([server]).map(o=>o.value),[expected]);
 const data=new Map(),old=globalThis.localStorage;
 globalThis.localStorage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
 try{
  p.bindPrintStation("empresa","recepcao");p.savePreferredPrinter("empresa","usuario1",JSON.stringify(["oficina","L42 oficina"]));
  assert.equal(p.readPreferredPrinter("empresa","usuario1"),binding);
  assert.equal(p.readPreferredPrinter("empresa","usuario2"),binding);
  assert.equal(p.readPreferredPrinter("outra empresa","usuario2"),"none");
  p.bindPrintStation("empresa",null);
  assert.equal(p.readBoundPrintStation("empresa"),null);
 }finally{if(old===undefined)delete globalThis.localStorage;else globalThis.localStorage=old;}
 const panel=readFileSync(root+"presentation/PrintServersPanel.tsx","utf8");
 const page=readFileSync(root+"presentation/PrintCenterPage.tsx","utf8");
 assert.match(panel,/refetchInterval:autoRefresh\?30_000:false/);
 assert.match(panel,/<table className="w-full table-fixed/);
 assert.ok(panel.includes("<AdminCard square>"));
 assert.ok(panel.includes(">Estação / impressora</th>"));
 assert.equal(panel.split("<table ").length-1,1);
 const dialog=readFileSync(root+"presentation/PrinterCalibrationDialog.tsx","utf8");
 assert.match(dialog,/<AdminDialog open[\s\S]*?title="Configurar impressora"/);
 assert.match(dialog,/default_label_printer:isDefault\?null:printer/);
 assert.match(panel,/<Pause size=\{15\}/);
 assert.match(panel,/<Play size=\{15\}/);
 assert.ok(panel.includes("{!opened?null:s.printers.length===0?"),"impressoras só aparecem com a estação aberta");
 assert.ok(panel.includes("aria-expanded={opened}"));
 assert.ok(panel.includes("{headerSlot&&createPortal(identity,headerSlot)}"));
 assert.ok(page.includes("headerSlot={stationSlot}"));
 assert.doesNotMatch(panel,/<details|Atualizar servidores|>Union World Agent<\/p>/);
});
