import { usePbxSettingsPreparation, PbxSettingsSpinner, PbxSettingsFooter } from "./PbxSettingsPreparation";
import { useEffect, useRef, useState } from 'react';
import { UnionPbxReceptionAudioPublisher } from './UnionPbxReceptionSettings';
import { Network, Volume2, Plus, Trash2, Upload } from 'lucide-react';
import { AdminSubsectionTabs } from '@/shared/ui/admin/AdminSubsectionTabs';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import { PageHeader, AdminButton, AdminSectionEmpty } from '@/shared/ui/admin/AdminLayout';
import { AdminSelect, FInput, FToggle, AdminFieldLabel } from '@/shared/ui/admin/AdminFormControls';
import { AdminWorkspaceSkeleton } from '@/shared/ui/admin/AdminWorkspaceSkeleton';
import { pbxRequest } from '../application/pbx-request';
import { preparePbxPrompt, encodePbxWav } from '../application/pbx-prompt-audio';
import { createPbxCallFlowsApi, newCallFlow, validateCallFlow, type CallFlowDraft, type CallFlowConfig, type FlowTarget, type PbxAudioPrompt, type PbxCallFlow, type PreparedPrompt } from '../application/pbx-call-flows';

type Destination = { id: string; label: string; kind: 'extension' | 'queue'; ready: boolean };
type PendingUpload = { prompt: PbxAudioPrompt; prepared: PreparedPrompt; stage: 'upload' | 'finish' };
const statusLabels = { pending: 'Preparando', applied: 'Pronto', failed: 'Não foi possível ativar' };
type Tab = 'flows' | 'audio';
type StandardPrompt = { id: string; label: string; voice: 'Feminina' | 'Masculina'; file: string };
// Only licensed, supplied recordings belong here. Imported copies use the existing private company library.
const standardPrompts: readonly StandardPrompt[] = [];
type Voice = 'feminino' | 'masculino';
const standardLabels: Record<string,string> = {
  boas_vindas:'Boas-vindas', aguarde_atendimento:'Aguarde atendimento', atendentes_ocupados:'Atendentes ocupados',
  aviso_gravacao:'Aviso de gravação', encerramento:'Encerramento', feriado:'Feriado', fora_horario:'Fora do horário',
  opcao_invalida:'Opção inválida', sem_opcao:'Nenhuma opção selecionada', retorno_fila:'Retorno à fila',
  transferencia:'Transferência', transferencia_atendente:'Transferência para atendente',
  transferencia_indisponivel:'Transferência indisponível', transferencia_sem_resposta:'Transferência sem resposta',
  menu_inicio:'Introdução do menu', menu_assistencia:'Assistência técnica', menu_atendente:'Atendente',
  menu_comercial:'Comercial', menu_financeiro:'Financeiro', menu_garantia:'Garantia', menu_orcamento:'Orçamentos',
  menu_ordem_servico:'Ordem de serviço', menu_recepcao:'Recepção', menu_repetir:'Repetir menu',
  menu_suporte:'Suporte técnico', menu_vendas:'Vendas',
  ...Object.fromEntries(Array.from({length:10},(_,i)=>['digite_'+i,'Digite '+i])),
  digite_asterisco:'Digite asterisco', digite_sustenido:'Digite sustenido',
};
const catalogLabel = (key:string, voice:Voice) => `${standardLabels[key]} · Voz ${voice==='feminino'?'feminina':'masculina'}`;
const menuPhrases = Object.keys(standardLabels).filter(key=>key.startsWith('menu_')&&!['menu_inicio','menu_repetir'].includes(key));
type BatchFile = { file:File; key:string; voice:Voice };
function parseCatalogFile(file:File): BatchFile | null {
  const match=/^([a-z0-9_]+)_(feminino|masculino)\.wav$/i.exec(file.name);
  if(!match||!Object.prototype.hasOwnProperty.call(standardLabels,match[1]))return null;
  return {file,key:match[1],voice:match[2].toLowerCase() as Voice};
}
// Company assets produced by preparePbxPrompt have a canonical 44-byte PCM header.
function pcmSamples(bytes:ArrayBuffer): Float32Array {
  const view=new DataView(bytes);
  const tag=(offset:number)=>String.fromCharCode(...new Uint8Array(bytes,offset,4));
  if(bytes.byteLength<46||bytes.byteLength%2!==0||tag(0)!=='RIFF'||tag(8)!=='WAVE'||tag(12)!=='fmt '||
    view.getUint32(16,true)!==16||view.getUint16(20,true)!==1||view.getUint16(22,true)!==1||
    view.getUint32(24,true)!==8000||view.getUint16(34,true)!==16||tag(36)!=='data'||
    view.getUint32(40,true)!==bytes.byteLength-44)throw new Error('Um dos avisos não está no formato de telefonia. Importe-o novamente.');
  const samples=new Float32Array((bytes.byteLength-44)/2);
  for(let i=0;i<samples.length;i++)samples[i]=view.getInt16(44+2*i,true)/32768;
  return samples;
}
const days = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
const targetValue = (target: FlowTarget) => target.kind === 'hangup' ? 'hangup' : `${target.kind}:${target.id}`;
const selectedTarget = (value: string): FlowTarget => {
  const [kind, id] = value.split(':');
  return kind === 'extension' || kind === 'queue' ? { kind, id } : { kind: 'hangup' };
};

