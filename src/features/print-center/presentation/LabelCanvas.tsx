import { useRef, type PointerEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QRCodeSVG } from "qrcode.react";
import { barcode39, planRows, planFeed, isA4Paper, paperWidth, resolveVariables, imageSource, validDesign, type LabelDesign, type LabelElement } from "../domain/label-design";
import {safePrintDesign,fitLabelText,assertPrintableCodes,printRasterRatio} from "../domain/adaptive-label";

export function LabelCanvas({design,values={},selected,onSelect,onMove}:{design:LabelDesign;values?:Record<string,string>;selected?:string;onSelect?:(id:string)=>void;onMove?:(id:string,x:number,y:number)=>void}){
 const svg=useRef<SVGSVGElement>(null);
 const drag=useRef<{id:string;x:number;y:number;px:number;py:number}|null>(null);
 const p=design.paper;
 const point=(event:PointerEvent<SVGElement>)=>{
  const matrix=svg.current?.getScreenCTM();
  if(!matrix)return {x:0,y:0};
  const result=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
  return {x:result.x,y:result.y};
 };
 return <svg ref={svg} xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${p.width} ${p.height}`} style={{display:"block",width:"100%",height:"100%",background:"#fff",touchAction:onMove?"none":undefined}} onPointerMove={event=>{
  if(!drag.current||!onMove)return;
  const q=point(event),d=drag.current;
  onMove(d.id,Math.round((d.x+q.x-d.px)*10)/10,Math.round((d.y+q.y-d.py)*10)/10);
 }} onPointerUp={()=>{drag.current=null;}} onPointerCancel={()=>{drag.current=null;}}>
 <rect width={p.width} height={p.height} fill="white"/>
 {design.elements.map(e=>{
  const v=resolveVariables(e.value,values),barcode=e.kind==="barcode"?barcode39(v):null;
  const cx=e.w/2,cy=e.h/2;
  const {font,lines,lineHeight}=e.kind==="text"?fitLabelText(v,e):{font:e.font*25.4/72,lines:[v],lineHeight:e.font*25.4/72*1.22};
  const x=e.align==="center"?cx:e.align==="right"?e.w-.25:.25;
  const anchor=e.align==="center"?"middle":e.align==="right"?"end":"start";
  return <svg key={e.id} x={e.x} y={e.y} width={e.w} height={e.h} viewBox={`0 0 ${e.w} ${e.h}`} overflow="hidden" onPointerDown={onSelect?event=>{
   event.stopPropagation();onSelect(e.id);
   if(onMove){const q=point(event);drag.current={id:e.id,x:e.x,y:e.y,px:q.x,py:q.y};event.currentTarget.setPointerCapture(event.pointerId);}
  }:undefined} style={onSelect?{cursor:"move"}:undefined}>
   <g transform={`rotate(${e.rotation} ${cx} ${cy})`}>
    {e.kind==="text"&&<text x={x} y={cy-(lines.length-1)*lineHeight/2} dominantBaseline="central" textAnchor={anchor} fontSize={font} fontFamily="Arial, sans-serif" fontWeight={e.bold?700:400} fontStyle={e.italic?"italic":"normal"} textDecoration={e.underline?"underline":"none"} fill="black">{lines.map((line,i)=><tspan key={i} x={x} dy={i?lineHeight:0}>{line}</tspan>)}</text>}
    {e.kind==="qr"&&v&&v.length<=500&&<svg x={(e.w-Math.min(e.w,e.h))/2} y={(e.h-Math.min(e.w,e.h))/2} width={Math.min(e.w,e.h)} height={Math.min(e.w,e.h)} viewBox="0 0 100 100"><QRCodeSVG value={v} size={100} level="M" marginSize={4}/></svg>}
    {barcode&&<svg width={e.w} height={e.h} viewBox={`0 0 ${barcode.width} 30`} preserveAspectRatio="none">{barcode.bars.map((bar,i)=><rect key={i} x={bar.x} y={0} width={bar.width} height={23} fill="black"/>)}<text x={barcode.width/2} y={29} fontSize={5} textAnchor="middle" fill="black">{barcode.text}</text></svg>}
    {e.kind==="image"&&imageSource(v)&&<image href={v} width={e.w} height={e.h} preserveAspectRatio="xMidYMid meet"/>}
    {e.kind==="line"&&<line x1={0} x2={e.w} y1={cy} y2={cy} stroke="black" strokeWidth=".35"/>}
    {e.kind==="box"&&<rect x=".2" y=".2" width={Math.max(0,e.w-.4)} height={Math.max(0,e.h-.4)} fill="none" stroke="black" strokeWidth=".35"/>}
   </g>
   {onSelect&&<rect width={e.w} height={e.h} fill="transparent" stroke={selected===e.id?"#2563eb":"transparent"} strokeWidth=".25" strokeDasharray=".6 .3"/>}
  </svg>;
 })}
 </svg>;
}

export function renderLabelPrint(popup:Window,design:LabelDesign,quantity:number,start:number,values:Record<string,string>[],baseValues:Record<string,string>={},autoPrint=false){
 const p=design.paper;
 if(!validDesign(design,baseValues)&&!values.length)throw Error("Confira o desenho e o conteúdo da etiqueta.");
 const rows=planRows(quantity,p.columns,start);
 const labels=Array.from({length:quantity},(_,i)=>{
  const vars={...baseValues,...(values[i]||{})};
  if(!validDesign(design,vars))throw Error("Etiqueta "+(i+1)+" inválida. Confira os códigos e as medidas.");
  const fitted=safePrintDesign(design,vars);assertPrintableCodes(fitted,vars);
  return renderToStaticMarkup(<LabelCanvas design={fitted} values={vars}/>);
 });
 const width=paperWidth(p),height=isA4Paper(p)?297:p.height;
 const pages=rows.map(row=>'<main class="sheet">'+row.map(i=>'<div class="label">'+(i===null?"":labels[i])+'</div>').join("")+'</main>').join("");
 popup.document.open();
 popup.document.write('<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Union World – Impressão</title><style>@page{size:'+width+'mm '+height+'mm;margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0;font-family:Arial;background:#e9edf2}.toolbar{padding:16px;text-align:center}.sheet{display:flex;gap:'+p.gap+'mm;width:'+width+'mm;height:'+height+'mm;padding:0 '+p.margin+'mm;align-items:center;background:white;margin:8px auto;break-inside:avoid;break-after:page}.sheet:last-child{break-after:auto}.label{flex:0 0 '+p.width+'mm;width:'+p.width+'mm;height:'+p.height+'mm;overflow:hidden}@media print{html,body{background:white}.toolbar{display:none}.sheet{margin:0;outline:0}}</style></head><body><div class="toolbar"><button id="print" type="button">Imprimir</button><p>Selecione o papel correspondente, escala 100% e sem margens.</p></div>'+pages+'<script>document.getElementById("print").onclick=function(){window.print()};'+(autoPrint?'window.addEventListener("load",function(){window.focus();window.print();});':'')+'<\/script></body></html>');
 popup.document.close();
}

const AGENT_URL="http://127.0.0.1:17631";
export async function agentStatus(key:string):Promise<{ready:boolean;printer:string|null}>{
 if(!/^[a-f0-9]{64}$/.test(key))throw Error("Chave de pareamento inválida.");
 const response=await fetch(AGENT_URL+"/status",{headers:{"X-Union-Print-Key":key},cache:"no-store",signal:AbortSignal.timeout(5000)});
 if(!response.ok)throw Error("Agente não autorizado ou indisponível.");
 return response.json();
}
async function toImage(markup:string):Promise<HTMLImageElement>{
 const url=URL.createObjectURL(new Blob([markup],{type:"image/svg+xml;charset=utf-8"}));
 try{const image=new Image();image.src=url;await image.decode();return image;}finally{URL.revokeObjectURL(url);}
}
export async function printWithAgent(key:string,design:LabelDesign,quantity:number,start:number,batch:Record<string,string>[],base:Record<string,string>={}){
 const status=await agentStatus(key);if(!status.ready)throw Error("Autorize a impressão direta no agente.");
 const {width,height,pages}=await rasterizeLabelPages(design,quantity,start,batch,base,100,20*1024*1024);
 // Não repetir automaticamente após falha: o spooler pode já ter recebido o trabalho.
 const response=await fetch(AGENT_URL+"/print",{method:"POST",headers:{"Content-Type":"application/json","X-Union-Print-Key":key},body:JSON.stringify({widthMm:width,heightMm:height,pages}),signal:AbortSignal.timeout(120000)});
 const result=await response.json();if(!response.ok||!result.submitted)throw Error(result.error||"Não foi possível confirmar o envio ao spooler.");
 return result as {submitted:boolean;printer:string;pages:number};
}

export async function rasterizeLabelPages(design:LabelDesign,quantity:number,start:number,batch:Record<string,string>[],base:Record<string,string>,maxRows=30,maxBytes=1900000){
 const p=design.paper,rows=planRows(quantity,p.columns,start),width=paperWidth(p);
 if(!validDesign(design,{...base,...(batch[0]||{})})||rows.length>maxRows)throw Error("Impressão direta: limite de "+maxRows+" fileiras por solicitação.");
 const feed=planFeed(p,rows.length),height=feed.pageHeight;
 const ratio=printRasterRatio(width,height,p.dpi),pages:string[]=[];
 const canvas=document.createElement("canvas");canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
 const ctx=canvas.getContext("2d");if(!ctx)throw Error("Não foi possível preparar as imagens.");
 let size=0;
 for(let first=0;first<rows.length;first+=feed.rowsPerPage){
  ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);
  for(const [line,row] of rows.slice(first,first+feed.rowsPerPage).entries()){
   const top=feed.top+line*feed.pitch;
   for(let col=0;col<row.length;col++){
    const i=row[col];if(i===null)continue;
    const vars={...base,...(batch[i]||{})};if(!validDesign(design,vars))throw Error("Etiqueta "+(i+1)+" inválida.");
    const fitted=safePrintDesign(design,vars);assertPrintableCodes(fitted,vars);
    const svg=renderToStaticMarkup(<LabelCanvas design={fitted} values={vars}/>);
    const sized=svg.replace(/^<svg /,'<svg width="'+Math.round(p.width*ratio)+'" height="'+Math.round(p.height*ratio)+'" ').replace("width:100%;height:100%;","");
    const image=await toImage(sized);
    ctx.drawImage(image,(p.margin+col*(p.width+p.gap))*ratio,top*ratio,p.width*ratio,p.height*ratio);
   }
  }
  const png=canvas.toDataURL("image/png").split(",")[1];size+=png.length;if(size>maxBytes)throw Error("Lote direto muito grande. Divida em solicitações menores.");pages.push(png);
 }
 return {width,height,pages};
}
