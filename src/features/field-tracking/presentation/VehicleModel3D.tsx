import {useMemo,useRef,useState} from "react";
import type {VehicleType} from "../infrastructure/vehicle-profile.repository";
type P=[number,number,number];
type Face={points:P[];fill:string;stroke?:string};
type Profile=[number,number][];
function extrude(profile:Profile,width:number,color:string,faces:Face[],top=color){
 const a=profile.map(([x,y])=>[x,y,-width/2] as P),b=profile.map(([x,y])=>[x,y,width/2] as P);
 faces.push({points:a,fill:color},{points:b,fill:color});
 for(let i=0;i<a.length;i++){const j=(i+1)%a.length;faces.push({points:[a[i],a[j],b[j],b[i]],fill:i===0?top:color,stroke:"#17203335"});}
}
function box(x:number,y:number,z:number,w:number,h:number,d:number,color:string,faces:Face[]){
 const a:P[]=[[x,y,z],[x+w,y,z],[x+w,y+h,z],[x,y+h,z]],b:P[]=a.map(p=>[p[0],p[1],z+d]);
 faces.push({points:a,fill:color},{points:b,fill:color});
 for(let i=0;i<4;i++){const j=(i+1)%4;faces.push({points:[a[i],a[j],b[j],b[i]],fill:color});}
}
function wheel(x:number,z:number,r:number,faces:Face[],width=.24){
 const sides=[z-width/2,z+width/2];
 const ring=(side:number,radius:number)=>Array.from({length:16},(_,i)=>[x+Math.cos(i*Math.PI/8)*radius,r+Math.sin(i*Math.PI/8)*radius,side] as P);
 const a=ring(sides[0],r),b=ring(sides[1],r);
 for(let i=0;i<16;i++)faces.push({points:[a[i],a[(i+1)%16],b[(i+1)%16],b[i]],fill:"#252932"});
 faces.push({points:a,fill:"#171a22"},{points:b,fill:"#171a22"});
 for(const side of [sides[0]-.008,sides[1]+.008]){faces.push({points:ring(side,r*.58),fill:"#aeb6c4"},{points:ring(side+(side<z?-.007:.007),r*.22),fill:"#475569"});}
}
function mesh(type:VehicleType,color:string){
 const faces:Face[]=[];
 if(type==="motorcycle"){
  wheel(-1.1,0,.46,faces,.28);wheel(1.1,0,.46,faces,.28);
  extrude([[-1.0,.52],[-.58,1.03],[.25,.94],[.83,.61],[.25,.38],[-.65,.38]],.35,color,faces);
  extrude([[-.9,.91],[-.58,1.18],[.03,1.14],[.25,.92]],.48,color,faces);
  box(.18,.91,-.23,.65,.14,.46,"#252932",faces);
  box(-1.02,.49,-.10,.13,.79,.2,"#9ca3af",faces);
  box(-1.18,1.23,-.43,.28,.1,.86,"#1f2937",faces);
  box(-1.22,1.02,-.18,.12,.18,.36,"#fef3c7",faces);
  box(.84,.84,-.18,.12,.14,.36,"#ef4444",faces);return faces;
 }
 const large=type==="truck",van=type==="van"||type==="utility",pickup=type==="pickup";
 const l=large?2.7:van?2.3:2.1,w=large?1.64:1.5,r=large?.43:.35;
 const y=large?.68:.48,base=large?1.05:.93;
 extrude([[-l,y],[-l+.14,base],[-l+.75,base],[l-.12,base],[l,y+.2],[l-.12,y],[-l+.14,y]],w,color,faces);
 if(large){
   extrude([[-l+.06,base],[-l+.12,2.06],[-l+.86,2.28],[-.83,2.28],[-.78,base]],w,color,faces);
   box(-.68,base,-w*.51,l+.62,1.48,w*1.02,color,faces);
   box(-l+.01,1.38,-w*.44,.07,.57,w*.88,"#263d53",faces);
 }else if(van){
   extrude([[-l+.45,base],[-l+.85,1.94],[l-.18,1.94],[l-.04,base]],w*.97,color,faces);
   extrude([[-l+.45,base+.08],[-l+.82,1.78],[-l+.97,1.78],[-l+.97,base+.08]],w*.92,"#304c63",faces);
 }else{
   const rear=pickup?.35:1.38;
   extrude([[-1.23,base],[-.65,1.61],[rear-.35,1.61],[rear,base]],w*.92,color,faces);
   extrude([[-1.15,base+.05],[-.64,1.54],[-.46,1.54],[-.46,base+.05]],w*.91,"#263d53",faces);
   extrude([[-.4,base+.08],[-.4,1.53],[rear-.42,1.53],[rear-.08,base+.08]],w*.925,"#314b61",faces);
   if(pickup){box(.53,base,-w/2,.14,.26,w,color,faces);box(.58,base,-w/2,1.34,.23,.14,color,faces);box(.58,base,w/2-.14,1.34,.23,.14,color,faces);box(1.82,base,-w/2,.14,.23,w,color,faces);}
 }
 for(const x of [-l+.65,l-.65])for(const z of [-w/2,w/2])wheel(x,z,r,faces);
 if(large)for(const z of [-w/2,w/2])wheel(l-1.42,z,r,faces);
 for(const z of [-w*.39,w*.24]){
  box(-l-.018,base-.23,z,.07,.15,w*.16,"#fff4cc",faces);
  box(l-.025,base-.2,z,.07,.16,w*.16,"#d92e38",faces);
 }
 box(-l-.04,y+.02,-w*.44,.09,.1,w*.88,"#64748b",faces);box(l-.03,y+.02,-w*.44,.09,.1,w*.88,"#64748b",faces);
 return faces;
}
export function VehicleModel3D({type,color,plate}:{type:VehicleType;color:string;plate:string}){
 const [angle,setAngle]=useState(32),[tilt,setTilt]=useState(20);
 const drag=useRef<{x:number;angle:number}|null>(null);
 const model=useMemo(()=>mesh(type,/^#[0-9a-f]{6}$/i.test(color)?color:"#94a3b8"),[type,color]);
 const a=angle*Math.PI/180,t=tilt*Math.PI/180;
 const project=([x,y,z]:P)=>{const rx=x*Math.cos(a)-z*Math.sin(a),rz=x*Math.sin(a)+z*Math.cos(a);return [180+rx*47,154-y*Math.cos(t)*47-rz*Math.sin(t)*47,rz*Math.cos(t)-y*Math.sin(t)] as P;};
 const projected=model.map((face,i)=>{const points=face.points.map(project);return {...face,i,points,depth:points.reduce((n,p)=>n+p[2],0)/points.length};}).sort((a,b)=>a.depth-b.depth);
 return <div className="space-y-2 rounded-xl border border-border bg-muted/20 p-3">
 <svg viewBox="0 0 360 210" className="block w-full touch-pan-y cursor-grab active:cursor-grabbing" role="img" aria-label="Modelo tridimensional genérico do veículo" onPointerDown={e=>{drag.current={x:e.clientX,angle};e.currentTarget.setPointerCapture(e.pointerId);}} onPointerMove={e=>{if(drag.current)setAngle((drag.current.angle+(e.clientX-drag.current.x)*.8+3600)%360);}} onPointerUp={()=>{drag.current=null;}} onPointerCancel={()=>{drag.current=null;}}>
 <ellipse cx="180" cy="166" rx="130" ry="24" fill="#000000" opacity=".09"/>
 {projected.map(f=><polygon key={f.i} points={f.points.map(p=>p[0].toFixed(2)+","+p[1].toFixed(2)).join(" ")} fill={f.fill} stroke={f.stroke??"#17203345"} strokeWidth=".5"/>)}
 </svg><div className="flex items-center justify-center"><span className="rounded border border-slate-400 bg-white px-3 py-1 font-mono text-sm font-bold tracking-wider text-slate-900">{plate||"ABC1D23"}</span></div>
 <label className="block text-xs text-muted-foreground">Girar 360°<input type="range" min="0" max="360" value={angle} onChange={e=>setAngle(Number(e.target.value))} className="w-full"/></label>
 <label className="block text-xs text-muted-foreground">Inclinação<input type="range" min="10" max="45" value={tilt} onChange={e=>setTilt(Number(e.target.value))} className="w-full"/></label>
 <p className="text-xs text-muted-foreground">Modelo 3D simplificado por categoria, com a cor e placa do cadastro. Não é uma reprodução do modelo real.</p></div>;
}
