import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { startForegroundPolling } from '@/infrastructure/query/foreground-polling';
import { Download, Play, Pause, Search, Mic, Settings2, ArrowDownLeft, ArrowUpRight, Phone, Upload, Filter, RefreshCw, X } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { supabase, supabaseUrl } from '@/lib/supabase';
import { FInput, FToggle, AdminSelect, AdminFieldLabel, INPUT } from '@/shared/ui/admin/AdminFormControls';
import { PageHeader, AdminButton, AdminIconButton, AdminSectionEmpty, AdminCard } from '@/shared/ui/admin/AdminLayout';
import { AdminSubsectionTabs } from '@/shared/ui/admin/AdminSubsectionTabs';
import { PaginationBar } from '@/shared/ui/admin/AdminPagination';
import { AdminRecordingPlayer } from '@/shared/ui/admin/AdminRecordingPlayer';
import { downloadBlobFile } from '@/shared/application/download-file';
import { PbxSettingsSpinner, usePbxSettingsPreparation, PbxSettingsFooter } from './PbxSettingsPreparation';
import { formatPbxNumber } from '../domain/pbx-display';
import { PbxRecordingUsagePanel } from './PbxRecordingUsagePanel';
import { PbxRecordingExpire } from './PbxRecordingExpire';
import { PbxStorageInput } from './PbxStorageInput';
import { preparePbxPrompt } from '../application/pbx-prompt-audio';
import { createPbxCallFlowsApi } from '../application/pbx-call-flows';
import { createRecordingsApi, newRecordingPolicy, fitRecordingPolicy, formatRecordingDuration, formatExpiry, DEFAULT_RECORDING_LIMITS, type RecordingUsage, type RecordingFilters, type RecordingRow, type RecordingPolicy, type RecordingPolicyDraft, type RecordingPrompt, type RecordingScope } from '../application/recordings';

type Tab='general'|'recordings';
const direction:Record<RecordingScope,string>={internal:'Interna',inbound:'Entrada',outbound:'Saída'};
const emptyFilters:RecordingFilters={employee:'',extension:'',customer:'',from:'',to:''};
const scopes: [RecordingScope,string][] = [['internal','Internas'],['inbound','Recebidas'],['outbound','Realizadas']];

