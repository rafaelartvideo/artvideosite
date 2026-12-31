import {validPaper,fitElement,barcode39,resolveVariables,MAX_ROW_GAP,type LabelDesign,type LabelPaper,type LabelElement,type LabelFeed} from "./label-design";
import {calibratedLabelDesign,type SharedPrinterServer} from "./printer-preference";

export type PrinterMedia={paper:LabelPaper|null;horizontalOffset:number;dpi:203|300;rowGap?:number;feed?:LabelFeed};
export function printerMedia(server:SharedPrinterServer|undefined,printer:string):PrinterMedia|null{
 const media=server?.printer_media;
 if(!media||!Object.prototype.hasOwnProperty.call(media,printer))return null;
 const m=media[printer];
 if(!m||!Number.isFinite(m.horizontalOffset)||Math.abs(m.horizontalOffset)>5||![203,300].includes(m.dpi)||!(m.paper===null||validPaper(m.paper)))return null;
 if(m.rowGap!==undefined&&!(Number.isFinite(m.rowGap)&&m.rowGap>=0&&m.rowGap<=MAX_ROW_GAP))return null;
 if(m.feed!==undefined&&m.feed!=="sensor"&&m.feed!=="continuous")return null;
 return m;
}
export function printerPaper(paper:LabelPaper,server:SharedPrinterServer|undefined,printer:string):LabelPaper{
 if(!server)return {...paper};
 const m=printerMedia(server,printer);
 const base=m?.paper?{...m.paper,offset:0}:paper;
 const calibrated=calibratedLabelDesign({paper:base},server,printer).paper;
 return {...calibrated,horizontalOffset:m?.horizontalOffset??0,dpi:m?.dpi??203,...(m?.rowGap===undefined?{}:{rowGap:m.rowGap}),...(m?.feed===undefined?{}:{feed:m.feed})};
}
export function adaptDesignToPaper(design:LabelDesign,paper:LabelPaper):LabelDesign{
 const sx=paper.width/design.paper.width,sy=paper.height/design.paper.height;
 return {paper:{...paper},elements:design.elements.map(e=>fitElement({...e,x:e.x*sx,y:e.y*sy,w:e.w*sx,h:e.h*sy,font:Math.max(4,Math.min(72,e.font*Math.min(sx,sy)))},paper))};
}
export function preparePrinterLabel(design:LabelDesign,server:SharedPrinterServer,printer:string):LabelDesign{
 return adaptDesignToPaper(design,printerPaper(design.paper,server,printer));
}

