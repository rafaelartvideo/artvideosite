import {useEffect,useRef,useState} from 'react';
import {Play} from 'lucide-react';
import {AdminButton} from '@/shared/ui/admin/AdminLayout';
import {supabase} from '@/lib/supabase';

export function PbxPeriodicPreview({organizationId,voice,notice='periodic'}:{organizationId:string;voice:'feminino'|'masculino';notice?:'periodic'|'wait'}){
 const [busy,setBusy]=useState(false),[url,setUrl]=useState(''),[error,setError]=useState('');
 const active=useRef(true),current=useRef(''),lock=useRef(false);
 useEffect(()=>{active.current=true;return()=>{active.current=false;if(current.current)URL.revokeObjectURL(current.current);};},[]);
 const listen=async()=>{
  if(lock.current)return;lock.current=true;setBusy(true);setError('');
  try{
   const {data,error:failure}=await supabase.storage.from('pbx-queue-previews').download(organizationId+'/'+notice+'_'+voice+'.wav');
   if(failure||!data||data.size<44||data.size>1000000)throw Error('Prévia ainda não publicada pelo agente.');
   if(!active.current)return;
   if(current.current)URL.revokeObjectURL(current.current);
   current.current=URL.createObjectURL(new Blob([data],{type:'audio/wav'}));setUrl(current.current);
  }catch(e){if(active.current)setError(e instanceof Error?e.message:'Prévia indisponível.');}
  finally{lock.current=false;if(active.current)setBusy(false);}
 };
 return <div className="space-y-1"><AdminButton variant="secondary" size="sm" type="button" disabled={busy} loading={busy} aria-label="Ouvir aviso periódico" onClick={()=>void listen()}><Play size={15}/> Ouvir aviso</AdminButton>
 {url&&<audio key={url} controls autoPlay preload="metadata" src={url} aria-label="Aviso periódico" className="h-10 w-full" onError={()=>setError('Não foi possível reproduzir a prévia.')}/>}
 {error&&<p role="status" className="text-xs text-muted-foreground">{error}</p>}</div>;
}
