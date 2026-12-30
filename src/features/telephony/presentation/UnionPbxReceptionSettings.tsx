import { ArrowLeft } from "lucide-react";
import { useEffect, useState } from 'react';
import {ArrowUp,ArrowDown,Plus,Trash2} from 'lucide-react';
import { AdminSelect, FToggle, FInput, AdminFieldLabel } from '@/shared/ui/admin/AdminFormControls';
import { AdminButton } from '@/shared/ui/admin/AdminLayout';
import { supabase } from '@/lib/supabase';
import { PbxSettingsFooter, PbxSettingsSpinner } from './PbxSettingsPreparation';
import { PbxActionConfirmation } from './PbxActionConfirmation';
import { PbxStandardVoicePreview } from './PbxStandardVoicePreview';
import { PbxPeriodicPreview } from './PbxPeriodicPreview';
import { PbxHelp } from './PbxSettingsUi';
import { PbxAudioRoleSelect, PbxOwnAudioUpload, useCatalogSelections } from './PbxCatalogSelections';
import { PbxCatalogPlayer } from './PbxCatalogPlayer';

type Grant={prompt_id:string};
type Prompt={id:string;label:string;status:string};
type Notice='periodic'|'wait';
type TimeoutAction='hangup'|'queue'|'extension';
type Target={value:string;label:string};
const noticeLabels:Record<Notice,string>={periodic:'Aviso de espera padrão',wait:'Aguarde atendimento'};
type Setting={enabled:boolean;voice:'feminino'|'masculino';welcome_id:string|null;interval_seconds:number;periodic_enabled:boolean;periodic_sequence:Notice[];timeout_action:TimeoutAction;timeout_target_id:string|null};
const initial:Setting={enabled:true,voice:'feminino',welcome_id:null,interval_seconds:30,periodic_enabled:true,periodic_sequence:['periodic'],timeout_action:'hangup',timeout_target_id:null};

