import { useRef, type PointerEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QRCodeSVG } from "qrcode.react";
import { barcode39, planRows, paperWidth, resolveVariables, imageSource, validDesign, type LabelDesign, type LabelElement } from "../domain/label-design";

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
  const font=e.font*25.4/72;
  const lines=v.split("\n").flatMap(line=>{const max=Math.max(1,Math.floor(e.w/(font*.55)));return line.length>max?Array.from({length:Math.ceil(line.length/max)},(_,i)=>line.slice(i*max,(i+1)*max)):[line];});
  const x=e.align==="center"?cx:e.align==="right"?e.w:0;
  const anchor=e.align==="center"?"middle":e.align==="right"?"end":"start";
  return <svg key={e.id} x={e.x} y={e.y} width={e.w} height={e.h} viewBox={`0 0 ${e.w} ${e.h}`} overflow="hidden" onPointerDown={onSelect?event=>{
   event.stopPropagation();onSelect(e.id);
   if(onMove){const q=point(event);drag.current={id:e.id,x:e.x,y:e.y,px:q.x,py:q.y};event.currentTarget.setPointerCapture(event.pointerId);}
  }:undefined} style={onSelect?{cursor:"move"}:undefined}>
   <g transform={`rotate(${e.rotation} ${cx} ${cy})`}>
    {e.kind==="text"&&<text x={x} y={cy-(lines.length-1)*font*.6} dominantBaseline="middle" textAnchor={anchor} fontSize={font} fontFamily="Arial, sans-serif" fontWeight={e.bold?700:400} fill="black">{lines.map((line,i)=><tspan key={i} x={x} dy={i?font*1.2:0}>{line}</tspan>)}</text>}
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

export function renderLabelPrint(popup:Window,design:LabelDesign,quantity:number,start:number,values:Record<string,string>[],baseValues:Record<string,string>={}){
 const p=design.paper;
 if(!validDesign(design,baseValues)&&!values.length)throw Error("Confira o desenho e o conteúdo da etiqueta.");
 const rows=planRows(quantity,p.columns,start);
 const labels=Array.from({length:quantity},(_,i)=>{
  const vars={...baseValues,...(values[i]||{})};
  if(!validDesign(design,vars))throw Error("Etiqueta "+(i+1)+" inválida. Confira os códigos e as medidas.");
  return renderToStaticMarkup(<LabelCanvas design={design} values={vars}/>);
 });
 const width=paperWidth(p),height=p.maxWidth===210&&p.width===190&&p.height===277?297:p.height;
 const pages=rows.map(row=>'<main class="sheet">'+row.map(i=>'<div class="label">'+(i===null?"":labels[i])+'</div>').join("")+'</main>').join("");
 popup.document.open();
 popup.document.write('<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Union World – Impressão</title><style>@page{size:'+width+'mm '+height+'mm;margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0;font-family:Arial;background:#e9edf2}.toolbar{padding:16px;text-align:center}.sheet{display:flex;gap:'+p.gap+'mm;width:'+width+'mm;height:'+height+'mm;padding:0 '+p.margin+'mm;align-items:center;background:white;margin:8px auto;break-inside:avoid;break-after:page}.sheet:last-child{break-after:auto}.label{flex:0 0 '+p.width+'mm;width:'+p.width+'mm;height:'+p.height+'mm;overflow:hidden;transform:translateY('+p.offset+'mm)}@media print{html,body{background:white}.toolbar{display:none}.sheet{margin:0;outline:0}}</style></head><body><div class="toolbar"><button id="print" type="button">Imprimir</button><p>Selecione o papel correspondente, escala 100% e sem margens.</p></div>'+pages+'<script>document.getElementById("print").onclick=function(){window.print()};<\/script></body></html>');
 popup.document.close();
}
