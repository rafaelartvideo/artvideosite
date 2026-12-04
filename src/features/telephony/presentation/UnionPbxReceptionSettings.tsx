import { useEffect, useState } from 'react';
import { AdminSelect, FToggle, FInput, AdminFieldLabel } from '@/shared/ui/admin/AdminFormControls';
import { AdminButton } from '@/shared/ui/admin/AdminLayout';
import { supabase } from '@/lib/supabase';
import { PbxSettingsFooter, PbxSettingsSpinner } from './PbxSettingsPreparation';
import { PbxActionConfirmation } from './PbxActionConfirmation';
import { PbxStandardVoicePreview } from './PbxStandardVoicePreview';

type Grant={prompt_id:string};
type Prompt={id:string;label:string;status:string};
type TimeoutAction='hangup'|'queue'|'extension'|'unlimited';
type Setting={enabled:boolean;voice:'feminino'|'masculino';welcome_id:string|null;interval_seconds:number;timeout_action:TimeoutAction;timeout_target_id:string|null};
const initial:Setting={enabled:true,voice:'feminino',welcome_id:null,interval_seconds:30,timeout_action:'hangup',timeout_target_id:null};
type Target={value:string;label:string};

export function UnionPbxReceptionSettings({organizationId,queueId,queueName,onSaved,onClose}:{organizationId:string;queueId:string;queueName?:string;onSaved:()=>void;onClose:()=>void}){
 const [data,setData]=useState<Setting>(initial);
 const [configured,setConfigured]=useState(false);
 const [confirmOpen,setConfirmOpen]=useState(false);
 const [assets,setAssets]=useState<(Grant&Prompt)[]>([]);
 const [loading,setLoading]=useState(true);
 const [targets,setTargets]=useState<{queue:Target[];extension:Target[]}>({queue:[],extension:[]});
 const [timeoutReady,setTimeoutReady]=useState(false);
 const [hasPolicy,setHasPolicy]=useState(false);
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState('');
 const [loadFailed,setLoadFailed]=useState(false);
 useEffect(()=>{
  const scope=new AbortController();
  setLoading(true);setError('');setLoadFailed(false);setAssets([]);setData(initial);setConfigured(false);setTimeoutReady(false);setHasPolicy(false);setTargets({queue:[],extension:[]});
  void (async()=>{
   try{
    const [g,p,s,q,e,c]=await Promise.all([
     
     supabase.from('pbx_reception_audio').select('prompt_id').eq('organization_id',organizationId).abortSignal(scope.signal),
     supabase.from('pbx_audio_prompts').select('id,label,status').eq('organization_id',organizationId).eq('status','uploaded').abortSignal(scope.signal),
     supabase.from('pbx_queue_reception').select('enabled,voice,welcome_id,interval_seconds,timeout_action,timeout_target_id').eq('organization_id',organizationId).eq('queue_id',queueId).maybeSingle().abortSignal(scope.signal),
     supabase.from('pbx_queues').select('id,name,test_extension').eq('organization_id',organizationId).eq('enabled',true).eq('provisioning_status','applied').neq('id',queueId).order('test_extension').abortSignal(scope.signal),
     supabase.from('pbx_extensions').select('id,number,display_name').eq('organization_id',organizationId).eq('desired_enabled',true).eq('provisioning_status','applied').order('number').abortSignal(scope.signal),
     supabase.rpc('pbx_queue_timeout_ready',{p_org:organizationId}).abortSignal(scope.signal),
    ]);
    if(scope.signal.aborted)return;
    if(g.error||p.error||s.error||q.error||e.error)throw Error('Recepção pelo CRM ainda não está disponível.');
    const byId=new Map((p.data||[]).map(row=>[row.id,row]));
    setAssets(((g.data||[]) as Grant[]).flatMap(row=>{const item=byId.get(row.prompt_id);return item?[{...row,...item}]:[];}));
    setTargets({queue:(q.data||[]).map(row=>({value:row.id,label:row.test_extension+' · '+row.name})),extension:(e.data||[]).map(row=>({value:row.id,label:row.number+' · '+row.display_name}))});
    setTimeoutReady(!c.error&&c.data===true);
    if(s.data){setData({...initial,...s.data,timeout_action:s.data.timeout_action??'hangup'} as Setting);setConfigured(true);setHasPolicy(s.data.timeout_action!=null);}
   }catch(e){if(!scope.signal.aborted){setLoadFailed(true);setError(e instanceof Error?e.message:'Falha ao carregar recepção.');}}
   finally{if(!scope.signal.aborted)setLoading(false);}
  })();
  return()=>scope.abort();
 },[organizationId,queueId]);
 const options=[{value:'',label:'Saudação padrão'},...assets.map(a=>({value:a.id,label:a.label+' · Personalizado Union'}))];
 const needsTarget=data.enabled&&(data.timeout_action==='queue'||data.timeout_action==='extension');
 const eligibleTargets=data.timeout_action==='queue'?targets.queue:targets.extension;
 const validTarget=!needsTarget||eligibleTargets.some(t=>t.value===data.timeout_target_id);
 const save=async()=>{
  if(loading||saving||loadFailed||!validTarget||data.enabled&&hasPolicy&&!timeoutReady)return;
  setConfirmOpen(false);
  setSaving(true);setError('');
  try{
   const base={p_org:organizationId,p_queue:queueId,p_enabled:data.enabled,p_voice:data.voice,p_welcome:data.enabled?data.welcome_id:null,p_interval:data.interval_seconds};
   const {error:err}=timeoutReady||hasPolicy?await supabase.rpc('pbx_save_queue_reception_v2',{...base,p_timeout_action:data.enabled?data.timeout_action:'hangup',p_timeout_target:needsTarget?data.timeout_target_id:null}):await supabase.rpc('pbx_save_queue_reception',base);
   if(err)throw Error(err.message);
   onSaved();
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível salvar.');}
  finally{setSaving(false);}
 };
 return <section className="space-y-4">
  <div><h3 className="text-sm font-semibold">Recepção e música de espera</h3>{queueName&&<p className="mt-1 text-xs text-muted-foreground">{queueName}</p>}</div>
  {loading?<PbxSettingsSpinner/>:loadFailed?<p role="alert" className="text-sm text-destructive">{error}</p>:<>
   {!configured&&<p className="text-xs text-muted-foreground">Nenhuma configuração centralizada. A recepção local existente será preservada até salvar aqui.</p>}
   <FToggle label="Atender automaticamente e reproduzir música" checked={data.enabled} disabled={saving} onChange={enabled=>setData(v=>({...v,enabled}))}/>
   {data.enabled&&<div className="grid gap-3 sm:grid-cols-2">
    <div><AdminFieldLabel label="Voz padrão"/><AdminSelect ariaLabel="Voz padrão" value={data.voice} options={[{value:'feminino',label:'Feminina'},{value:'masculino',label:'Masculina'}]} disabled={saving} onValueChange={v=>setData(d=>({...d,voice:v as Setting['voice']}))}/></div>
    <div className="sm:col-span-2"><PbxStandardVoicePreview key={organizationId}/></div>
    <div><AdminFieldLabel label="Boas-vindas"/><AdminSelect ariaLabel="Boas-vindas" value={data.welcome_id||''} options={options} disabled={saving} onValueChange={v=>setData(d=>({...d,welcome_id:v||null}))}/>
    <p className="text-xs text-muted-foreground">Saudação personalizada: solicite à Union World.</p></div>
    <FInput label="Intervalo entre avisos (s)" type="number" min={15} max={120} value={data.interval_seconds} disabled={saving} onChange={e=>setData(d=>({...d,interval_seconds:Number(e.target.value)}))}/>
   </div>}
   {data.enabled&&<section className="space-y-3 border-t border-border pt-3"><h3 className="text-sm font-semibold">Tempo máximo de espera</h3><div><AdminFieldLabel label="Quando ninguém atender"/><AdminSelect ariaLabel="Quando ninguém atender" value={data.timeout_action} disabled={saving||!timeoutReady} options={[{value:'hangup',label:'Reproduzir aviso e encerrar'},{value:'queue',label:'Encaminhar para outra fila'},{value:'extension',label:'Encaminhar para um ramal'},{value:'unlimited',label:'Continuar aguardando (sem limite)'}]} onValueChange={v=>setData(d=>({...d,timeout_action:v as TimeoutAction,timeout_target_id:null}))}/></div>{needsTarget&&<div><AdminFieldLabel label="Destino"/><AdminSelect ariaLabel="Destino após espera" value={data.timeout_target_id||''} disabled={saving||!timeoutReady} options={[{value:'',label:'Selecione o destino'},...eligibleTargets]} onValueChange={v=>setData(d=>({...d,timeout_target_id:v||null}))}/></div>}{!timeoutReady&&<p role="status" className="text-xs text-amber-600 dark:text-amber-300">Aguardando atualização do agente e pacote de voz. A recepção atual permanece disponível.</p>}<p className="text-xs text-muted-foreground">{!timeoutReady?'O comportamento atual da fila será preservado.':data.timeout_action==='unlimited'?'A chamada permanece na fila até ser atendida ou desligada. Limites do provedor ainda podem se aplicar.':data.timeout_action==='hangup'?'Ao atingir a espera máxima da fila, reproduz o aviso de atendimento não realizado na voz selecionada e encerra.':'Ao atingir a espera máxima da fila, reproduz o aviso de encaminhamento e envia a chamada ao destino selecionado.'}</p></section>}
  </>}
  {!loadFailed&&error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  <PbxSettingsFooter><AdminButton variant="secondary" disabled={saving} onClick={onClose}>Cancelar</AdminButton><AdminButton disabled={loading||saving||loadFailed||!validTarget||(data.enabled&&hasPolicy&&!timeoutReady)||!Number.isInteger(data.interval_seconds)||data.interval_seconds<15||data.interval_seconds>120} loading={saving} onClick={()=>configured?void save():setConfirmOpen(true)}>Salvar recepção</AdminButton></PbxSettingsFooter>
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
