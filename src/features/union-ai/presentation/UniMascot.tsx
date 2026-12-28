import { useEffect, useRef, useState } from "react";
import { Bot } from "lucide-react";
import { mascotPose, mascotState } from "../domain/uni-mascot-motion.mjs";

type Vec=[number,number,number];
type Part={name:string;center:Vec;scale:Vec;color:Vec;group?:"head"|"left"|"right";metal?:number;emit?:number};
type Props={busy:boolean;speaking?:boolean;listening?:boolean;photo?:boolean;research?:boolean;acting?:boolean;error?:boolean;unavailable?:boolean;compact?:boolean;mini?:boolean;calm?:boolean;wordPulse?:number};
const white:Vec=[.88,.94,.99],blue:Vec=[.10,.32,.79],dark:Vec=[.035,.07,.14],cyan:Vec=[.20,.79,1],silver:Vec=[.34,.44,.57];
const PARTS:Part[]=[
 {name:"head",center:[0,.53,0],scale:[.65,.52,.48],color:white,group:"head",metal:.35},
 {name:"bezel",center:[0,.51,.30],scale:[.56,.38,.25],color:silver,group:"head",metal:.7},
 {name:"visor",center:[0,.51,.39],scale:[.515,.33,.19],color:dark,group:"head",metal:.65},
 {name:"eyeL",center:[-.205,.54,.567],scale:[.080,.112,.024],color:cyan,group:"head",emit:.95},
 {name:"eyeR",center:[.205,.54,.567],scale:[.080,.112,.024],color:cyan,group:"head",emit:.95},
 {name:"mouth",center:[0,.36,.558],scale:[.105,.018,.020],color:cyan,group:"head",emit:.85},
 {name:"earL",center:[-.64,.48,0],scale:[.095,.22,.23],color:blue,group:"head",metal:.6},
 {name:"earR",center:[.64,.48,0],scale:[.095,.22,.23],color:blue,group:"head",metal:.6},
 {name:"earLightL",center:[-.698,.48,.06],scale:[.025,.12,.12],color:cyan,group:"head",emit:.7},
 {name:"earLightR",center:[.698,.48,.06],scale:[.025,.12,.12],color:cyan,group:"head",emit:.7},
 {name:"antenna",center:[0,1.095,0],scale:[.032,.12,.032],color:silver,group:"head",metal:.7},
 {name:"antennaLight",center:[0,1.20,0],scale:[.08,.08,.08],color:cyan,group:"head",emit:.8},
 {name:"neck",center:[0,-.035,0],scale:[.17,.13,.18],color:silver,metal:.7},
 {name:"body",center:[0,-.38,0],scale:[.41,.40,.32],color:white,metal:.35},
 {name:"chest",center:[0,-.36,.245],scale:[.29,.28,.13],color:blue,metal:.65},
 {name:"coreRing",center:[0,-.33,.361],scale:[.135,.135,.033],color:dark,metal:.7},
 {name:"core",center:[0,-.33,.39],scale:[.093,.093,.022],color:cyan,emit:.9},
 {name:"jointL",center:[-.43,-.19,0],scale:[.13,.13,.13],color:silver,metal:.7},
 {name:"jointR",center:[.43,-.19,0],scale:[.13,.13,.13],color:silver,metal:.7},
 {name:"armL",center:[-.53,-.35,0],scale:[.125,.23,.135],color:white,group:"left",metal:.4},
 {name:"armR",center:[.53,-.35,0],scale:[.125,.23,.135],color:white,group:"right",metal:.4},
 {name:"handL",center:[-.56,-.57,.025],scale:[.115,.11,.12],color:blue,group:"left",metal:.55},
 {name:"handR",center:[.56,-.57,.025],scale:[.115,.11,.12],color:blue,group:"right",metal:.55},
 {name:"hipL",center:[-.19,-.73,0],scale:[.105,.12,.115],color:silver,metal:.65},
 {name:"hipR",center:[.19,-.73,0],scale:[.105,.12,.115],color:silver,metal:.65},
 {name:"footL",center:[-.20,-.86,.055],scale:[.19,.11,.23],color:blue,metal:.55},
 {name:"footR",center:[.20,-.86,.055],scale:[.19,.11,.23],color:blue,metal:.55},
];
const labels={idle:"Uni disponível",thinking:"Uni analisando",vision:"Uni analisando imagem",research:"Uni pesquisando",acting:"Uni consultando o CRM",listening:"Uni ouvindo",speaking:"Uni falando",error:"Uni aguardando nova tentativa",unavailable:"Uni indisponível"};
function mesh(){
 const p:number[]=[];
 for(let i=0;i<16;i++)for(let j=0;j<28;j++){
  const point=(a:number,b:number)=>{const u=a*Math.PI/16,v=b*2*Math.PI/28;return [Math.sin(u)*Math.cos(v),Math.cos(u),Math.sin(u)*Math.sin(v)];};
  const a=point(i,j),b=point(i+1,j),c=point(i+1,j+1),d=point(i,j+1);p.push(...a,...b,...c,...a,...c,...d);
 }
 return new Float32Array(p);
}
export function UniMascot({compact=false,mini=false,calm=false,wordPulse=0,...props}:Props){
 const mode=mascotState(props) as keyof typeof labels;
 const canvas=useRef<HTMLCanvasElement>(null),current=useRef(mode),redraw=useRef<()=>void>(()=>{});
 current.current=mode;
 const still=useRef(calm);still.current=calm;
 const lastWord=useRef(0),lastTap=useRef(0);
 useEffect(()=>{lastWord.current=wordPulse?performance.now():0;},[wordPulse]);
 const [fallback,setFallback]=useState(false);
 useEffect(()=>{redraw.current();},[mode,compact,mini,calm]);
 useEffect(()=>{
  const el=canvas.current;if(!el)return;
  const gl=el.getContext("webgl",{alpha:true,antialias:true,premultipliedAlpha:false,powerPreference:"low-power"});if(!gl){setFallback(true);return;}
  const vertex=gl.createShader(gl.VERTEX_SHADER),fragment=gl.createShader(gl.FRAGMENT_SHADER),program=gl.createProgram(),buffer=gl.createBuffer();
  const dispose=()=>{if(buffer)gl.deleteBuffer(buffer);if(program)gl.deleteProgram(program);if(vertex)gl.deleteShader(vertex);if(fragment)gl.deleteShader(fragment);};
  if(!vertex||!fragment||!program||!buffer){dispose();setFallback(true);return;}
  gl.shaderSource(vertex,`attribute vec3 a; uniform vec3 center,scale,pivot; uniform float yaw,pitch,tilt,bob,aspect,jointYaw,jointTilt;
  varying vec3 n; varying vec3 world;
  mat3 ry(float q){float c=cos(q),s=sin(q);return mat3(c,0.,-s,0.,1.,0.,s,0.,c);}
  mat3 rx(float q){float c=cos(q),s=sin(q);return mat3(1.,0.,0.,0.,c,s,0.,-s,c);}
  mat3 rz(float q){float c=cos(q),s=sin(q);return mat3(c,s,0.,-s,c,0.,0.,0.,1.);}
  void main(){mat3 r=rz(tilt)*rx(pitch)*ry(yaw),j=rz(jointTilt)*ry(jointYaw);
  vec3 p=r*(j*(a*scale+center-pivot)+pivot);p.y+=bob-.13;n=normalize(r*j*(a/scale));world=p;
  float w=4.15-p.z;gl_Position=vec4(p.x*2.7/aspect,p.y*2.7,.96*w-.2,w);}`);
  gl.shaderSource(fragment,`precision mediump float; uniform vec3 color; uniform float metal,emit; varying vec3 n,world;
  void main(){vec3 normal=normalize(n),view=normalize(vec3(0.,.15,4.15)-world),key=normalize(vec3(-.7,.9,1.)),fill=normalize(vec3(.8,.2,1.));
  float d=.36+.48*max(0.,dot(normal,key))+.16*max(0.,dot(normal,fill));
  float shine=pow(max(0.,dot(normal,normalize(key+view))),mix(18.,54.,metal))*(.12+.32*metal);
  float rim=pow(1.-max(0.,dot(normal,view)),2.)*.14;
  vec3 lit=color*d+vec3(shine)+vec3(.30,.50,.85)*rim;
  gl_FragColor=vec4(mix(lit,color*(.85+.15*emit),emit*.8),1.);}`);
  gl.compileShader(vertex);gl.compileShader(fragment);gl.attachShader(program,vertex);gl.attachShader(program,fragment);gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)){dispose();setFallback(true);return;}
  gl.useProgram(program);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);const vertices=mesh();gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.STATIC_DRAW);
  const position=gl.getAttribLocation(program,"a");if(position<0){dispose();setFallback(true);return;}
  gl.enableVertexAttribArray(position);gl.vertexAttribPointer(position,3,gl.FLOAT,false,0,0);
  const uniforms=Object.fromEntries(["center","scale","color","pivot","yaw","pitch","tilt","bob","aspect","jointYaw","jointTilt","metal","emit"].map(k=>[k,gl.getUniformLocation(program,k)]));
  gl.enable(gl.DEPTH_TEST);gl.clearColor(0,0,0,0);
  const reduced=window.matchMedia("(prefers-reduced-motion: reduce)");
  // Vale o sistema ou a preferência do Uni.
  const quiet=()=>reduced.matches||still.current;
  let frame=0,visible=true,stopped=false,lastDraw=-100,pointer={x:0,y:0};
  const draw=(time:number)=>{
   if(stopped||!visible||document.hidden)return;
   if(time-lastDraw>=30||quiet()){
    lastDraw=time;const pose=mascotPose(current.current,time/1000,pointer,quiet(),{sinceWord:lastWord.current?(time-lastWord.current)/1000:undefined,sinceTap:lastTap.current?(time-lastTap.current)/1000:undefined});
    const ratio=Math.min(1.6,window.devicePixelRatio||1);
    const w=Math.max(1,Math.round(el.clientWidth*ratio)),h=Math.max(1,Math.round(el.clientHeight*ratio));if(el.width!==w||el.height!==h){el.width=w;el.height=h;}
    gl.viewport(0,0,w,h);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    for(const key of ["yaw","pitch","tilt"] as const)gl.uniform1f(uniforms[key],pose[key]);
    gl.uniform1f(uniforms.aspect,w/h);gl.uniform1f(uniforms.bob,pose.float);
    for(const part of PARTS){
     const eye=part.name.startsWith("eye"),mouth=part.name==="mouth";
     const center:Vec=eye?[part.center[0]+pose.eyeX,part.center[1]+pose.eyeY,part.center[2]]:part.center;
     const scale:Vec=eye?[part.scale[0],part.scale[1]*pose.eyeOpen,part.scale[2]]:mouth?[part.scale[0],pose.mouthOpen,part.scale[2]]:part.scale;
     const pivot:Vec=part.group==="left"?[-.43,-.19,0]:part.group==="right"?[.43,-.19,0]:part.group==="head"?[0,.12,0]:[0,0,0];
     const tint:Vec=part.emit&&(current.current==="error"||current.current==="unavailable")?[.99,.62,.25]:part.color;
     gl.uniform3fv(uniforms.center,center);gl.uniform3fv(uniforms.scale,scale);gl.uniform3fv(uniforms.color,tint);gl.uniform3fv(uniforms.pivot,pivot);
     gl.uniform1f(uniforms.jointYaw,part.group==="head"?pose.headYaw:0);
     gl.uniform1f(uniforms.jointTilt,part.group==="left"?pose.leftArm+pose.armSwing:part.group==="right"?pose.rightArm-pose.armSwing:0);
     gl.uniform1f(uniforms.metal,part.metal||0);gl.uniform1f(uniforms.emit,(part.emit||0)*pose.glow);
     gl.drawArrays(gl.TRIANGLES,0,vertices.length/3);
    }
   }
   if(!quiet()&&visible&&!document.hidden)frame=requestAnimationFrame(draw);
  };
  const start=()=>{cancelAnimationFrame(frame);lastDraw=-100;if(visible&&!document.hidden&&!stopped)frame=requestAnimationFrame(draw);};
  redraw.current=start;
  const observer=typeof IntersectionObserver==="undefined"?null:new IntersectionObserver(entries=>{visible=entries[0]?.isIntersecting??true;start();});observer?.observe(el);
  const resize=typeof ResizeObserver==="undefined"?null:new ResizeObserver(start);resize?.observe(el);
  const track=(e:PointerEvent)=>{if(e.pointerType==="touch"||quiet())return;const r=el.getBoundingClientRect();pointer={x:2*(e.clientX-r.left)/Math.max(1,r.width)-1,y:2*(e.clientY-r.top)/Math.max(1,r.height)-1};};
  const leave=()=>{pointer={x:0,y:0};};
  const tap=()=>{lastTap.current=performance.now();start();};
  el.addEventListener("pointermove",track);el.addEventListener("pointerleave",leave);el.addEventListener("pointerdown",tap);
  document.addEventListener("visibilitychange",start);reduced.addEventListener("change",start);start();
  const lost=(event:Event)=>{event.preventDefault();stopped=true;cancelAnimationFrame(frame);setFallback(true);};el.addEventListener("webglcontextlost",lost);
  return ()=>{stopped=true;redraw.current=()=>{};cancelAnimationFrame(frame);observer?.disconnect();resize?.disconnect();document.removeEventListener("visibilitychange",start);reduced.removeEventListener("change",start);el.removeEventListener("webglcontextlost",lost);el.removeEventListener("pointermove",track);el.removeEventListener("pointerleave",leave);el.removeEventListener("pointerdown",tap);dispose();};
 },[]);
 return <div className={`relative flex items-center justify-center ${mini?"h-9 w-10":compact?"h-20 w-24":"h-44 w-48 sm:h-52 sm:w-56"}`} role="img" aria-label={labels[mode]}>
  {!mini&&<div aria-hidden="true" className="pointer-events-none absolute inset-x-[25%] bottom-[9%] h-4 rounded-[100%] bg-slate-900/15 blur-md dark:bg-black/40"/>}
  <canvas ref={canvas} aria-hidden="true" className={fallback?"hidden":"relative h-full w-full"}/>
  {fallback&&<Bot aria-hidden="true" size={mini?20:compact?44:96} className="text-primary"/>}
 </div>;
}
