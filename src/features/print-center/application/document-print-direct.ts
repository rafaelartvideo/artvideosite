import {supabase} from "@/lib/supabase";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import {fetchSharedPrinters} from "./shared-label-dispatch";
import {probeLocalPrintStation,readBoundPrintStation} from "../domain/printer-preference";
import {chooseDocumentDestination,validDocumentPayload,MAX_DOCUMENT_PAGES,type DocumentPrintKind} from "../domain/document-print-routing";
import {PAPER_A4} from "../domain/label-design";

type Destination=ReturnType<typeof chooseDocumentDestination>;
const db=supabase as any;
const inFlight=new Set<string>();
const MM_PER_POINT=25.4/72;
const paperPixels=(mm:number,dpi:number)=>Math.ceil(mm*dpi/25.4);
function canvas(width:number,height:number){
 const c=document.createElement("canvas");c.width=width;c.height=height;
 const context=c.getContext("2d",{alpha:false});
 if(!context)throw Error("Não foi possível preparar a página de impressão.");
 context.fillStyle="#fff";context.fillRect(0,0,width,height);
 return {c,context};
}
async function exclusive<T>(org:string,name:string,work:()=>Promise<T>):Promise<T>{
 if(!org)throw Error("Selecione a empresa para imprimir.");
 const key=JSON.stringify([org,name]);
 if(inFlight.has(key))throw Error("Este documento já está sendo preparado para impressão.");
 inFlight.add(key);
 try{return await work();}finally{inFlight.delete(key);}
}
async function destination(org:string,kind:DocumentPrintKind){
 const [servers,probe]=await Promise.all([fetchSharedPrinters(org),probeLocalPrintStation()]);
 return chooseDocumentDestination(servers,probe.station,readBoundPrintStation(org),kind);
}
async function enqueue(org:string,name:string,kind:DocumentPrintKind,target:Destination,height:number,pages:string[]){
 if(!validDocumentPayload(pages))throw Error("Documento excede o limite de páginas ou tamanho da fila. Baixe o PDF para imprimir manualmente.");
 // Revalida estação e papel depois da rasterização; nunca troca de impressora silenciosamente.
 const fresh=chooseDocumentDestination(await fetchSharedPrinters(org),{serverId:target.server.id,printer:null},null,kind);
 if(fresh.printer!==target.printer||fresh.width!==target.width)throw Error("A configuração da impressora mudou. Confira o destino antes de imprimir.");
 const dispatchId=crypto.randomUUID();
 // History contains metadata only: unlike labels, documents can contain sensitive data.
 const design={documentKind:kind,paper:kind==="a4"?PAPER_A4:{width:target.width,height,columns:1,gap:0,margin:0,offset:0,maxWidth:target.width},elements:[]};
 const {error}=await db.from("union_print_jobs").insert({organization_id:org,name:name.trim().slice(0,100)||"Documento",printer_name:(target.server.name+" · "+target.printer).slice(0,100),quantity:pages.length,start_position:1,document_kind:kind,design,variables:{},batch:[],dispatch_id:dispatchId});
 if(error)throw error;
 const {error:queueError}=await db.rpc("queue_union_print_dispatch",{p_organization_id:org,p_server_id:target.server.id,p_printer:target.printer,p_width_mm:target.width,p_height_mm:height,p_pages:pages,p_request_id:dispatchId});
 if(queueError)throw queueError; // Never retry an ambiguous submission or open a browser print dialog.
 return dispatchId;
}
async function loadPdf(blob:Blob){
 if(blob.size<5||blob.size>50*1024*1024)throw Error("PDF inválido ou maior que 50 MB.");
 const pdfjs=await import("pdfjs-dist/legacy/build/pdf.mjs");
 pdfjs.GlobalWorkerOptions.workerSrc=pdfWorkerUrl;
 return pdfjs.getDocument({data:new Uint8Array(await blob.arrayBuffer()),useSystemFonts:true,isEvalSupported:false});
}
type LoadedPdf=Awaited<ReturnType<typeof loadPdf>>;
// Page geometries are normalized to a single physical paper size for the existing PNG job protocol.
async function rasterPdf(task:LoadedPdf,target:Destination,kind:DocumentPrintKind){
 const pdf=await task.promise;
 if(pdf.numPages<1||pdf.numPages>MAX_DOCUMENT_PAGES)throw Error("Imprima até 30 páginas por solicitação.");
 const geometries:Array<{width:number;height:number;rotation:number}>=[];
 for(let n=1;n<=pdf.numPages;n++){
  const page=await pdf.getPage(n);
  let rotation=page.rotate,view=page.getViewport({scale:1,rotation});
  // The installed agent accepts at most 210 mm wide. Rotate A4 landscape onto the same physical A4 sheet.
  if(kind==="a4"&&view.width*MM_PER_POINT>211&&view.width>view.height){rotation=(rotation+90)%360;view=page.getViewport({scale:1,rotation});}
  geometries.push({width:view.width*MM_PER_POINT,height:view.height*MM_PER_POINT,rotation});
  page.cleanup();
 }
 const height=kind==="a4"?297:Math.max(10,Math.ceil(Math.max(...geometries.map(g=>g.height*Math.min(1,target.width/g.width)))-.01));
 if(height>297)throw Error("O cupom excede 297 mm em uma página. Baixe o PDF para imprimir no formato original.");
 const dpi=kind==="receipt"?203:150;const pages:string[]=[];
 for(let n=1;n<=pdf.numPages;n++){
  const page=await pdf.getPage(n),g=geometries[n-1];
  const factor=Math.min(1,target.width/g.width,height/g.height);
  const viewport=page.getViewport({scale:dpi/72*factor,rotation:g.rotation});
  const bitmap=canvas(Math.ceil(viewport.width),Math.ceil(viewport.height));
  const sheet=canvas(paperPixels(target.width,dpi),paperPixels(height,dpi));
  try{
   await page.render({canvas:bitmap.c,canvasContext:bitmap.context,viewport,background:"#fff"}).promise;
   sheet.context.drawImage(bitmap.c,Math.floor((sheet.c.width-bitmap.c.width)/2),0);
   pages.push(sheet.c.toDataURL("image/png").split(",")[1]);
   if(!validDocumentPayload(pages))throw Error("Documento excede o limite da fila. Baixe o PDF para imprimir manualmente.");
  }finally{bitmap.c.width=bitmap.c.height=sheet.c.width=sheet.c.height=0;page.cleanup();}
 }
 return {height,pages};
}
async function printPdfWithTarget(org:string,name:string,blob:Blob,kind:DocumentPrintKind,target:Destination){
 const task=await loadPdf(blob);
 try{const payload=await rasterPdf(task,target,kind);return await enqueue(org,name,kind,target,payload.height,payload.pages);}
 finally{await task.destroy();}
}
export async function printPdfDirect({org,name,blob,kind="auto"}:{org:string;name:string;blob:Blob;kind?:DocumentPrintKind|"auto"}){
 return exclusive(org,name,async()=>{
  const task=await loadPdf(blob);
  try{
   const pdf=await task.promise;
   if(!pdf.numPages)throw Error("PDF sem páginas.");
   const first=await pdf.getPage(1),view=first.getViewport({scale:1});
   const resolved=kind==="auto"?(view.width*MM_PER_POINT<=90?"receipt":"a4"):kind;
   first.cleanup();
   const target=await destination(org,resolved);
   const payload=await rasterPdf(task,target,resolved);
   return await enqueue(org,name,resolved,target,payload.height,payload.pages);
  }finally{await task.destroy();}
 });
}

