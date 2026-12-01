import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, Play, Pause, Search, Mic, Settings2 } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { supabase, supabaseUrl } from '@/lib/supabase';
import { FInput, FToggle, AdminSelect, AdminFieldLabel } from '@/shared/ui/admin/AdminFormControls';
import { PageHeader, AdminButton, AdminIconButton, AdminSectionEmpty } from '@/shared/ui/admin/AdminLayout';
import { AdminSubsectionTabs } from '@/shared/ui/admin/AdminSubsectionTabs';
import { PaginationBar } from '@/shared/ui/admin/AdminPagination';
import { downloadBlobFile } from '@/shared/application/download-file';
import { PbxSettingsSpinner, usePbxSettingsPreparation } from './PbxSettingsPreparation';
import { formatPbxNumber } from '../domain/pbx-display';
import { callDuration } from '../application/call-history';
import { createRecordingsApi, newRecordingPolicy, type RecordingRow, type RecordingPolicy, type RecordingPolicyDraft, type RecordingPrompt, type RecordingScope } from '../application/recordings';

type Tab='general'|'recordings';
const direction:Record<RecordingScope,string>={internal:'Interna',inbound:'Entrada',outbound:'Saída'};
const scopes: [RecordingScope,string][] = [['internal','Internas'],['inbound','Recebidas'],['outbound','Realizadas']];

