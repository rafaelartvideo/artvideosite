import { usePbxSettingsPreparation, PbxSettingsSpinner, PbxSettingsFooter, usePbxWizardNavigationLock } from "./PbxSettingsPreparation";
import { listExtensionCallModes, setExtensionCallMode, callModeLabel, callModeOptions, type CallMode, type CallModePair, type ExtensionCallMode } from "../application/call-modes";
import { FInput, AdminSelect, AdminFieldLabel, RequiredFieldLabel } from "@/shared/ui/admin/AdminFormControls";
import { pbxRequest, pbxOperationError } from "../application/pbx-request";
import { Fragment, useEffect, useRef, useMemo, useState } from "react";
import { ArrowLeft, Check, ChevronDown, Pencil, Plus, RefreshCw, Save, X } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { PageHeader, AdminButton, AdminCard, AdminCardHeader, AdminSectionEmpty } from "@/shared/ui/admin/AdminLayout";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { PbxChoice, PbxHelp, PbxStatus, PbxSyncStatus } from "./PbxSettingsUi";

type Extension = {
  id: string;
  organization_id: string;
  number: number;
  display_name: string;
  employee_id: string | null;
  endpoint_name: string;
  desired_enabled: boolean;
  provisioning_status: "manual" | "pending" | "applied" | "failed";
  is_managed: boolean;
  updated_at: string;
  queue_reoffer_seconds: number;
};
type OutboundGroup={id:string;name:string;enabled:boolean;strategy:'priority'|'round_robin'|'failover';extension_ids:string[];members:{connection_id:string;trunk_id:string;priority:number}[]};
type GroupSettings={revision:number;status:string;active:boolean;hot_ready:boolean;default_group_id:string|null;groups:OutboundGroup[];pending_assignments:{extension_id:string;group_id:string}[]};
type EmployeeOption = { id: string; full_name: string; is_active: boolean };
type ExtensionForm = { number: string; display_name: string; employee_id: string; desired_enabled: boolean; queue_reoffer_seconds: string };
const emptyForm: ExtensionForm = { number: "", display_name: "", employee_id: "", desired_enabled: true, queue_reoffer_seconds: "10" };

function statusText(extension: Extension) {
  if (extension.provisioning_status === "manual") return "Configurado manualmente na VPS";
  if (extension.provisioning_status === "failed") return "Falha no provisionamento";
  if (extension.provisioning_status === "pending") return "Aguardando ativação na VPS";
  return extension.desired_enabled ? "Configuração aplicada" : "Desativação aplicada";
}


