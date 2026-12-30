// Original procedural character. Motion is deterministic and independent of the renderer.
export const mascotStates=["idle","thinking","vision","research","acting","listening","speaking","error","unavailable"];
export function mascotState({busy=false,speaking=false,listening=false,photo=false,research=false,acting=false,error=false,unavailable=false}={}){
 if(unavailable)return "unavailable";
 if(busy)return acting?"acting":photo?"vision":research?"research":"thinking";
 if(listening)return "listening";
 if(speaking)return "speaking";
 return error?"error":"idle";
}
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
export function mascotPose(state,time,pointer={x:0,y:0},reduced=false,{sinceWord=Infinity,sinceTap=Infinity}={}){
 const t=Number.isFinite(time)?Math.max(0,time):0;
 const x=reduced?0:clamp(Number(pointer.x)||0,-1,1),y=reduced?0:clamp(Number(pointer.y)||0,-1,1);
 const moving=!reduced;
 const active=["thinking","vision","research","acting"].includes(state);
 // Boca abre a cada palavra informada pelo sintetizador; sem esse evento, usa o movimento aproximado.
 const word=Number.isFinite(sinceWord)&&sinceWord>=0?Math.max(0,1-sinceWord/.22):null;
 // Aceno curto ao clicar ou tocar no mascote.
 const wave=moving&&sinceTap>=0&&sinceTap<1.2?Math.sin(Math.min(1,sinceTap/1.2)*Math.PI):0;
 const blink=moving&&t%4.7>4.48?Math.max(.12,Math.abs((t%4.7-4.59)/.11)):1;
 return {
  yaw:(moving?Math.sin(t*(active?1.8:.65))*(active?.20:.07):0)+x*.30,
  pitch:state==="vision"?-.12:state==="listening"?.08:0,
  tilt:(state==="error"?.10:state==="listening"?-.10:0)+y*.055,
  float:moving?Math.sin(t*1.8)*.045:0,
  headYaw:state==="research"&&moving?Math.sin(t*2.2)*.13:0,
  leftArm:state==="vision"?-.44:state==="speaking"?-.24:state==="thinking"?-.15:.08,
  rightArm:(state==="acting"?.62:state==="research"?.50:state==="speaking"?.22:state==="thinking"?.12:-.08)+wave*(1.5+Math.sin(sinceTap*18)*.22||0),
  armSwing:moving?(state==="speaking"?Math.sin(t*5)*.13:Math.sin(t*1.6)*.045):0,
  eyeOpen:Math.max(.12,blink*(state==="error"?.65:state==="thinking"?.82:1)),
  mouthOpen:state==="speaking"?(!moving?.055:word===null?.055+Math.abs(Math.sin(t*13)+Math.sin(t*7)*.25)*.055:.02+word*.11):wave?.04:.015,
  glow:active?(moving?.72+.20*Math.sin(t*4):.8):state==="unavailable"?.22:state==="error"?.58:.7,
  eyeX:x*.035,
  eyeY:-y*.028,
 };
}