export function UnionPbxRecordingsPage({ onBack, onRecordingsTabChange }: { onBack: () => void; onRecordingsTabChange?: (active:boolean)=>void }) {
 const { activeOrganizationId, hasPermission, user } = useAuth();
 const manage = hasPermission('pbx.recordings.manage'); const view = hasPermission('pbx.recordings.view');
 // The shared audio prompt API requires pbx.manage; it does not grant recording access.
 const canUpload = manage && hasPermission('pbx.manage');
 const canSeeCustomers = hasPermission('customers.view');
 if (!manage && !view) return <p role="alert">Você não tem permissão para acessar gravações.</p>;
 if (!activeOrganizationId) return <p>Selecione uma empresa.</p>;
 return <RecordingsWorkspace key={`${activeOrganizationId}:${manage}:${view}:${canUpload}:${canSeeCustomers}:${user?.id||''}`} organizationId={activeOrganizationId} manage={manage} view={view} canUpload={canUpload} canSeeCustomers={canSeeCustomers} userId={user?.id||''} onBack={onBack} onRecordingsTabChange={onRecordingsTabChange} />;
}
function RecordingsWorkspace({ organizationId, manage, view, canUpload, canSeeCustomers, userId, onBack, onRecordingsTabChange }: { organizationId: string; manage: boolean; view: boolean; canUpload:boolean; canSeeCustomers:boolean; userId:string; onBack: () => void; onRecordingsTabChange?: (active:boolean)=>void }) {
 const scope = useRef<AbortController | null>(null); const audio = useRef<HTMLAudioElement | null>(null); const operation = useRef(false);
 const mediaScope=useRef<AbortController|null>(null);
 const [tab,setTab]=useState<Tab>(manage?'general':'recordings');
 useLayoutEffect(()=>{onRecordingsTabChange?.(tab==='recordings');return()=>onRecordingsTabChange?.(false);},[tab,onRecordingsTabChange]);
 const [policy, setPolicy] = useState<RecordingPolicy | null>(null); const [draft, setDraft] = useState<RecordingPolicyDraft>(newRecordingPolicy);
 const [prompts, setPrompts] = useState<RecordingPrompt[]>([]);
 const [usage, setUsage] = useState<RecordingUsage | null>(null); const [formError, setFormError] = useState('');
 const [acknowledged, setAcknowledged] = useState(false); const [loading, setLoading] = useState(manage); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [reload, setReload] = useState(0);
 const [playing,setPlaying]=useState(false);const [playerUrl,setPlayerUrl]=useState(''); const [playerRow,setPlayerRow]=useState<RecordingRow|null>(null);const [mediaBusy,setMediaBusy]=useState('');const [mediaError,setMediaError]=useState('');
 const [search,setSearch]=useState('');const [filter,setFilter]=useState('');const [page,setPage]=useState(1);const [pageSize,setPageSize]=useState(10);
 const [filters,setFilters]=useState<RecordingFilters>(emptyFilters);
 const [customerSearch,setCustomerSearch]=useState('');const [filtersOpen,setFiltersOpen]=useState(false);
 const filterPanel=useRef<HTMLDivElement>(null);
 const [durationUnit,setDurationUnit]=useState<'auto'|'seconds'|'minutes'|'hours'>('auto');
 const hasFilters=Boolean(search.trim()||customerSearch.trim()||Object.values(filters).some(Boolean));
 const changeFilter=(key:keyof RecordingFilters,value:string)=>{setFilters(old=>{const next={...old,[key]:value};if(next.from&&next.to&&next.from>next.to){if(key==='from')next.to='';else if(key==='to')next.from='';}return next;});setPage(1);};
 const clearFilters=()=>{setSearch('');setFilter('');setCustomerSearch('');setFilters(emptyFilters);setPage(1);};
 const [noticeFile,setNoticeFile]=useState<File|null>(null);const [noticeLabel,setNoticeLabel]=useState('');const [uploading,setUploading]=useState(false);const [uploadError,setUploadError]=useState('');const [fileVersion,setFileVersion]=useState(0);
 const uploadLock=useRef(false);
 const recordings=useQuery({
   queryKey:['pbx','recordings',organizationId,userId,filter,filters,page,pageSize],
   // Fetch on entry to the recordings tab or explicit list actions, never on a timer.
   enabled:view&&tab==='recordings',staleTime:0,refetchOnMount:'always',refetchInterval:false,refetchOnWindowFocus:false,refetchOnReconnect:false,
   placeholderData:previous=>previous,
   queryFn:({signal})=>createRecordingsApi(supabase,organizationId,signal).search(filter,page,pageSize,filters),
 });
 const listLoading=view&&tab==='recordings'&&recordings.isPending&&!recordings.data;
 const embedded=usePbxSettingsPreparation(tab==='general'?loading:listLoading);
 const rows=recordings.data?.rows||[];
 const total=recordings.data?.total||0;
 const [knownOptions,setKnownOptions]=useState<{employees:string[];extensions:string[]}>({employees:[],extensions:[]});
 useEffect(()=>{if(!recordings.data)return;setKnownOptions(old=>({employees:[...new Set([...old.employees,...recordings.data.rows.flatMap(r=>r.employee_name?[r.employee_name]:[])])],extensions:[...new Set([...old.extensions,...recordings.data.rows.flatMap(r=>r.extension_number==null?[]:[String(r.extension_number)])])]}));},[recordings.data]);
 const directory=useQuery({queryKey:['pbx','recording-filter-options',organizationId,userId],enabled:view&&tab==='recordings'&&filtersOpen,staleTime:300000,retry:false,refetchOnWindowFocus:false,queryFn:async({signal})=>{const [employees,extensions]=await Promise.all([supabase.from('employees').select('full_name').eq('organization_id',organizationId).order('full_name').limit(1000).abortSignal(signal),supabase.from('pbx_extensions').select('number,display_name').eq('organization_id',organizationId).order('number').limit(1000).abortSignal(signal)]);return {employees:employees.data??[],extensions:extensions.data??[],partial:Boolean(employees.error||extensions.error)};}});
 const employeeOptions=[...new Set<string>([...knownOptions.employees,...(directory.data?.employees??[]).map(r=>r.full_name).filter((n):n is string=>Boolean(n)),...(filters.employee?[filters.employee]:[])])].sort((a,b)=>a.localeCompare(b,'pt-BR'));
 const extensionNames=new Map<string,string>((directory.data?.extensions??[]).map(r=>[String(r.number),String(r.display_name??'')]));
 const extensionOptions=[...new Set<string>([...knownOptions.extensions,...extensionNames.keys(),...(filters.extension?[filters.extension]:[])])].sort((a,b)=>a.localeCompare(b,'pt-BR',{numeric:true}));
 useEffect(()=>{const value=customerSearch.trim();if(value===filters.customer)return;const timer=setTimeout(()=>{setFilters(f=>({...f,customer:value}));setPage(1);},350);return()=>clearTimeout(timer);},[customerSearch,filters.customer]);
 useEffect(()=>{if(!filtersOpen)return;const close=(event:PointerEvent)=>{const target=event.target;if(target instanceof Element&&!filterPanel.current?.contains(target)&&!target.closest('[data-slot="select-content"],[role="listbox"]'))setFiltersOpen(false);};const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!document.querySelector('[role="listbox"][data-state="open"]')){event.stopPropagation();setFiltersOpen(false);}};document.addEventListener('pointerdown',close);document.addEventListener('keydown',escape,true);return()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',escape,true);};},[filtersOpen]);
 useEffect(()=>{const timer=setTimeout(()=>{setFilter(search.trim());setPage(1);},350);return()=>clearTimeout(timer);},[search]);
 useEffect(()=>{if(recordings.data&&page>Math.max(1,Math.ceil(total/pageSize)))setPage(Math.max(1,Math.ceil(total/pageSize)));},[recordings.data,page,pageSize,total]);
 function clearAudio() { if (audio.current) { audio.current.pause(); audio.current.removeAttribute('src'); audio.current.load(); } }
 useEffect(() => {
  const controller = new AbortController(); scope.current = controller; const media = audio.current;
  const api = createRecordingsApi(supabase, organizationId, controller.signal);
  if(manage){
   setLoading(true); setError(''); setAcknowledged(false); setPolicy(null); setPrompts([]); setDraft(newRecordingPolicy());
   void Promise.all([api.policy(),api.prompts(),api.usage().catch(()=>null)]).then(([p,a,u])=>{
    if(controller.signal.aborted)return;
    const saved=p||newRecordingPolicy(),fitted=u?fitRecordingPolicy(saved,u.limits):saved;
    setPolicy(p);setDraft(fitted);setPrompts(a);setUsage(u);setFormError('');
    if(p&&JSON.stringify(fitted)!==JSON.stringify(saved))setFormError('Os limites autorizados mudaram. Os campos foram ajustados; salve para aplicar.');
   }).catch(()=>{if(!controller.signal.aborted)setError('Não foi possível carregar a configuração de gravações.');}).finally(()=>{if(!controller.signal.aborted){setLoading(false);setBusy(false);operation.current=false;}});
  }
  return () => { controller.abort(); scope.current = null; if (media) { media.pause(); media.removeAttribute('src'); media.load(); } };
 }, [organizationId, manage, reload]);
 useLayoutEffect(()=>()=>{mediaScope.current?.abort();const media=audio.current;if(media){media.pause();media.removeAttribute('src');media.load();}},[]);
 useEffect(()=>{
   if (!manage || policy?.status !== 'pending') return;
   return startForegroundPolling(15_000, async signal => {
     const next = await createRecordingsApi(supabase, organizationId, signal).policy();
     if (!signal.aborted && !operation.current && next) setPolicy(next);
   }, { canRun: () => !operation.current });
 },[organizationId,manage,policy?.status]);
 const update = <K extends keyof RecordingPolicyDraft>(key: K, value: RecordingPolicyDraft[K]) => { setDraft(d => ({ ...d, [key]: value })); setAcknowledged(false); setFormError(''); };
 const limits = usage?.limits ?? DEFAULT_RECORDING_LIMITS;
 async function save() {
  const controller = scope.current; if (!manage || !controller || controller.signal.aborted || loading || uploading || operation.current) return;
  operation.current = true; setBusy(true); setError(''); setNotice('');
  try {
   await createRecordingsApi(supabase, organizationId, controller.signal).save(draft, acknowledged, prompts.map(p => p.id), limits);
   if (controller.signal.aborted) return;
   setNotice('Configuração salva. A aplicação pela central será informada separadamente.'); setReload(n => n + 1);
  } catch (reason) { if (!controller.signal.aborted) {
   // Recusa por limite não perde a configuração carregada: basta ajustar o campo.
   const message = reason instanceof Error ? reason.message : '';
   if (/^(Confira os limites|A Union|A retenção|O armazenamento|A duração)/.test(message)) setFormError(message);
   else { setError('Alteração sem confirmação. Confira os campos e tente novamente após consultar a configuração.'); setPolicy(null); }
   operation.current = false; setBusy(false); } }
 }
 function changeTab(next:Tab){
  if(next===tab)return;
  mediaScope.current?.abort();mediaScope.current=null;clearAudio();setPlayerRow(null);setPlayerUrl('');setPlaying(false);setMediaBusy('');setMediaError('');setFiltersOpen(false);setTab(next);
 }
 async function access(row:RecordingRow, action:'play'|'download'){
  if(!view||row.status!=='ready'||mediaScope.current)return;
  if(action==='play'&&playerRow?.id===row.id&&playerUrl&&audio.current&&!audio.current.error){
   const media=audio.current;
   if(media.paused){if(media.ended)media.currentTime=0;void media.play().catch(()=>setMediaError('Não foi possível reproduzir. Tente novamente.'));}else media.pause();
   return;
  }
  if(action==='play'){clearAudio();setPlaying(false);setPlayerUrl('');setPlayerRow(row);}
  const controller=new AbortController();mediaScope.current=controller;setMediaBusy(row.id+':'+action);setMediaError('');
  try{
   const url=await createRecordingsApi(supabase,organizationId,controller.signal).playback(row.id,supabaseUrl);
   if(controller.signal.aborted)return;
   if(action==='download'){
    const response=await fetch(url,{signal:controller.signal,credentials:'omit'});
    if(!response.ok)throw new Error('download');
    const blob=await response.blob();if(!controller.signal.aborted)downloadBlobFile(blob,`gravacao-${row.id}.wav`);
   }else{
    setPlayerUrl(url);setPlayerRow(row);
   }
  }catch{if(!controller.signal.aborted)setMediaError(action==='download'?'Não foi possível baixar a gravação.':'Não foi possível acessar esta gravação.');}
  finally{if(mediaScope.current===controller){mediaScope.current=null;setMediaBusy('');}}
 }
 async function uploadNotice(){
  const controller=scope.current;
  if(!canUpload||!manage||!controller||controller.signal.aborted||!noticeFile||uploadLock.current||busy||loading)return;
  const label=noticeLabel.trim();if(label.length<2||label.length>80){setUploadError('Informe um nome de 2 a 80 caracteres.');return;}
  uploadLock.current=true;setUploading(true);setUploadError('');
  try{
   const prepared=await preparePbxPrompt(noticeFile,controller.signal);
   const api=createPbxCallFlowsApi(supabase,organizationId,controller.signal);
   const prompt=await api.reservePrompt(label,prepared);
   if(controller.signal.aborted)return;
   await api.uploadPrompt(prompt,prepared.blob);
   if(controller.signal.aborted)return;
   await api.finishPrompt(prompt.id);
   const updated=await createRecordingsApi(supabase,organizationId,controller.signal).prompts();
   if(controller.signal.aborted)return;
   setPrompts(updated);update('notice_prompt_id',prompt.id);setNoticeFile(null);setNoticeLabel('');setFileVersion(n=>n+1);setNotice('Aviso enviado e selecionado. Salve a configuração para utilizá-lo.');
  }catch{if(!controller.signal.aborted)setUploadError('Não foi possível concluir o envio. Confira o arquivo; avisos pendentes podem ser recuperados em URA e horários.');}
  finally{uploadLock.current=false;if(!controller.signal.aborted)setUploading(false);}
 }
 const durationText=(value:number)=>{const seconds=Math.max(0,Number(value)||0);return durationUnit==='seconds'?Math.floor(seconds)+' s':durationUnit==='minutes'?(seconds/60).toLocaleString('pt-BR',{maximumFractionDigits:2})+' min':durationUnit==='hours'?(seconds/3600).toLocaleString('pt-BR',{maximumFractionDigits:3})+' h':formatRecordingDuration(seconds);};
 return <div className={embedded&&tab==='recordings'?"flex h-full min-h-0 min-w-0 flex-col gap-3 overflow-hidden text-foreground":"min-w-0 space-y-3 text-foreground"}>
  {!embedded&&<PageHeader title="Gravações" subtitle="Gravação automática por empresa, com acesso e retenção controlados." actions={<AdminButton variant="secondary" onClick={onBack}>Voltar</AdminButton>}/>}
  <div className="shrink-0"><AdminSubsectionTabs<Tab> ariaLabel="Configurações de gravações" value={tab} onChange={changeTab} items={[
    ...(manage?[{id:'general' as const,label:'Geral',Icon:Settings2}]:[]),
    ...(view?[{id:'recordings' as const,label:'Gravação',Icon:Mic,count:recordings.data?total:undefined,countUnavailable:recordings.isError,countTone:'progress' as const}]:[]),
  ]}/></div>
  {tab==='general'&&manage&&(loading?<PbxSettingsSpinner/>:<div className="space-y-4">
   {policy?.enabled&&<p role="status" className="text-sm text-muted-foreground">{policy.status==='applied'&&policy.runtime_ready?'Gravação automática ativa':policy.status==='failed'?'Falha na aplicação':'Aguardando aplicação pela central'}</p>}
   {!policy?.runtime_ready&&<p className="text-xs text-muted-foreground">Central ainda não confirmou a disponibilidade para ativação.</p>}
   {policy?.last_error&&<p role="alert" className="text-sm text-destructive">A central informou falha na aplicação.</p>}
   {error&&<div className="flex flex-wrap items-center gap-2"><p role="alert" className="text-sm text-destructive">{error}</p><AdminButton variant="secondary" onClick={()=>setReload(n=>n+1)}>Tentar novamente</AdminButton></div>}
   {notice&&<p role="status" className="text-sm text-muted-foreground">{notice}</p>}
   {usage&&<PbxRecordingUsagePanel usage={usage}/>}
   {usage&&usage.unlimited_count>0&&<PbxRecordingExpire count={usage.unlimited_count} apply={(days,confirm)=>createRecordingsApi(supabase,organizationId).expireUnlimited(days,confirm)} onApplied={()=>setReload(n=>n+1)}/>}
   {!limits.allowed&&<p role="status" className="text-sm text-muted-foreground">A Union não liberou a gravação para esta empresa.</p>}
   {manage && <form id="pbx-recording-policy-form" onSubmit={e => { e.preventDefault(); void save(); }} className="space-y-4">
    <fieldset disabled={busy || !!error || loading || uploading} className="space-y-4">
     <div className="grid gap-4 md:grid-cols-2 md:items-start"><div className="space-y-2"><h2 className="text-sm font-semibold">Política da empresa</h2><FToggle label="Habilitar gravação automática" checked={draft.enabled} disabled={busy || !!error || ((!policy?.runtime_ready || !limits.allowed) && !draft.enabled)} onChange={value=>update('enabled',value)}/></div>
     <fieldset className="flex flex-wrap gap-4"><legend className="mb-2 text-sm font-medium">Tipos de chamada</legend>{scopes.map(([value,label]) => <label key={value} className="flex gap-2 items-center text-sm"><input type="checkbox" checked={draft.scopes.includes(value)} onChange={e => update('scopes', e.target.checked ? [...draft.scopes,value] : draft.scopes.filter(s => s !== value))} />{label}</label>)}</fieldset></div>
     <div className="grid gap-3 md:grid-cols-3"><FInput id="recording-purpose" label="Finalidade" maxLength={1000} value={draft.purpose} onChange={(e: React.ChangeEvent<HTMLInputElement>) => update('purpose', e.target.value)} />
     <div><AdminFieldLabel label="Base legal definida pela empresa" /><AdminSelect ariaLabel="Base legal" value={draft.legal_basis || ''} onValueChange={value => update('legal_basis', value as RecordingPolicyDraft['legal_basis'] || null)} options={[{value:'',label:'Selecione'},{value:'consent',label:'Consentimento'},{value:'contract',label:'Execução de contrato'},{value:'legal_obligation',label:'Obrigação legal'},{value:'legitimate_interest',label:'Legítimo interesse'}]} /></div>
     <FInput id="recording-information" label="Referência de transparência aos participantes" maxLength={2000} value={draft.information_reference} onChange={(e: React.ChangeEvent<HTMLInputElement>) => update('information_reference', e.target.value)} /></div>
     <FToggle label="Reproduzir aviso sonoro (opcional)" checked={draft.notice_enabled} onChange={value=>update('notice_enabled',value)}/>
     {draft.notice_enabled && <div className="space-y-3 border-t border-border pt-3">
      <div className="grid gap-3 md:grid-cols-2 md:items-end">
       <div><AdminFieldLabel label="Aviso sonoro"/><AdminSelect ariaLabel="Aviso sonoro" value={draft.notice_prompt_id||''} onValueChange={value=>update('notice_prompt_id',value||null)} options={[{value:'',label:prompts.length?'Selecione um aviso':'Nenhum aviso cadastrado'},...prompts.map(p=>({value:p.id,label:p.label}))]}/></div>
       <p className="text-xs leading-relaxed text-muted-foreground">A central reproduz o aviso selecionado aos participantes conforme a política aplicada. Os arquivos são compartilhados com a biblioteca privada de URA da empresa.</p>
      </div>
      {canUpload?<div className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
       <FInput id="recording-notice-name" label="Nome do novo aviso" maxLength={80} value={noticeLabel} onChange={(event:React.ChangeEvent<HTMLInputElement>)=>setNoticeLabel(event.target.value)}/>
       <FInput key={fileVersion} id="recording-notice-file" label="Arquivo de áudio" type="file" accept="audio/*,.wav,.mp3,.m4a,.ogg" onChange={(event:React.ChangeEvent<HTMLInputElement>)=>setNoticeFile(event.target.files?.[0]||null)}/>
       <AdminButton variant="secondary" disabled={!noticeFile||noticeLabel.trim().length<2||uploading||busy} loading={uploading} loadingText="Enviando..." onClick={()=>void uploadNotice()}><Upload size={16}/> Enviar aviso</AdminButton>
      </div>:<p className="text-xs text-muted-foreground">O envio de novos avisos requer permissão de gerenciamento do PABX.</p>}
      {uploadError&&<p role="alert" className="text-xs text-destructive">{uploadError}</p>}
      <p className="text-xs text-muted-foreground">Até 20 MB e 60 segundos, com conversão para WAV de telefonia.</p>
     </div>}
     {(limits.retention_max_days === null || limits.storage_max_bytes === null) && <div className="flex flex-wrap gap-x-6 gap-y-2">
      {limits.retention_max_days === null && <FToggle label="Retenção ilimitada" checked={draft.retention_unlimited} onChange={value=>update('retention_unlimited',value)}/>}
      {limits.storage_max_bytes === null && <FToggle label="Armazenamento ilimitado" checked={draft.storage_unlimited} onChange={value=>update('storage_unlimited',value)}/>}
     </div>}
     <div className="grid gap-4 sm:grid-cols-3">
      {!draft.retention_unlimited && <FInput id="recording-retention" label="Retenção (dias)" type="number" min={1} max={limits.retention_max_days ?? 36500} value={draft.retention_days} onChange={(e: React.ChangeEvent<HTMLInputElement>) => update('retention_days', Number(e.target.value))} />}
      {!draft.storage_unlimited && <PbxStorageInput key={policy?.revision ?? 'new'} label="Armazenamento" bytes={draft.quota_bytes} disabled={busy} onChange={value => update('quota_bytes', value)} />}
      <FInput id="recording-duration" label="Duração máxima (segundos)" type="number" min={300} max={limits.max_duration_seconds} value={draft.max_duration_seconds} onChange={(e: React.ChangeEvent<HTMLInputElement>) => update('max_duration_seconds', Number(e.target.value))} />
     </div>
     <p className="text-xs text-muted-foreground">Mudar a retenção vale para as próximas gravações. As já guardadas mantêm a data de expiração que receberam; nada é apagado na hora.</p>
     {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
     {draft.enabled && <label className="flex gap-2 items-start text-sm"><input type="checkbox" checked={acknowledged} onChange={e => setAcknowledged(e.target.checked)} />Confirmo que a empresa definiu base legal, finalidade, transparência, retenção e acesso autorizado às gravações.</label>}
    </fieldset>
    <PbxSettingsFooter><AdminButton variant="secondary" disabled={busy||uploading} onClick={onBack}>Cancelar</AdminButton><AdminButton type="submit" form="pbx-recording-policy-form" disabled={busy || loading || uploading || !!error || (draft.enabled && (!policy?.runtime_ready || !acknowledged))} loading={busy} loadingText="Salvando...">Salvar</AdminButton></PbxSettingsFooter>
   </form>}

  </div>)}
  {tab==='recordings'&&view&&<div className={embedded?"flex min-h-0 flex-1 flex-col gap-3 overflow-hidden":"flex min-h-0 flex-col gap-3"}>
   <div ref={filterPanel} className="relative z-20 shrink-0">
    <div className="flex items-center gap-2">
    <label className="relative block min-w-0 flex-1"><Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"/>
     <input type="search" value={search} maxLength={100} onChange={event=>setSearch(event.target.value)} placeholder="Buscar por número, cliente, ramal ou funcionário" aria-label="Buscar gravações"
      className={INPUT+" h-10 w-full pl-9 pr-3 text-sm"}/>
    </label><div className="relative shrink-0"><AdminButton variant={hasFilters?'tertiary':'secondary'} aria-expanded={filtersOpen} aria-controls="pbx-recording-filters" onClick={()=>setFiltersOpen(open=>!open)}><Filter size={16}/> Filtros</AdminButton>{hasFilters&&<button type="button" aria-label="Limpar filtros" title="Limpar filtros" onClick={clearFilters} className="absolute -right-1.5 -top-1.5 z-10 grid size-5 place-items-center rounded-full border border-destructive/40 bg-card text-red-500 shadow-sm hover:bg-red-500/10"><X size={13} strokeWidth={2.5}/></button>}</div><AdminIconButton variant="tertiary" ariaLabel="Atualizar gravações" title="Atualizar gravações" loading={recordings.isFetching&&!listLoading} disabled={recordings.isFetching} onClick={()=>void recordings.refetch()}><RefreshCw size={16}/></AdminIconButton></div>
    {filtersOpen&&<div id="pbx-recording-filters" role="region" aria-label="Filtros de gravações" className="absolute inset-x-0 top-full z-30 mt-2 max-h-[min(50dvh,380px)] overflow-y-auto rounded-lg border border-border bg-popover p-3 shadow-xl lg:max-h-none lg:overflow-visible">
     <div className="grid min-w-0 grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)_minmax(0,1fr)_minmax(290px,1.5fr)]">
      <div className="min-w-0"><AdminFieldLabel label="Funcionário"/><AdminSelect ariaLabel="Funcionário" value={filters.employee} loading={directory.isFetching} onValueChange={value=>changeFilter('employee',value)} options={[{value:'',label:'Todos'},...employeeOptions.map(value=>({value,label:value}))]}/></div>
      <div className="min-w-0"><AdminFieldLabel label="Ramal"/><AdminSelect ariaLabel="Ramal" value={filters.extension} loading={directory.isFetching} onValueChange={value=>changeFilter('extension',value)} options={[{value:'',label:'Todos'},...extensionOptions.map(value=>({value,label:extensionNames.get(value)?value+' · '+extensionNames.get(value):value}))]}/></div>
      {canSeeCustomers&&<FInput label="Cliente cadastrado" value={customerSearch} maxLength={100} placeholder="Buscar cliente" loading={customerSearch.trim()!==filters.customer||Boolean(filters.customer&&recordings.isFetching)} onChange={(e:React.ChangeEvent<HTMLInputElement>)=>setCustomerSearch(e.target.value)}/>}
      <div className="min-w-0"><AdminFieldLabel label="Período · De / Até"/><div className={INPUT+" flex min-h-[42px] min-w-0 items-center gap-2 !px-2 !py-0"}><input aria-label="De" type="date" value={filters.from} max={filters.to||undefined} onChange={e=>changeFilter('from',e.target.value)} className="min-w-0 w-1/2 bg-transparent text-xs outline-none"/><span aria-hidden="true" className="h-6 shrink-0 border-l border-border"/><input aria-label="Até" type="date" value={filters.to} min={filters.from||undefined} onChange={e=>changeFilter('to',e.target.value)} className="min-w-0 w-1/2 bg-transparent text-xs outline-none"/></div></div>
     </div>
     {directory.data?.partial&&<p className="mt-2 text-xs text-muted-foreground">Opções limitadas aos registros já consultados quando o cadastro não estiver acessível.</p>}
    </div>}
   </div>
   {mediaError&&<p role="alert" className="shrink-0 text-sm text-destructive">{mediaError}</p>}
   {listLoading?<div className="flex min-h-0 flex-1 items-center justify-center"><PbxSettingsSpinner/></div>:recordings.isError?<div className="space-y-2 text-center text-sm text-muted-foreground"><p role="alert">Não foi possível consultar as gravações.</p><AdminButton variant="secondary" onClick={()=>void recordings.refetch()}>Tentar novamente</AdminButton></div>:
   <section aria-label="Gravações da empresa" className={embedded?"flex min-h-0 flex-1 flex-col":"min-h-0"}><AdminCard square className={embedded?"flex min-h-0 flex-1 flex-col":""}>
    <div className={embedded?"min-h-0 flex-1 overflow-auto overscroll-contain":"max-h-[min(65dvh,650px)] overflow-auto"}>
     <table className="w-full min-w-[860px] text-left text-sm">
      <thead className="sticky top-0 z-10 border-b border-border bg-muted text-xs text-muted-foreground"><tr>{['Data da gravação','Duração','Tipo','Ramal / Funcionário','Cliente / Número','Expira em','Ações'].map(label=><th scope="col" key={label} className="whitespace-nowrap px-3 py-3 font-semibold">{label==='Duração'?<div className="flex items-center gap-1"><span>Duração</span><select aria-label="Unidade de duração" className="max-w-20 bg-transparent text-xs" value={durationUnit} onChange={e=>setDurationUnit(e.target.value as typeof durationUnit)}><option value="auto">Auto</option><option value="seconds">s</option><option value="minutes">min</option><option value="hours">h</option></select></div>:label}</th>)}</tr></thead>
      <tbody>{rows.map(row=><tr key={row.id} className={"border-b border-border/60 last:border-b-0 hover:bg-muted/40 "+(playerRow?.id===row.id?"bg-primary/5":"")}>
       <td className="whitespace-nowrap px-3 py-3">{row.started_at?new Date(row.started_at).toLocaleString('pt-BR'):'—'}</td>
       <td className="whitespace-nowrap px-3 py-3 tabular-nums">{durationText(row.duration_seconds||0)}</td>
       <td className="px-3 py-3"><span className="inline-flex items-center gap-1 whitespace-nowrap">{row.scope==='inbound'?<ArrowDownLeft size={15} className="text-emerald-600"/>:row.scope==='outbound'?<ArrowUpRight size={15} className="text-primary"/>:<Phone size={15} className="text-muted-foreground"/>}{direction[row.scope]||'—'}</span></td>
       <td className="px-3 py-3"><p className="font-medium">{row.extension_number??'—'}{row.extension_name?` · ${row.extension_name}`:''}</p>{row.employee_name&&<p className="text-xs text-muted-foreground">{row.employee_name}</p>}</td>
       <td className="px-3 py-3"><p className="font-medium">{row.contact_name||formatPbxNumber(row.contact_number||'')||'Não identificado'}</p>{row.contact_name&&row.contact_number&&<p className="text-xs text-muted-foreground">{formatPbxNumber(row.contact_number)}</p>}</td>
       <td className="px-3 py-3 text-xs text-muted-foreground">{formatExpiry(row.expires_at)}</td>
       <td className="px-3 py-3"><div className="flex items-center gap-1">
        <AdminIconButton variant="tertiary" ariaLabel={playerRow?.id===row.id&&playing?"Pausar gravação":"Reproduzir gravação"} title={playerRow?.id===row.id&&playing?"Pausar":"Reproduzir"} disabled={Boolean(mediaBusy)||row.status!=='ready'} loading={mediaBusy===row.id+':play'} onClick={()=>void access(row,'play')}>{playerRow?.id===row.id&&playing?<Pause size={16}/>:<Play size={16}/>}</AdminIconButton>
        <AdminIconButton variant="tertiary" ariaLabel="Baixar gravação" title="Baixar" disabled={Boolean(mediaBusy)||row.status!=='ready'} loading={mediaBusy===row.id+':download'} onClick={()=>void access(row,'download')}><Download size={16}/></AdminIconButton>
       </div></td>
      </tr>)}</tbody>
     </table>
    </div>
    {!rows.length&&<AdminSectionEmpty>{hasFilters?'Nenhuma gravação encontrada para esta busca.':'Nenhuma gravação disponível nesta empresa.'}</AdminSectionEmpty>}
    <div className="shrink-0"><PaginationBar page={page} pageSize={pageSize} totalItems={total} onPageChange={setPage} onPageSizeChange={size=>{setPageSize(size);setPage(1);}} defaultPageSize={10} pageSizeOptions={[10,20,50]} storageKey="union.pbx.recordings.pageSize" showFilteredTotal={false}/></div>
   </AdminCard></section>}
   <div className="shrink-0 space-y-1.5 border-t border-border bg-card pt-2">
    <div className="min-h-[16px] truncate text-xs font-medium text-muted-foreground">{playerRow?`${playerRow.contact_name||formatPbxNumber(playerRow.contact_number||'')} · ${new Date(playerRow.started_at).toLocaleString('pt-BR')} · ${direction[playerRow.scope]} · expira em ${formatExpiry(playerRow.expires_at)}`:'Reprodução'}</div>
    <AdminRecordingPlayer src={playerUrl} durationSeconds={playerRow?.duration_seconds??0} audioRef={audio} playOnLoad onPlayingChange={setPlaying} onError={()=>setMediaError('Áudio indisponível. Selecione a gravação novamente.')}/>
    <p className="text-xs text-muted-foreground">As gravações ficam disponíveis após o encerramento e envio do áudio pela central.</p>
   </div>
  </div>}
 </div>;
}