export function UnionPbxFlowsPage({ onBack }: { onBack: () => void }) {
  const { activeOrganizationId, hasPermission } = useAuth();
  const canView = hasPermission('pbx.view');
  const canManage = hasPermission('pbx.manage');
  const requestScope = useRef(new AbortController());
  const operationLock = useRef(false);
  const [loadedOrg, setLoadedOrg] = useState('');
  const [loading, setLoading] = useState(true);
  const embedded=usePbxSettingsPreparation(loading);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [flows, setFlows] = useState<PbxCallFlow[]>([]);
  const [prompts, setPrompts] = useState<PbxAudioPrompt[]>([]);
  const [canPublishReception,setCanPublishReception]=useState(false);
  const [receptionGrants,setReceptionGrants]=useState<string[]>([]);
  const [destinations, setDestinations] = useState<Destination[]>([]);
  const [form, setForm] = useState<CallFlowDraft>(newCallFlow);
  const [editorOpen, setEditorOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('flows');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [batchOpen,setBatchOpen]=useState(false);
  const [batchFiles,setBatchFiles]=useState<BatchFile[]>([]);
  const [batchProgress,setBatchProgress]=useState('');
  const [batchInvalid,setBatchInvalid]=useState(false);
  const [batchKey,setBatchKey]=useState(0);
  const [menuMode,setMenuMode]=useState<'custom'|'automatic'>('custom');
  const [menuVoice,setMenuVoice]=useState<Voice>('feminino');
  const [menuChoices,setMenuChoices]=useState<Record<string,string>>({});
  const [voice, setVoice] = useState('all');
  const [holidayDate, setHolidayDate] = useState('');
  const [preview, setPreview] = useState<{id:string; url:string}|null>(null);
  const [holidays, setHolidays] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [label, setLabel] = useState('');
  const [pendingUpload, setPendingUpload] = useState<PendingUpload | null>(null);
  const [fileKey, setFileKey] = useState(0);

  useEffect(() => {
    setForm(newCallFlow()); setEditorOpen(false); setHolidays(''); setTab('flows'); setUploadOpen(false); setPreview(null); setHolidayDate(''); setVoice('all'); setBatchOpen(false); setBatchFiles([]); setBatchInvalid(false); setBatchProgress(''); setBatchKey(n=>n+1); setMenuMode('custom'); setMenuVoice('feminino'); setMenuChoices({});
    setFile(null); setLabel(''); setPendingUpload(null); setFileKey(value => value + 1);
    setNotice(''); setError('');
  }, [activeOrganizationId]);

  useEffect(() => {
    const scope = new AbortController(); requestScope.current = scope;
    operationLock.current = false; setBusy(false); setLoading(true); setLoadedOrg(''); setError('');
    setFlows([]); setPrompts([]); setDestinations([]);setCanPublishReception(false);setReceptionGrants([]);
    if (!activeOrganizationId || !canView) { setLoading(false); return () => scope.abort(); }
    const api = createPbxCallFlowsApi(supabase, activeOrganizationId, scope.signal);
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
  }, [activeOrganizationId, canView, revision]);

  const writable = canManage && Boolean(activeOrganizationId) && loadedOrg === activeOrganizationId && !loading && !busy;
  const refresh = () => setRevision(value => value + 1);
  const operate = async (work: (api: ReturnType<typeof createPbxCallFlowsApi>, current: () => boolean) => Promise<void>) => {
    if (!writable || operationLock.current || !activeOrganizationId) return;
    const scope = requestScope.current;
    const current = () => requestScope.current === scope && !scope.signal.aborted;
    operationLock.current = true; setBusy(true); setError(''); setNotice('');
    try { await work(createPbxCallFlowsApi(supabase, activeOrganizationId, scope.signal), current); }
    catch (cause) { if (current()) setError(cause instanceof Error ? cause.message : 'Operação sem confirmação. Atualize os dados antes de repetir.'); }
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
    if (!file||pendingUpload) throw new Error('Selecione um áudio ou conclua o envio anterior.');
    await uploadAudio(api,current,file,label);
  });
  const importBatch=()=>void operate(async(api,current)=>{
    if(pendingUpload||batchInvalid||!batchFiles.length)throw new Error('Selecione arquivos válidos ou conclua o envio pendente.');
    const existing=new Map(prompts.map(p=>[p.label,p]));
    let added=0,skipped=0;
    try {
      for(const [index,item] of batchFiles.entries()){
        if(!current())return;
        const name=catalogLabel(item.key,item.voice);
        setBatchProgress(`Importando ${index+1} de ${batchFiles.length} · ${name}`);
        const old=existing.get(name);
        if(old?.status==='uploaded'){skipped++;continue;}
        if(old?.status==='pending')throw new Error('Conclua ou exclua o envio pendente de '+name+' antes de continuar.');
        const prepared=await preparePbxPrompt(item.file,requestScope.current.signal);
        if(!current())return;
        const saved=await storePrepared(api,current,prepared,name);
        if(!saved)return;
        existing.set(name,saved);added++;
      }
      if(current()){
        setBatchFiles([]);setBatchKey(n=>n+1);setBatchOpen(false);setNotice(`${added} áudio(s) adicionado(s); ${skipped} já existente(s).`);refresh();
      }
    } finally { if(current())setBatchProgress(''); }
  });
  const buildMenu=async(api:ReturnType<typeof createPbxCallFlowsApi>,current:()=>boolean):Promise<PbxAudioPrompt|null>=>{
    if(pendingUpload)throw new Error('Conclua o envio de áudio pendente antes de gerar o menu.');
    if(!form.config.options.length||form.config.options.some(option=>!menuPhrases.includes(menuChoices[option.digit])))throw new Error('Escolha a frase de cada tecla do menu.');
    const keys=['menu_inicio',...form.config.options.flatMap(option=>[menuChoices[option.digit],'digite_'+option.digit])];
    const fragments:Float32Array[]=[];
    const signal=requestScope.current.signal;
    for(const key of keys){
      if(!current())return null;
      const p=prompts.find(prompt=>prompt.status==='uploaded'&&prompt.label===catalogLabel(key,menuVoice));
      if(!p||p.organization_id!==activeOrganizationId||p.storage_path!==`${activeOrganizationId}/${p.id}.wav`)throw new Error('Importe o áudio '+catalogLabel(key,menuVoice)+' na aba Áudios.');
      const {data,error}=await supabase.storage.from('pbx-audio-prompts').createSignedUrl(p.storage_path,120);
      if(error||!data?.signedUrl)throw new Error('Não foi possível obter um dos avisos do menu.');
      if(!current())return null;
      const response=await fetch(data.signedUrl,{signal,credentials:'omit'});
      if(!response.ok)throw new Error('Não foi possível carregar um dos avisos do menu.');
      const samples=pcmSamples(await response.arrayBuffer());
      fragments.push(samples);
    }
    if(!current())return null;
    // Pauses are brief and longer between full options than between phrase and digit.
    const gaps=fragments.map((_,i)=>i===fragments.length-1?0:i%2===0?1600:400);
    const length=fragments.reduce((sum,fragment,i)=>sum+fragment.length+gaps[i],0);
    if(length>480000)throw new Error('O menu ultrapassa 60 segundos. Reduza as opções.');
    const joined=new Float32Array(length);let offset=0;
    fragments.forEach((fragment,i)=>{joined.set(fragment,offset);offset+=fragment.length+gaps[i];});
    const bytes=encodePbxWav(joined);
    const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
    if(!current())return null;
    const old=prompts.find(prompt=>prompt.status==='uploaded'&&prompt.sha256===sha256);
    if(old)return old;
    return storePrepared(api,current,{blob:new Blob([bytes],{type:'audio/wav'}),sha256,durationSeconds:length/8000},`Menu automático · ${menuVoice} · ${form.name.trim()}`.slice(0,80));
  };
  const importStandard = (item: StandardPrompt) => void operate(async (api, current) => {
    if (pendingUpload) throw new Error('Conclua o envio anterior primeiro.');
    const name = `${item.label} · Voz ${item.voice.toLowerCase()}`;
    if (prompts.some(prompt => prompt.label === name && prompt.status === 'uploaded')) return;
    const response = await fetch(item.file, { signal: requestScope.current.signal, credentials: 'same-origin' });
    if (!response.ok) throw new Error('Áudio padrão indisponível.');
    const blob = await response.blob();
    if (current()) await uploadAudio(api, current, new File([blob], item.file.split('/').pop() || 'aviso.wav', {type:blob.type}), name);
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
  const save = () => void operate(async (api, current) => {
    const draft = { ...form, config: { ...form.config, holidays: holidays.split(/[\s,;]+/).filter(Boolean) } };
    const availablePromptIds=prompts.filter(item=>item.status==='uploaded').map(item=>item.id);
    if(draft.config.mode==='menu'&&menuMode==='automatic'){
      // Validate the complete routing draft before creating any audio. A temporary local ID is only used for validation.
      const placeholder='local-preview';
      validateCallFlow({...draft,config:{...draft.config,prompt_id:placeholder}},{extensionIds:destinations.filter(item=>item.kind==='extension'&&(!draft.enabled||item.ready)).map(item=>item.id),queueIds:destinations.filter(item=>item.kind==='queue'&&(!draft.enabled||item.ready)).map(item=>item.id),promptIds:[...availablePromptIds,placeholder]});
      const generated=await buildMenu(api,current);
      if(!generated||!current())return;
      draft.config.prompt_id=generated.id;availablePromptIds.push(generated.id);
    }
    validateCallFlow(draft, {
      extensionIds: destinations.filter(item => item.kind === 'extension' && (!draft.enabled || item.ready)).map(item => item.id),
      queueIds: destinations.filter(item => item.kind === 'queue' && (!draft.enabled || item.ready)).map(item => item.id),
      promptIds: availablePromptIds,
    });
    await api.saveFlow(draft);
    if (current()) { setEditorOpen(false); setNotice('Fluxo salvo. Quando estiver pronto, faça uma ligação de teste.'); refresh(); }
  });
  const targetOptions = [{ value: 'hangup', label: 'Encerrar chamada' }, ...destinations.map(item => ({ value: `${item.kind}:${item.id}`, label: item.label + (item.ready ? '' : ' · indisponível para ativação') }))];
  const promptOptions = [{ value: '', label: 'Sem aviso' }, ...prompts.filter(item => item.status === 'uploaded').map(item => ({ value: item.id, label: item.label }))];
  useEffect(() => {
    if (!activeOrganizationId || loadedOrg !== activeOrganizationId || !flows.some(flow => flow.provisioning_status === 'pending')) return;
    const scope = requestScope.current;
    const timer = setInterval(() => { void createPbxCallFlowsApi(supabase, activeOrganizationId, scope.signal).listFlows().then(rows => { if (!scope.signal.aborted && !operationLock.current) setFlows(rows || []); }).catch(() => {}); }, 5000);
    return () => clearInterval(timer);
  }, [activeOrganizationId, loadedOrg, flows]);
  const destinationSelect = (title: string, target: FlowTarget, change: (target: FlowTarget) => void) => <div className="min-w-0"><AdminFieldLabel label={title}/><AdminSelect ariaLabel={title} value={targetValue(target)} disabled={!writable} options={targetOptions} onValueChange={value => change(selectedTarget(value))} /></div>;

  return <div className="min-w-0 space-y-3 text-foreground">
    {!embedded&&<PageHeader title="Atendimentos e avisos" subtitle="Menus, horários e destinos para testes internos da sua empresa." />}
    <AdminSubsectionTabs<Tab> ariaLabel="URA e horários" value={tab} onChange={next=>{if(!busy){setTab(next);setPreview(null);}}} items={[{id:'flows',label:'Fluxos',Icon:Network},{id:'audio',label:'Áudios',Icon:Volume2}]}/>
    {(!embedded||error)&&<div className="flex gap-2">{!embedded&&<AdminButton variant="ghost" onClick={onBack}>Voltar</AdminButton>}{error&&<AdminButton variant="secondary" disabled={busy||loading} onClick={refresh}>Tentar novamente</AdminButton>}</div>}
    {error && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">{error}</div>}
    {notice && <p role="status" className="rounded-lg bg-muted p-3 text-sm">{notice}</p>}
    {!canView ? <p>Você não tem permissão para consultar o PABX.</p> : loading || Boolean(loadedOrg && loadedOrg !== activeOrganizationId) ? (embedded?<PbxSettingsSpinner/>:<AdminWorkspaceSkeleton />) : <>
      {tab==='audio'&&<>
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-semibold">Áudios padrão</h2><AdminSelect ariaLabel="Filtrar por voz" value={voice} onValueChange={setVoice} options={[{value:'all',label:'Todas as vozes'},{value:'Feminina',label:'Voz feminina'},{value:'Masculina',label:'Voz masculina'}]}/></div>
        {!standardPrompts.filter(item=>voice==='all'||item.voice===voice).length&&<AdminSectionEmpty>Biblioteca compartilhada ainda indisponível. Para testar, importe o pacote na empresa.</AdminSectionEmpty>}
        {standardPrompts.filter(item=>voice==='all'||item.voice===voice).map(item=><div key={item.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3"><div><p className="text-sm font-semibold">{item.label}</p><p className="text-xs text-muted-foreground">Voz {item.voice.toLowerCase()}</p></div><audio controls preload="none" src={item.file} aria-label={item.label}/><AdminButton variant="secondary" disabled={!writable||Boolean(pendingUpload)||prompts.some(p=>p.status==='uploaded'&&p.label===`${item.label} · Voz ${item.voice.toLowerCase()}`)} onClick={()=>importStandard(item)}>{prompts.some(p=>p.status==='uploaded'&&p.label===`${item.label} · Voz ${item.voice.toLowerCase()}`)?'Adicionado':'Usar áudio'}</AdminButton></div>)}
      </section>
      <section className="space-y-3 border-t border-border pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-semibold">Áudios da empresa</h2>{canManage&&<AdminButton variant="secondary" disabled={!writable} onClick={()=>setUploadOpen(value=>!value)}><Plus size={16}/> Novo áudio</AdminButton>}{canManage&&<AdminButton variant="secondary" disabled={!writable||Boolean(pendingUpload)} onClick={()=>setBatchOpen(value=>!value)}><Upload size={16}/> Importar pacote</AdminButton>}</div>
        {canManage&&batchOpen&&<div className="space-y-2 border-b border-border pb-3"><p className="text-sm text-muted-foreground">Extraia o ZIP preparado e selecione os arquivos WAV da pasta catalogo. Os áudios serão adicionados apenas à empresa selecionada.</p><FInput key={batchKey} id="pbx-catalog-files" label="Arquivos do pacote" type="file" multiple accept=".wav,audio/wav" disabled={!writable||Boolean(pendingUpload)} onChange={(event:React.ChangeEvent<HTMLInputElement>)=>{const selected=Array.from(event.target.files||[]);const parsed=selected.map(parseCatalogFile);const valid=parsed.filter((item):item is BatchFile=>item!==null);const unique=new Set(valid.map(item=>item.key+':'+item.voice));setBatchInvalid(valid.length!==selected.length||unique.size!==valid.length||valid.length>76);setBatchFiles(valid);}}/>{batchInvalid&&<p role="alert" className="text-sm text-destructive">Selecione somente os arquivos principais do catálogo, sem duplicatas.</p>}<AdminButton disabled={!writable||Boolean(pendingUpload)||batchInvalid||!batchFiles.length} onClick={importBatch}>Importar {batchFiles.length||''} áudios</AdminButton>{batchProgress&&<p role="status" className="text-sm">{batchProgress}</p>}</div>}
        {canManage && (uploadOpen||pendingUpload) && <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2"><FInput id="pbx-prompt-label" label="Nome do aviso" value={label} maxLength={80} disabled={!writable || Boolean(pendingUpload)} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setLabel(event.target.value)} /><FInput key={fileKey} id="pbx-prompt-file" label="Arquivo de áudio" type="file" accept="audio/*,.wav,.mp3,.m4a,.ogg" disabled={!writable || Boolean(pendingUpload)} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setFile(event.target.files?.[0] || null)} /></div>
          <AdminButton disabled={!writable || !file || Boolean(pendingUpload)} loading={busy} loadingText="Processando..." onClick={upload}>Adicionar áudio</AdminButton>
          {pendingUpload && <div role="status" className="space-y-2 rounded-lg border border-amber-500/30 p-3 text-sm"><p>Envio pendente: {pendingUpload.prompt.label}. Tente concluir o envio.</p><AdminButton variant="secondary" disabled={!writable} onClick={retryUpload}>{pendingUpload.stage === 'upload' ? 'Tentar envio novamente' : 'Concluir envio'}</AdminButton></div>}
        </div>}
        {!prompts.length && <AdminSectionEmpty>Nenhum áudio cadastrado.</AdminSectionEmpty>}
        <div className="space-y-2">{prompts.map(prompt => <div key={prompt.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3">
          <div><p className="text-sm font-semibold">{prompt.label}</p><p className="text-xs text-muted-foreground">{Number(prompt.duration_seconds).toFixed(1)} segundos · {prompt.status === 'uploaded' ? 'Pronto para uso' : 'Upload pendente'}</p></div>
          {preview?.id===prompt.id&&<audio controls autoPlay src={preview.url} aria-label={prompt.label}/>}
          {activeOrganizationId&&prompt.status==='uploaded'&&<UnionPbxReceptionAudioPublisher organizationId={activeOrganizationId} promptId={prompt.id} allowed={canPublishReception&&loadedOrg===activeOrganizationId} published={receptionGrants.includes(prompt.id)} onPublished={()=>{setReceptionGrants(old=>[...old,prompt.id]);setNotice('Áudio liberado para recepção desta empresa.');}}/>}
          {canManage && <div className="flex flex-wrap gap-2">{prompt.status==='uploaded'&&<AdminButton variant="secondary" size="sm" disabled={!writable} onClick={()=>listen(prompt)}><Volume2 size={16}/> Ouvir</AdminButton>}
            {prompt.status === 'pending' && <AdminButton variant="secondary" size="sm" disabled={!writable} onClick={() => void operate(async (api, current) => { await api.finishPrompt(prompt.id); if (current()) { if (pendingUpload?.prompt.id === prompt.id) setPendingUpload(null); setNotice('Envio concluído.'); refresh(); } })}>Concluir envio</AdminButton>}
            <AdminButton variant="danger" size="sm" disabled={!writable || receptionGrants.includes(prompt.id) || flows.some(flow => flow.enabled && [flow.config.prompt_id, flow.config.closed_prompt_id].includes(prompt.id))} onClick={() => void operate(async (api, current) => { await api.deletePrompt(prompt); if (current()) { if (pendingUpload?.prompt.id === prompt.id) setPendingUpload(null); setNotice('Aviso excluído.'); refresh(); } })}><Trash2 size={16}/> Excluir</AdminButton>
          </div>}
        </div>)}</div>
      </section></>}
      {tab==='flows'&&editorOpen && <section className="space-y-4">
        <h2 className="font-semibold">{form.id ? 'Editar fluxo' : 'Novo fluxo'}</h2>
        <div className="grid gap-3 sm:grid-cols-2"><FInput id="pbx-flow-name" label="Nome do atendimento" required value={form.name} placeholder="Ex.: Atendimento geral" maxLength={80} disabled={!writable} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setForm(value => ({ ...value, name: event.target.value }))} />
        <div><AdminFieldLabel label="Tipo de atendimento"/><AdminSelect ariaLabel="Tipo de atendimento" value={form.config.mode} disabled={!writable} options={[{value:'direct',label:'Sem menu (encaminhamento direto)'},{value:'menu',label:'Menu de opções (URA)'}]} onValueChange={mode => updateConfig({ mode: mode as 'direct' | 'menu', prompt_id: null, options: [] })} /></div></div>
        <p className="text-xs text-muted-foreground">Não altera a entrada da operadora.</p>
        <FToggle label="Liberar teste interno" checked={form.enabled} disabled={!writable} onChange={enabled=>setForm(value=>({...value,enabled}))}/>
        {form.config.mode === 'menu' && <div className="space-y-3">
          <div><AdminFieldLabel label="Locução do menu"/><AdminSelect ariaLabel="Locução do menu" value={menuMode} disabled={!writable} options={[{value:'custom',label:'Selecionar áudio completo'},{value:'automatic',label:'Montar com os áudios padrão'}]} onValueChange={value=>setMenuMode(value as 'custom'|'automatic')}/></div>
          {menuMode==='custom'?<div><AdminFieldLabel label="Áudio do menu" required/><AdminSelect ariaLabel="Aviso do menu" value={form.config.prompt_id || ''} disabled={!writable} options={promptOptions} onValueChange={value => updateConfig({ prompt_id: value || null })} /></div>:<div><AdminFieldLabel label="Voz do menu"/><AdminSelect ariaLabel="Voz do menu" value={menuVoice} disabled={!writable} options={[{value:'feminino',label:'Feminina'},{value:'masculino',label:'Masculina'}]} onValueChange={value=>setMenuVoice(value as Voice)}/><p className="mt-1 text-xs text-muted-foreground">Escolha a frase e o destino de cada tecla. O menu será montado ao salvar.</p></div>}
          {form.config.options.map((option, index) => <div key={index} className={`grid items-end gap-2 ${menuMode==='automatic'?'sm:grid-cols-[90px_1fr_1fr_auto]':'sm:grid-cols-[100px_1fr_auto]'}`}>
            <AdminSelect ariaLabel={`Tecla da opção ${index + 1}`} value={option.digit} disabled={!writable} options={Array.from({length:10}, (_,digit)=>({value:String(digit),label:`Tecla ${digit}`}))} onValueChange={digit => {setMenuChoices(old=>{const next={...old};delete next[option.digit];if(old[option.digit])next[digit]=old[option.digit];return next;});updateConfig({ options: form.config.options.map((item,i) => i === index ? { ...item, digit } : item) });}} />
            {menuMode==='automatic'&&<div><AdminFieldLabel label="Frase" required/><AdminSelect ariaLabel={`Frase da tecla ${option.digit}`} value={menuChoices[option.digit]||''} disabled={!writable} options={[{value:'',label:'Selecione'},...menuPhrases.map(key=>({value:key,label:standardLabels[key]}))]} onValueChange={value=>setMenuChoices(old=>({...old,[option.digit]:value}))}/></div>}
            {destinationSelect(`Destino da tecla ${option.digit}`, option.target, target => updateConfig({ options: form.config.options.map((item,i) => i === index ? { ...item, target } : item) }))}
            <AdminButton variant="ghost" disabled={!writable} onClick={() => {setMenuChoices(old=>{const next={...old};delete next[option.digit];return next;});updateConfig({ options: form.config.options.filter((_,i) => i !== index) });}}>Remover opção</AdminButton>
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
          <h3 className="text-sm font-semibold">Fora do horário</h3><div><AdminFieldLabel label="Áudio fora do horário"/><AdminSelect ariaLabel="Aviso fora do horário" value={form.config.closed_prompt_id || ''} disabled={!writable} options={promptOptions} onValueChange={value=>updateConfig({closed_prompt_id:value||null})} /></div>
          {destinationSelect('Destino fora do horário',form.config.closed_target,closed_target=>updateConfig({closed_target}))}</>}
        </div>
        <details className="space-y-3 border-t border-border pt-3"><summary className="cursor-pointer text-sm font-medium">Configurações adicionais</summary><div className="grid gap-3 sm:grid-cols-2"><FInput id="pbx-flow-number" label="Número para teste" type="number" min={100} max={9999} value={form.test_extension} disabled={!writable} onChange={(event:React.ChangeEvent<HTMLInputElement>)=>setForm(value=>({...value,test_extension:Number(event.target.value)}))}/>{form.config.schedule_enabled&&<FInput id="pbx-flow-zone" label="Fuso horário" value={form.config.timezone} maxLength={64} disabled={!writable} onChange={(event:React.ChangeEvent<HTMLInputElement>)=>updateConfig({timezone:event.target.value})}/>}</div></details>
        <PbxSettingsFooter><AdminButton variant="secondary" disabled={busy} onClick={()=>setEditorOpen(false)}>Cancelar</AdminButton><AdminButton disabled={!writable} loading={busy} loadingText="Salvando..." onClick={save}>Salvar fluxo</AdminButton></PbxSettingsFooter>
      </section>}
      {tab==='flows'&&!editorOpen&&<section className="space-y-3"><div className="flex items-center justify-between gap-2"><h2 className="text-sm font-semibold">Fluxos de atendimento</h2><AdminButton disabled={!writable} onClick={()=>{const draft=newCallFlow();while(flows.some(flow=>flow.test_extension===draft.test_extension)&&draft.test_extension<9999)draft.test_extension++;setForm(draft);setHolidays('');setHolidayDate('');setMenuMode('custom');setMenuChoices({});setEditorOpen(true);}}><Plus size={16}/> Novo fluxo</AdminButton></div>
        {!flows.length && <AdminSectionEmpty>Nenhum fluxo cadastrado. Crie um atendimento para testar um menu ou encaminhamento interno.</AdminSectionEmpty>}
        {flows.map(flow=><article key={flow.id} className="space-y-3 rounded-xl border border-border bg-card p-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-semibold">{flow.name}</h3><p className="text-sm text-muted-foreground">{flow.enabled&&flow.provisioning_status==='applied'?`Disque ${flow.test_extension} para testar`:flow.enabled?'Teste ainda indisponível':'Teste desativado'}</p></div><span role="status" className={`rounded-full px-3 py-1 text-xs ${flow.provisioning_status==='failed'?'bg-destructive/10 text-destructive':'bg-muted text-muted-foreground'}`}>{statusLabels[flow.provisioning_status]}</span></div>
          {flow.provisioning_status==='failed'&&<p role="alert" className="text-sm text-destructive">Não foi possível preparar o fluxo. Tente novamente.</p>}
          {canManage && <div className="flex flex-wrap gap-2"><AdminButton variant="secondary" disabled={!writable} onClick={()=>{setForm(structuredClone(flow));setHolidays(flow.config.holidays.join('\n'));setHolidayDate('');setMenuMode('custom');setMenuChoices({});setEditorOpen(true);}}>Editar fluxo</AdminButton>{flow.provisioning_status==='failed'&&<AdminButton variant="secondary" disabled={!writable} onClick={()=>void operate(async(api,current)=>{await api.retryFlow(flow.id);if(current()){setNotice('Nova tentativa solicitada.');refresh();}})}>Tentar novamente</AdminButton>}</div>}
        </article>)}
      </section>}
    </>}
  </div>;
}
