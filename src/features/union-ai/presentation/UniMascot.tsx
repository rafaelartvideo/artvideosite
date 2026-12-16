import { useEffect, useRef, useState } from "react";
import { Bot } from "lucide-react";

// Original procedural 3D prototype: lit ellipsoid meshes, depth buffer and camera projection.
// No external asset, third-party tracking or WebGL dependency. Replace with branded GLB later.
type Vec=[number,number,number];
type Part={center:Vec;scale:Vec;color:Vec};
const PARTS:Part[]=[
 {center:[0,.50,0],scale:[.69,.53,.48],color:[.89,.94,1]},
 {center:[0,.49,.38],scale:[.53,.34,.19],color:[.025,.07,.17]},
 {center:[-.21,.52,.55],scale:[.09,.13,.035],color:[.19,.76,1]},
 {center:[.21,.52,.55],scale:[.09,.13,.035],color:[.19,.76,1]},
 {center:[0,.32,.55],scale:[.12,.026,.02],color:[.24,.68,1]},
 {center:[0,-.36,0],scale:[.47,.43,.34],color:[.16,.41,.86]},
 {center:[0,-.28,.31],scale:[.22,.19,.06],color:[.84,.93,1]},
 {center:[-.52,-.27,0],scale:[.14,.27,.15],color:[.89,.94,1]},
 {center:[.52,-.27,0],scale:[.14,.27,.15],color:[.89,.94,1]},
 {center:[-.22,-.78,0],scale:[.18,.12,.21],color:[.13,.31,.65]},
 {center:[.22,-.78,0],scale:[.18,.12,.21],color:[.13,.31,.65]},
 {center:[0,1.08,0],scale:[.035,.16,.035],color:[.25,.4,.65]},
 {center:[0,1.24,0],scale:[.10,.10,.10],color:[.21,.69,1]},
];
function mesh(){
 const p:number[]=[];
 for(let i=0;i<14;i++)for(let j=0;j<24;j++){
  const point=(a:number,b:number)=>{const u=a*Math.PI/14,v=b*2*Math.PI/24;return [Math.sin(u)*Math.cos(v),Math.cos(u),Math.sin(u)*Math.sin(v)];};
  const a=point(i,j),b=point(i+1,j),c=point(i+1,j+1),d=point(i,j+1);
  p.push(...a,...b,...c,...a,...c,...d);
 }
 return new Float32Array(p);
}
export function UniMascot({busy,speaking=false,listening=false}:{busy:boolean;speaking?:boolean;listening?:boolean}){
 const canvas=useRef<HTMLCanvasElement>(null);
 const state=useRef({busy,speaking,listening});state.current={busy,speaking,listening};
 const [fallback,setFallback]=useState(false);
 useEffect(()=>{
  const el=canvas.current;if(!el)return;
  const gl=el.getContext("webgl",{alpha:true,antialias:true,premultipliedAlpha:false});if(!gl){setFallback(true);return;}
  const vertex=gl.createShader(gl.VERTEX_SHADER),fragment=gl.createShader(gl.FRAGMENT_SHADER),program=gl.createProgram(),buffer=gl.createBuffer();
  if(!vertex||!fragment||!program||!buffer){setFallback(true);return;}
  gl.shaderSource(vertex,`attribute vec3 a; uniform vec3 center, scale; uniform float angle,bob,aspect;
  varying vec3 n; void main(){float c=cos(angle),s=sin(angle); mat3 r=mat3(c,0.,-s,0.,1.,0.,s,0.,c);
  vec3 p=r*(a*scale+center);p.y+=bob-.16;n=normalize(r*(a/scale));
  float w=3.9-p.z;gl_Position=vec4(p.x*2.3/aspect,p.y*2.3,.96*w-.2,w);}`);
  gl.shaderSource(fragment,`precision mediump float; uniform vec3 color; varying vec3 n;
  void main(){vec3 normal=normalize(n);float light=.42+.58*max(0.,dot(normal,normalize(vec3(-.5,.8,1.))));float shine=pow(max(0.,dot(normal,normalize(vec3(-.25,.5,1.)))),20.)*.22;
  gl_FragColor=vec4(color*light+vec3(shine),1.);}`);
  gl.compileShader(vertex);gl.compileShader(fragment);gl.attachShader(program,vertex);gl.attachShader(program,fragment);gl.linkProgram(program);
  const dispose=()=>{gl.deleteBuffer(buffer);gl.deleteProgram(program);gl.deleteShader(vertex);gl.deleteShader(fragment);};
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)){dispose();setFallback(true);return;}
  gl.useProgram(program);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);const vertices=mesh();gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.STATIC_DRAW);
  const position=gl.getAttribLocation(program,"a");gl.enableVertexAttribArray(position);gl.vertexAttribPointer(position,3,gl.FLOAT,false,0,0);
  const uniforms=Object.fromEntries(["center","scale","color","angle","bob","aspect"].map(k=>[k,gl.getUniformLocation(program,k)]));
  gl.enable(gl.DEPTH_TEST);gl.clearColor(0,0,0,0);
  const reduced=window.matchMedia("(prefers-reduced-motion: reduce)");
  let frame=0,visible=true,stopped=false;
  const draw=(time:number)=>{
   if(stopped)return;
   if(visible&&!document.hidden){
    const t=reduced.matches?0:time/1000;const ratio=Math.min(2,window.devicePixelRatio||1);
    const w=Math.max(1,Math.round(el.clientWidth*ratio)),h=Math.max(1,Math.round(el.clientHeight*ratio));if(el.width!==w||el.height!==h){el.width=w;el.height=h;}
    gl.viewport(0,0,w,h);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.uniform1f(uniforms.aspect,w/h);gl.uniform1f(uniforms.angle,Math.sin(t*(state.current.busy?2.4:state.current.listening?1.2:.75))*(state.current.busy?.38:.18));gl.uniform1f(uniforms.bob,Math.sin(t*1.8)*.035);
    for(const [i,part] of PARTS.entries()){gl.uniform3fv(uniforms.center,part.center);const scale:Vec=i===4&&state.current.speaking?[part.scale[0],part.scale[1]+Math.abs(Math.sin(t*17))*.07,part.scale[2]]:part.scale;gl.uniform3fv(uniforms.scale,scale);gl.uniform3fv(uniforms.color,part.color);gl.drawArrays(gl.TRIANGLES,0,vertices.length/3);}
   }
   if(!reduced.matches&&visible&&!document.hidden)frame=requestAnimationFrame(draw);
  };
  const start=()=>{cancelAnimationFrame(frame);if(visible&&!document.hidden&&!stopped)frame=requestAnimationFrame(draw);};
  const observer=typeof IntersectionObserver==="undefined"?null:new IntersectionObserver(entries=>{visible=entries[0]?.isIntersecting??true;start();});
  observer?.observe(el);const resize=typeof ResizeObserver==="undefined"?null:new ResizeObserver(start);resize?.observe(el);
  document.addEventListener("visibilitychange",start);reduced.addEventListener("change",start);start();
  const lost=(event:Event)=>{event.preventDefault();stopped=true;cancelAnimationFrame(frame);setFallback(true);};el.addEventListener("webglcontextlost",lost);
  return ()=>{stopped=true;cancelAnimationFrame(frame);observer?.disconnect();resize?.disconnect();document.removeEventListener("visibilitychange",start);reduced.removeEventListener("change",start);el.removeEventListener("webglcontextlost",lost);dispose();};
 },[]);
 return <div className="relative flex h-40 w-44 items-center justify-center" role="img" aria-label={listening?"Uni ouvindo":speaking?"Uni falando":busy?"Uni analisando":"Mascote Uni"}>
  <canvas ref={canvas} aria-hidden="true" className={fallback?"hidden":"h-full w-full"}/>
  {fallback&&<Bot aria-hidden="true" size={84} className="text-primary"/>}
 </div>;
}
