import { usePbxSettingsPreparation, PbxSettingsSpinner, PbxSettingsFooter, PbxSettingsHeaderAction, usePbxWizardNavigationLock } from "./PbxSettingsPreparation";
import { FInput, AdminSelect, AdminFieldLabel, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { pbxRequest, pbxOperationError } from "../application/pbx-request";
import { Fragment, useEffect, useRef, useMemo, useState } from "react";
import { Pencil, Plus, RefreshCw, Save, ChevronDown, Settings2, Power, ArrowLeft, Trash2 } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { PageHeader, AdminButton, AdminSectionEmpty } from "@/shared/ui/admin/AdminLayout";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { PbxActionConfirmation } from "./PbxActionConfirmation";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { QueueLiveDetails, usePbxQueueLive } from "./UnionPbxQueueLiveStatus";
import { UnionPbxReceptionSettings } from "./UnionPbxReceptionSettings";
import { PbxHelp, PbxSyncStatus, PbxStatus, PbxChoice, PbxSection } from './PbxSettingsUi';
import { UnionPbxMemberAvailability } from './UnionPbxMemberAvailability';
import {usePbxRemoteCommands,requestRemotePbxCommand,type RemotePbxAction} from '../application/remote-connection-commands';

type PbxQueue = {
  id: string;
  organization_id: string;
  name: string;
  test_extension: number;
  strategy: "ringall" | "rrmemory" | "linear";
  ring_seconds: number;
  max_wait_seconds: number;
  enabled: boolean;
  provisioning_status: "pending" | "applied" | "failed";
  last_error: string | null;
};
type PbxMember = {queue_id: string; extension_id: string; position: number};
type PbxExtension = {
  id: string;
  number: number;
  display_name: string;
  desired_enabled: boolean;
  provisioning_status: string;
  is_managed: boolean;
  employee_id: string|null;
};
type QueueForm = {
  id: string | null;
  name: string;
  testExtension: string;
  strategy: PbxQueue["strategy"];
  ringSeconds: string;
  maxWaitSeconds: string;
  enabled: boolean;
  extensionIds: string[];
};

const emptyForm:QueueForm = {
  id:null, name:"", testExtension:"850",strategy:"ringall",
  ringSeconds:"20",maxWaitSeconds:"120",enabled:true,extensionIds:[],
};
const strategyLabels:Record<PbxQueue["strategy"],string> = {
  ringall:"Tocar em todos ao mesmo tempo",
  rrmemory:"Alternar atendentes (rodízio)",
  linear:"Tocar na ordem dos ramais",
};

export function UnionPbxQueuesPage({onBack}:{onBack:()=>void}) {
  const requestScope = useRef(new AbortController());
  useEffect(() => {
    const scope = new AbortController(); requestScope.current = scope;
    return () => scope.abort();
  }, []);
  const { activeOrganizationId, hasPermission }=useAuth();
  const canManage=hasPermission("pbx.manage");
  const [queues,setQueues]=useState<PbxQueue[]>([]);
  const [members,setMembers]=useState<PbxMember[]>([]);
  const [extensions,setExtensions]=useState<PbxExtension[]>([]);
  const [loading,setLoading]=useState(true);
  const embedded=usePbxSettingsPreparation(loading);
  const [saving,setSaving]=useState(false);
  const [unlimitedReady,setUnlimitedReady]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [reload,setReload]=useState(0);
  const live=usePbxQueueLive(canManage ? activeOrganizationId : null,reload);
  const remote=usePbxRemoteCommands(canManage?activeOrganizationId:null);
  const [formOpen,setFormOpen]=useState(false);
  const [receptionQueue,setReceptionQueue]=useState<string|null>(null);
  const [expandedQueue,setExpandedQueue]=useState<string|null>(null);
  const [confirmQueue,setConfirmQueue]=useState<PbxQueue|null>(null);
  const [deleteQueue,setDeleteQueue]=useState<PbxQueue|null>(null);
  const [form,setForm]=useState<QueueForm>(emptyForm);
  const wizard=usePbxWizardNavigationLock(formOpen||saving||receptionQueue!==null||confirmQueue!==null||deleteQueue!==null);

  useEffect(()=>{
    let cancelled=false;
    setLoading(true);setUnlimitedReady(false);setError("");setQueues([]);setMembers([]);setExtensions([]);
    setFormOpen(false);setForm(emptyForm);setReceptionQueue(null);setExpandedQueue(null);setConfirmQueue(null);setDeleteQueue(null);
    if(!canManage||!activeOrganizationId) {
      setLoading(false);
      return ()=>{cancelled=true;};
    }
    void (async()=>{
      const [queueResult,extensionResult,unlimitedResult]=await Promise.all([

        pbxRequest(signal => supabase.from("pbx_queues")
          .select("id,organization_id,name,test_extension,strategy,ring_seconds,max_wait_seconds,enabled,provisioning_status,last_error")
          .eq("organization_id",activeOrganizationId).order("test_extension").limit(50).abortSignal(signal), "Consulta PABX", { signal: requestScope.current.signal }).catch(pbxOperationError),
        pbxRequest(signal => supabase.from("pbx_extensions")
          .select("id,number,display_name,desired_enabled,provisioning_status,is_managed,employee_id")
          .eq("organization_id",activeOrganizationId).order("number").limit(300).abortSignal(signal), "Consulta PABX", { signal: requestScope.current.signal }).catch(pbxOperationError),
        pbxRequest(signal=>supabase.rpc("pbx_unlimited_queue_wait_ready",{p_org:activeOrganizationId}).abortSignal(signal),"Capacidade de espera",{signal:requestScope.current.signal}).catch(pbxOperationError),
      ]);
      if(cancelled) return;
      setUnlimitedReady(!unlimitedResult.error&&unlimitedResult.data===true);
      if(queueResult.error||extensionResult.error){
        setError("Não foi possível carregar as filas e os ramais. " +
          (queueResult.error?.message||extensionResult.error?.message||""));
        setLoading(false);
        return;
      }
      const list=(queueResult.data||[]) as PbxQueue[];
      setQueues(list);
      setExtensions((extensionResult.data||[]) as PbxExtension[]);
      if(list.length){
        const memberResult=await pbxRequest(signal => supabase.from("pbx_queue_members")
          .select("queue_id,extension_id,position")
          .in("queue_id",list.map(item=>item.id))
          .order("position").abortSignal(signal), "Consulta PABX", { signal: requestScope.current.signal }).catch(pbxOperationError);
        if(cancelled) return;
        if(memberResult.error) setError("Não foi possível carregar os integrantes das filas.");
        else setMembers((memberResult.data||[]) as PbxMember[]);
      }
      setLoading(false);
    })();
    return ()=>{cancelled=true;};
  },[activeOrganizationId,canManage,reload]);

  useEffect(()=>{
    if(!activeOrganizationId||!canManage)return;
    let active=true;
    const channel=supabase.channel("pbx-queue-configuration-"+activeOrganizationId)
      .on("postgres_changes",{event:"UPDATE",schema:"public",table:"pbx_queues",filter:"organization_id=eq."+activeOrganizationId},payload=>{
        if(!active)return;
        const row=payload.new as PbxQueue;
        if(row.organization_id!==activeOrganizationId)return;
        setQueues(old=>old.map(item=>item.id===row.id?{...item,...row}:item));
      }).subscribe();
    return()=>{active=false;void supabase.removeChannel(channel);};
  },[activeOrganizationId,canManage]);

  useEffect(()=>{
    if(!formOpen||!activeOrganizationId||!canManage)return;
    let cancelled=false;
    const check=async()=>{
      const result=await pbxRequest(signal=>supabase.rpc("pbx_unlimited_queue_wait_ready",{p_org:activeOrganizationId}).abortSignal(signal),"Capacidade de espera",{signal:requestScope.current.signal}).catch(pbxOperationError);
      if(!cancelled)setUnlimitedReady(!result.error&&result.data===true);
    };
    void check();
    const timer=setInterval(()=>void check(),10000);
    return()=>{cancelled=true;clearInterval(timer);};
  },[formOpen,activeOrganizationId,canManage]);

  const memberByQueue=useMemo(()=>{
    const map=new Map<string,string[]>();
    for(const entry of members){
      const current=map.get(entry.queue_id)||[];
      current.push(entry.extension_id);
      map.set(entry.queue_id,current);
    }
    return map;
  },[members]);
  const extensionById=useMemo(()=>new Map(extensions.map(item=>[item.id,item])),[extensions]);
  const eligibleExtensions=extensions.filter(item=>item.desired_enabled &&
    (item.provisioning_status==="applied"||item.provisioning_status==="manual"));

  function beginNew(){
    const occupied=new Set([...queues.map(q=>q.test_extension),...extensions.map(e=>e.number)]);
    let number=850;
    while(number<=899 && occupied.has(number)) number++;
    if(number>899){setError("Todos os números de teste entre 850 e 899 estão ocupados.");return;}
    setForm({...emptyForm,testExtension:String(number)});
    setFormOpen(true);setError("");setNotice("");
  }

  function beginEdit(item:PbxQueue){
    setForm({
      id:item.id,name:item.name,testExtension:String(item.test_extension),
      strategy:item.strategy,ringSeconds:String(item.ring_seconds),
      maxWaitSeconds:String(item.max_wait_seconds),enabled:item.enabled,
      extensionIds:memberByQueue.get(item.id)||[],
    });
    setFormOpen(true);setError("");setNotice("");
  }

  function toggleMember(id:string){
    setForm(current=>{
      const exists=current.extensionIds.includes(id);
      return {...current,extensionIds:exists
        ?current.extensionIds.filter(value=>value!==id)
        :[...current.extensionIds,id]};
    });
  }

  async function save(next:QueueForm){
    if(!activeOrganizationId||!canManage||saving)return;
    const testExtension=Number(next.testExtension);
    const ringSeconds=Number(next.ringSeconds);
    const maxWaitSeconds=next.maxWaitSeconds.trim()===""?NaN:Number(next.maxWaitSeconds);
    if(next.name.trim().length<2||next.name.trim().length>80 ||
      !Number.isInteger(testExtension)||testExtension<850||testExtension>899 ||
      !Number.isInteger(ringSeconds)||ringSeconds<10||ringSeconds>40 ||
      !Number.isInteger(maxWaitSeconds)||(maxWaitSeconds===0?!unlimitedReady:maxWaitSeconds<30||maxWaitSeconds>300) ||
      (next.enabled&&next.extensionIds.length===0)){
      setError("Confira nome, número (850–899), tempos e pelo menos um ramal participante.");
      return;
    }
    setSaving(true);setError("");setNotice("");
    const {error:saveError}=await pbxRequest(signal => supabase.rpc("pbx_save_queue",{
      p_organization_id:activeOrganizationId,
      p_queue_id:next.id,
      p_name:next.name.trim(),
      p_test_extension:testExtension,
      p_strategy:next.strategy,
      p_ring_seconds:ringSeconds,
      p_max_wait_seconds:maxWaitSeconds,
      p_enabled:next.enabled,
      p_extension_ids:next.extensionIds,
    }).abortSignal(signal), "Alteração PABX", { signal: requestScope.current.signal }).catch(pbxOperationError);
    setSaving(false);
    if(saveError){setError(saveError.message);return;}
    setFormOpen(false);
    setNotice("Fila salva. Aguardando a sincronização do agente na VPS.");
    setReload(key=>key+1);
  }

  async function retry(item:PbxQueue){
    if(!activeOrganizationId||!canManage||saving||item.provisioning_status!=="failed")return;
    setSaving(true);setError("");
    const {error:retryError}=await pbxRequest(signal => supabase.rpc("pbx_retry_queue",{
      p_organization_id:activeOrganizationId,p_queue_id:item.id,
    }).abortSignal(signal), "Alteração PABX", { signal: requestScope.current.signal }).catch(pbxOperationError);
    setSaving(false);
    if(retryError)setError(retryError.message);
    else {setNotice("Nova tentativa solicitada.");setReload(key=>key+1);}
  }

  async function setMemberConnection(queueId:string,extensionId:string,action:RemotePbxAction){
    if(!activeOrganizationId||!canManage||saving||!remote.ready||!live.ready)return;
    setSaving(true);setError("");setNotice("");
    try{
      await requestRemotePbxCommand(activeOrganizationId,queueId,extensionId,action);
      setNotice(action==="connect"?"Comando de conexão enviado. Aguardando confirmação do navegador.":"Comando de desconexão enviado. Aguardando confirmação.");
      remote.refresh();
    }catch(error){setError(error instanceof Error?error.message:"Não foi possível enviar o comando.");}
    finally{setSaving(false);}
  }

  async function setMemberPaused(queueId:string,extensionId:string,paused:boolean){
    if(!activeOrganizationId || !canManage || saving || !live.ready)return;
    setSaving(true);setError('');setNotice('');
    const result=await pbxRequest(signal=>supabase.rpc("pbx_set_queue_member_paused",{
      p_organization_id:activeOrganizationId,p_queue_id:queueId,p_extension_id:extensionId,p_paused:paused,
    }).abortSignal(signal),'Solicitação de disponibilidade',{signal:requestScope.current.signal}).catch(pbxOperationError);
    setSaving(false);
    if(result.error){setError(result.error.message);return;}
    setNotice(paused?'Pausa solicitada. Aguarde a confirmação da central.':'Retomada solicitada. Aguarde a confirmação da central.');
    live.refreshControls();
  }

  async function changeEnabled(item:PbxQueue){
    if(saving)return;
    const extensionIds=memberByQueue.get(item.id)||[];
    const updated={id:item.id,name:item.name,testExtension:String(item.test_extension),
      strategy:item.strategy,ringSeconds:String(item.ring_seconds),
      maxWaitSeconds:String(item.max_wait_seconds),enabled:!item.enabled,extensionIds};
    setConfirmQueue(null);
    await save(updated);
  }

  async function removeQueue(item:PbxQueue){
    if(!activeOrganizationId||!canManage||saving||item.enabled||item.provisioning_status!=="applied")return;
    setSaving(true);setError("");setNotice("");
    const result=await pbxRequest(signal=>supabase.rpc("pbx_delete_queue",{
      p_organization_id:activeOrganizationId,p_queue_id:item.id,
    }).abortSignal(signal),"Excluir fila",{signal:requestScope.current.signal}).catch(pbxOperationError);
    setSaving(false);setDeleteQueue(null);
    if(result.error){setError(result.error.message);return;}
    setNotice("Fila excluída.");setReload(n=>n+1);
  }

  return <div className="min-w-0 space-y-5">
    {!embedded&&<PageHeader title="Filas do PABX Union"
      subtitle="Distribua chamadas entre ramais e teste as filas antes de configurar a linha externa."/>}
    {(!embedded||error)&&!formOpen&&!receptionQueue&&<div className="flex justify-end"><AdminButton variant="secondary" onClick={()=>setReload(n=>n+1)} disabled={saving}><RefreshCw size={16}/> Atualizar</AdminButton></div>}
    {error && <p role="alert" className="rounded-lg border border-red-500/20 bg-red-500/5 p-3 text-sm text-red-700 dark:text-red-400">{error}</p>}
    {!wizard&&live.error && <p role="status" className="text-xs text-muted-foreground">{live.error}</p>}
    {!wizard&&live.controlError && <p role="status" className="text-xs text-muted-foreground">{live.controlError}</p>}
    {notice && <p role="status" className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3 text-sm text-emerald-700 dark:text-emerald-400">{notice}</p>}

    {formOpen && canManage && <section className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          <AdminButton variant="ghost" size="sm" disabled={saving} onClick={()=>setFormOpen(false)} aria-label="Voltar às filas"><ArrowLeft size={16}/></AdminButton><h3 className="text-sm font-semibold">{form.id?"Editar fila":"Nova fila"}</h3>
          <div className="flex flex-wrap items-center gap-2"><FToggle label="Espera ilimitada" checked={form.maxWaitSeconds==="0"} disabled={saving||(!unlimitedReady&&form.maxWaitSeconds!=="0")} onChange={value=>setForm(f=>({...f,maxWaitSeconds:value?"0":"120"}))}/><PbxHelp>Sem encerramento por tempo de fila. A operadora ainda pode limitar a ligação.</PbxHelp>
          {form.maxWaitSeconds!=="0"&&<div className="w-[145px] pbx-wait-reveal"><FInput label="Espera máxima (s)" aria-label="Espera máxima em segundos" type="number" min={30} max={300} value={form.maxWaitSeconds} onChange={e=>setForm(f=>({...f,maxWaitSeconds:e.target.value}))}/></div>}</div>
        </div>
        <PbxSettingsHeaderAction><FToggle label="Fila ativa" checked={form.enabled} disabled={saving} onChange={enabled=>setForm(f=>({...f,enabled}))}/></PbxSettingsHeaderAction>
      </header>
      {!unlimitedReady&&<p className="text-xs text-muted-foreground">Aguardando confirmação de compatibilidade da central.</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        <FInput label="Nome da fila" required value={form.name} onChange={e=>setForm(f=>({...f,name:e.target.value}))} maxLength={80} placeholder="Atendimento geral"/>
        <FInput label="Número interno de teste" required value={form.testExtension} type="number" min={850} max={899} onChange={e=>setForm(f=>({...f,testExtension:e.target.value}))}/>
        <div className="space-y-1"><AdminFieldLabel label="Distribuição" required/><AdminSelect value={form.strategy} onValueChange={strategy=>setForm(f=>({...f,strategy:strategy as PbxQueue['strategy']}))} ariaLabel="Distribuição da fila" options={Object.entries(strategyLabels).map(([value,label])=>({value,label}))}/></div>
        {form.strategy!=="ringall"&&<FInput label="Toque por tentativa (10–40 s)" type="number" min={10} max={40} value={form.ringSeconds} onChange={e=>setForm(f=>({...f,ringSeconds:e.target.value}))}/>}
      </div>
      <div className="space-y-2 border-t border-border pt-4">
        <h3 className="text-sm font-semibold text-foreground">Ramais participantes</h3>
        <p className="text-xs text-muted-foreground">
          {form.strategy==="ringall" ? "Os ramais disponíveis tocam simultaneamente até alguém atender, o cliente desligar ou a espera máxima terminar." : "Selecione os ramais na ordem desejada. Para a estratégia sequencial, o primeiro selecionado toca primeiro."}
        </p>
        <div className="flex flex-wrap gap-2">
          {eligibleExtensions.map(extension=>{const selected=form.extensionIds.includes(extension.id);return <PbxChoice key={extension.id} selected={selected} success disabled={saving} onChange={()=>toggleMember(extension.id)}><span className="max-w-[180px] truncate">{extension.number} · {extension.display_name}</span>{selected&&<span className="text-xs">{form.extensionIds.indexOf(extension.id)+1}º</span>}</PbxChoice>;})}
          {!eligibleExtensions.length && <p className="text-xs text-muted-foreground">
            Nenhum ramal ativo disponível. Provisione os ramais na página de gerenciamento primeiro.
          </p>}
        </div>
      </div>
      <PbxSettingsFooter>
        <AdminButton variant="primary" type="button" onClick={()=>void save(form)} disabled={saving} loading={saving}
          >
          <Save size={16}/> Salvar fila
        </AdminButton>
      </PbxSettingsFooter>
    </section>}

    {receptionQueue&&activeOrganizationId&&<UnionPbxReceptionSettings key={activeOrganizationId+receptionQueue} organizationId={activeOrganizationId} queueId={receptionQueue} queueName={queues.find(item=>item.id===receptionQueue)?.name} onClose={()=>setReceptionQueue(null)} onSaved={()=>{setReceptionQueue(null);notifyAdmin("Recepção salva. Aguardando sincronização do Asterisk.");setReload(n=>n+1);}}/>}
    {!formOpen&&!receptionQueue&&<section className="min-w-0">
      <PbxSection title="Filas" count={loading?undefined:queues.length} flush>
      {loading?(embedded?<PbxSettingsSpinner/>:<AdminWorkspaceSkeleton variant="cards" rows={3}/>):queues.length===0?<AdminSectionEmpty>Nenhuma fila cadastrada ainda.</AdminSectionEmpty>:
      <div className="overflow-x-auto"><table className="w-full min-w-[760px] border-collapse text-left text-sm">
        <thead><tr>{["Fila","Atendimento","Ramais","Situação",...(canManage?["Ações"]:[])].map(label=><th key={label} scope="col" className={"whitespace-nowrap "+(label==="Ações"?"text-right":"")}>{label}</th>)}</tr></thead>
        <tbody>{queues.map(queue=>{
          const assigned=memberByQueue.get(queue.id)||[];
          const expanded=expandedQueue===queue.id;
          // No assistente inicial só o cadastro interessa; o acompanhamento ao vivo fica na tela de Filas.
          const monitoring=!wizard&&queue.enabled&&queue.provisioning_status==="applied";
          return <Fragment key={queue.id}>
            <tr className="align-middle">
              <td className="min-w-[150px]"><p className="break-words font-semibold">{queue.test_extension} · {queue.name}</p>{queue.provisioning_status==="failed"&&<p className="mt-1 break-words text-xs text-destructive">{queue.last_error||"Não foi possível aplicar na VPS."}</p>}</td>
              <td><p>{strategyLabels[queue.strategy]}</p><p className="mt-1 text-xs text-muted-foreground">{queue.max_wait_seconds===0?"Espera ilimitada":`Espera máxima ${queue.max_wait_seconds}s`}</p></td>
              <td className="tabular-nums">{monitoring
                ?<AdminButton variant="ghost" size="sm" aria-expanded={expanded} aria-label={`${expanded?"Recolher":"Expandir"} atendentes da fila ${queue.name}`} onClick={()=>setExpandedQueue(expanded?null:queue.id)}>{assigned.length}<span className="md:hidden">{assigned.length===1?" ramal":" ramais"}</span> <ChevronDown size={16} className={expanded?"rotate-180 transition-transform":"transition-transform"}/></AdminButton>
                :<>{assigned.length}<span className="md:hidden">{assigned.length===1?" ramal":" ramais"}</span></>}</td>
              <td><div className="flex flex-col items-start gap-1">{!queue.enabled&&<PbxStatus tone="neutral">Desativada</PbxStatus>}<PbxSyncStatus status={queue.provisioning_status}/></div></td>
              {canManage&&<td><div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                <AdminButton size="sm" variant="secondary" disabled={saving||queue.provisioning_status==="pending"} onClick={()=>setReceptionQueue(queue.id)}><Settings2 size={14}/> Recepção</AdminButton>
                <AdminButton size="sm" variant="tertiary" disabled={saving||queue.provisioning_status==="pending"} onClick={()=>beginEdit(queue)}><Pencil size={14}/> Editar</AdminButton>
                <AdminButton size="sm" variant={queue.enabled?"quaternary":"success"} disabled={saving||queue.provisioning_status==="pending"} onClick={()=>setConfirmQueue(queue)}><Power size={14}/> {queue.enabled?"Desativar":"Ativar"}</AdminButton>
                <AdminButton size="sm" variant="quaternary" aria-label="Excluir fila" title={queue.enabled?"Desative a fila antes de excluir":queue.provisioning_status!=="applied"?"Aguarde a sincronização da desativação":"Excluir fila"} disabled={saving} onClick={()=>{if(queue.enabled||queue.provisioning_status!=="applied"){setNotice("");setError("Desative a fila e aguarde a sincronização antes de excluir.");return;}setDeleteQueue(queue);}}><Trash2 size={14}/> Excluir</AdminButton>
                {queue.provisioning_status==="failed"&&<AdminButton size="sm" variant="secondary" disabled={saving} onClick={()=>void retry(queue)}><RefreshCw size={14}/> Repetir</AdminButton>}
              </div></td>}
            </tr>
            {monitoring&&expanded&&<tr><td colSpan={canManage?5:4}><div className="space-y-3">
              <QueueLiveDetails status={live.items[queue.id]} now={live.now} compact hideMembers/>
              <UnionPbxMemberAvailability queueId={queue.id}
                members={assigned.map(id=>extensionById.get(id)).filter((item):item is PbxExtension=>Boolean(item)).map(item=>({id:item.id,number:item.number,name:item.display_name,remoteEligible:item.is_managed&&Boolean(item.employee_id)&&item.desired_enabled&&item.provisioning_status==="applied"}))}
                controls={live.controls} status={live.items[queue.id]} now={live.now} ready={live.ready} busy={saving}
                onChange={(extensionId,paused)=>setMemberPaused(queue.id,extensionId,paused)}
                remoteCommands={remote.rows} remoteReady={remote.ready} onRemote={(id,action)=>setMemberConnection(queue.id,id,action)} />
            </div></td></tr>}
          </Fragment>;
        })}</tbody>
      </table></div>}
      </PbxSection>
      <PbxSettingsFooter>{!wizard&&<AdminButton variant="secondary" onClick={onBack} disabled={saving}>Fechar</AdminButton>}{canManage&&<AdminButton onClick={beginNew} disabled={saving||loading}><Plus size={16}/> Nova fila</AdminButton>}</PbxSettingsFooter>
    </section>}
    {deleteQueue&&<PbxActionConfirmation title="Excluir fila" description={`Excluir definitivamente a fila ${deleteQueue.test_extension} · ${deleteQueue.name}? O histórico de chamadas será preservado. Filas vinculadas a um fluxo ou rota não podem ser excluídas.`} confirmLabel="Excluir" destructive onCancel={()=>setDeleteQueue(null)} onConfirm={()=>removeQueue(deleteQueue)}/>}
    {confirmQueue&&<PbxActionConfirmation title={confirmQueue.enabled?"Desativar fila":"Ativar fila"} description={`Deseja ${confirmQueue.enabled?"desativar":"ativar"} a fila ${confirmQueue.test_extension} · ${confirmQueue.name}? A mudança será sincronizada com a central.`} confirmLabel={confirmQueue.enabled?"Desativar":"Ativar"} destructive={confirmQueue.enabled} onCancel={()=>setConfirmQueue(null)} onConfirm={()=>changeEnabled(confirmQueue)}/>}
  </div>;
}