export function UnionPbxRecordingsPage({ onBack }: { onBack: () => void }) {
 const { activeOrganizationId, hasPermission, user } = useAuth();
 const manage = hasPermission('pbx.recordings.manage'); const view = hasPermission('pbx.recordings.view');
 if (!manage && !view) return <p role="alert">Você não tem permissão para acessar gravações.</p>;
 if (!activeOrganizationId) return <p>Selecione uma empresa.</p>;
 return <RecordingsWorkspace key={`${activeOrganizationId}:${manage}:${view}:${user?.id||''}`} organizationId={activeOrganizationId} manage={manage} view={view} userId={user?.id||''} onBack={onBack} />;
}
function RecordingsWorkspace({ organizationId, manage, view, userId, onBack }: { organizationId: string; manage: boolean; view: boolean; userId:string; onBack: () => void }) {
 const scope = useRef<AbortController | null>(null); const audio = useRef<HTMLAudioElement | null>(null); const operation = useRef(false);
 const mediaScope=useRef<AbortController|null>(null);
 const [tab,setTab]=useState<Tab>(manage?'general':'recordings');
 const [policy, setPolicy] = useState<RecordingPolicy | null>(null); const [draft, setDraft] = useState<RecordingPolicyDraft>(newRecordingPolicy);
 const [prompts, setPrompts] = useState<RecordingPrompt[]>([]);
 const [acknowledged, setAcknowledged] = useState(false); const [loading, setLoading] = useState(manage); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [reload, setReload] = useState(0);
 const [playing,setPlaying]=useState(''); const [paused,setPaused]=useState(false);const [mediaBusy,setMediaBusy]=useState('');const [mediaError,setMediaError]=useState('');
 const [search,setSearch]=useState('');const [filter,setFilter]=useState('');const [page,setPage]=useState(1);const [pageSize,setPageSize]=useState(10);
 const recordings=useQuery({
   queryKey:['pbx','recordings',organizationId,userId,filter,page,pageSize],
   enabled:view&&tab==='recordings',staleTime:30_000,refetchInterval:30_000,
   queryFn:({signal})=>createRecordingsApi(supabase,organizationId,signal).search(filter,page,pageSize),
 });
 const listLoading=view&&tab==='recordings'&&recordings.isPending&&!recordings.data;
 const embedded=usePbxSettingsPreparation(tab==='general'?loading:listLoading);
 const rows=recordings.data?.rows||[];
 const total=recordings.data?.total||0;
 useEffect(()=>{const timer=setTimeout(()=>{setFilter(search.trim());setPage(1);},350);return()=>clearTimeout(timer);},[search]);
 useEffect(()=>{if(recordings.data&&page>Math.max(1,Math.ceil(total/pageSize)))setPage(Math.max(1,Math.ceil(total/pageSize)));},[recordings.data,page,pageSize,total]);
 function clearAudio() { if (audio.current) { audio.current.pause(); audio.current.removeAttribute('src'); audio.current.load(); } }
 useEffect(() => {
  const controller = new AbortController(); scope.current = controller; const media = audio.current;
  const api = createRecordingsApi(supabase, organizationId, controller.signal);
  if(manage){
   setLoading(true); setError(''); setAcknowledged(false); setPolicy(null); setPrompts([]); setDraft(newRecordingPolicy());
   void Promise.all([api.policy(),api.prompts()]).then(([p,a])=>{
    if(controller.signal.aborted)return;
    setPolicy(p);setDraft(p||newRecordingPolicy());setPrompts(a);
   }).catch(()=>{if(!controller.signal.aborted)setError('Não foi possível carregar a configuração de gravações.');}).finally(()=>{if(!controller.signal.aborted){setLoading(false);setBusy(false);operation.current=false;}});
  }
  return () => { controller.abort(); scope.current = null; if (media) { media.pause(); media.removeAttribute('src'); media.load(); } };
 }, [organizationId, manage, reload]);
 useLayoutEffect(()=>()=>{mediaScope.current?.abort();},[]);
 useEffect(()=>{
   if(!manage||policy?.status!=='pending')return;
   const controller=new AbortController();
   const timer=setInterval(()=>{void createRecordingsApi(supabase,organizationId,controller.signal).policy().then(next=>{if(!controller.signal.aborted&&next)setPolicy(next);}).catch(()=>{});},15_000);
   return()=>{controller.abort();clearInterval(timer);};
 },[organizationId,manage,policy?.status]);
 const update = <K extends keyof RecordingPolicyDraft>(key: K, value: RecordingPolicyDraft[K]) => { setDraft(d => ({ ...d, [key]: value })); setAcknowledged(false); };
 async function save() {
  const controller = scope.current; if (!manage || !controller || controller.signal.aborted || loading || operation.current) return;
  operation.current = true; setBusy(true); setError(''); setNotice('');
  try {
   await createRecordingsApi(supabase, organizationId, controller.signal).save(draft, acknowledged, prompts.map(p => p.id));
   if (controller.signal.aborted) return;
   setNotice('Configuração salva. A aplicação pela central será informada separadamente.'); setReload(n => n + 1);
  } catch { if (!controller.signal.aborted) { setError('Alteração sem confirmação. Confira os campos e tente novamente após consultar a configuração.'); setPolicy(null); operation.current = false; setBusy(false); } }
 }
 function changeTab(next:Tab){
  if(next===tab)return;
  mediaScope.current?.abort();mediaScope.current=null;clearAudio();setPlaying('');setPaused(false);setMediaBusy('');setMediaError('');setTab(next);
 }
 async function access(row:RecordingRow, action:'play'|'download'){
  if(!view||row.status!=='ready'||mediaScope.current)return;
  if(action==='play'&&playing===row.id&&audio.current){
   if(audio.current.paused){try{await audio.current.play();}catch{setMediaError('Use os controles de áudio para reproduzir a gravação.');}}else audio.current.pause();
   return;
  }
  const controller=new AbortController();mediaScope.current=controller;setMediaBusy(row.id+':'+action);setMediaError('');
  try{
   const url=await createRecordingsApi(supabase,organizationId,controller.signal).playback(row.id,supabaseUrl);
   if(controller.signal.aborted)return;
   if(action==='download'){
    const response=await fetch(url,{signal:controller.signal,credentials:'omit'});
    if(!response.ok)throw new Error('download');
    const blob=await response.blob();if(!controller.signal.aborted)downloadBlobFile(blob,`gravacao-${row.id}.wav`);
   }else if(audio.current){
    clearAudio();audio.current.src=url;setPlaying(row.id);setPaused(false);
    try{await audio.current.play();}catch{if(!controller.signal.aborted){setPaused(true);setMediaError('Use os controles de áudio para reproduzir a gravação.');}}
   }
  }catch{if(!controller.signal.aborted)setMediaError(action==='download'?'Não foi possível baixar a gravação.':'Não foi possível acessar esta gravação.');}
  finally{if(mediaScope.current===controller){mediaScope.current=null;setMediaBusy('');}}
 }
 return <div className="min-w-0 space-y-4 text-foreground">
  {!embedded&&<PageHeader title="Gravações" subtitle="Gravação automática por empresa, com acesso e retenção controlados." actions={<AdminButton variant="secondary" onClick={onBack}>Voltar</AdminButton>}/>}
  <AdminSubsectionTabs<Tab> ariaLabel="Configurações de gravações" value={tab} onChange={changeTab} items={[
    ...(manage?[{id:'general' as const,label:'Geral',Icon:Settings2}]:[]),
    ...(view?[{id:'recordings' as const,label:'Gravação',Icon:Mic}]:[]),
  ]}/>
  {tab==='general'&&manage&&(loading?<PbxSettingsSpinner/>:<div className="space-y-4">
   <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3 text-sm">
    <span className={policy?.enabled&&policy.status==='applied'&&policy.runtime_ready?'font-medium text-emerald-600 dark:text-emerald-400':'font-medium text-muted-foreground'} role="status">
      {policy?.enabled&&policy.status==='applied'&&policy.runtime_ready?'Gravação automática ativa':policy?.status==='failed'?'Falha na aplicação':policy?.enabled?'Aguardando aplicação pela central':'Gravação automática desativada'}
    </span>
    {manage&&!policy?.runtime_ready&&<span className="text-xs text-muted-foreground">Central ainda não confirmou a disponibilidade.</span>}
    {policy?.last_error&&<span role="alert" className="text-xs text-destructive">A central informou falha na aplicação.</span>}
   </div>
   {error&&<div className="flex flex-wrap items-center gap-2"><p role="alert" className="text-sm text-destructive">{error}</p><AdminButton variant="secondary" onClick={()=>setReload(n=>n+1)}>Tentar novamente</AdminButton></div>}
   {notice&&<p role="status" className="text-sm text-muted-foreground">{notice}</p>}
   {manage && <form onSubmit={e => { e.preventDefault(); void save(); }} className="space-y-4">
    <h2 className="text-sm font-semibold">Política da empresa</h2>
    <fieldset disabled={busy || !!error || loading} className="space-y-4">
     <FToggle label="Habilitar gravação automática" checked={draft.enabled} disabled={busy || !!error || (!policy?.runtime_ready && !draft.enabled)} onChange={value=>update('enabled',value)}/>
     <fieldset className="flex flex-wrap gap-4"><legend className="mb-2 text-sm font-medium">Tipos de chamada</legend>{scopes.map(([value,label]) => <label key={value} className="flex gap-2 items-center text-sm"><input type="checkbox" checked={draft.scopes.includes(value)} onChange={e => update('scopes', e.target.checked ? [...draft.scopes,value] : draft.scopes.filter(s => s !== value))} />{label}</label>)}</fieldset>
     <FInput id="recording-purpose" label="Finalidade" maxLength={1000} value={draft.purpose} onChange={(e: React.ChangeEvent<HTMLInputElement>) => update('purpose', e.target.value)} />
     <div><AdminFieldLabel label="Base legal definida pela empresa" /><AdminSelect ariaLabel="Base legal" value={draft.legal_basis || ''} onValueChange={value => update('legal_basis', value as RecordingPolicyDraft['legal_basis'] || null)} options={[{value:'',label:'Selecione'},{value:'consent',label:'Consentimento'},{value:'contract',label:'Execução de contrato'},{value:'legal_obligation',label:'Obrigação legal'},{value:'legitimate_interest',label:'Legítimo interesse'}]} /></div>
     <FInput id="recording-information" label="Referência de transparência aos participantes" maxLength={2000} value={draft.information_reference} onChange={(e: React.ChangeEvent<HTMLInputElement>) => update('information_reference', e.target.value)} />
     <FToggle label="Reproduzir aviso sonoro (opcional)" checked={draft.notice_enabled} onChange={value=>update('notice_enabled',value)}/>
     {draft.notice_enabled && <div><AdminFieldLabel label="Aviso enviado pela empresa" /><AdminSelect ariaLabel="Aviso sonoro" value={draft.notice_prompt_id || ''} onValueChange={value => update('notice_prompt_id', value || null)} options={[{value:'',label:'Selecione um aviso'},...prompts.map(p => ({value:p.id,label:p.label}))]} /><p className="text-xs text-muted-foreground">Envie o áudio em URA e horários. O aviso é selecionado independentemente do menu de atendimento.</p></div>}
     <div className="grid gap-4 sm:grid-cols-3">
      <FInput id="recording-retention" label="Retenção (dias)" type="number" min={1} max={90} value={draft.retention_days} onChange={(e: React.ChangeEvent<HTMLInputElement>) => update('retention_days', Number(e.target.value))} />
      <FInput id="recording-quota" label="Espaço (MiB)" type="number" min={64} max={10240} value={draft.quota_bytes / 1048576} onChange={(e: React.ChangeEvent<HTMLInputElement>) => update('quota_bytes', Number(e.target.value) * 1048576)} />
      <FInput id="recording-duration" label="Duração máxima (segundos)" type="number" min={300} max={7200} value={draft.max_duration_seconds} onChange={(e: React.ChangeEvent<HTMLInputElement>) => update('max_duration_seconds', Number(e.target.value))} />
     </div>
     {draft.enabled && <label className="flex gap-2 items-start text-sm"><input type="checkbox" checked={acknowledged} onChange={e => setAcknowledged(e.target.checked)} />Confirmo que a empresa definiu base legal, finalidade, transparência, retenção e acesso autorizado às gravações.</label>}
    </fieldset>
    <div className="flex justify-end border-t border-border pt-4"><AdminButton type="submit" disabled={busy || loading || !!error || (draft.enabled && (!policy?.runtime_ready || !acknowledged))} loading={busy} loadingText="Salvando...">Salvar configuração</AdminButton></div>
   </form>}

  </div>)}
  <audio ref={audio} controls hidden={tab!=='recordings'||!playing} preload="none" className="w-full" onPlay={()=>setPaused(false)} onPause={()=>setPaused(true)} onEnded={()=>setPaused(true)} onError={()=>{if(playing){clearAudio();setPlaying('');setMediaError('Não foi possível reproduzir esta gravação. Solicite o acesso novamente.');}}}/>
  {tab==='recordings'&&view&&<div className="space-y-3">
   <div className="border-b border-border pb-4">
    <label className="relative block w-full"><Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"/>
     <input type="search" value={search} maxLength={100} onChange={event=>setSearch(event.target.value)} placeholder="Buscar por número, cliente, ramal ou funcionário" aria-label="Buscar gravações"
      className="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm outline-none focus:border-primary"/>
    </label>
   </div>
   {mediaError&&<p role="alert" className="text-sm text-destructive">{mediaError}</p>}
   {listLoading?<PbxSettingsSpinner/>:recordings.isError?<div className="space-y-2 text-center text-sm text-muted-foreground"><p role="alert">Não foi possível consultar as gravações.</p><AdminButton variant="secondary" onClick={()=>void recordings.refetch()}>Tentar novamente</AdminButton></div>:
   <section className="overflow-hidden rounded-lg border border-border bg-card" aria-label="Gravações da empresa">
    <div className="overflow-x-auto">
     <table className="w-full min-w-[760px] text-left text-sm">
      <thead className="border-b border-border bg-muted/50 text-xs text-muted-foreground"><tr>{['Data da gravação','Duração','Tipo','Ramal','Funcionário','Cliente / número','Ações'].map(label=><th scope="col" key={label} className="whitespace-nowrap px-3 py-3 font-semibold">{label}</th>)}</tr></thead>
      <tbody>{rows.map(row=><tr key={row.id} className="border-b border-border/60 last:border-b-0 hover:bg-muted/40">
       <td className="whitespace-nowrap px-3 py-3">{row.started_at?new Date(row.started_at).toLocaleString('pt-BR'):'—'}</td>
       <td className="whitespace-nowrap px-3 py-3 tabular-nums">{callDuration(row.duration_seconds||0)}</td>
       <td className="px-3 py-3">{direction[row.scope]||'—'}</td>
       <td className="px-3 py-3">{row.extension_number??'—'}{row.extension_name&&<p className="text-xs text-muted-foreground">{row.extension_name}</p>}</td>
       <td className="px-3 py-3">{row.employee_name||'—'}</td>
       <td className="px-3 py-3"><p className="font-medium">{row.contact_name||formatPbxNumber(row.contact_number||'')||'Não identificado'}</p>{row.contact_name&&row.contact_number&&<p className="text-xs text-muted-foreground">{formatPbxNumber(row.contact_number)}</p>}</td>
       <td className="px-3 py-3"><div className="flex items-center gap-1">
        <AdminIconButton ariaLabel={playing===row.id&&!paused?'Pausar gravação':'Reproduzir gravação'} title={playing===row.id&&!paused?'Pausar':'Reproduzir'} disabled={Boolean(mediaBusy)||row.status!=='ready'} loading={mediaBusy===row.id+':play'} onClick={()=>void access(row,'play')}>{playing===row.id&&!paused?<Pause size={16}/>:<Play size={16}/>}</AdminIconButton>
        <AdminIconButton ariaLabel="Baixar gravação" title="Baixar" disabled={Boolean(mediaBusy)||row.status!=='ready'} loading={mediaBusy===row.id+':download'} onClick={()=>void access(row,'download')}><Download size={16}/></AdminIconButton>
       </div></td>
      </tr>)}</tbody>
     </table>
    </div>
    {!rows.length&&<AdminSectionEmpty>{filter?'Nenhuma gravação encontrada para esta busca.':'Nenhuma gravação disponível nesta empresa.'}</AdminSectionEmpty>}
    <PaginationBar page={page} pageSize={pageSize} totalItems={total} onPageChange={setPage} onPageSizeChange={size=>{setPageSize(size);setPage(1);}} defaultPageSize={10} pageSizeOptions={[10,20,50]} storageKey="union.pbx.recordings.pageSize" showFilteredTotal/>
   </section>}
  </div>}
 </div>;
}
