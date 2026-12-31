// Executa o caminho real de envio (OS, teste e alinhamento) com canvas e banco simulados,
// e confere a geometria de cada página entregue ao servidor de impressão.
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import path from "node:path";

const root="src/features/print-center/";
const state={servers:[],queued:[],jobs:[],pages:[],draws:[],blobs:new Map(),store:new Map()};
const query=(data)=>{const q={select:()=>q,eq:()=>q,order:()=>q,limit:()=>Promise.resolve({data,error:null}),insert:row=>{state.jobs.push(row);return Promise.resolve({error:null});}};return q;};
globalThis.__db={from:table=>query(table==="union_print_servers"?state.servers:[]),rpc:(name,args)=>{state.queued.push({name,args});return Promise.resolve({data:null,error:null});}};
const storage={getItem:k=>state.store.get(k)??null,setItem:(k,v)=>state.store.set(k,v),removeItem:k=>state.store.delete(k)};
Object.defineProperty(globalThis,"localStorage",{value:storage,configurable:true});
globalThis.window={localStorage:storage};
URL.createObjectURL=blob=>{const id="blob:"+state.blobs.size;state.blobs.set(id,blob);return id;};
URL.revokeObjectURL=()=>{};
globalThis.Image=class{set src(value){this.url=value;}async decode(){this.markup=await state.blobs.get(this.url).text();}};
globalThis.document={createElement:()=>{
 const canvas={width:0,height:0};
 const context={fillStyle:"",font:"",fillRect(){},measureText:text=>({width:text.length*parseFloat(context.font.match(/([\d.]+)px/)?.[1]??"10")*.6}),drawImage:(image,x,y,w,h)=>state.draws.push({markup:image.markup,x,y,w,h})};
 canvas.getContext=()=>context;
 canvas.toDataURL=()=>{state.pages.push({width:canvas.width,height:canvas.height,draws:state.draws.splice(0)});return "data:image/png;base64,AAAA";};
 return canvas;
}};

