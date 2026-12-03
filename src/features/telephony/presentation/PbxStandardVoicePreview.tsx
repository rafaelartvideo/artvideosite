import { useEffect,useRef,useState } from 'react';
import { Volume2,Upload } from 'lucide-react';
import { AdminButton } from '@/shared/ui/admin/AdminLayout';
import { FInput } from '@/shared/ui/admin/AdminFormControls';
import { supabase } from '@/lib/supabase';

const voices=[
 {id:'feminino',label:'Voz feminina',file:'boas_vindas_feminino.wav',hash:'d644e6de03c4896373702404c01ca2523afbb38ada27f12d4330626082a5668f',bytes:82416},
 {id:'masculino',label:'Voz masculina',file:'boas_vindas_masculino.wav',hash:'1f7bcf9ba175c5c6b9bf69e46790218f6395fef12696f5bf5f93bfccfb1efbc6',bytes:86596}
] as const;
type Sample=typeof voices[number];
async function verify(blob:Blob,sample:Sample){
 if(blob.size!==sample.bytes)throw Error('Arquivo diferente da amostra original.');
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),n=>n.toString(16).padStart(2,'0')).join('');
 if(digest!==sample.hash)throw Error('Arquivo diferente da amostra original.');
}
export function PbxStandardVoicePreview({allowUpload=false}:{allowUpload?:boolean}){
 const [playing,setPlaying]=useState<{voice:string;url:string}|null>(null);
 const [busy,setBusy]=useState('');
 const [notice,setNotice]=useState('');
 const [error,setError]=useState('');
 const active=useRef(true),lock=useRef(false),urlRef=useRef('');
 useEffect(()=>{active.current=true;return()=>{active.current=false;if(urlRef.current)URL.revokeObjectURL(urlRef.current);};},[]);
 const work=async(voice:string,fn:()=>Promise<void>)=>{
  if(lock.current)return;lock.current=true;setBusy(voice);setError('');setNotice('');
  try{await fn();}catch(e){if(active.current)setError(e instanceof Error?e.message:'Não foi possível carregar a amostra.');}
  finally{lock.current=false;if(active.current)setBusy('');}
 };
 const listen=(sample:Sample)=>void work(sample.id,async()=>{
  const {data,error:failure}=await supabase.storage.from('pbx-voice-previews').download(sample.file);
  if(failure||!data)throw Error('Prévia ainda não disponibilizada pela Union World.');
  await verify(data,sample);
  if(!active.current)return;
  if(urlRef.current)URL.revokeObjectURL(urlRef.current);
  const url=URL.createObjectURL(new Blob([data],{type:'audio/wav'}));urlRef.current=url;setPlaying({voice:sample.id,url});
 });
 const upload=(sample:Sample,file:File)=>void work(sample.id,async()=>{
  await verify(file,sample);
  const {error:failure}=await supabase.storage.from('pbx-voice-previews').upload(sample.file,file,{contentType:'audio/wav',upsert:false});
  if(failure)throw Error('Não foi possível publicar a amostra. Se já estiver cadastrada, use Ouvir.');
  if(active.current)setNotice('Prévia disponibilizada.');
 });
 return <div className="space-y-2">
  <div className="flex flex-wrap gap-2">{voices.map(sample=><AdminButton key={sample.id} variant="secondary" size="sm" type="button" disabled={!!busy} loading={busy===sample.id} onClick={()=>listen(sample)}><Volume2 size={15}/> Ouvir {sample.label.toLowerCase()}</AdminButton>)}</div>
  {playing&&<audio key={playing.url} controls autoPlay src={playing.url} aria-label={playing.voice==='feminino'?'Prévia feminina':'Prévia masculina'} className="max-w-full"/>}
  {allowUpload&&<details className="space-y-2"><summary className="text-xs cursor-pointer">Disponibilizar as duas prévias padrão (Union)</summary><p className="text-xs text-muted-foreground">Use os WAV originais do pacote preparado. Envio único, sem substituição.</p>{voices.map(sample=><div key={sample.id} className="flex items-center gap-2"><Upload size={14}/><FInput label={sample.label} type="file" accept=".wav,audio/wav" disabled={!!busy} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)upload(sample,file);}}/></div>)}</details>}
  {notice&&<p role="status" className="text-xs text-muted-foreground">{notice}</p>}
  {error&&<p role="alert" className="text-xs text-destructive">{error}</p>}
 </div>;
}