export function UnionPbxReceptionSettings({organizationId,queueId,queueName,onSaved,onClose}:{organizationId:string;queueId:string;queueName?:string;onSaved:()=>void;onClose:()=>void}){
 const [data,setData]=useState<Setting>(initial);
 const [configured,setConfigured]=useState(false);
 const [confirmOpen,setConfirmOpen]=useState(false);
 const [assets,setAssets]=useState<(Grant&Prompt)[]>([]);
 const [loading,setLoading]=useState(true);
 const [periodicReady,setPeriodicReady]=useState(false);
 const [routingReady,setRoutingReady]=useState(false);
 const [savedRouting,setSavedRouting]=useState(false);
 const [targets,setTargets]=useState<{queue:Target[];extension:Target[]}>({queue:[],extension:[]});
 const [savedPeriodic,setSavedPeriodic]=useState(true);
 const [catalog,setCatalog]=useState<Notice[]>(['periodic']);
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState('');
 const [loadFailed,setLoadFailed]=useState(false);
 const audio=useCatalogSelections(organizationId,'queue',queueId,true);
 useEffect(()=>{
  const scope=new AbortController();
  setLoading(true);setError('');setLoadFailed(false);setAssets([]);setData(initial);setConfigured(false);setPeriodicReady(false);setSavedPeriodic(true);setRoutingReady(false);setSavedRouting(false);setTargets({queue:[],extension:[]});
  void (async()=>{
   try{
    const [g,p,s,c,r,q,e]=await Promise.all([
     supabase.from('pbx_reception_audio').select('prompt_id').eq('organization_id',organizationId).abortSignal(scope.signal),
     supabase.from('pbx_audio_prompts').select('id,label,status').eq('organization_id',organizationId).eq('status','uploaded').abortSignal(scope.signal),
     supabase.from('pbx_queue_reception').select('enabled,voice,welcome_id,interval_seconds,periodic_enabled,periodic_sequence,timeout_action,timeout_target_id').eq('organization_id',organizationId).eq('queue_id',queueId).maybeSingle().abortSignal(scope.signal),
     supabase.rpc('pbx_queue_periodic_ready',{p_org:organizationId}).abortSignal(scope.signal),
     supabase.rpc('pbx_queue_timeout_ready',{p_org:organizationId}).abortSignal(scope.signal),
     supabase.from('pbx_queues').select('id,name,test_extension').eq('organization_id',organizationId).eq('enabled',true).eq('provisioning_status','applied').neq('id',queueId).order('test_extension').abortSignal(scope.signal),
     supabase.from('pbx_extensions').select('id,number,display_name').eq('organization_id',organizationId).eq('desired_enabled',true).eq('is_managed',true).eq('provisioning_status','applied').order('number').abortSignal(scope.signal),
    ]);
    if(scope.signal.aborted)return;
    if(g.error||p.error||s.error)throw Error('Recepção pelo CRM ainda não está disponível.');
    const byId=new Map((p.data||[]).map(row=>[row.id,row]));
    setAssets(((g.data||[]) as Grant[]).flatMap(row=>{const item=byId.get(row.prompt_id);return item?[{...row,...item}]:[];}));
    setPeriodicReady(!c.error&&c.data===true);
    setRoutingReady(!r.error&&r.data===true&&!q.error&&!e.error);
    setTargets({queue:(q.data||[]).map(row=>({value:row.id,label:row.test_extension+' · '+row.name})),extension:(e.data||[]).map(row=>({value:row.id,label:row.number+' · '+row.display_name}))});
    if(s.data){setData({...initial,...s.data,timeout_action:s.data.timeout_action??'hangup'} as Setting);setSavedRouting(s.data.timeout_action==='queue'||s.data.timeout_action==='extension');setConfigured(true);setSavedPeriodic(s.data.periodic_enabled!==false&&JSON.stringify(s.data.periodic_sequence)==='["periodic"]');}
   }catch(e){if(!scope.signal.aborted){setLoadFailed(true);setError(e instanceof Error?e.message:'Falha ao carregar recepção.');}}
   finally{if(!scope.signal.aborted)setLoading(false);}
  })();
  return()=>scope.abort();
 },[organizationId,queueId]);
 useEffect(()=>{
  let cancelled=false;setCatalog(['periodic']);
  void supabase.storage.from('pbx-queue-previews').list(organizationId,{limit:10}).then(({data:rows,error})=>{if(!cancelled&&!error&&rows?.some(row=>row.name==='wait_'+data.voice+'.wav'))setCatalog(['periodic','wait']);});
  return()=>{cancelled=true;};
 },[organizationId,data.voice]);
 const move=(index:number,delta:number)=>setData(d=>{const list=[...d.periodic_sequence];const to=index+delta;if(to<0||to>=list.length)return d;[list[index],list[to]]=[list[to],list[index]];return {...d,periodic_sequence:list};});
 const prompts=assets.map(a=>({value:a.id,label:a.label+' · Personalizado Union'}));
 const chosenNotice=(notice:Notice)=>{const id=audio.value(notice);return id?audio.catalog?.audios.find(item=>item.id===id):undefined;};
 const needsTarget=data.enabled&&data.timeout_action!=='hangup';
 const eligibleTargets=data.timeout_action==='queue'?targets.queue:targets.extension;
 const validTarget=!needsTarget||eligibleTargets.some(t=>t.value===data.timeout_target_id);
 const save=async()=>{
  if(loading||saving||loadFailed||!validTarget||(data.enabled&&!savedPeriodic&&!periodicReady)||(data.enabled&&savedRouting&&!routingReady))return;
  setConfirmOpen(false);
  setSaving(true);setError('');
  try{
   // As escolhas do catálogo vão antes: a gravação da recepção reaplica a fila já com elas.
   const audioError=await audio.save(queueId);
   if(audioError)throw Error(audioError);
   const params={p_org:organizationId,p_queue:queueId,p_enabled:data.enabled,p_voice:data.voice,p_welcome:data.enabled?data.welcome_id:null,p_interval:data.interval_seconds};
   const {error:err}=routingReady?await supabase.rpc('pbx_save_queue_reception_v2',{...params,p_periodic:data.periodic_enabled,p_sequence:data.periodic_sequence,p_timeout_action:data.enabled?data.timeout_action:'hangup',p_timeout_target:needsTarget?data.timeout_target_id:null}):periodicReady?await supabase.rpc('pbx_save_queue_periodic_reception',{...params,p_periodic:data.periodic_enabled,p_sequence:data.periodic_sequence}):await supabase.rpc('pbx_save_queue_reception',params);
   if(err)throw Error(err.message);
   onSaved();
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível salvar.');}
  finally{setSaving(false);}
 };
 return <section className="space-y-4">
  <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
   <div className="flex items-center gap-2"><AdminButton variant="ghost" size="sm" disabled={saving} onClick={onClose} aria-label="Voltar às filas"><ArrowLeft size={16}/></AdminButton><div><h3 className="text-sm font-semibold">Recepção e música de espera</h3>{queueName&&<p className="text-xs text-muted-foreground">{queueName}</p>}</div></div>
   {!loading&&!loadFailed&&<FToggle label="Atender automaticamente" checked={data.enabled} disabled={saving} onChange={enabled=>setData(v=>({...v,enabled}))}/>}
  </header>
  {loading?<PbxSettingsSpinner/>:loadFailed?<p role="alert" className="text-sm text-destructive">{error}</p>:data.enabled&&<>
   <section className="space-y-3 rounded-lg border border-border p-3">
    <div className="flex items-center gap-1"><AdminFieldLabel label="Voz padrão"/><PbxHelp>Avisos de espera e encerramento acompanham a voz escolhida, exceto os substituídos por um áudio do catálogo. Sem escolha, toca a música padrão da central.</PbxHelp></div>
    <PbxStandardVoicePreview key={organizationId} selected={data.voice} disabled={saving} onSelect={voice=>setData(d=>({...d,voice}))}/>
    <PbxAudioRoleSelect state={audio} role="welcome" defaultLabel="Saudação padrão" disabled={saving} legacy={{options:prompts,value:data.welcome_id,onChange:welcome_id=>setData(d=>({...d,welcome_id}))}}/>
    <PbxAudioRoleSelect state={audio} role="music" defaultLabel="Música padrão da central" disabled={saving}/>
    <PbxOwnAudioUpload state={audio} roles={['welcome','music','periodic','wait','timeout']} disabled={saving}/>
    {audio.catalog&&!audio.catalog.ready&&audio.catalog.audios.length>0&&<p className="text-xs text-muted-foreground">Aguardando atualização do agente para usar o catálogo de áudios.</p>}
   </section>
   <section className="space-y-3 rounded-lg border border-border p-3">
    <header className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">Avisos de espera</h3><FToggle label="Ativo" checked={data.periodic_enabled} disabled={saving||!periodicReady} onChange={periodic_enabled=>setData(d=>({...d,periodic_enabled}))}/></header>
    {!periodicReady&&<p className="text-xs text-muted-foreground">Aguardando atualização do agente para alterar o aviso.</p>}
    {data.periodic_enabled&&<>
     <div className="flex items-center gap-1"><AdminFieldLabel label="Ordem dos avisos"/><PbxHelp>Ao terminar a lista, a central volta ao primeiro aviso enquanto a chamada permanece na fila.</PbxHelp></div>
     {data.periodic_sequence.map((notice,index)=><div key={index} className="flex flex-wrap items-center gap-2 rounded-md border border-border p-2">
      <span className="text-xs text-muted-foreground">{index+1}.</span><div className="min-w-[150px] flex-1"><AdminSelect ariaLabel={'Aviso '+(index+1)} value={notice} disabled={saving||!periodicReady} options={[...new Set([notice,...catalog.filter(n=>!data.periodic_sequence.includes(n))])].map(n=>({value:n,label:noticeLabels[n]}))} onValueChange={v=>setData(d=>({...d,periodic_sequence:d.periodic_sequence.map((n,i)=>i===index?v as Notice:n)}))}/></div>
      {chosenNotice(notice)?<PbxCatalogPlayer key={chosenNotice(notice)!.sha256} sha256={chosenNotice(notice)!.sha256} durationSeconds={chosenNotice(notice)!.duration_seconds} label="Ouvir aviso"/>:<PbxPeriodicPreview key={organizationId+data.voice+notice} organizationId={organizationId} voice={data.voice} notice={notice}/>}
      <button type="button" aria-label="Mover aviso para cima" disabled={saving||!periodicReady||index===0} onClick={()=>move(index,-1)} className="rounded p-1.5 hover:bg-muted disabled:opacity-30"><ArrowUp size={15}/></button>
      <button type="button" aria-label="Mover aviso para baixo" disabled={saving||!periodicReady||index===data.periodic_sequence.length-1} onClick={()=>move(index,1)} className="rounded p-1.5 hover:bg-muted disabled:opacity-30"><ArrowDown size={15}/></button>
      <button type="button" aria-label="Remover aviso" disabled={saving||!periodicReady||data.periodic_sequence.length===1} onClick={()=>setData(d=>({...d,periodic_sequence:d.periodic_sequence.filter((_,i)=>i!==index)}))} className="rounded p-1.5 text-destructive hover:bg-muted disabled:opacity-30"><Trash2 size={15}/></button>
      <button type="button" aria-label="Adicionar aviso" disabled={saving||!periodicReady||!catalog.some(n=>!data.periodic_sequence.includes(n))} onClick={()=>setData(d=>{const next=catalog.find(n=>!d.periodic_sequence.includes(n));return next?{...d,periodic_sequence:[...d.periodic_sequence,next]}:d;})} className="rounded p-1.5 text-primary hover:bg-muted disabled:opacity-30"><Plus size={16}/></button>
     </div>)}
    </>}
    <div className="grid gap-3 sm:grid-cols-2">
     {data.periodic_enabled&&data.periodic_sequence.map(notice=><PbxAudioRoleSelect key={notice} state={audio} role={notice} defaultLabel="Áudio padrão da voz" disabled={saving}/>)}
     {data.timeout_action==='hangup'&&<PbxAudioRoleSelect state={audio} role="timeout" defaultLabel="Encerramento padrão da voz" disabled={saving}/>}
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
     {data.periodic_enabled&&<FInput label="Intervalo entre avisos (s)" type="number" min={15} max={120} value={data.interval_seconds} disabled={saving} onChange={e=>setData(d=>({...d,interval_seconds:Number(e.target.value)}))}/>}
     <div><div className="flex items-center gap-1"><AdminFieldLabel label="Após o tempo máximo de espera"/><PbxHelp>O tempo máximo é definido na fila. Aplica-se somente às filas com limite de espera.</PbxHelp></div><AdminSelect ariaLabel="Destino após espera" value={data.timeout_action} disabled={saving||!routingReady} options={[{value:'hangup',label:'Reproduzir aviso e encerrar'},{value:'queue',label:'Encaminhar para outra fila'},{value:'extension',label:'Encaminhar para um ramal'}]} onValueChange={v=>setData(d=>({...d,timeout_action:v as TimeoutAction,timeout_target_id:null}))}/></div>
     {needsTarget&&<AdminSelect ariaLabel="Destino" value={data.timeout_target_id||''} disabled={saving||!routingReady} options={[{value:'',label:'Selecione o destino'},...eligibleTargets]} onValueChange={v=>setData(d=>({...d,timeout_target_id:v||null}))}/>}
    </div>
    {!routingReady&&<p className="text-xs text-muted-foreground">Aguardando atualização do agente para habilitar encaminhamentos.</p>}
   </section>
  </>}
  {!loadFailed&&error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  <PbxSettingsFooter><AdminButton disabled={loading||saving||loadFailed||!validTarget||(data.enabled&&savedRouting&&!routingReady)||(data.enabled&&!savedPeriodic&&!periodicReady)||!Number.isInteger(data.interval_seconds)||data.interval_seconds<15||data.interval_seconds>120} loading={saving} onClick={()=>configured?void save():setConfirmOpen(true)}>Salvar recepção</AdminButton></PbxSettingsFooter>
  {confirmOpen&&<PbxActionConfirmation title="Salvar recepção" description="Esta configuração substituirá a recepção local desta fila. A alteração será aplicada quando não houver chamadas em andamento." confirmLabel="Salvar" onCancel={()=>setConfirmOpen(false)} onConfirm={save}/>}

 </section>;
}

export function UnionPbxReceptionAudioPublisher({organizationId,promptId,allowed,published,onPublished}:{organizationId:string;promptId:string;allowed:boolean;published:boolean;onPublished:()=>void}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const [confirmOpen,setConfirmOpen]=useState(false);
 if(published)return <span className="text-xs text-muted-foreground">Liberado pela Union World</span>;
 if(!allowed)return null;
 const publish=async()=>{
  if(busy)return;
  setConfirmOpen(false);
  setBusy(true);setError('');
  try{
   const {error:e}=await supabase.rpc('pbx_publish_reception_audio',{p_org:organizationId,p_prompt:promptId});
   if(e)throw Error(e.message);
   onPublished();
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível liberar.');}
  finally{setBusy(false);}
 };
 return <div className="space-y-2 w-full"><div className="flex flex-wrap items-center gap-2">
  <AdminButton variant="secondary" size="sm" disabled={busy} onClick={()=>setConfirmOpen(true)}>Liberar boas-vindas personalizadas</AdminButton>
 </div>{error&&<p role="alert" className="text-xs text-destructive">{error}</p>}{confirmOpen&&<PbxActionConfirmation title="Liberar saudação personalizada" description="Deseja disponibilizar este áudio exclusivamente para a empresa selecionada?" confirmLabel="Liberar" onCancel={()=>setConfirmOpen(false)} onConfirm={publish}/>}</div>;
}