async function load(){
 const {build}=await import("esbuild");
 const {outputFiles}=await build({
  stdin:{resolveDir:root,loader:"ts",contents:`
   export {printOrderLabelDirect,buildOrderLabelJob,DEMO_LABEL_ORDER} from "./application/print-order-label-direct";
   export {dispatchSharedLabel} from "./application/shared-label-dispatch";
   export {alignmentTest,safePrintDesign,preparePrinterLabel} from "./domain/adaptive-label";
   export {planFeed,DEFAULT_PAPER,PAPER_A4} from "./domain/label-design";
   export {saveOrderLabelLayout,readOrderLabelLayout,DEFAULT_LABEL_LAYOUT} from "@/features/orders/domain/order-label-print";`},
  bundle:true,write:false,format:"cjs",platform:"node",jsx:"automatic",external:["react","react/jsx-runtime","react-dom/server","qrcode.react"],
  plugins:[{name:"alias",setup(b){
   b.onResolve({filter:/^@\/lib\/supabase$/},()=>({path:"db",namespace:"fake"}));
   b.onLoad({filter:/.*/,namespace:"fake"},()=>({contents:"export const supabase=globalThis.__db;",loader:"js"}));
   b.onResolve({filter:/^@\//},args=>({path:path.resolve("src",args.path.slice(2))+".ts"}));
  }}],
 });
 const module={exports:{}};
 new Function("require","module","exports",outputFiles[0].text)(createRequire(import.meta.url),module,module.exports);
 return module.exports;
}
const m=await load();

const PRINTER="BTP-L42(U)";
const media=(extra={})=>({[PRINTER]:{paper:{...m.DEFAULT_PAPER},horizontalOffset:0,dpi:203,...extra}});
const station=(id,extra={},vertical)=>({id,name:id,enabled:true,last_seen_at:new Date().toISOString(),printers:[PRINTER],default_label_printer:PRINTER,printer_media:media(extra),printer_offsets:vertical===undefined?{}:{[PRINTER]:vertical}});
const ratio=203/25.4;
function reset(servers){state.servers=servers;state.queued=[];state.jobs=[];state.pages=[];state.draws=[];state.store.clear();}
const sent=()=>({width:state.queued[0].args.p_width_mm,height:state.queued[0].args.p_height_mm,pages:state.pages});
const destination=id=>JSON.stringify([id,PRINTER]);
async function sendOs(server,order=m.DEMO_LABEL_ORDER){
 const probe=Promise.resolve({station:{serverId:server.id,printer:PRINTER},reason:"connected"});
 assert.equal(await m.printOrderLabelDirect("empresa","usuario",order,undefined,"both",probe),true);
 return sent();
}
async function sendTest(server){
 const job=m.buildOrderLabelJob({org:"empresa",server,printer:PRINTER,order:m.DEMO_LABEL_ORDER});
 await m.dispatchSharedLabel({org:"empresa",destination:destination(server.id),servers:[server],design:job.design,quantity:job.quantity,start:1,name:"Teste de impressão",values:{}});
 return sent();
}
async function sendAlignment(server,rows){
 const job=m.buildOrderLabelJob({org:"empresa",server,printer:PRINTER,order:m.DEMO_LABEL_ORDER});
 const t=m.alignmentTest(job.paper,rows);
 await m.dispatchSharedLabel({org:"empresa",destination:destination(server.id),servers:[server],design:t.design,quantity:t.quantity,start:1,batch:t.batch,name:"Teste de alinhamento",values:{}});
 return sent();
}
// Posição do conteúdo dentro da etiqueta, em mm (primeiro elemento do desenho rasterizado).
const inner=markup=>{const found=[...markup.matchAll(/<svg x="([-\d.]+)" y="([-\d.]+)" width="([-\d.]+)" height="([-\d.]+)"/g)][0];return found.slice(1,5).map(Number);};

test("teste de impressão e impressão pela OS entregam páginas idênticas",async()=>{
 for(const [extra,vertical] of [[{},undefined],[{horizontalOffset:1.5},-2],[{rowGap:3,feed:"continuous"},2]]){
  const server=station("recepcao",extra,vertical);
  reset([server]);const os=await sendOs(server);
  reset([server]);const demo=await sendTest(server);
  assert.deepEqual(demo,os);
  assert.equal(os.pages[0].draws.length,3);
 }
 const dialog=readFileSync(root+"presentation/PrinterCalibrationDialog.tsx","utf8");
 assert.match(dialog,/buildOrderLabelJob\(\{org,server:fresh,printer,order:DEMO_LABEL_ORDER\}\)/);
});

test("com sensor cada fileira é uma página da altura da etiqueta, sem deslocamento em 5, 10 e 20 fileiras",async()=>{
 const server=station("recepcao",{rowGap:3});
 const [frame]=m.alignmentTest(m.DEFAULT_PAPER,1).design.elements;
 assert.deepEqual([frame.x,frame.y,frame.w,frame.h],[4,4,24,15],"moldura a 4 mm das bordas da etiqueta 32 × 23 mm");
 let reference;
 for(const rows of [1,5,10,20]){
  reset([server]);const out=await sendAlignment(server,rows);
  assert.equal(out.height,23);assert.equal(out.width,104);assert.equal(out.pages.length,rows);
  for(const page of out.pages){
   assert.equal(page.height,Math.round(23*ratio));
   const geometry=page.draws.map(d=>[d.x,d.y,d.w,d.h]);
   reference??=geometry;
   assert.deepEqual(geometry,reference);
   assert.ok(page.draws.every(d=>d.y===0));
  }
 }
});

test("avanço contínuo soma o espaçamento vertical e não acumula diferença entre fileiras",async()=>{
 const server=station("recepcao",{rowGap:3,feed:"continuous"});
 for(const rows of [1,5,10,20]){
  reset([server]);const out=await sendAlignment(server,rows);
  const perPage=rows/out.pages.length;
  assert.ok(Number.isInteger(perPage));
  assert.equal(out.height,perPage*26);assert.ok(out.height<=297);
  for(const page of out.pages)page.draws.forEach((d,i)=>assert.ok(Math.abs(d.y-Math.floor(i/3)*26*ratio)<1e-9));
 }
});

test("ajustes horizontal e vertical movem o conteúdo sem alterar o avanço",()=>{
 const at=(horizontalOffset,vertical)=>{
  const server=station("recepcao",{horizontalOffset,rowGap:3,feed:"continuous"},vertical);
  const job=m.buildOrderLabelJob({org:"empresa",server,printer:PRINTER,order:m.DEMO_LABEL_ORDER});
  const design=m.safePrintDesign(m.preparePrinterLabel(job.design,server,PRINTER));
  return {design,feed:m.planFeed(design.paper,5)};
 };
 reset([]);
 const zero=at(0,0);
 for(const [h,v] of [[2,0],[-2,0],[0,2],[0,-2],[1.5,-1.5],[5,5],[-5,-5]]){
  const moved=at(h,v);
  assert.deepEqual(moved.feed,zero.feed);
  for(const e of moved.design.elements)assert.ok(e.x>=-.001&&e.y>=-.001&&e.x+e.w<=32.001&&e.y+e.h<=23.001);
  const center=d=>({x:(Math.min(...d.elements.map(e=>e.x))+Math.max(...d.elements.map(e=>e.x+e.w)))/2,y:(Math.min(...d.elements.map(e=>e.y))+Math.max(...d.elements.map(e=>e.y+e.h)))/2});
  assert.ok(Math.abs(center(moved.design).x-center(zero.design).x-h)<.001,"horizontal "+h);
  assert.ok(Math.abs(center(moved.design).y-center(zero.design).y-v)<.001,"vertical "+v);
 }
});

test("espaçamento vertical muda só o passo, nunca o conteúdo da etiqueta",async()=>{
 const first=station("recepcao",{rowGap:2,feed:"continuous"}),second=station("recepcao",{rowGap:4,feed:"continuous"});
 reset([first]);const a=await sendAlignment(first,5);
 reset([second]);const b=await sendAlignment(second,5);
 assert.equal(a.height,125);assert.equal(b.height,135);
 assert.deepEqual(a.pages[0].draws.map(d=>inner(d.markup)),b.pages[0].draws.map(d=>inner(d.markup)));
});

test("cada estação e cada empresa mantêm a própria configuração",async()=>{
 const recepcao=station("recepcao",{horizontalOffset:2},3),oficina=station("oficina");
 reset([recepcao,oficina]);
 const a=m.buildOrderLabelJob({org:"empresa",server:recepcao,printer:PRINTER,order:m.DEMO_LABEL_ORDER});
 const b=m.buildOrderLabelJob({org:"empresa",server:oficina,printer:PRINTER,order:m.DEMO_LABEL_ORDER});
 assert.equal(m.preparePrinterLabel(a.design,recepcao,PRINTER).paper.offset,3);
 assert.equal(m.preparePrinterLabel(b.design,oficina,PRINTER).paper.offset,0);
 assert.equal(b.paper.horizontalOffset,0);
 m.saveOrderLabelLayout({...m.DEFAULT_LABEL_LAYOUT,quantity:1},"empresa");
 assert.equal(m.readOrderLabelLayout("empresa").quantity,1);
 assert.equal(m.readOrderLabelLayout("outra").quantity,3);
 state.store.clear();
 state.store.set("artvideo-order-label-layout-v3",JSON.stringify({verticalOffset:2}));
 assert.equal(m.readOrderLabelLayout("empresa").verticalOffset,2,"ajuste salvo antes continua valendo");
});

test("folha A4 não é afetada pelo avanço de etiquetas",()=>{
 const a4={...m.PAPER_A4,feed:"continuous",rowGap:5};
 assert.deepEqual(m.planFeed(a4,3),{rowsPerPage:1,pitch:297,pageHeight:297,top:10});
 assert.deepEqual(m.planFeed(m.DEFAULT_PAPER,20),{rowsPerPage:1,pitch:23,pageHeight:23,top:0});
});