// A correction shifts the ink, not the media or the row pitch. Fit the whole design
// proportionally into a safe rectangle; preserve relative layout and leave barcode quiet zones.
export function safePrintDesign(design:LabelDesign,values:Record<string,string>={}):LabelDesign{
 const p=design.paper;
 if(!validPaper(p)||!design.elements.length)return design;
 const pad=Math.min(1.25,p.width/10,p.height/10);
 // Text boxes may cover the entire paper even when the ink occupies one line.
 // Compact unrotated text boxes first, so real calibration is not cancelled by empty space.
 const elements=design.elements.map(e=>{
  if(e.kind!=="text"||e.rotation!==0)return e;
  const v=resolveVariables(e.value,values),fit=fitLabelText(v,e);
  const w=Math.min(e.w,Math.max(.5,fit.width+.65)),h=Math.min(e.h,Math.max(.5,fit.lines.length*fit.lineHeight+.5));
  return {...e,x:e.x+(e.align==="center"?(e.w-w)/2:e.align==="right"?e.w-w:0),y:e.y+(e.h-h)/2,w,h,font:Math.max(4,fit.font*72/25.4)};
 });
 const left=Math.min(...elements.map(e=>e.x)),top=Math.min(...elements.map(e=>e.y));
 const right=Math.max(...elements.map(e=>e.x+e.w)),bottom=Math.max(...elements.map(e=>e.y+e.h));
 const bw=Math.max(.5,right-left),bh=Math.max(.5,bottom-top);
 // O ajuste desloca o conteúdo exatamente o pedido. Para isso ele pode usar a margem de segurança,
 // nunca sair do papel; o conteúdo só é reduzido quando não há espaço para o deslocamento.
 // A redução para na menor escala em que QR Code e código de barras continuam legíveis.
 const clamp=(n:number,min:number,max:number)=>Math.max(min,Math.min(max,n));
 const dx=p.horizontalOffset??0,dy=p.offset;
 const still=Math.min(1,(p.width-2*pad)/bw,(p.height-2*pad)/bh);
 // Centro sem ajuste e centro pedido: a diferença entre eles é exatamente o ajuste.
 const centerX=clamp((left+right)/2-bw*still/2,pad,p.width-pad-bw*still)+bw*still/2;
 const centerY=clamp((top+bottom)/2-bh*still/2,pad,p.height-pad-bh*still)+bh*still/2;
 const targetX=clamp(centerX+dx,0,p.width),targetY=clamp(centerY+dy,0,p.height);
 const moved=Math.min(still,Math.max(.5,2*Math.min(targetX,p.width-targetX))/bw,Math.max(.5,2*Math.min(targetY,p.height-targetY))/bh);
 const codeFloor=Math.max(0,...elements.map(e=>{
  if(e.kind==="qr")return 8/Math.min(e.w,e.h);
  const code=e.kind==="barcode"?barcode39(resolveVariables(e.value,values)):null;
  return code?.25*code.width/e.w:0;
 }));
 const scale=Math.max(moved,Math.min(still,codeFloor*1.001));
 const w=bw*scale,h=bh*scale;
 const x=clamp(targetX-w/2,0,p.width-w);
 const y=clamp(targetY-h/2,0,p.height-h);
 return {paper:{...p,offset:0,horizontalOffset:0},elements:elements.map(e=>({...e,x:x+(e.x-left)*scale,y:y+(e.y-top)*scale,w:e.w*scale,h:e.h*scale,font:Math.max(4,e.font*scale)}))};
}
export function assertPrintableCodes(design:LabelDesign,values:Record<string,string>){
 for(const e of design.elements){
  const v=resolveVariables(e.value,values);
  if(e.kind==="barcode"){
   const code=barcode39(v);
   if(!code||e.w/code.width<.25)throw Error("Código de barras muito denso para este tamanho de etiqueta. Use QR Code ou um papel maior.");
  }
  if(e.kind==="qr"&&Math.min(e.w,e.h)<8)throw Error("QR Code muito pequeno. Aumente a área do código ou o tamanho da etiqueta.");
 }
}
type Measure=(line:string,font:number)=>number;
let measurementCanvas:CanvasRenderingContext2D|null|undefined;
function textMeasure(v:string,f:number,bold:boolean,italic=false){
 if(measurementCanvas===undefined&&typeof document!=="undefined"){
  try{measurementCanvas=document.createElement("canvas").getContext("2d");}catch{measurementCanvas=null;}
 }
 if(measurementCanvas){
  measurementCanvas.font=(italic?"italic ":"")+(bold?"700 ":"400 ")+(f*96/25.4)+"px Arial, sans-serif";
  return measurementCanvas.measureText(v).width*25.4/96*1.04;
 }
 return Array.from(v).reduce((n,c)=>n+(/[ilI1.,:;| ]/.test(c)?.34:/[MW@%]/.test(c)?.98:.72),0)*f;
}
export function fitLabelText(value:string,e:LabelElement,measure:Measure=(v,f)=>textMeasure(v,f,e.bold,e.italic)){
 const width=Math.max(.1,e.w-.5),height=Math.max(.1,e.h-.35),maxFont=e.font*25.4/72;
 function wrap(font:number){
  const lines:string[]=[];
  for(const paragraph of value.split("\n")){
   let line="";
   for(const word of paragraph.split(/\s+/)){
    const next=line?line+" "+word:word;
    if(measure(next,font)<=width){line=next;continue;}
    if(line){lines.push(line);line="";}
    for(const ch of Array.from(word)){
     if(line&&measure(line+ch,font)>width){lines.push(line);line="";}
     line+=ch;
    }
   }
   lines.push(line);
  }
  return lines;
 }
 const minFont=Math.min(maxFont,Math.max(.65,Math.min(4*25.4/72,height/1.25)));
 let font=maxFont,lines=wrap(font);
 const fits=()=>lines.length*font*1.22<=height&&lines.every(l=>measure(l,font)<=width);
 for(let i=0;i<80&&!fits()&&font>minFont;i++){font=Math.max(minFont,font*.94);lines=wrap(font);}
 const maxLines=Math.max(1,Math.floor(height/(font*1.22)));
 const clipped=lines.length>maxLines||lines.some(l=>measure(l,font)>width);
 if(clipped){
  lines=lines.slice(0,maxLines);
  const last=lines.length-1;let chars=Array.from(lines[last]||"");
  while(chars.length&&measure(chars.join("")+"…",font)>width)chars.pop();
  lines[last]=measure("…",font)<=width?chars.join("")+"…":"";
 }
 return {font,lines,width:Math.max(0,...lines.map(l=>measure(l,font))),lineHeight:font*1.22,truncated:clipped};
}
export function printRasterRatio(width:number,height:number,dpi:number=203){
 return Math.min(dpi/25.4,2999/width,3499/height,Math.sqrt(8_990_000/(width*height)));
}

/**
 * Teste de alinhamento: uma moldura a 4 mm de cada borda e a posição (fileira e coluna) em cada etiqueta.
 * A folga permite ver o ajuste sem que a área segura reduza a moldura.
 */
export function alignmentTest(paper:LabelPaper,rows:number){
 const inset=Math.min(4,paper.width/5,paper.height/5),w=paper.width-2*inset,h=paper.height-2*inset;
 const at=(kind:"box"|"text",value:string):LabelElement=>({id:kind,kind,value,x:inset,y:inset,w,h,font:9,bold:true,align:"center",rotation:0});
 const quantity=rows*paper.columns;
 return {
  design:{paper:{...paper},elements:[at("box",""),{...at("text","F{{fileira}} C{{coluna}}"),x:inset+.5,y:inset+.5,w:w-1,h:h-1}]},
  quantity,
  batch:Array.from({length:quantity},(_,i)=>({fileira:String(Math.floor(i/paper.columns)+1),coluna:String(i%paper.columns+1)})),
 };
}

const browserKey=(org:string)=>"union-browser-label-paper:"+org;
export function readBrowserLabelPaper(org:string):LabelPaper|null{
 try{const raw=localStorage.getItem(browserKey(org));if(!raw)return null;const p=JSON.parse(raw);return validPaper(p)?p:null;}catch{return null;}
}
export function saveBrowserLabelPaper(org:string,paper:LabelPaper|null){
 if(paper===null){localStorage.removeItem(browserKey(org));return;}
 if(!validPaper(paper))throw Error("Medidas de papel inválidas.");
 localStorage.setItem(browserKey(org),JSON.stringify(paper));
}