export function UnionPbxExtensionsPage({ onBack }: { onBack: () => void }) {
  const { activeOrganizationId, hasPermission, organizations } = useAuth();
  const requestScope = useRef(new AbortController());
  useEffect(() => {
    const scope = new AbortController(); requestScope.current = scope;
    return () => scope.abort();
  }, [activeOrganizationId]);
  const isPlatformOperatorOrganization = organizations.find(item => item.organization_id === activeOrganizationId)?.is_platform_operator === true;
  const canManage = hasPermission("pbx.manage");
  const [callModes, setCallModes] = useState<ExtensionCallMode[]>([]);
  const [modeDrafts, setModeDrafts] = useState<Record<string, CallModePair>>({});
  const [extensions, setExtensions] = useState<Extension[]>([]);
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [loading, setLoading] = useState(true);
  const embedded=usePbxSettingsPreparation(loading);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingGroup,setEditingGroup]=useState<string|null>(null);
  const wizard=usePbxWizardNavigationLock(formOpen||saving||!!editingGroup);
  const [expandedId,setExpandedId] = useState<string|null>(null);
  const [form, setForm] = useState<ExtensionForm>(emptyForm);
  const [reloadKey, setReloadKey] = useState(0);
  const [groupSettings,setGroupSettings]=useState<GroupSettings|null>(null);
  const [newGroup,setNewGroup]=useState('');
  const [groupDrafts,setGroupDrafts]=useState<Record<string,string[]>>({});
  const [strategyDrafts,setStrategyDrafts]=useState<Record<string,OutboundGroup>>({});
  const [groupError,setGroupError]=useState('');
  const [queueSettings,setQueueSettings]=useState<{id:string;name:string;status:string;extension_ids:string[]}[]>([]);
  const [queueDrafts,setQueueDrafts]=useState<Record<string,string[]>>({});
  const [queueError,setQueueError]=useState('');
  useEffect(()=>{
    const controller=new AbortController();setQueueSettings([]);setQueueDrafts({});setQueueError('');
    if(canManage&&activeOrganizationId)void pbxRequest(signal=>supabase.rpc('pbx_extension_queue_settings',{p_org:activeOrganizationId}).abortSignal(signal),'Filas do ramal',{signal:controller.signal}).then(result=>{if(controller.signal.aborted)return;if(result.error||!Array.isArray(result.data))throw new Error('Filas indisponíveis.');setQueueSettings(result.data);}).catch(()=>{if(!controller.signal.aborted)setQueueError('Não foi possível consultar as filas. Atualize os dados.');});
    return()=>controller.abort();
  },[activeOrganizationId,canManage,reloadKey]);
  function extensionQueues(id:string){return queueSettings.filter(q=>q.extension_ids.includes(id)).map(q=>q.id);}
  async function saveQueues(item:Extension){
    if(!activeOrganizationId||!canManage||saving||!queueDrafts[item.id])return;
    const signal=requestScope.current.signal;setSaving(true);setError('');setMessage('');
    try{
      const result=await pbxRequest(abort=>supabase.rpc('pbx_set_extension_queues',{p_org:activeOrganizationId,p_extension:item.id,p_expected:extensionQueues(item.id),p_selected:queueDrafts[item.id]}).abortSignal(abort),'Filas do ramal',{signal});
      if(result.error)throw new Error('Não foi possível alterar as filas. Confira os participantes e atualize a lista.');
      if(!signal.aborted)setMessage('Filas atualizadas. A central aplicará a alteração no próximo ciclo seguro.');
    }catch(error){if(!signal.aborted)setError(error instanceof Error?error.message:'Filas indisponíveis.');}
    finally{if(!signal.aborted){setSaving(false);setReloadKey(key=>key+1);}}
  }
  const [defaultDraft,setDefaultDraft]=useState('');
  const editableGroups=groupSettings?.groups.filter(g=>g.enabled)??[];
  const canEditGroups=!!groupSettings&&groupSettings.status==='applied'&&(!groupSettings.active||groupSettings.hot_ready);
  async function loadGroups(org:string,signal:AbortSignal){
    const result=await pbxRequest(abort=>supabase.rpc('pbx_outbound_group_settings',{p_org:org}).abortSignal(abort),'Grupos de saída',{signal});
    if(result.error)throw new Error('Não foi possível consultar os grupos de saída.');
    const value=result.data as unknown as GroupSettings;
    if(!value||!Array.isArray(value.groups)||!Array.isArray(value.pending_assignments))throw new Error('Grupos indisponíveis.');
    return value;
  }
  useEffect(()=>{
    const controller=new AbortController();setGroupSettings(null);setGroupDrafts({});setStrategyDrafts({});setGroupError('');
    if(canManage&&activeOrganizationId)void loadGroups(activeOrganizationId,controller.signal).then(value=>{if(!controller.signal.aborted){setGroupSettings(value);setDefaultDraft(value.default_group_id||'');}}).catch(()=>{if(!controller.signal.aborted)setGroupError('Não foi possível consultar os grupos de saída. Atualize os dados.');});
    return()=>controller.abort();
  },[activeOrganizationId,canManage,reloadKey]);
  function memberGroups(id:string){return groupSettings?.groups.filter(g=>g.extension_ids.includes(id)).map(g=>g.id)??[];}
  async function saveGroups(groups:OutboundGroup[]){
    if(!activeOrganizationId||!canManage||!canEditGroups||!groupSettings||saving)return;
    const signal=requestScope.current.signal;
    setSaving(true);setError('');setMessage('');
    try{
      const result=await pbxRequest(abort=>supabase.rpc('pbx_save_operational_groups',{p_org:activeOrganizationId,p_revision:groupSettings.revision,p_groups:groups}).abortSignal(abort),'Grupos de saída',{signal});
      if(result.error)throw new Error('Grupo não atualizado. Confira a revisão e a disponibilidade da central.');
      if(!signal.aborted)setMessage('Alteração solicitada. Os troncos continuam ativos; aguarde a confirmação da central.');
    }catch(error){if(!signal.aborted)setError(error instanceof Error?error.message:'Não foi possível salvar os grupos.');}
    finally{if(!signal.aborted){setSaving(false);setReloadKey(key=>key+1);}}
  }
  async function saveDefault(){
    if(!activeOrganizationId||!canManage||saving)return;
    const signal=requestScope.current.signal;setSaving(true);setError('');
    try{
      const result=await pbxRequest(abort=>supabase.rpc('pbx_set_default_outbound_group',{p_org:activeOrganizationId,p_group:defaultDraft||null}).abortSignal(abort),'Grupo padrão',{signal});
      if(result.error)throw new Error('Não foi possível salvar o grupo padrão.');
      if(!signal.aborted)setMessage('Grupo padrão atualizado para novos ramais.');
    }catch(error){if(!signal.aborted)setError(error instanceof Error?error.message:'Grupo padrão indisponível.');}
    finally{if(!signal.aborted){setSaving(false);setReloadKey(key=>key+1);}}
  }

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setCallModes([]); setModeDrafts({}); setSaving(false);
    setLoading(true);
    setError("");
    setExtensions([]);
    setEmployees([]);
    setFormOpen(false);
    setEditingId(null);
    if (!activeOrganizationId) {
      setLoading(false);
      return () => { cancelled = true; };
    }
    void (async () => {
      const [extensionResult, employeeResult, modeResult] = await Promise.all([
        pbxRequest(signal => supabase.from("pbx_extensions")
          .select("id,organization_id,number,display_name,employee_id,endpoint_name,desired_enabled,provisioning_status,is_managed,updated_at,queue_reoffer_seconds")
          .eq("organization_id", activeOrganizationId).order("number").abortSignal(signal), "Consulta PABX", { signal: controller.signal }).catch(pbxOperationError),
        canManage ? pbxRequest(signal => supabase.from("employees").select("id,full_name,is_active")
          .eq("organization_id", activeOrganizationId).eq("is_active", true).order("full_name").limit(300).abortSignal(signal),
          "Consulta PABX", {signal:controller.signal}).catch(pbxOperationError) : Promise.resolve({data:[],error:null}),
        listExtensionCallModes(supabase, activeOrganizationId, {signal:controller.signal})
          .then(data => ({data,error:null})).catch(() => ({data:[],error:true})),
      ]);
      if (cancelled) return;
      if (extensionResult.error) setError("Não foi possível carregar os ramais. Atualize os dados.");
      else setExtensions((extensionResult.data || []) as Extension[]);
      if (employeeResult.error) setError('Não foi possível consultar os funcionários. Atualize antes de editar vínculos.');
      else setEmployees((employeeResult.data || []) as EmployeeOption[]);
      if (modeResult.error) setError('Não foi possível consultar os modos de chamada. Atualize antes de alterar permissões.');
      else setCallModes(modeResult.data);
      setLoading(false);
    })();
    return () => { cancelled = true; controller.abort(); };
  }, [activeOrganizationId, canManage, reloadKey]);

  const refreshPending=useRef(false);
  refreshPending.current=!saving&&!formOpen&&(extensions.some(e=>e.provisioning_status==="pending")||callModes.some(m=>m.status==="pending")||groupSettings?.status==="pending"||queueSettings.some(q=>q.status==="pending"));
  // Refresh pending results without resetting an open editor or unsaved choices.
  useEffect(()=>{
    if(!activeOrganizationId||!canManage)return;
    const org=activeOrganizationId;
    const controller=new AbortController();
    let inFlight=false;
    const refresh=()=>{
      if(controller.signal.aborted||inFlight)return;
      inFlight=true;
      const queries:Promise<unknown>[]=[];
      queries.push(pbxRequest(signal=>supabase.from("pbx_extensions").select("id,organization_id,number,display_name,employee_id,endpoint_name,desired_enabled,provisioning_status,is_managed,updated_at,queue_reoffer_seconds").eq("organization_id",org).order("number").abortSignal(signal),"Sincronização de ramais",{signal:controller.signal}).then(result=>{if(!controller.signal.aborted&&!result.error)setExtensions((result.data||[]) as Extension[]);}).catch(()=>{}));
      queries.push(listExtensionCallModes(supabase,org,{signal:controller.signal}).then(rows=>{if(!controller.signal.aborted)setCallModes(rows);}).catch(()=>{}));
      queries.push(loadGroups(org,controller.signal).then(value=>{if(!controller.signal.aborted)setGroupSettings(value);}).catch(()=>{}));
      queries.push(pbxRequest(signal=>supabase.rpc('pbx_extension_queue_settings',{p_org:org}).abortSignal(signal),'Sincronização de filas',{signal:controller.signal}).then(result=>{if(!controller.signal.aborted&&!result.error&&Array.isArray(result.data))setQueueSettings(result.data);}).catch(()=>{}));
      void Promise.allSettled(queries).finally(()=>{inFlight=false;});
    };
    const channel=supabase.channel("pbx-extension-config-"+org).on("postgres_changes",{event:"*",schema:"public",table:"pbx_extensions",filter:"organization_id=eq."+org},refresh).on("postgres_changes",{event:"UPDATE",schema:"public",table:"pbx_queues",filter:"organization_id=eq."+org},refresh).subscribe();
    // RPC-only control states have no common realtime table. Poll only while pending.
    const timer=window.setInterval(()=>{if(refreshPending.current)refresh();},5000);
    return()=>{controller.abort();window.clearInterval(timer);void supabase.removeChannel(channel);};
  },[activeOrganizationId,canManage]);

  const employeeNames = useMemo(() => new Map(employees.map(employee => [employee.id, employee.full_name])), [employees]);
  const linkedEmployees = useMemo(() => new Set(extensions.filter(item => item.employee_id && item.id !== editingId).map(item => item.employee_id)), [extensions, editingId]);

  async function saveCallMode(item: ExtensionCallMode) {
    if (!activeOrganizationId || !canManage || !item.can_manage || item.organization_id !== activeOrganizationId || saving) return;
    const organizationId = activeOrganizationId;
    const controller = requestScope.current;
    setSaving(true); setError(""); setMessage("");
    try {
      await setExtensionCallMode(supabase, organizationId, item.extension_id, modeDrafts[item.extension_id] ?? {internal_mode:item.internal_mode,external_mode:item.external_mode}, item.revision, {signal:controller.signal});
      if (!controller.signal.aborted) setMessage("Modo solicitado. O modo em uso permanece até a confirmação da central, sem interromper chamadas.");
    } catch {
      if (!controller.signal.aborted) setError("Alteração sem confirmação ou revisão desatualizada. Lista atualizada; confira o estado antes de salvar novamente.");
    } finally {
      if (!controller.signal.aborted) { setSaving(false); setReloadKey(key => key + 1); }
    }
  }

  function beginNew() {
    setEditingId(null);
    setForm(emptyForm);
    setNewGroup(groupSettings?.default_group_id||'');
    setError("");
    setMessage("");
    setFormOpen(true);
  }
  function beginEdit(item: Extension) {
    setEditingId(item.id);
    setForm({
      number: String(item.number),
      display_name: item.display_name,
      employee_id: item.employee_id ?? "",
      desired_enabled: item.desired_enabled,
      queue_reoffer_seconds: String(item.queue_reoffer_seconds ?? 10),
    });
    setError("");
    setMessage("");
    setFormOpen(true);
  }
  function cancelForm() {
    if (saving) return;
    setEditingId(null);
    setFormOpen(false);
    setError("");
  }

  async function save() {
    if (!activeOrganizationId || !canManage || saving) return;
    const number = Number(form.number);
    if (!editingId && (!Number.isInteger(number) || number < 100 || number > 9999 || (number >= 850 && number <= 899) || number === 900)) {
      setError("Informe um número de 100 a 9999. Os números de 850 a 899 e 900 são reservados para filas e teste de áudio.");
      return;
    }
    if (form.display_name.trim().length < 2 || form.display_name.trim().length > 80) {
      setError("Informe um nome entre 2 e 80 caracteres.");
      return;
    }
    const reoffer = Number(form.queue_reoffer_seconds);
    if (editingId && (form.queue_reoffer_seconds.trim()==="" || !Number.isInteger(reoffer) || (reoffer!==0 && (reoffer<5 || reoffer>120)))) {
      setError("Informe 0 para desativar ou um intervalo de 5 a 120 segundos.");return;
    }
    setSaving(true);
    setError("");
    setMessage("");
    const values = {
      display_name: form.display_name.trim(),
      employee_id: form.employee_id || null,
      ...(!editingId ? { number, organization_id: activeOrganizationId } : { queue_reoffer_seconds: reoffer }),
    };
    const result = editingId
      ? await pbxRequest(signal => supabase.from("pbx_extensions").update(values).eq("id", editingId).eq("organization_id", activeOrganizationId).abortSignal(signal), "Alteração PABX", { signal: requestScope.current.signal }).catch(pbxOperationError)
      : await pbxRequest(signal => supabase.rpc('pbx_create_extension_with_group',{p_org:activeOrganizationId,p_number:number,p_name:values.display_name,p_employee:values.employee_id,p_group:newGroup||null}).abortSignal(signal), "Alteração PABX", { signal: requestScope.current.signal }).catch(pbxOperationError);
    setSaving(false);
    if (result.error) {
      setError(result.error.code === "23505" ? "Esse número ou funcionário já está vinculado a outro ramal." : result.error.message);
      return;
    }
    setFormOpen(false);
    setEditingId(null);
    setMessage(editingId ? "Cadastro atualizado." : "Ramal cadastrado. Aguardando provisionamento na VPS.");
    setReloadKey(key => key + 1);
  }

  async function retry(item: Extension) {
    if (!activeOrganizationId || !canManage || saving || item.provisioning_status !== "failed") return;
    setSaving(true);
    setError("");
    const result = await pbxRequest(signal => supabase.rpc("pbx_retry_extension", {
      p_organization_id: activeOrganizationId,
      p_extension_id: item.id,
    }).abortSignal(signal), "Alteração PABX", { signal: requestScope.current.signal }).catch(pbxOperationError);
    setSaving(false);
    if (result.error) setError(result.error.message);
    else {
      setMessage("Nova tentativa solicitada. A VPS receberá a pendência automaticamente.");
      setReloadKey(key => key + 1);
    }
  }

  async function toggle(item: Extension) {
    if (!activeOrganizationId || !canManage || saving || !item.is_managed) return;
    const label = item.desired_enabled ? "desativar" : "ativar";
    if (!window.confirm("Deseja " + label + " o ramal " + item.number + "? A alteração será solicitada à VPS.")) return;
    setSaving(true);
    setError("");
    const result = await pbxRequest(signal => supabase.from("pbx_extensions")
      .update({ desired_enabled: !item.desired_enabled })
      .eq("id", item.id)
      .eq("organization_id", activeOrganizationId).abortSignal(signal), "Alteração PABX", { signal: requestScope.current.signal }).catch(pbxOperationError);
    setSaving(false);
    if (result.error) {
      setError(result.error.message);
      return;
    }
    setMessage("Alteração registrada. Aguardando aplicação na VPS.");
    setReloadKey(key => key + 1);
  }

  return <div className="min-w-0 space-y-5">
    {!embedded&&<PageHeader title="Ramais" subtitle="Cadastre os ramais e escolha os funcionários que vão utilizá-los." />}
    {(!embedded||error||groupError||queueError)&&!formOpen&&<div className="flex justify-end"><AdminButton variant="secondary" type="button" size="sm" onClick={() => setReloadKey(key => key + 1)} disabled={saving||loading} aria-label="Atualizar ramais"><RefreshCw size={14}/> Atualizar</AdminButton></div>}
    {!formOpen&&!editingGroup&&<PbxSettingsFooter>
      {!wizard&&<AdminButton variant="secondary" disabled={saving} onClick={onBack}>Fechar</AdminButton>}
      {canManage && <AdminButton variant="primary" type="button" onClick={beginNew} disabled={saving||loading||formOpen}><Plus size={16}/> Novo ramal</AdminButton>}
    </PbxSettingsFooter>}

    {error && !formOpen && <p role="alert" className="rounded-lg border border-red-500/20 bg-red-500/5 p-3 text-sm text-red-600 dark:text-red-400">{error}</p>}
    {message && <p role="status" className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3 text-sm text-emerald-700 dark:text-emerald-400">{message}</p>}

    {canManage&&queueError&&<p className="text-sm text-destructive">{queueError}</p>}
    {canManage&&groupError&&<p className="text-sm text-destructive">{groupError}</p>}
    {formOpen && canManage && <section className="space-y-4">
      <header className="flex items-center gap-3 border-b border-border pb-3"><AdminButton variant="ghost" size="sm" disabled={saving} onClick={cancelForm} aria-label="Voltar aos ramais"><ArrowLeft size={16}/></AdminButton><h3 className="text-sm font-semibold">{editingId?"Editar ramal":"Novo ramal"}</h3></header>
      {error&&<p role="alert" className="mb-3 rounded-lg border border-red-500/20 bg-red-500/5 p-3 text-sm text-destructive">{error}</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="space-y-1 text-xs font-semibold text-foreground"><span className="flex items-center gap-1"><RequiredFieldLabel label="Número" required/>{editingId&&<PbxHelp>O número não pode ser alterado depois do cadastro. Desative o ramal e crie outro para mudar a numeração.</PbxHelp>}</span>
          <FInput  type="number" min={100} max={9999} disabled={Boolean(editingId)} value={form.number} onChange={event => setForm(current => ({...current, number:event.target.value}))} />
        </label>
        <label className="space-y-1 text-xs font-semibold text-foreground"><RequiredFieldLabel label="Nome do ramal" required/>
          <FInput  maxLength={80} value={form.display_name} onChange={event => setForm(current => ({...current, display_name:event.target.value}))} placeholder="Recepção" />
        </label>
        <label className="space-y-1 text-xs font-semibold text-foreground"><AdminFieldLabel label="Funcionário vinculado"/>
          <AdminSelect value={form.employee_id} onValueChange={employee_id => setForm(current => ({...current,employee_id}))}
            ariaLabel="Funcionário vinculado" options={[{value:'',label:'Sem vínculo'},
              ...employees.filter(employee => !linkedEmployees.has(employee.id)).map(employee => ({value:employee.id,label:employee.full_name}))]} />
        </label>
      </div>
      {editingId&&<div className="max-w-sm space-y-1"><div className="flex items-center gap-1"><AdminFieldLabel label="Reapresentar chamada da fila (segundos)"/><PbxHelp>Ao adiar uma oferta da fila no telefone do CRM, ela volta a tocar neste ramal após o intervalo escolhido, se ainda estiver disponível. Zero desativa o adiamento. O diálogo permanece pendente durante o intervalo.</PbxHelp></div><FInput type="number" min={0} max={120} step={1} value={form.queue_reoffer_seconds} onChange={event=>setForm(current=>({...current,queue_reoffer_seconds:event.target.value}))}/><p className="text-xs text-muted-foreground">Padrão: 10 segundos. 0 para desativar.</p></div>}
      {!editingId&&groupSettings&&editableGroups.length>0&&<div className="mt-4 space-y-1"><div className="flex items-center gap-1"><AdminFieldLabel label="Grupo de saída"/><PbxHelp>O vínculo será aplicado após o provisionamento e a confirmação da central. O número não pode ser alterado após o cadastro; desative o ramal e crie outro para mudar a numeração.</PbxHelp></div><AdminSelect ariaLabel="Grupo de saída do novo ramal" value={newGroup} onValueChange={setNewGroup} options={[{value:'',label:'Sem autorização de saída externa'},...editableGroups.map(g=>({value:g.id,label:g.name+(g.id===groupSettings.default_group_id?' (padrão)':'')}))]}/></div>}
      <PbxSettingsFooter><AdminButton loading={saving} disabled={saving} onClick={()=>void save()}>{editingId?<Save size={16}/>:<Plus size={16}/>} {editingId?"Salvar":"Criar"}</AdminButton></PbxSettingsFooter>
    </section>}

    {!formOpen&&<AdminCard square>
    {!editingGroup&&<section aria-label="Ramais cadastrados" className="min-w-0">
      <AdminCardHeader><h3 className="flex items-center gap-2 text-sm font-semibold">Ramais{!loading&&<span className="inline-flex min-w-6 items-center justify-center rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold tabular-nums text-primary">{extensions.length}</span>}</h3></AdminCardHeader>
      {loading ? (embedded?<PbxSettingsSpinner/>:<AdminWorkspaceSkeleton variant="cards" rows={3}/>)
      : extensions.length===0 ? <AdminSectionEmpty>Nenhum ramal cadastrado nesta empresa.</AdminSectionEmpty>
      : <div className="overflow-x-auto">
        <table className="w-full min-w-[790px] border-collapse text-left text-sm">
          <thead className="bg-muted/40 text-muted-foreground text-xs"><tr>
            {["Ramal","Nome / funcionário","Situação","Chamadas internas","Chamadas externas","Ações"].map(label=><th key={label} scope="col" className="whitespace-nowrap border-b border-border px-2.5 py-3 font-semibold">{label}</th>)}
          </tr></thead>
          <tbody>{extensions.map(item=>{
            const policy=callModes.find(mode=>mode.extension_id===item.id&&mode.organization_id===activeOrganizationId);
            const expanded=expandedId===item.id;
            const modeChanged=Boolean(policy&&!(policy.status !== "failed"&&(modeDrafts[item.id]?.internal_mode??policy.internal_mode)===policy.internal_mode&&(modeDrafts[item.id]?.external_mode??policy.external_mode)===policy.external_mode));
            const modeControl=(scope:"internal"|"external")=>{
              const field=`${scope}_mode` as const;
              const label=scope==="internal"?"Chamadas internas":"Chamadas externas";
              if(!policy)return <span className="text-muted-foreground">Sem confirmação</span>;
              const applied=policy[`applied_${scope}_mode`];
              return <div className="space-y-1">{canManage&&policy.can_manage?<AdminSelect ariaLabel={`${label} do ramal ${item.number}`}
                value={modeDrafts[item.id]?.[field]??policy[field]} options={callModeOptions} disabled={saving||policy.status==="pending"}
                onValueChange={value=>{setModeDrafts(current=>({...current,[item.id]:{internal_mode:policy.internal_mode,external_mode:policy.external_mode,...current[item.id],[field]:value as CallMode}}));}}/>
                : <span>{callModeLabel(policy[field])}</span>}{applied!==policy[field]&&<span className="block text-xs text-muted-foreground">Em uso: {callModeLabel(applied)}</span>}</div>;
            };
            return <Fragment key={item.id}>
              <tr className="border-b border-border/60 align-middle last:border-b-0">
                <td className="px-2.5 py-3 font-semibold tabular-nums">{item.number}</td>
                <td className="px-2.5 py-3"><p className="font-medium">{item.display_name}</p><p className="mt-1 text-muted-foreground">{item.employee_id?employeeNames.get(item.employee_id)||"Funcionário vinculado":"Sem vínculo"}</p></td>
                <td className="px-2.5 py-3"><span title={statusText(item)}><PbxStatus tone={item.provisioning_status==="failed"?"danger":item.provisioning_status==="pending"?"pending":item.desired_enabled?"success":"neutral"} pending={item.provisioning_status==="pending"}>{item.provisioning_status==="failed"?"Falha":item.provisioning_status==="pending"?"Aguardando aplicação":item.desired_enabled?"Ativo":"Inativo"}</PbxStatus></span></td>
                <td className="min-w-[135px] px-2.5 py-3">{modeControl("internal")}</td>
                <td className="min-w-[135px] px-2.5 py-3">{modeControl("external")}{policy&&policy.status!=="applied"&&<div className="mt-1"><PbxSyncStatus status={policy.status}/></div>}</td>
                <td className="px-2.5 py-3"><div className="flex items-center justify-end gap-1.5">
            {canManage && <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
              {policy?.can_manage&&modeChanged&&policy.status!=="pending"&&<AdminButton variant="primary" size="sm" disabled={saving} onClick={()=>void saveCallMode(policy)} title={policy.status==="failed"?"Tentar novamente":"Salvar modos"}><Save size={14}/> {policy.status==="failed"?"Tentar novamente":"Salvar"}</AdminButton>}
              <AdminButton variant="tertiary" size="sm" type="button" onClick={() => beginEdit(item)} disabled={saving}  title="Editar ramal">
                <Pencil size={14} /> Editar
              </AdminButton>
              {item.is_managed && item.provisioning_status === "failed" &&
                <AdminButton variant="secondary" size="sm" type="button" onClick={() => void retry(item)} disabled={saving} >
                  <RefreshCw size={14} /> Tentar novamente
                </AdminButton>}
              {item.is_managed
                ? <AdminButton variant={item.desired_enabled?"quaternary":"success"} size="sm" type="button" onClick={() => void toggle(item)} disabled={saving} >
                    {item.desired_enabled ? <X size={14}/> : <Check size={14}/>} {item.desired_enabled ? "Inativar" : "Ativar"}
                  </AdminButton>
                : <span className="rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">Legado protegido</span>}
            </div>}
                  <AdminButton variant="ghost" size="sm" type="button" aria-expanded={expanded} aria-controls={`ramal-detalhes-${item.id}`} aria-label={`${expanded?"Recolher":"Expandir"} detalhes do ramal ${item.number}`} title="Detalhes" onClick={()=>setExpandedId(expanded?null:item.id)}><ChevronDown size={16} className={expanded?"rotate-180":""}/></AdminButton>
                </div></td>
              </tr>
              {expanded&&<tr id={`ramal-detalhes-${item.id}`} className="border-b border-border"><td colSpan={6} className="!p-0">
              <div className="w-full space-y-3 bg-muted/20 p-4" aria-label={`Modo de chamada do ramal ${item.number}`}>
                {policy?.last_error&&<p role="alert" className="text-xs text-destructive">{policy.last_error}</p>}
                <div className="grid gap-3 sm:grid-cols-2">
                {canManage&&groupSettings&&editableGroups.length>0&&<div className="space-y-2 min-w-0"><AdminFieldLabel label="Grupos de saída autorizados"/><div className="flex flex-wrap items-center gap-2">
                  {groupSettings.pending_assignments.some(p=>p.extension_id===item.id)&&<p className="text-xs text-muted-foreground">Vínculo solicitado no cadastro; aguardando provisionamento.</p>}
                  {editableGroups.map(group=>{const chosen=groupDrafts[item.id]||memberGroups(item.id);return <PbxChoice key={group.id} selected={chosen.includes(group.id)} disabled={saving||!canEditGroups||!item.desired_enabled||!['applied','manual'].includes(item.provisioning_status)||groupSettings.pending_assignments.some(p=>p.extension_id===item.id)} onChange={()=>setGroupDrafts(current=>({...current,[item.id]:!chosen.includes(group.id)?[...chosen,group.id]:chosen.filter(id=>id!==group.id)}))}>{group.name}</PbxChoice>;})}
                  <AdminButton type="button" variant="secondary" size="sm" disabled={saving||!canEditGroups||!groupDrafts[item.id]||groupSettings.pending_assignments.some(p=>p.extension_id===item.id)} onClick={()=>void saveGroups(groupSettings.groups.map(group=>!group.enabled?group:{...group,extension_ids:[...group.extension_ids.filter(id=>id!==item.id),...(groupDrafts[item.id].includes(group.id)?[item.id]:[])]}))}><Save size={14}/> Salvar grupos</AdminButton></div>
                </div>}
                {canManage&&queueSettings.length>0&&<div className="space-y-2 min-w-0"><AdminFieldLabel label="Filas de atendimento"/><div className="flex flex-wrap items-center gap-2">
                  {queueSettings.map(queue=>{const chosen=queueDrafts[item.id]||extensionQueues(item.id);return <PbxChoice key={queue.id} selected={chosen.includes(queue.id)} disabled={saving||!item.desired_enabled||!['applied','manual'].includes(item.provisioning_status)} onChange={()=>setQueueDrafts(current=>({...current,[item.id]:!chosen.includes(queue.id)?[...chosen,queue.id]:chosen.filter(id=>id!==queue.id)}))}>{queue.name}{queue.status==='pending'&&<PbxSyncStatus status="pending"/>}</PbxChoice>;})}
                  <AdminButton type="button" variant="secondary" size="sm" disabled={saving||!queueDrafts[item.id]} onClick={()=>void saveQueues(item)}><Save size={14}/> Salvar filas</AdminButton></div>
                </div>}</div>
              </div>
              </td></tr>}
            </Fragment>;
          })}</tbody>
        </table>
      </div>}
    </section>}
    {canManage&&<section aria-label="Grupos de saída" className="border-t border-border first:border-t-0">
      <AdminCardHeader><h3 className="flex items-center gap-2 text-sm font-semibold">Grupos de saída{groupSettings&&<span className="inline-flex min-w-6 items-center justify-center rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold tabular-nums text-primary">{groupSettings.groups.length}</span>}</h3></AdminCardHeader>
      <div className="space-y-4 p-4">
      <p className="text-sm text-muted-foreground">Defina quais linhas SIP os ramais podem utilizar para chamadas externas e como distribuir as chamadas entre essas linhas. As configurações técnicas permanecem em Troncos SIP.</p>
      {!groupSettings ? (groupError?<AdminSectionEmpty>Grupos indisponíveis.</AdminSectionEmpty>:<PbxSettingsSpinner/>) : <>
      {groupSettings.groups.length===0&&<AdminSectionEmpty>Nenhum grupo de saída configurado.</AdminSectionEmpty>}
      {groupSettings.active&&!groupSettings.hot_ready&&<p className="text-sm text-muted-foreground">A atualização do agente da central é necessária para editar grupos com as rotas ativas.</p>}
      {groupSettings.status!=='applied'&&<p className="text-sm text-muted-foreground">Aguardando confirmação da configuração atual. Atualize para conferir.</p>}
      {!editingGroup&&<div className="flex flex-wrap items-end gap-2"><label className="min-w-52 flex-1 space-y-1 text-sm"><AdminFieldLabel label="Grupo padrão para novos ramais"/><AdminSelect ariaLabel="Grupo padrão" value={defaultDraft} onValueChange={setDefaultDraft} options={[{value:'',label:'Sem grupo padrão'},...editableGroups.map(g=>({value:g.id,label:g.name}))]}/></label><AdminButton type="button" variant="secondary" disabled={saving||defaultDraft===(groupSettings.default_group_id||'')} onClick={()=>void saveDefault()}>Salvar padrão</AdminButton></div>}
      {editableGroups.map(group=>{const draft=strategyDrafts[group.id]||group;if(editingGroup&&editingGroup!==group.id)return null;return !editingGroup?<div key={group.id} className="flex items-center justify-between rounded-lg border border-border p-3"><span className="text-sm font-medium">{group.name} · {group.extension_ids.length} ramal(is)</span><AdminButton variant="secondary" size="sm" onClick={()=>setEditingGroup(group.id)}>Editar</AdminButton></div>:<section key={group.id} className="space-y-3"><header className="flex items-center gap-2 border-b border-border pb-3"><AdminButton variant="ghost" size="sm" disabled={saving} onClick={()=>{setEditingGroup(null);setStrategyDrafts(current=>{const next={...current};delete next[group.id];return next;});}} aria-label="Voltar aos grupos"><ArrowLeft size={16}/></AdminButton><h3 className="text-sm font-semibold">{group.name}</h3></header>
       <label className="block text-sm"><AdminFieldLabel label="Distribuição"/><AdminSelect ariaLabel="Estratégia de saída" value={draft.strategy} disabled={saving||!canEditGroups} onValueChange={value=>setStrategyDrafts(current=>({...current,[group.id]:{...draft,strategy:value as OutboundGroup['strategy']}}))} options={[{value:'priority',label:'Prioridade'},{value:'round_robin',label:'Rodízio'},{value:'failover',label:'Contingência'}]}/></label>
       {draft.members.map(member=><label key={member.connection_id} className="flex items-center gap-3 text-sm"><span className="flex-1">Linha {group.members.findIndex(m=>m.connection_id===member.connection_id)+1} — prioridade</span><div className="w-24"><FInput type="number" min={1} max={9999} value={member.priority} disabled={saving||!canEditGroups} onChange={event=>setStrategyDrafts(current=>({...current,[group.id]:{...draft,members:draft.members.map(m=>m.connection_id===member.connection_id?{...m,priority:Number(event.target.value)}:m)}}))}/></div></label>)}
       <PbxSettingsFooter><AdminButton type="button" disabled={saving||!canEditGroups||!strategyDrafts[group.id]||draft.members.some(m=>!Number.isInteger(m.priority)||m.priority<1||m.priority>9999)} onClick={()=>void saveGroups(groupSettings.groups.map(g=>g.id===group.id?draft:g))}>Salvar distribuição</AdminButton></PbxSettingsFooter>
      </section>;})}
      </>}
    </div>
    </section>}
    </AdminCard>}
    <p className="text-xs text-muted-foreground">{isPlatformOperatorOrganization ? "O ramal 301 existente permanece protegido." : null}</p>
    {!embedded&&<AdminButton variant="ghost" type="button" onClick={onBack} >Voltar para o telefone</AdminButton>}
  </div>;
}
