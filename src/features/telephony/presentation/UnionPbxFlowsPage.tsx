import { usePbxSettingsPreparation, PbxSettingsSpinner, PbxSettingsFooter } from "./PbxSettingsPreparation";
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PbxStandardVoicePreview } from './PbxStandardVoicePreview';
import { UnionPbxReceptionAudioPublisher } from './UnionPbxReceptionSettings';
import { Network, Volume2, Plus, Trash2, LoaderCircle, AlertCircle, CheckCircle2 } from 'lucide-react';
import { AdminSubsectionTabs } from '@/shared/ui/admin/AdminSubsectionTabs';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import { PageHeader, AdminButton, AdminSectionEmpty } from '@/shared/ui/admin/AdminLayout';
import { AdminSelect, FInput, FToggle, AdminFieldLabel } from '@/shared/ui/admin/AdminFormControls';
import { AdminWorkspaceSkeleton } from '@/shared/ui/admin/AdminWorkspaceSkeleton';
import { listUniversalTelephony, saveInboundDestination, type UniversalEnvelope } from '../application/universal-telephony';
import { pbxRequest } from '../application/pbx-request';
import { preparePbxPrompt } from '../application/pbx-prompt-audio';
import { createPbxCallFlowsApi, newCallFlow, nativeCallFlow, nativeMenuPhrases, validateCallFlow, type CallFlowDraft, type CallFlowConfig, type FlowTarget, type PbxAudioPrompt, type PbxCallFlow, type PreparedPrompt } from '../application/pbx-call-flows';

type Destination = { id: string; label: string; kind: 'extension' | 'queue'; ready: boolean };
type PendingUpload = { prompt: PbxAudioPrompt; prepared: PreparedPrompt; stage: 'upload' | 'finish' };
const statusLabels = { pending: 'Sincronizando', applied: 'Sincronizado', failed: 'Falha na sincronização' };
type Tab = 'flows' | 'audio';
type Voice = 'feminino' | 'masculino';
const menuPhrases=Object.entries(nativeMenuPhrases);
const days = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
const targetValue = (target: FlowTarget) => target.kind === 'hangup' ? 'hangup' : `${target.kind}:${target.id}`;
const selectedTarget = (value: string): FlowTarget => {
  const [kind, id] = value.split(':');
  return kind === 'extension' || kind === 'queue' ? { kind, id } : { kind: 'hangup' };
};

