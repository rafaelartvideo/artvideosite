import { useEffect, useState } from 'react';
import { AdminSelect, FToggle, FInput, AdminFieldLabel } from '@/shared/ui/admin/AdminFormControls';
import { AdminButton } from '@/shared/ui/admin/AdminLayout';
import { supabase } from '@/lib/supabase';

type Grant={prompt_id:string;kind:'standard_welcome'|'custom_welcome'|'wait'|'timeout';voice:string};
type Prompt={id:string;label:string;status:string};
type Setting={enabled:boolean;welcome_id:string|null;wait_id:string|null;timeout_id:string|null;interval_seconds:number};
const initial:Setting={enabled:true,welcome_id:null,wait_id:null,timeout_id:null,interval_seconds:30};

export function UnionPbxReceptionSettings({organizationId,queueId,onSaved,onClose}:{organizationId:string;queueId:string;onSaved:()=>void;onClose:()=>void}){
 const [data,setData]=useState<Setting>(initial);
 const [configured,setConfigured]=useState(false);
 const [assets,setAssets]=useState<(Grant&Prompt)[]>([]);
 const [loading,setLoading]=useState(true);
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState('');
 useEffect(()=>{
  const scope=new AbortController();
  setLoading(true);setError('');setAssets([]);setData(initial);setConfigured(false);
  void (async()=>{
   try{
    const [g,p,s]=await Promise.all([
     supabase.from('pbx_reception_audio').select('prompt_id,kind,voice').eq('organization_id',organizationId).abortSignal(scope.signal),
     supabase.from('pbx_audio_prompts').select('id,label,status').eq('organization_id',organizationId).eq('status','uploaded').abortSignal(scope.signal),
     supabase.from('pbx_queue_reception').select('enabled,welcome_id,wait_id,timeout_id,interval_seconds').eq('organization_id',organizationId).eq('queue_id',queueId).maybeSingle().abortSignal(scope.signal),
    ]);
    if(scope.signal.aborted)return;
    if(g.error||p.error||s.error)throw Error('Recepção pelo CRM ainda não está disponível.');
    const byId=new Map((p.data||[]).map(row=>[row.id,row]));
    setAssets(((g.data||[]) as Grant[]).flatMap(row=>{const item=byId.get(row.prompt_id);return item?[{...row,...item}]:[];}));
    if(s.data){setData(s.data as Setting);setConfigured(true);}
   }catch(e){if(!scope.signal.aborted)setError(e instanceof Error?e.message:'Falha ao carregar recepção.');}
   finally{if(!scope.signal.aborted)setLoading(false);}
  })();
  return()=>scope.abort();
 },[organizationId,queueId]);
 const options=(kinds:Grant['kind'][])=>[{value:'',label:'Sem aviso'},...assets.filter(a=>kinds.includes(a.kind)).map(a=>({value:a.id,label:a.label+(a.kind==='custom_welcome'?' · Personalizado Union':'')}))];
 const save=async()=>{
  if(loading||saving||error)return;
  if(!configured&&!window.confirm('Esta configuração substituirá a recepção local desta fila. Aplique em uma janela de teste. Continuar?'))return;
  setSaving(true);
  try{
   const {error:err}=await supabase.rpc('pbx_save_queue_reception',{p_org:organizationId,p_queue:queueId,p_enabled:data.enabled,p_welcome:data.enabled?data.welcome_id:null,p_wait:data.enabled?data.wait_id:null,p_timeout:data.enabled?data.timeout_id:null,p_interval:data.interval_seconds});
   if(err)throw Error(err.message);
   onSaved();
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível salvar.');}
  finally{setSaving(false);}
 };
 return <section className="space-y-3 border-t border-border pt-4">
  <h3 className="text-sm font-semibold">Recepção e música de espera</h3>
  {loading?<p className="text-sm text-muted-foreground">Carregando...</p>:error?<p role="alert" className="text-sm text-destructive">{error}</p>:<>
   {!configured&&<p className="text-xs text-muted-foreground">Nenhuma configuração centralizada. A recepção local existente será preservada até salvar aqui.</p>}
   <FToggle label="Atender automaticamente e reproduzir música" checked={data.enabled} disabled={saving} onChange={enabled=>setData(v=>({...v,enabled}))}/>
   {data.enabled&&<div className="grid gap-3 sm:grid-cols-2">
    <div><AdminFieldLabel label="Boas-vindas"/><AdminSelect ariaLabel="Boas-vindas" value={data.welcome_id||''} options={options(['standard_welcome','custom_welcome'])} disabled={saving} onValueChange={v=>setData(d=>({...d,welcome_id:v||null}))}/>
    <p className="text-xs text-muted-foreground">Saudação personalizada: solicite à Union World.</p></div>
    <div><AdminFieldLabel label="Aviso de espera"/><AdminSelect ariaLabel="Aviso de espera" value={data.wait_id||''} options={options(['wait'])} disabled={saving} onValueChange={v=>setData(d=>({...d,wait_id:v||null}))}/></div>
    <div><AdminFieldLabel label="Aviso de encerramento"/><AdminSelect ariaLabel="Aviso de encerramento" value={data.timeout_id||''} options={options(['timeout'])} disabled={saving} onValueChange={v=>setData(d=>({...d,timeout_id:v||null}))}/></div>
    <FInput label="Intervalo entre avisos (s)" type="number" min={15} max={120} value={data.interval_seconds} disabled={saving} onChange={e=>setData(d=>({...d,interval_seconds:Number(e.target.value)}))}/>
   </div>}
   {data.enabled&&<p className="text-xs text-muted-foreground">Música padrão da central. O tempo máximo é definido na fila.</p>}
  </>}
  <div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={saving} onClick={onClose}>Fechar</AdminButton><AdminButton disabled={loading||saving||!!error||!Number.isInteger(data.interval_seconds)||data.interval_seconds<15||data.interval_seconds>120} loading={saving} onClick={()=>void save()}>Salvar recepção</AdminButton></div>
 </section>;
}

export function UnionPbxReceptionAudioPublisher({organizationId,promptId,onPublished}:{organizationId:string;promptId:string;onPublished:()=>void}){
 const [allowed,setAllowed]=useState(false),[kind,setKind]=useState<Grant['kind']>('custom_welcome'),[voice,setVoice]=useState('feminino');
 const [busy,setBusy]=useState(false),[published,setPublished]=useState(false),[error,setError]=useState('');
 useEffect(()=>{
  const c=new AbortController();setAllowed(false);setPublished(false);setError('');
  void (async()=>{
   const [a,g]=await Promise.all([supabase.rpc('pbx_can_publish_reception_audio',{p_org:organizationId}).abortSignal(c.signal),
    supabase.from('pbx_reception_audio').select('prompt_id').eq('organization_id',organizationId).eq('prompt_id',promptId).maybeSingle().abortSignal(c.signal)]);
   if(!c.signal.aborted){setAllowed(!a.error&&a.data===true);setPublished(!g.error&&!!g.data);}
  })().catch(()=>{});
  return()=>c.abort();
 },[organizationId,promptId]);
 if(published)return <span className="text-xs text-muted-foreground">Liberado pela Union World</span>;
 if(!allowed)return null;
 const publish=async()=>{
  if(busy||!window.confirm('Liberar este áudio de recepção para a empresa selecionada?'))return;
  setBusy(true);setError('');
  try{
   const {error:e}=await supabase.rpc('pbx_publish_reception_audio',{p_org:organizationId,p_prompt:promptId,p_kind:kind,p_voice:voice});
   if(e)throw Error(e.message);
   setPublished(true);onPublished();
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível liberar.');}
  finally{setBusy(false);}
 };
 return <div className="space-y-2 w-full"><div className="flex flex-wrap items-center gap-2">
  <AdminSelect ariaLabel="Finalidade do áudio" value={kind} onValueChange={v=>{setKind(v as Grant['kind']);if(v!=='custom_welcome'&&voice==='personalizada')setVoice('feminino');}} options={[{value:'custom_welcome',label:'Boas-vindas personalizadas'},{value:'standard_welcome',label:'Boas-vindas padrão'},{value:'wait',label:'Aviso de espera'},{value:'timeout',label:'Encerramento'}]} disabled={busy}/>
  <AdminSelect ariaLabel="Voz" value={voice} onValueChange={setVoice} options={[{value:'feminino',label:'Feminina'},{value:'masculino',label:'Masculina'},...(kind==='custom_welcome'?[{value:'personalizada',label:'Personalizada'}]:[])]} disabled={busy}/>
  <AdminButton variant="secondary" size="sm" disabled={busy} onClick={()=>void publish()}>Liberar recepção</AdminButton>
 </div>{error&&<p role="alert" className="text-xs text-destructive">{error}</p>}</div>;
}
