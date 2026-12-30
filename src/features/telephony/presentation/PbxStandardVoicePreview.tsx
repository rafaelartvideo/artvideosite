import { useEffect,useRef,useState } from 'react';
import { Play,Volume2 } from 'lucide-react';
import { AdminButton } from '@/shared/ui/admin/AdminLayout';
import { supabase } from '@/lib/supabase';

const voices=[
 {id:'feminino',label:'Voz feminina',file:'boas_vindas_feminino.wav',hash:'d644e6de03c4896373702404c01ca2523afbb38ada27f12d4330626082a5668f',bytes:82416},
 {id:'masculino',label:'Voz masculina',file:'boas_vindas_masculino.wav',hash:'1f7bcf9ba175c5c6b9bf69e46790218f6395fef12696f5bf5f93bfccfb1efbc6',bytes:86596}
] as const;
type Sample=typeof voices[number];
async function verify(blob:Blob,sample:Sample){
 if(blob.size!==sample.bytes)throw Error('Não foi possível reproduzir a prévia.');
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),n=>n.toString(16).padStart(2,'0')).join('');
 if(digest!==sample.hash)throw Error('Não foi possível reproduzir a prévia.');
}
export function PbxStandardVoicePreview({selected,onSelect,disabled=false}:{selected?:"feminino"|"masculino";onSelect?:(voice:"feminino"|"masculino")=>void;disabled?:boolean}={}){
 const [playing,setPlaying]=useState<{voice:string;url:string}|null>(null);
 const [busy,setBusy]=useState('');
 const [error,setError]=useState<{voice:string;message:string}|null>(null);
 const active=useRef(true),lock=useRef(false),urlRef=useRef('');
 useEffect(()=>{active.current=true;return()=>{active.current=false;if(urlRef.current)URL.revokeObjectURL(urlRef.current);};},[]);
 const listen=async(sample:Sample)=>{
  if(lock.current)return;lock.current=true;setBusy(sample.id);setError(null);
  setPlaying(null);
  if(urlRef.current){URL.revokeObjectURL(urlRef.current);urlRef.current='';}
  try{
   const {data,error:failure}=await supabase.storage.from('pbx-voice-previews').download(sample.file);
   if(failure||!data)throw Error('Prévia temporariamente indisponível. Tente novamente.');
   await verify(data,sample);
   if(!active.current)return;
   const url=URL.createObjectURL(new Blob([data],{type:'audio/wav'}));urlRef.current=url;setPlaying({voice:sample.id,url});
  }catch(e){if(active.current)setError({voice:sample.id,message:e instanceof Error?e.message:'Não foi possível reproduzir a prévia.'});}
  finally{lock.current=false;if(active.current)setBusy('');}
 };
 return <div className="grid gap-2 sm:grid-cols-2">
  {voices.map(sample=><div key={sample.id} className={`min-w-0 space-y-2 rounded-lg border p-3 ${selected===sample.id?"border-primary bg-primary/5":"border-border"}`}>
   <div className="flex items-center justify-between gap-3">
    <button type="button" disabled={disabled||!onSelect} aria-pressed={onSelect?selected===sample.id:undefined} onClick={()=>onSelect?.(sample.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left"><Volume2 size={19} className="shrink-0 text-muted-foreground"/><div><p className="text-sm font-medium">{sample.label}</p><p className="text-xs text-muted-foreground">Português brasileiro</p></div></button>
    <AdminButton variant="secondary" size="sm" type="button" disabled={!!busy} loading={busy===sample.id} aria-label={'Ouvir '+sample.label.toLowerCase()} onClick={()=>void listen(sample)}><Play size={15}/> Ouvir</AdminButton>
   </div>
   {playing?.voice===sample.id&&<audio key={playing.url} controls autoPlay preload="metadata" src={playing.url} aria-label={sample.label} className="w-full h-10" onError={()=>setError({voice:sample.id,message:'Não foi possível reproduzir a prévia.'})}/>}
   {error?.voice===sample.id&&<p role="status" className="text-xs text-muted-foreground">{error.message}</p>}
  </div>)}
 </div>;
}