export type FlowSyncState = 'syncing' | 'error' | null;
export function UnionPbxFlowsPage({ onBack, onSyncStateChange }: { onBack: () => void; onSyncStateChange?: (state: FlowSyncState) => void }) {
  const { activeOrganizationId, hasPermission } = useAuth();
  const canView = hasPermission('pbx.view');
  const canManage = hasPermission('pbx.manage');
  const requestScope = useRef(new AbortController());
  const operationLock = useRef(false);
  const [loadedOrg, setLoadedOrg] = useState('');
  const [loading, setLoading] = useState(true);
  const embedded=usePbxSettingsPreparation(loading);
  const [busy, setBusy] = useState(false);
  const [syncState,setSyncState]=useState<FlowSyncState>(null);
  const [syncError,setSyncError]=useState('');
  const [syncSuccess,setSyncSuccess]=useState(false);
  useLayoutEffect(()=>{onSyncStateChange?.(syncState);},[onSyncStateChange,syncState]);
  useLayoutEffect(()=>()=>onSyncStateChange?.(null),[onSyncStateChange]);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [flows, setFlows] = useState<PbxCallFlow[]>([]);
  const [telephony,setTelephony] = useState<UniversalEnvelope|null>(null);
  const [entryNumber,setEntryNumber]=useState('');
  const [returnTarget,setReturnTarget]=useState('');
  const [prompts, setPrompts] = useState<PbxAudioPrompt[]>([]);
  const [canPublishReception,setCanPublishReception]=useState(false);
  const [receptionGrants,setReceptionGrants]=useState<string[]>([]);
  const [destinations, setDestinations] = useState<Destination[]>([]);
  const [form, setForm] = useState<CallFlowDraft>(()=>nativeCallFlow(newCallFlow()));
  const [editorOpen, setEditorOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('flows');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [holidayDate, setHolidayDate] = useState('');
  const [preview, setPreview] = useState<{id:string; url:string}|null>(null);
  const [holidays, setHolidays] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [label, setLabel] = useState('');
  const [pendingUpload, setPendingUpload] = useState<PendingUpload | null>(null);
  const [fileKey, setFileKey] = useState(0);

  useEffect(() => {
    setForm(nativeCallFlow(newCallFlow())); setEntryNumber('');setReturnTarget('');setEditorOpen(false); setHolidays(''); setTab('flows'); setUploadOpen(false); setPreview(null); setHolidayDate('');
    setFile(null); setLabel(''); setPendingUpload(null); setFileKey(value => value + 1);
    setNotice(''); setError('');setSyncState(null);setSyncError('');setSyncSuccess(false);
  }, [activeOrganizationId]);

  useEffect(() => {
    const scope = new AbortController(); requestScope.current = scope;
    operationLock.current = false; setBusy(false); setLoading(true); setLoadedOrg(''); setError('');
    setFlows([]); setTelephony(null); setPrompts([]); setDestinations([]);setCanPublishReception(false);setReceptionGrants([]);
    if (!activeOrganizationId || !canView) { setLoading(false); return () => scope.abort(); }
    const api = createPbxCallFlowsApi(supabase, activeOrganizationId, scope.signal);
    if(canManage)void listUniversalTelephony(supabase,activeOrganizationId,scope.signal).then(value=>{if(!scope.signal.aborted)setTelephony(value);}).catch(()=>{});
    // One authorization and one catalog query per tenant, never per audio row.
    void Promise.all([supabase.rpc('pbx_can_publish_reception_audio',{p_org:activeOrganizationId}).abortSignal(scope.signal),supabase.from('pbx_reception_audio').select('prompt_id').eq('organization_id',activeOrganizationId).abortSignal(scope.signal)]).then(([a,g])=>{if(!scope.signal.aborted){setCanPublishReception(!a.error&&a.data===true);setReceptionGrants(g.error?[]:(g.data||[]).map(row=>row.prompt_id));}}).catch(()=>{});
    void (async () => {
      try {
        const [flowRows, promptRows, extensions, queues] = await Promise.all([
          api.listFlows(), api.listPrompts(),
          pbxRequest(signal => supabase.from('pbx_extensions').select('id,number,display_name,desired_enabled,provisioning_status').eq('organization_id', activeOrganizationId).order('number').limit(300).abortSignal(signal), 'Consulta dos ramais', { signal: scope.signal }),
          pbxRequest(signal => supabase.from('pbx_queues').select('id,name,test_extension,enabled,provisioning_status').eq('organization_id', activeOrganizationId).order('test_extension').limit(100).abortSignal(signal), 'Consulta das filas', { signal: scope.signal }),
        ]);
        if (scope.signal.aborted) return;
        if (extensions.error || queues.error) throw new Error('Não foi possível consultar os destinos da empresa.');
        setFlows(flowRows || []); setPrompts(promptRows || []);
        setDestinations([
          ...(extensions.data || []).map(item => ({ id: item.id, kind: 'extension' as const, label: `Ramal ${item.number} · ${item.display_name}`, ready: item.desired_enabled && ['applied', 'manual'].includes(item.provisioning_status) })),
          ...(queues.data || []).map(item => ({ id: item.id, kind: 'queue' as const, label: `Fila ${item.test_extension} · ${item.name}`, ready: item.enabled && item.provisioning_status === 'applied' })),
        ]);
        setLoadedOrg(activeOrganizationId);
      } catch (cause) { if (!scope.signal.aborted) setError(cause instanceof Error ? cause.message : 'Não foi possível carregar os atendimentos.'); }
      finally { if (!scope.signal.aborted) setLoading(false); }
    })();
    return () => scope.abort();
  }, [activeOrganizationId, canView, canManage, revision]);

  const writable = canManage && Boolean(activeOrganizationId) && loadedOrg === activeOrganizationId && !loading && !busy;
  const refresh = () => setRevision(value => value + 1);
  const operate = async (work: (api: ReturnType<typeof createPbxCallFlowsApi>, current: () => boolean) => Promise<void>, synchronize=false) => {
    if (!writable || operationLock.current || !activeOrganizationId) return;
    const scope = requestScope.current;
    const current = () => requestScope.current === scope && !scope.signal.aborted;
    operationLock.current = true; setBusy(true); setError(''); setNotice('');setSyncSuccess(false);
    if(synchronize){setSyncState('syncing');setSyncError('');}
    try { await work(createPbxCallFlowsApi(supabase, activeOrganizationId, scope.signal), current); }
    catch (cause) { if (current()) {const message=cause instanceof Error?cause.message:'Operação sem confirmação. Atualize os dados antes de repetir.';if(synchronize){setSyncError(message);setSyncState('error');}else setError(message);} }
    finally { if (current()) { operationLock.current = false; setBusy(false); } }
  };
  const updateConfig = (patch: Partial<CallFlowConfig>) => setForm(value => ({ ...value, config: { ...value.config, ...patch } }));
  const storePrepared = async (api: ReturnType<typeof createPbxCallFlowsApi>, current: () => boolean, prepared: PreparedPrompt, name: string): Promise<PbxAudioPrompt|null> => {
    if (!current()) return null;
    if (name.trim().length < 2 || name.trim().length > 80) throw new Error('Informe um nome de 2 a 80 caracteres.');
    const prompt = await api.reservePrompt(name, prepared);
    if (!current()) return null;
    setPendingUpload({ prompt, prepared, stage:'upload' });
    setPrompts(rows=>[prompt,...rows]);
    await api.uploadPrompt(prompt,prepared.blob);
    if (!current()) return null;
    setPendingUpload({ prompt, prepared, stage:'finish' });
    const finished=await api.finishPrompt(prompt.id);
    if (!current()) return null;
    setPendingUpload(null);
    setPrompts(rows=>rows.map(row=>row.id===prompt.id?finished:row));
    return finished;
  };
  const uploadAudio = async (api: ReturnType<typeof createPbxCallFlowsApi>, current: () => boolean, source: File, name: string) => {
    const prepared=await preparePbxPrompt(source,requestScope.current.signal);
    if (!current()) return;
    if (!await storePrepared(api,current,prepared,name))return;
    setFile(null);setLabel('');setFileKey(value=>value+1);
    setUploadOpen(false);setNotice('Áudio disponível para uso.');refresh();
  };
  const upload = () => void operate(async (api, current) => {
    if (!canPublishReception) throw new Error('Somente a Union World disponibiliza saudações personalizadas.');
    if (!file||pendingUpload) throw new Error('Selecione um áudio ou conclua o envio anterior.');
    await uploadAudio(api,current,file,label);
  });
  const listen = (prompt: PbxAudioPrompt) => void operate(async (_api, current) => {
    if (prompt.organization_id !== activeOrganizationId || prompt.storage_path !== `${activeOrganizationId}/${prompt.id}.wav`) throw new Error('Áudio indisponível.');
    const {data,error} = await supabase.storage.from('pbx-audio-prompts').createSignedUrl(prompt.storage_path, 120);
    if (error || !data?.signedUrl) throw new Error('Não foi possível reproduzir o áudio.');
    if (current()) setPreview({id:prompt.id,url:data.signedUrl});
  });
  const retryUpload = () => void operate(async (api, current) => {
    if (!pendingUpload) return;
    const { prompt, prepared, stage } = pendingUpload;
    if (stage === 'upload') {
      await api.uploadPrompt(prompt, prepared.blob);
      if (!current()) return;
      setPendingUpload({ prompt, prepared, stage: 'finish' });
    }
    await api.finishPrompt(prompt.id);
    if (current()) { setPendingUpload(null); setNotice('Envio concluído.'); refresh(); }
  });
  const waitForFlow = async (api:ReturnType<typeof createPbxCallFlowsApi>,current:()=>boolean,id:string,enabled:boolean) => {
    const deadline=Date.now()+100000;
    while(current()&&Date.now()<deadline){
      const rows=await api.listFlows();
      if(!current())return false;
      setFlows(rows||[]);
      const confirmed=rows.find(row=>row.id===id);
      if(confirmed?.provisioning_status==='failed')throw new Error(confirmed.last_error||'A central não conseguiu aplicar o fluxo.');
      if(confirmed?.enabled===enabled&&confirmed.provisioning_status==='applied')return true;
      await new Promise(resolve=>setTimeout(resolve,3000));
    }
    if(!current())return false;
    throw new Error('A central ainda não confirmou o fluxo. Atualize a situação antes de repetir a operação.');
  };
  const waitForRoute=async(current:()=>boolean,org:string,number:string,kind:'flow'|'queue'|'extension',id:string)=>{
    const signal=requestScope.current.signal;const deadline=Date.now()+100000;
    while(current()&&Date.now()<deadline){
      const snapshot=await listUniversalTelephony(supabase,org,signal);
      if(!current())return false;
      setTelephony(snapshot);
      if(snapshot.status==='failed')throw new Error('A central não confirmou a alteração da entrada. Consulte a rota antes de repetir.');
      const matching=snapshot.document.dids.filter(did=>did.enabled&&String(did.number)===number&&snapshot.document.connections.some(connection=>connection.id===did.connection_id&&connection.enabled&&connection.inbound_enabled));
      if(snapshot.status==='applied'&&snapshot.document.routing_enabled&&matching.length>0&&matching.every(did=>did.destination_kind===kind&&did.destination_id===id))return true;
      await new Promise(resolve=>setTimeout(resolve,3000));
    }
    if(!current())return false;
    throw new Error('A alteração da entrada ainda está sem confirmação. Confira o estado atual antes de repetir.');
  };
  const finishSync=(message:string)=>{setSyncState(null);setSyncSuccess(true);setNotice(message);};
  const save = () => void operate(async (api, current) => {
    const draft = { ...form, config: { ...form.config, holidays: holidays.split(/[\s,;]+/).filter(Boolean) } };
    const availablePromptIds=prompts.filter(item=>item.status==='uploaded'&&receptionGrants.includes(item.id)).map(item=>item.id);
    validateCallFlow(draft, {
      extensionIds: destinations.filter(item => item.kind === 'extension' && (!draft.enabled || item.ready)).map(item => item.id),
      queueIds: destinations.filter(item => item.kind === 'queue' && (!draft.enabled || item.ready)).map(item => item.id),
      promptIds: availablePromptIds,
    });
    if(entryNumber){
      if(!draft.enabled)throw new Error('Ative o fluxo antes de vincular um número.');
      if(draft.config.mode==='direct'&&draft.config.fallback.kind==='hangup')throw new Error('Escolha a fila ou ramal de atendimento antes de vincular o número.');
      if(!telephony?.hot_inbound_ready||telephony.status!=='applied'||!telephony.document.routing_enabled)throw new Error('A central precisa estar sincronizada e compatível para vincular o número.');
    }
    const id=await api.saveFlow(draft);
    if(!current())return;
    setForm(value=>({...value,id}));
    if(!await waitForFlow(api,current,id,draft.enabled))return;
    if(entryNumber&&activeOrganizationId){
      const org=activeOrganizationId;const signal=requestScope.current.signal;
      const latest=await listUniversalTelephony(supabase,org,signal);
      if(!current())return;
      if(latest.revision!==telephony?.revision)throw new Error('A rota de entrada mudou durante a preparação. Atualize antes de vincular.');
      await saveInboundDestination(supabase,org,latest.revision,entryNumber,'flow',id,signal);
      if(!current()||!await waitForRoute(current,org,entryNumber,'flow',id))return;
    }
    if(current()){setEditorOpen(false);setEntryNumber('');finishSync('Fluxo sincronizado com sucesso.');}
  },true);
  const telephonyDocument=telephony?.document;
  const activeNumbers=telephonyDocument?telephonyDocument.dids.filter(did=>did.enabled&&telephonyDocument.connections.some(connection=>connection.id===did.connection_id&&connection.enabled&&connection.inbound_enabled)):[];
  const linkedNumbers=(id:string|null)=>Array.from(new Set(activeNumbers.filter(did=>did.destination_kind==='flow'&&did.destination_id===id).map(did=>String(did.number))));
  const numberOptions=Array.from(new Set(activeNumbers.map(did=>String(did.number))));
  const linked=linkedNumbers(form.id);
  const lockedLink=linked.length>0;
  const destinationLabel=(target:FlowTarget)=>target.kind==='hangup'?'Encerrar chamada':destinations.find(item=>item.kind===target.kind&&item.id===target.id)?.label||'Destino indisponível';
  const beginNewFlow=()=>{const draft=nativeCallFlow(newCallFlow());const used=new Set([...flows.map(flow=>flow.test_extension),...destinations.filter(item=>item.kind==='extension').map(item=>Number(item.label.match(/^Ramal (\d+)/)?.[1]))]);while(used.has(draft.test_extension)&&draft.test_extension<9999)draft.test_extension++;const queues=destinations.filter(item=>item.kind==='queue'&&item.ready);if(queues.length===1)draft.config.fallback={kind:'queue',id:queues[0].id};setForm(draft);setEntryNumber('');setReturnTarget('');setHolidays('');setHolidayDate('');setEditorOpen(true);};
  const targetOptions = [{ value: 'hangup', label: 'Encerrar chamada' }, ...destinations.map(item => ({ value: `${item.kind}:${item.id}`, label: item.label + (item.ready ? '' : ' · indisponível para ativação') }))];
  const greetingOptions=[{value:'',label:'Saudação padrão'},...prompts.filter(item=>item.status==='uploaded'&&receptionGrants.includes(item.id)).map(item=>({value:item.id,label:item.label+' · Personalizado Union'}))];
  useEffect(() => {
    if (!activeOrganizationId || loadedOrg !== activeOrganizationId || !flows.some(flow => flow.provisioning_status === 'pending')) return;
    const scope = requestScope.current;
    const timer = setInterval(() => { void createPbxCallFlowsApi(supabase, activeOrganizationId, scope.signal).listFlows().then(rows => { if (!scope.signal.aborted && !operationLock.current) setFlows(rows || []); }).catch(() => {}); }, 5000);
    return () => clearInterval(timer);
  }, [activeOrganizationId, loadedOrg, flows]);
  useEffect(()=>{if(!activeOrganizationId||!canManage||loadedOrg!==activeOrganizationId)return;const scope=requestScope.current;const timer=setInterval(()=>{if(!operationLock.current&&!scope.signal.aborted)void listUniversalTelephony(supabase,activeOrganizationId,scope.signal).then(value=>{if(!scope.signal.aborted&&!operationLock.current)setTelephony(value);}).catch(()=>{});},10000);return()=>clearInterval(timer);},[activeOrganizationId,canManage,loadedOrg]);
  const detach = () => void operate(async (_api,current)=>{
    if(!activeOrganizationId||!telephony||!linked.includes(entryNumber))throw new Error('Selecione um número vinculado.');
    const target=selectedTarget(returnTarget);if(target.kind==='hangup')throw new Error('Selecione uma fila ou ramal ativo.');
    await saveInboundDestination(supabase,activeOrganizationId,telephony.revision,entryNumber,target.kind,target.id,requestScope.current.signal);
    if(!current()||!await waitForRoute(current,activeOrganizationId,entryNumber,target.kind,target.id))return;
    if(current()){setEntryNumber('');setReturnTarget('');finishSync('Destino alternativo sincronizado com sucesso.');}
  },true);
  const retryFlow=(id:string,enabled:boolean)=>void operate(async(api,current)=>{
    await api.retryFlow(id);
    if(current()&&await waitForFlow(api,current,id,enabled))finishSync('Fluxo sincronizado com sucesso.');
  },true);
  const dismissSyncError=(review:boolean)=>{
    setSyncState(null);setSyncError('');setNotice('');
    if(!review){setEditorOpen(false);setEntryNumber('');setReturnTarget('');}
    refresh();
  };
  const destinationSelect = (title: string, target: FlowTarget, change: (target: FlowTarget) => void) => <div className="min-w-0"><AdminFieldLabel label={title}/><AdminSelect ariaLabel={title} value={targetValue(target)} disabled={!writable} options={targetOptions} onValueChange={value => change(selectedTarget(value))} /></div>;

  if(syncState)return <div data-admin-loading-state="true" role={syncState==='error'?'alert':'status'} aria-live="polite" aria-busy={syncState==='syncing'} className="flex w-full min-h-[190px] flex-col items-center justify-center gap-3 px-3 py-6 text-center">
    {syncState==='syncing'?<>
      <LoaderCircle size={32} className="animate-spin text-amber-500 motion-reduce:animate-none" aria-hidden="true"/>
      <h2 className="text-base font-semibold text-foreground">Sincronizando com a central</h2>
      <p className="max-w-sm text-sm text-muted-foreground">Aguarde enquanto confirmamos a configuração na central telefônica.</p>
    </>:<>
      <AlertCircle size={32} className="text-destructive" aria-hidden="true"/>
      <h2 className="text-base font-semibold text-foreground">Não foi possível sincronizar com a central</h2>
      <p className="max-w-sm text-sm text-muted-foreground">{syncError}</p>
      <p className="max-w-sm text-xs text-muted-foreground">Confira a situação atual antes de enviar novamente.</p>
      <PbxSettingsFooter><AdminButton variant="secondary" disabled={busy} onClick={()=>dismissSyncError(false)}>Fechar</AdminButton><AdminButton disabled={busy} onClick={()=>dismissSyncError(true)}>Revisar e tentar novamente</AdminButton></PbxSettingsFooter>
    </>}
  </div>;
  return <div className="min-w-0 space-y-3 text-foreground">
    {!embedded&&<PageHeader title="Atendimentos e avisos" subtitle="Configure horários, menus e destinos das chamadas." />}
    <AdminSubsectionTabs<Tab> ariaLabel="URA e horários" value={tab} onChange={next=>{if(!busy){setTab(next);setPreview(null);}}} items={[{id:'flows',label:'Fluxos',Icon:Network},{id:'audio',label:'Áudios',Icon:Volume2}]}/>
    {(!embedded||error)&&<div className="flex gap-2">{!embedded&&<AdminButton variant="ghost" onClick={onBack}>Voltar</AdminButton>}{error&&<AdminButton variant="secondary" disabled={busy||loading} onClick={refresh}>Tentar novamente</AdminButton>}</div>}
    {error && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">{error}</div>}
    {notice && <p role="status" className={syncSuccess?"flex items-center gap-2 rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-700 dark:text-emerald-400":"rounded-lg bg-muted p-3 text-sm"}>{syncSuccess&&<CheckCircle2 size={17} aria-hidden="true"/>}{notice}</p>}
    {!canView ? <p>Você não tem permissão para consultar o PABX.</p> : loading || Boolean(loadedOrg && loadedOrg !== activeOrganizationId) ? (embedded?<PbxSettingsSpinner/>:<AdminWorkspaceSkeleton />) : <>
      {tab==='audio'&&<>
      <section className="space-y-3"><h2 className="text-sm font-semibold">Vozes padrão</h2><PbxStandardVoicePreview key={activeOrganizationId||'none'}/></section>
      <section className="space-y-3 border-t border-border pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-semibold">Saudações personalizadas</h2>{canPublishReception&&<AdminButton variant="secondary" disabled={!writable} onClick={()=>setUploadOpen(value=>!value)}><Plus size={16}/> Novo áudio personalizado</AdminButton>}</div>
        {!canPublishReception&&<p className="text-xs text-muted-foreground">Solicite à Union World uma saudação exclusiva para sua empresa.</p>}
        {canPublishReception && (uploadOpen||pendingUpload) && <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2"><FInput id="pbx-prompt-label" label="Nome do aviso" value={label} maxLength={80} disabled={!writable || Boolean(pendingUpload)} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setLabel(event.target.value)} /><FInput key={fileKey} id="pbx-prompt-file" label="Arquivo de áudio" type="file" accept="audio/*,.wav,.mp3,.m4a,.ogg" disabled={!writable || Boolean(pendingUpload)} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setFile(event.target.files?.[0] || null)} /></div>
          <AdminButton disabled={!writable || !file || Boolean(pendingUpload)} loading={busy} loadingText="Processando..." onClick={upload}>Adicionar áudio</AdminButton>
          {pendingUpload && <div role="status" className="space-y-2 rounded-lg border border-amber-500/30 p-3 text-sm"><p>Envio pendente: {pendingUpload.prompt.label}. Tente concluir o envio.</p><AdminButton variant="secondary" disabled={!writable} onClick={retryUpload}>{pendingUpload.stage === 'upload' ? 'Tentar envio novamente' : 'Concluir envio'}</AdminButton></div>}
        </div>}
        {!prompts.some(p=>canPublishReception||receptionGrants.includes(p.id)) && <AdminSectionEmpty>Nenhuma saudação personalizada liberada.</AdminSectionEmpty>}
        <div className="space-y-2">{prompts.filter(p=>canPublishReception||receptionGrants.includes(p.id)).map(prompt => <div key={prompt.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3">
          <div><p className="text-sm font-semibold">{prompt.label}</p><p className="text-xs text-muted-foreground">{Number(prompt.duration_seconds).toFixed(1)} segundos · {prompt.status === 'uploaded' ? 'Pronto para uso' : 'Upload pendente'}</p></div>
          {preview?.id===prompt.id&&<audio controls autoPlay src={preview.url} aria-label={prompt.label}/>}
          {activeOrganizationId&&prompt.status==='uploaded'&&<UnionPbxReceptionAudioPublisher organizationId={activeOrganizationId} promptId={prompt.id} allowed={canPublishReception&&loadedOrg===activeOrganizationId} published={receptionGrants.includes(prompt.id)} onPublished={()=>{setReceptionGrants(old=>[...old,prompt.id]);setNotice('Áudio liberado para recepção desta empresa.');}}/>}
          {canView && <div className="flex flex-wrap gap-2">{prompt.status==='uploaded'&&<AdminButton variant="secondary" size="sm" disabled={!writable} onClick={()=>listen(prompt)}><Volume2 size={16}/> Ouvir</AdminButton>}
            {canPublishReception&&prompt.status === 'pending' && <AdminButton variant="secondary" size="sm" disabled={!writable} onClick={() => void operate(async (api, current) => { await api.finishPrompt(prompt.id); if (current()) { if (pendingUpload?.prompt.id === prompt.id) setPendingUpload(null); setNotice('Envio concluído.'); refresh(); } })}>Concluir envio</AdminButton>}
            {canPublishReception&&<AdminButton variant="danger" size="sm" disabled={!writable || receptionGrants.includes(prompt.id) || flows.some(flow => flow.enabled && [flow.config.prompt_id, flow.config.closed_prompt_id].includes(prompt.id))} onClick={() => void operate(async (api, current) => { await api.deletePrompt(prompt); if (current()) { if (pendingUpload?.prompt.id === prompt.id) setPendingUpload(null); setNotice('Aviso excluído.'); refresh(); } })} ><Trash2 size={16}/> Excluir</AdminButton>}
          </div>}
        </div>)}</div>
      </section></>}
      {tab==='flows'&&editorOpen && <section className="space-y-4">
        <h2 className="font-semibold">{form.id ? 'Editar fluxo' : 'Novo fluxo'}</h2>
        {canManage&&<div className="space-y-3 rounded-lg border border-border p-3">
          <AdminFieldLabel label="Número de entrada"/>
          <AdminSelect ariaLabel="Número de entrada" value={entryNumber} disabled={!writable||!telephony?.hot_inbound_ready||telephony.status!=='applied'} options={[{value:'',label:lockedLink?'Selecione um número vinculado':'Sem vínculo externo'},...(lockedLink?linked:numberOptions).map(number=>({value:number,label:number+' · '+activeNumbers.filter(did=>String(did.number)===number).length+' linha(s) SIP'}))]} onValueChange={value=>{setEntryNumber(value);if(value&&!lockedLink)setForm(old=>({...old,enabled:true}));}}/>
          {!telephony?<p className="text-xs text-muted-foreground">Não foi possível confirmar os vínculos da telefonia.</p>:!telephony.hot_inbound_ready?<p className="text-xs text-muted-foreground">A atualização do agente da VPS é necessária para alterar a entrada sem desativar linhas SIP.</p>:telephony.status!=='applied'?<p className="text-xs text-muted-foreground">Aguardando confirmação da rota da central.</p>:lockedLink?<p className="text-xs text-muted-foreground">Para editar um fluxo em uso, primeiro encaminhe o número para uma fila ou ramal de contingência. Não é necessário desativar os troncos.</p>:<p className="text-xs text-muted-foreground">O número só será encaminhado após a confirmação do fluxo. Todas as linhas vinculadas ao mesmo número serão atualizadas juntas.</p>}
          {lockedLink&&entryNumber&&<div className="space-y-2"><AdminFieldLabel label="Destino temporário"/><AdminSelect ariaLabel="Destino temporário" value={returnTarget} options={[{value:'',label:'Selecione'},...destinations.filter(item=>item.ready).map(item=>({value:item.kind+':'+item.id,label:item.label}))]} disabled={!writable} onValueChange={setReturnTarget}/><AdminButton variant="secondary" disabled={!writable||!returnTarget||!telephony?.hot_inbound_ready||telephony.status!=='applied'} onClick={detach}>Encaminhar número</AdminButton></div>}
        </div>}
        <fieldset className="space-y-4 min-w-0" disabled={lockedLink||telephony?.status==='pending'}>

        <div className="grid gap-3 sm:grid-cols-2"><FInput id="pbx-flow-name" label="Nome do atendimento" required value={form.name} placeholder="Ex.: Atendimento geral" maxLength={80} disabled={!writable} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setForm(value => ({ ...value, name: event.target.value }))} />
        <div><AdminFieldLabel label="Tipo de atendimento"/><AdminSelect ariaLabel="Tipo de atendimento" value={form.config.mode} disabled={!writable} options={[{value:'direct',label:'Sem menu (encaminhamento direto)'},{value:'menu',label:'Menu de opções (URA)'}]} onValueChange={mode => updateConfig({ mode: mode as 'direct' | 'menu', prompt_id: null, closed_prompt_id:null, welcome_id:null, phrases:{}, options: [] })} /></div></div>
        <FToggle label="Ativar fluxo" checked={form.enabled} disabled={!writable} onChange={enabled=>setForm(value=>({...value,enabled}))}/>

        {(form.config.mode==='menu'||form.config.schedule_enabled)&&<section className="space-y-2 border-t border-border pt-3"><div><AdminFieldLabel label="Voz padrão"/><AdminSelect ariaLabel="Voz padrão" value={form.config.voice||'feminino'} disabled={!writable} options={[{value:'feminino',label:'Feminina'},{value:'masculino',label:'Masculina'}]} onValueChange={value=>updateConfig({voice:value as Voice})}/></div><PbxStandardVoicePreview key={activeOrganizationId||'none'}/></section>}
        {form.config.mode === 'menu' && <div className="space-y-3">
          <div><AdminFieldLabel label="Boas-vindas"/><AdminSelect ariaLabel="Boas-vindas" value={form.config.welcome_id||''} disabled={!writable} options={greetingOptions} onValueChange={v=>updateConfig({welcome_id:v||null})}/><p className="text-xs text-muted-foreground">O Asterisk monta a locução usando a voz, a frase e a tecla selecionadas. Saudações personalizadas são liberadas pela Union.</p></div>
          {form.config.options.map((option, index) => <div key={index} className="grid items-end gap-2 sm:grid-cols-[90px_1fr_1fr_auto]">
            <AdminSelect ariaLabel={`Tecla da opção ${index + 1}`} value={option.digit} disabled={!writable} options={Array.from({length:10}, (_,digit)=>({value:String(digit),label:`Tecla ${digit}`}))} onValueChange={digit => {if(form.config.options.some((item,i)=>i!==index&&item.digit===digit))return;const old=form.config.phrases||{};const next={...old};delete next[option.digit];if(old[option.digit])next[digit]=old[option.digit];updateConfig({phrases:next,options:form.config.options.map((item,i)=>i===index?{...item,digit}:item)});}} />
            <div><AdminFieldLabel label="Frase" required/><AdminSelect ariaLabel={`Frase da tecla ${option.digit}`} value={form.config.phrases?.[option.digit]||''} disabled={!writable} options={[{value:'',label:'Selecione'},...menuPhrases.map(([value,label])=>({value,label}))]} onValueChange={value=>updateConfig({phrases:{...form.config.phrases,[option.digit]:value}})}/></div>
            {destinationSelect(`Destino da tecla ${option.digit}`, option.target, target => updateConfig({ options: form.config.options.map((item,i) => i === index ? { ...item, target } : item) }))}
            <AdminButton variant="ghost" disabled={!writable} onClick={() => {const next={...form.config.phrases};delete next[option.digit];updateConfig({phrases:next,options:form.config.options.filter((_,i)=>i!==index)});}}>Remover opção</AdminButton>
          </div>)}
          <AdminButton variant="secondary" disabled={!writable || form.config.options.length >= 10} onClick={() => { const digit = Array.from({length:10},(_,i)=>String(i)).find(value=>!form.config.options.some(option=>option.digit===value)); if (digit) updateConfig({ options:[...form.config.options,{ digit, target:{kind:'hangup'} }] }); }}>Adicionar opção</AdminButton>
          <details className="space-y-3"><summary className="cursor-pointer text-sm font-medium">Opções avançadas do menu</summary><div className="grid gap-3 sm:grid-cols-2"><FInput id="pbx-flow-timeout" label="Espera por tecla (segundos)" type="number" min={5} max={30} value={form.config.timeout_seconds} disabled={!writable} onChange={(event: React.ChangeEvent<HTMLInputElement>) => updateConfig({ timeout_seconds: Number(event.target.value) })} /><FInput id="pbx-flow-repeats" label="Repetições do menu" type="number" min={0} max={3} value={form.config.repeats} disabled={!writable} onChange={(event: React.ChangeEvent<HTMLInputElement>) => updateConfig({ repeats: Number(event.target.value) })} /></div></details>
        </div>}
        {destinationSelect(form.config.mode === 'direct' ? 'Destino do encaminhamento' : 'Destino sem resposta ou tecla inválida', form.config.fallback, fallback => updateConfig({ fallback }))}
        {form.config.mode==='direct'&&form.config.fallback.kind==='queue'&&<p className="text-xs text-muted-foreground">O cliente não precisa digitar nenhuma tecla. Quando a recepção automática estiver configurada na fila, a central reproduz os avisos e a música de espera até o atendimento.</p>}
        <div className="space-y-3 border-t border-border pt-3"><h3 className="text-sm font-semibold">Horários de atendimento</h3>
          <FToggle label="Definir horário de funcionamento" checked={form.config.schedule_enabled} disabled={!writable} onChange={schedule_enabled=>updateConfig({schedule_enabled,windows:schedule_enabled&&!form.config.windows.length?[{days:[1,2,3,4,5],start:'08:00',end:'18:00'}]:form.config.windows})}/>
          {form.config.schedule_enabled&&<>
          {form.config.windows.map((window,index) => <div key={index} className="space-y-3 border-b border-border pb-3">
            <div className="flex flex-wrap gap-3">{days.map((day,i) => <label key={day} className="contents"><button type="button" aria-pressed={window.days.includes(i+1)} disabled={!writable} className={`rounded-md border px-3 py-2 text-xs font-medium ${window.days.includes(i+1)?'border-primary bg-primary text-primary-foreground':'border-border text-muted-foreground'}`} onClick={()=>updateConfig({windows:form.config.windows.map((item,n)=>n===index?{...item,days:window.days.includes(i+1)?item.days.filter(value=>value!==i+1):[...item.days,i+1].sort()}:item)})}>{day}</button></label>)}</div>
            <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"><FInput id={`pbx-window-start-${index}`} label="Início" value={window.start} placeholder="08:00" disabled={!writable} onChange={(event: React.ChangeEvent<HTMLInputElement>) => updateConfig({ windows:form.config.windows.map((item,n)=>n===index?{...item,start:event.target.value}:item) })} /><FInput id={`pbx-window-end-${index}`} label="Fim" value={window.end} placeholder="18:00 ou 24:00" disabled={!writable} onChange={(event: React.ChangeEvent<HTMLInputElement>) => updateConfig({ windows:form.config.windows.map((item,n)=>n===index?{...item,end:event.target.value}:item) })} /><AdminButton variant="ghost" disabled={!writable} onClick={()=>updateConfig({windows:form.config.windows.filter((_,n)=>n!==index)})}>Remover horário</AdminButton></div>
          </div>)}
          <AdminButton variant="secondary" disabled={!writable || form.config.windows.length >= 28} onClick={()=>updateConfig({windows:[...form.config.windows,{days:[1,2,3,4,5],start:'08:00',end:'18:00'}]})}>Adicionar horário</AdminButton>
          <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end"><FInput id="pbx-flow-holidays" label="Feriados e dias sem atendimento" type="date" disabled={!writable} value={holidayDate} onChange={(event:React.ChangeEvent<HTMLInputElement>)=>setHolidayDate(event.target.value)}/><AdminButton variant="secondary" disabled={!writable||!holidayDate||holidays.split(/\s+/).includes(holidayDate)} onClick={()=>{setHolidays(value=>[...value.split(/\s+/).filter(Boolean),holidayDate].sort().join('\n'));setHolidayDate('');}}>Adicionar data</AdminButton></div>
          <div className="flex flex-wrap gap-2">{holidays.split(/\s+/).filter(Boolean).map(day=><button key={day} type="button" disabled={!writable} className="rounded-md border border-border px-2 py-1 text-xs" onClick={()=>setHolidays(value=>value.split(/\s+/).filter(d=>d!==day).join('\n'))}>{day.split('-').reverse().join('/')} ×</button>)}</div>
          <h3 className="text-sm font-semibold">Fora do horário e feriados</h3><p className="text-xs text-muted-foreground">Avisos distintos são reproduzidos automaticamente na voz escolhida. Ambos seguem o destino abaixo.</p>
          {destinationSelect('Destino fora do horário',form.config.closed_target,closed_target=>updateConfig({closed_target}))}</>}
        </div>
        <details className="space-y-3 border-t border-border pt-3"><summary className="cursor-pointer text-sm font-medium">Configurações adicionais</summary><div className="grid gap-3 sm:grid-cols-2"><FInput id="pbx-flow-number" label="Número interno (para testes)" type="number" min={100} max={9999} value={form.test_extension} disabled={!writable} onChange={(event:React.ChangeEvent<HTMLInputElement>)=>setForm(value=>({...value,test_extension:Number(event.target.value)}))}/>{form.config.schedule_enabled&&<FInput id="pbx-flow-zone" label="Fuso horário" value={form.config.timezone} maxLength={64} disabled={!writable} onChange={(event:React.ChangeEvent<HTMLInputElement>)=>updateConfig({timezone:event.target.value})}/>}</div></details>
        </fieldset>
        <PbxSettingsFooter><AdminButton variant="secondary" disabled={busy} onClick={()=>{setEditorOpen(false);setEntryNumber('');}}>Cancelar</AdminButton><AdminButton disabled={!writable||lockedLink||telephony?.status==='pending'} onClick={save}>{entryNumber&&!lockedLink?'Salvar e vincular número':'Salvar fluxo'}</AdminButton></PbxSettingsFooter>
      </section>}
      {tab==='flows'&&!editorOpen&&<section className="space-y-3"><div className="flex items-center justify-between gap-2"><h2 className="text-sm font-semibold">Fluxos de atendimento</h2></div>
        <PbxSettingsFooter><AdminButton disabled={!writable} onClick={beginNewFlow}><Plus size={16}/> Novo fluxo</AdminButton></PbxSettingsFooter>
        {!flows.length && <AdminSectionEmpty>Nenhum fluxo cadastrado.</AdminSectionEmpty>}
        {flows.map(flow=><article key={flow.id} className="space-y-3 rounded-xl border border-border bg-card p-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-semibold">{flow.name}</h3><p className="text-sm text-muted-foreground">{flow.enabled?'Ativado':'Desativado'}</p></div><span role="status" className={`rounded-full px-3 py-1 text-xs ${flow.provisioning_status==='failed'?'bg-destructive/10 text-destructive':'bg-muted text-muted-foreground'}`}>{statusLabels[flow.provisioning_status]}</span></div>
          <div className="grid gap-2 text-xs sm:grid-cols-2"><div><p className="text-muted-foreground">Dentro do horário</p><p>{flow.config.mode==='direct'?destinationLabel(flow.config.fallback):'Menu de opções'}</p></div><div><p className="text-muted-foreground">Fora do horário</p><p>{flow.config.schedule_enabled?destinationLabel(flow.config.closed_target):'Sem restrição de horário'}</p></div>
          {canManage&&<div className="sm:col-span-2"><p className="text-muted-foreground">Números de entrada</p><p>{!telephony?'Vínculos não confirmados':linkedNumbers(flow.id).length?linkedNumbers(flow.id).join(', '):'Nenhum número vinculado'}</p>{telephony&&linkedNumbers(flow.id).length>0&&<p className="text-muted-foreground">{telephony.document.routing_enabled&&telephony.status==='applied'?'Roteamento confirmado pela central':'Roteamento ainda não confirmado'}</p>}</div>}</div>
          {flow.provisioning_status==='failed'&&<p role="alert" className="text-sm text-destructive">{flow.last_error||'Não foi possível preparar o fluxo. Tente novamente.'}</p>}
          {canManage && <div className="flex flex-wrap gap-2"><AdminButton variant="secondary" disabled={!writable} onClick={()=>{setForm(nativeCallFlow(flow));setEntryNumber('');setReturnTarget('');if(flow.config.version===1)setNotice('Ao salvar, este fluxo antigo será convertido para a URA nativa. Confira as frases e destinos.');setHolidays(flow.config.holidays.join('\n'));setHolidayDate('');setEditorOpen(true);}}>Editar fluxo</AdminButton>{flow.provisioning_status==='failed'&&<AdminButton variant="secondary" disabled={!writable} onClick={()=>retryFlow(flow.id,flow.enabled)}>Tentar novamente</AdminButton>}</div>}
        </article>)}
      </section>}
    </>}
  </div>;
}
