import {useState,useEffect} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {AdminButton,AdminCard,AdminDialog} from "@/shared/ui/admin/AdminLayout";
import {FSelect} from "@/shared/ui/admin/AdminFormControls";
import {notifyAdmin} from "@/shared/ui/admin/AdminFeedback";
import {Radio,Smartphone,Copy,ExternalLink} from "lucide-react";
import {systemErrorMessage} from "@/shared/domain/error-message";
import {setupDriverTraccar,listFieldTrackingUnits,TRACCAR_INGEST_URL} from "../infrastructure/field-tracking.repository";
import type {FieldTrackingUnit} from "../domain/field-tracking";
import type {DriverPortalContext} from "../infrastructure/driver-portal.repository";
// Release fixa do aplicativo, publicada pelo fluxo build-motorista-apk.yml (independente do deploy do CRM).
export const UNION_MOTORISTA_APK_URL="https://github.com/rafaelartvideo/artvideosite/releases/download/union-motorista-app/UnionMotorista.apk";
const config=[["Precisão","Highest (máxima)"],["Distância","0 metros (Android)"],["Intervalo","30 segundos"],["Batimento parado","30 segundos"],["Detecção de parada","Desativada durante teste"],["Wake lock (Android)","Ativado"],["Armazenamento offline","Ativado"],["Permissão GPS","Sempre permitir / segundo plano"],["Bateria","Sem restrições para o Traccar"]];
export function DriverTraccarSetup({org,driverId,profileId,units,onChanged}:{org:string;driverId:string;profileId:string|null;units:FieldTrackingUnit[];onChanged:()=>void}){
 const qc=useQueryClient();
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[existing,setExisting]=useState(""),[rotate,setRotate]=useState(false);
 const [setup,setSetup]=useState<Awaited<ReturnType<typeof setupDriverTraccar>>|null>(null);
 const q=useQuery({queryKey:["driver-traccar-units",org],queryFn:()=>listFieldTrackingUnits(org),enabled:open,staleTime:15000,refetchInterval:open?15000:false,refetchIntervalInBackground:false,retry:false});
 const rows=q.data??units;const linked=profileId?rows.find(u=>u.linked_user_id===profileId&&u.unit_type==="device"&&u.tracking_provider==="traccar_client"&&u.is_active):undefined;
 const choices=rows.filter(u=>u.unit_type==="device"&&u.tracking_provider==="traccar_client"&&!u.linked_user_id&&u.is_active);
 const selected=rows.find(u=>u.id===(setup?.unit_id??linked?.id));const connected=Boolean(selected?.last_seen_at&&Date.now()-Date.parse(selected.last_seen_at)<120000);
 const copy=async(value:string)=>{try{await navigator.clipboard.writeText(value);notifyAdmin("Copiado.","success");}catch{notifyAdmin("Não foi possível copiar. Selecione o texto manualmente.","error");}};
 const save=async()=>{if(busy)return;setBusy(true);setError("");try{const result=await setupDriverTraccar(org,driverId,existing||null,rotate);setSetup(result);setRotate(false);await q.refetch();void qc.invalidateQueries({queryKey:["field-tracking-units",org]});onChanged();}catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 return <div className="space-y-2 border-t border-border pt-3"><div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="flex items-center gap-1.5 text-sm font-semibold"><Smartphone size={16}/> GPS do motorista</h3><p className="text-xs text-muted-foreground">{linked?"Celular vinculado":"Vinculado automaticamente pelo aplicativo ao iniciar a jornada"}</p></div><AdminButton variant="secondary" size="sm" disabled={!profileId} onClick={()=>{setOpen(true);setSetup(null);setExisting("");setRotate(false);setError("");}}>Configurar</AdminButton></div>
 <AdminDialog open={open} onClose={()=>{if(!busy){setOpen(false);setSetup(null);}}} title="GPS do motorista" description="O aplicativo Union World não exige cadastro. O Traccar Client externo é opcional." className="max-w-lg h-[min(640px,calc(100dvh-2rem))]" footer={<AdminButton variant="secondary" disabled={busy} onClick={()=>{setOpen(false);setSetup(null);}}>Fechar</AdminButton>}>
 <div className="space-y-3"><div className="space-y-1 rounded-lg border border-primary/30 bg-primary/5 p-3"><strong className="text-sm">Aplicativo Union World (recomendado)</strong><p className="text-xs text-muted-foreground">Aplicativo Android do Union World (módulo Motorista): jornadas, paradas, evidências e rastreamento próprio, que liga ao iniciar a jornada e desliga ao encerrar. Ele vincula o GPS sozinho; ao usá-lo, o identificador acima é substituído automaticamente.</p><a href={UNION_MOTORISTA_APK_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-semibold text-primary underline"><ExternalLink size={14}/> Baixar o aplicativo (APK)</a></div><a href="https://www.traccar.org/client/" target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-primary underline">Alternativa: instalar o Traccar Client (Android / iOS)</a>
 {!linked&&!setup&&<><FSelect label="Rastreador" value={existing} onChange={(e:any)=>setExisting(e.target.value)} options={[{value:"",label:"Criar novo rastreador"},...choices.map(u=>({value:u.id,label:u.name}))]}/><AdminButton loading={busy} disabled={busy} onClick={()=>void save()}>{existing?"Vincular existente":"Gerar identificação"}</AdminButton></>}
 {(linked||setup)&&<><div className="rounded-lg border border-border p-3 text-sm"><strong>{selected?.name??setup?.unit_name??linked?.name}</strong><p className={connected?"text-emerald-600":"text-muted-foreground"}>{connected?"Comunicação recente":"Aguardando comunicação"}</p>{selected?.last_seen_at&&<p className="text-xs text-muted-foreground">Último contato: {new Date(selected.last_seen_at).toLocaleString("pt-BR")}</p>}</div>
 <label className="block text-xs font-semibold">Server URL</label><div className="flex min-w-0 gap-2"><code className="min-w-0 flex-1 break-all rounded-lg bg-muted p-2 text-xs">{TRACCAR_INGEST_URL}</code><AdminButton variant="secondary" onClick={()=>void copy(TRACCAR_INGEST_URL)}><Copy size={15}/></AdminButton></div>
 {setup?.device_identifier?<><label className="block text-xs font-semibold">Device Identifier (copie agora)</label><div className="flex min-w-0 gap-2"><code className="min-w-0 flex-1 break-all rounded-lg bg-muted p-2 text-xs">{setup.device_identifier}</code><AdminButton variant="secondary" onClick={()=>void copy(setup.device_identifier!)}><Copy size={15}/></AdminButton></div></>:<p className="text-xs text-muted-foreground">Identificador existente: ••••••{selected?.traccar_unique_id_hint??setup?.identifier_hint??"—"}. O código completo é exibido somente ao gerar.</p>}
 {!setup?.device_identifier&&<>{rotate?<div className="space-y-2 rounded-lg border border-amber-500/30 p-3"><p className="text-xs">O código antigo deixará de funcionar. Atualize o aplicativo imediatamente.</p><div className="flex gap-2"><AdminButton variant="secondary" onClick={()=>setRotate(false)}>Cancelar</AdminButton><AdminButton loading={busy} onClick={()=>void save()}>Gerar novo código</AdminButton></div></div>:<AdminButton variant="secondary" onClick={()=>{setRotate(true);setExisting("");}}>Reconfigurar identificação</AdminButton>}</>}</>}
 <div className="space-y-1 rounded-lg border border-border p-3"><strong className="text-sm">Configuração sugerida</strong>{config.map(([k,v])=><div key={k} className="flex justify-between gap-3 border-t border-border py-1.5 text-xs"><span className="text-muted-foreground">{k}</span><span className="text-right">{v}</span></div>)}<p className="text-xs text-muted-foreground">Os nomes podem variar por versão e sistema. Ative o serviço no aplicativo. A posição do motorista será registrada somente no intervalo de uma jornada iniciada.</p></div>{error&&<p role="alert" className="text-sm text-red-600">{error}</p>}</div></AdminDialog></div>;
}
const TRACCAR_PLAY_STORE="https://play.google.com/store/apps/details?id=org.traccar.client";
const TRACCAR_CLIENT_SITE="https://www.traccar.org/client/";
// The current Android client registers this browsable scheme. Never send configuration or credentials.
const TRACCAR_OPEN_INTENT="intent://open/#Intent;scheme=org.traccar.client;package=org.traccar.client;S.browser_fallback_url="+encodeURIComponent(TRACCAR_PLAY_STORE)+";end";
export function TraccarJourneyStatus({pending,tracker,refresh}:{org:string;shiftId:string;pending:boolean;tracker:NonNullable<DriverPortalContext["tracker"]>;refresh:()=>void}){
 const [now,setNow]=useState(Date.now());
 useEffect(()=>{
  const tick=()=>setNow(Date.now());
  const t=setInterval(tick,5000);
  document.addEventListener("visibilitychange",tick);
  window.addEventListener("focus",tick);
  return()=>{clearInterval(t);document.removeEventListener("visibilitychange",tick);window.removeEventListener("focus",tick);};
 },[]);
 const fresh=(value:string|null)=>{const lag=now-Date.parse(value??"");return Number.isFinite(lag)&&lag>=-30000&&lag<=120000;};
 // Before departure the server records contact only, not driver coordinates.
 const live=tracker.is_active&&fresh(tracker.last_seen_at)&&(pending||(tracker.is_sharing&&fresh(tracker.last_recorded_at)));
 const android=/Android/i.test(navigator.userAgent);
 const stamp=pending?tracker.last_seen_at:tracker.last_recorded_at;
 return <AdminCard className="space-y-1.5 p-2.5">
  <div className="flex min-w-0 items-center justify-between gap-2" role="status">
   <div className="flex min-w-0 items-center gap-2"><Radio size={16} className={live?"shrink-0 text-emerald-600":"shrink-0 text-amber-500"}/><div className="min-w-0"><p className={"text-xs font-semibold "+(live?"text-emerald-600 dark:text-emerald-300":"text-amber-700 dark:text-amber-300")}>{live?"GPS conectado":"GPS sem sinal recente"}</p>{!live&&stamp&&<p className="text-[11px] text-muted-foreground">{pending?"Contato: ":"Posição: "}{new Date(stamp).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"})}</p>}</div></div>
   {!live&&android&&<AdminButton size="sm" onClick={()=>window.location.assign(TRACCAR_OPEN_INTENT)}><ExternalLink size={14}/> Abrir GPS</AdminButton>}
  </div>
  {!live&&<details className="text-xs text-muted-foreground"><summary className="w-fit cursor-pointer font-medium">Ajuda com a conexão</summary><p className="mt-1">Abra o aplicativo Union World no celular. Se usa o Traccar Client externo, ative o rastreamento nele e volte ao painel.</p><div className="mt-2 flex flex-wrap items-center gap-2"><a className="text-xs font-semibold text-primary underline" href={android?TRACCAR_PLAY_STORE:TRACCAR_CLIENT_SITE} target="_blank" rel="noopener noreferrer">Instalar aplicativo GPS</a><AdminButton size="sm" variant="secondary" onClick={refresh}>Verificar conexão</AdminButton></div></details>}
 </AdminCard>;
}
