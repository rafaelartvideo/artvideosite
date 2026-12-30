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
   // O agente informa se a empresa usa o aviso padrão da Union ou um áudio próprio. O próprio nunca é
   // substituído pela amostra padrão.
   const record=await supabase.from('pbx_preview_publications').select('source').eq('organization_id',organizationId).eq('notice',notice).eq('voice',voice).maybeSingle();
   const source=record.data?.source as 'custom'|'standard'|undefined;
   const standard=notice==='periodic'?'standard/periodic_'+voice+'.wav':null;
   let {data,error:failure}=await supabase.storage.from('pbx-queue-previews').download(source==='standard'&&standard?standard:organizationId+'/'+notice+'_'+voice+'.wav');
   if((failure||!data)&&!source&&standard){({data,error:failure}=await supabase.storage.from('pbx-queue-previews').download(standard));}
   if(failure||!data||data.size<44||data.size>1000000)throw Error('Prévia ainda não disponibilizada pela Union World.');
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
