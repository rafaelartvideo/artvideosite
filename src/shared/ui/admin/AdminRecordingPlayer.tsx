import {useEffect,useRef,useState,type RefObject} from "react";
import {Pause,Play,Volume2,VolumeX} from "lucide-react";
import {AdminIconButton} from "./AdminLayout";

const bars=Array.from({length:52},(_,i)=>Math.round(5+22*Math.abs(Math.sin(i*1.91)*Math.cos(i*.37)) + 5*Math.abs(Math.sin(i*.71))));
const clock=(seconds:number)=>{
 const t=Math.floor(Math.max(0,Number.isFinite(seconds)?seconds:0));
 const h=Math.floor(t/3600),m=Math.floor(t%3600/60),s=String(t%60).padStart(2,"0");
 return h?h+":"+String(m).padStart(2,"0")+":"+s:m+":"+s;
};
type Props={src:string;durationSeconds:number;audioRef?:RefObject<HTMLAudioElement|null>;playOnLoad?:boolean;onPlayingChange?:(value:boolean)=>void;onError?:()=>void};
/** Real HTML audio playback with CRM controls. Decorative wave heights are simulated,
 * not decoded from the recording. The timeline follows actual media position. */
export function AdminRecordingPlayer({src,durationSeconds,audioRef,playOnLoad=false,onPlayingChange,onError}:Props){
 const own=useRef<HTMLAudioElement|null>(null);
 const ref=audioRef??own;
 const [playing,setPlaying]=useState(false),[time,setTime]=useState(0),[duration,setDuration]=useState(0),[volume,setVolume]=useState(1),[muted,setMuted]=useState(false),[ready,setReady]=useState(false),[failed,setFailed]=useState(false);
 const callbacks=useRef({onPlayingChange,onError});
 callbacks.current={onPlayingChange,onError};
 const actualDuration=duration>0?duration:Math.max(0,Number.isFinite(durationSeconds)?durationSeconds:0);
 const progress=actualDuration>0?Math.min(1,time/actualDuration):0;
 useEffect(()=>{
  const media=ref.current;if(!media)return;
  let live=true;
  setPlaying(false);setTime(0);setDuration(0);setReady(false);setFailed(false);
  const syncPlaying=()=>{if(live){const value=!media.paused&&!media.ended;setPlaying(value);callbacks.current.onPlayingChange?.(value);}};
  const syncTime=()=>{if(live)setTime(media.currentTime||0);};
  const syncDuration=()=>{if(live){setDuration(Number.isFinite(media.duration)?media.duration:0);setReady(true);}};
  const syncVolume=()=>{if(live){setVolume(media.volume);setMuted(media.muted);}};
  const fail=()=>{if(live){setFailed(true);setPlaying(false);callbacks.current.onPlayingChange?.(false);callbacks.current.onError?.();}};
  media.addEventListener("play",syncPlaying);media.addEventListener("pause",syncPlaying);media.addEventListener("ended",syncPlaying);
  media.addEventListener("timeupdate",syncTime);media.addEventListener("loadedmetadata",syncDuration);media.addEventListener("durationchange",syncDuration);media.addEventListener("volumechange",syncVolume);media.addEventListener("error",fail);
  if(src){media.src=src;media.load();if(playOnLoad)void media.play().catch(()=>{/* Browser may require another explicit play click. */});}
  syncVolume();
  return ()=>{
   live=false;media.removeEventListener("play",syncPlaying);media.removeEventListener("pause",syncPlaying);media.removeEventListener("ended",syncPlaying);
   media.removeEventListener("timeupdate",syncTime);media.removeEventListener("loadedmetadata",syncDuration);media.removeEventListener("durationchange",syncDuration);media.removeEventListener("volumechange",syncVolume);media.removeEventListener("error",fail);
   media.pause();media.removeAttribute("src");media.load();
  };
 },[src,ref,playOnLoad]);
 const toggle=()=>{const media=ref.current;if(!media||!src||failed)return;if(!media.paused){media.pause();return;}if(media.ended)media.currentTime=0;void media.play().catch(()=>{if(media.error){setFailed(true);callbacks.current.onError?.();}});};
 const seek=(value:number)=>{const media=ref.current;if(!media||!ready||!Number.isFinite(value))return;media.currentTime=Math.max(0,Math.min(actualDuration,value));setTime(media.currentTime);};
 const setSound=(value:number)=>{const media=ref.current;if(!media)return;media.volume=Math.max(0,Math.min(1,value));media.muted=false;};
 return <div className="flex min-w-0 items-center gap-2 rounded-xl border border-border bg-muted/20 px-3 py-2 sm:gap-3">
  <audio ref={ref} preload="metadata" className="hidden"/>
  <AdminIconButton variant="tertiary" className="shrink-0 rounded-full" ariaLabel={playing?"Pausar gravação":"Reproduzir gravação"} disabled={!src||failed} onClick={toggle}>{playing?<Pause size={17}/>:<Play size={17}/>}</AdminIconButton>
  <div className="min-w-0 flex-1">
   <div className="relative flex h-9 items-center gap-[2px] overflow-hidden" title="Forma de onda ilustrativa">
    {bars.map((height,i)=><span key={i} aria-hidden="true" className={"min-w-[2px] flex-1 rounded-full transition-colors "+(i/bars.length<progress?"bg-primary":"bg-muted-foreground/35")} style={{height}}/>)}
    <input type="range" min={0} max={actualDuration||1} step={0.1} value={Math.min(actualDuration,time)} disabled={!ready||failed||!actualDuration} onChange={e=>seek(Number(e.target.value))} aria-label="Posição da gravação" aria-valuetext={clock(time)+" de "+clock(actualDuration)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default focus-visible:opacity-100 focus-visible:accent-primary"/>
   </div>
   <div className="flex justify-between text-[10px] tabular-nums text-muted-foreground"><span>{clock(time)}</span><span>{clock(actualDuration)}</span></div>
  </div>
  <div className="flex shrink-0 items-center gap-1">
   <AdminIconButton variant="ghost" ariaLabel={muted||volume===0?"Ativar som":"Silenciar"} disabled={!src} onClick={()=>{const media=ref.current;if(media){if(media.volume===0)media.volume=1;media.muted=!media.muted&&volume!==0;}}}>{muted||volume===0?<VolumeX size={16}/>:<Volume2 size={16}/>}</AdminIconButton>
   <input type="range" min={0} max={1} step={.05} value={muted?0:volume} aria-label="Volume da gravação" aria-valuetext={Math.round((muted?0:volume)*100)+"%"} disabled={!src} onChange={e=>setSound(Number(e.target.value))} className="w-12 accent-primary sm:w-20"/>
  </div>
 </div>;
}