/** Render locally generated HTML using a script-disabled iframe, at the selected printer width. */
async function freezeHtml(html:string,kind:DocumentPrintKind,width:number):Promise<Blob>{
 const {default:html2pdf}=await import("html2pdf.js");
 const {copyComputedStyle}=await import("@/features/documents/domain/order-print-freeze-style.mjs");
 const margin=kind==="a4"?11:4,innerWidth=width-margin*2;
 const frame=document.createElement("iframe");
 frame.setAttribute("aria-hidden","true");frame.setAttribute("sandbox","allow-same-origin");
 Object.assign(frame.style,{position:"fixed",left:"-100000px",top:"0",width:innerWidth+"mm",height:"1px",border:"0",opacity:"0",pointerEvents:"none"});
 let worker:any,timer:number|undefined;
 try{
  const ready=new Promise<void>((resolve,reject)=>{
   frame.addEventListener("load",()=>resolve(),{once:true});
   timer=window.setTimeout(()=>reject(Error("Tempo excedido ao preparar o documento.")),15000);
  });
  frame.srcdoc=html;document.body.appendChild(frame);await ready;
  const doc=frame.contentDocument,view=frame.contentWindow;
  if(!doc||!view)throw Error("Documento indisponível.");
  // Apply print media rules instead of the screen-preview rules.
  for(const sheet of Array.from(doc.styleSheets)){
   for(let i=sheet.cssRules.length-1;i>=0;i--){
    const rule=sheet.cssRules[i];
    if(rule.type===4){
     const media=rule as CSSMediaRule;
     if(/\bprint\b/.test(media.conditionText)){const rules=Array.from(media.cssRules).map(r=>r.cssText);sheet.deleteRule(i);for(let j=0;j<rules.length;j++)sheet.insertRule(rules[j],i+j);}
     else if(/\bscreen\b/.test(media.conditionText))sheet.deleteRule(i);
    }
   }
  }
  await doc.fonts?.ready;
  await Promise.all(Array.from(doc.images).map(img=>Promise.race([img.decode().catch(()=>{}),new Promise(resolve=>window.setTimeout(resolve,8000))])));
  Object.assign(doc.body.style,{width:innerWidth+"mm",maxWidth:"none",height:"auto",minHeight:"0",padding:"0",margin:"0",background:"#fff",overflow:"visible",boxShadow:"none"});
  for(const el of [doc.body,...Array.from(doc.body.querySelectorAll<HTMLElement>("*"))])if("style" in el)copyComputedStyle(view.getComputedStyle(el),el.style);
  Object.assign(doc.body.style,{height:"auto",minHeight:"0",maxHeight:"none",overflow:"visible"});
  // Paginate on full A4 / maximum receipt length first. For a short receipt,
  // derive the real height from the html2pdf canvas, not from iframe scrollHeight:
  // collapsed margins and cloned layout can otherwise create an extra strip.
  const options={margin,image:{type:"jpeg",quality:.98},html2canvas:{scale:2,backgroundColor:"#fff",useCORS:true,allowTaint:false,logging:false,windowWidth:doc.body.scrollWidth,windowHeight:doc.body.scrollHeight+64,onclone:(clone:Document)=>{clone.querySelectorAll("style,link[rel='stylesheet']").forEach(n=>n.remove());clone.body.style.background="#fff";clone.body.style.color="#111";}},jsPDF:{unit:"mm",format:[width,297],orientation:"portrait",compress:true},pagebreak:{mode:["css","legacy"],avoid:kind==="receipt"?[".item",".row"]:["tr","figure"]}};
  worker=(html2pdf as any)().set(options).from(doc.body);
  if(kind==="receipt"){
   const captured:HTMLCanvasElement=await worker.toCanvas().get("canvas");
   if(!captured.width||!captured.height)throw Error("Cupom sem conteúdo.");
   const height=Math.max(10,Math.ceil(captured.height/captured.width*innerWidth+margin*2+2));
   if(height<=297){
    const compact={...options,jsPDF:{...options.jsPDF,format:[width,height],orientation:width>height?"landscape":"portrait"}};
    return await (html2pdf as any)().set(compact).from(captured,"canvas").outputPdf("blob");
   }
  }
  return await worker.outputPdf("blob");
 }finally{window.clearTimeout(timer);frame.remove();worker?.prop?.overlay?.remove();worker?.prop?.container?.remove();}
}
export async function printHtmlDirect({org,name,html,kind="a4"}:{org:string;name:string;html:string;kind?:DocumentPrintKind}){
 return exclusive(org,name,async()=>{
  const target=await destination(org,kind);
  const blob=await freezeHtml(html,kind,target.width);
  return printPdfWithTarget(org,name,blob,kind,target);
 });
}

export async function downloadA4HtmlPdf(html:string,name:string){
 const blob=await freezeHtml(html,"a4",210);
 const url=URL.createObjectURL(blob);
 try{const link=document.createElement("a");link.href=url;link.download=name+".pdf";link.click();}
 finally{window.setTimeout(()=>URL.revokeObjectURL(url),2000);}
}
