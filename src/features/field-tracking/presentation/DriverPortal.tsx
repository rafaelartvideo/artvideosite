import {useEffect,useMemo,useState,lazy,Suspense} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {House,Route,Wallet,CarFront,MapPin,Camera,CheckCircle2,Flag,Truck,ClipboardCheck,History,Download,Video} from "lucide-react";
import {useAuth} from "@/lib/auth";
import {supabase} from "@/lib/supabase";
import {AdminButton,AdminCard,AdminDialog} from "@/shared/ui/admin/AdminLayout";
import {OperationalShell,OperationalLoading,useOperationalManifest,type OperationalTab} from "@/shared/ui/operational/OperationalShell";
import {systemErrorMessage} from "@/shared/domain/error-message";
import {formatCurrency} from "@/shared/domain/formatters";
import {driverPortalContext,driverTrip,startDisplacement,closeDriverShift,beginDriverJourney,recordDeliveryPayment,driverDeliveryTerms,type DriverPortalContext} from "../infrastructure/driver-portal.repository";
import {myShiftJobs} from "../infrastructure/logistics-pilot.repository";
import {listRoutePlans,planDestination} from "../infrastructure/logistics-routes.repository";
import {advanceJob,jobReference,type LogisticsJob,type JobStatus} from "../infrastructure/logistics-jobs.repository";
import {EvidenceFileField} from "./EvidenceFileField";
import {DriverPaymentFields,emptyDriverPayment,type DriverPaymentForm} from "./DriverPaymentFields";
import {driverPaymentError} from "@/features/orders/domain/delivery-payment.mjs";
import {googleNavigationUrl} from "../domain/navigation-links.mjs";
import {summarizeFieldTrip,currentSpeedKmh} from "../domain/field-trip.mjs";
import {LogisticsJobTools} from "./LogisticsJobTools";
import {Expenses} from "./LogisticsPilotWorkspace";
import {DriverClosedHistory} from "./ClosedJourneyHistory";
import {TraccarJourneyStatus} from "./DriverTraccarSetup";
import {DriverGpsStatus,requestDriverPosition} from "./DriverJourneyGps";
import {DriverDeliveryLabel,DriverJobEquipment} from "./DriverDeliveryLabel";
import {uploadEvidence,prepareEvidencePhoto,prepareEvidenceVideo,isEvidenceVideoFile} from "../infrastructure/logistics-evidence.repository";
const JourneyMap=lazy(()=>import("./JourneyMap"));
type Tab="home"|"route"|"expenses"|"vehicle"|"history";
const tabs:OperationalTab<Tab>[]=[{id:"home",label:"Início",icon:House},{id:"route",label:"Rota",icon:Route},{id:"expenses",label:"Despesas",icon:Wallet},{id:"vehicle",label:"Veículo",icon:CarFront},{id:"history",label:"Histórico",icon:History}];
const field="w-full rounded-lg border border-border bg-background px-3 py-3 text-base text-foreground";
const fmt=(n:number)=>n.toLocaleString("pt-BR",{maximumFractionDigits:1});
const time=(s:string|null|undefined)=>s?new Date(s).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"}):"Sem horário";
const jobWindow=(j:LogisticsJob)=>j.window_start?time(j.window_start)+(j.window_end?" – "+time(j.window_end):""):"Sem horário";
const duration=(ms:number)=>{const m=Math.max(0,Math.floor(ms/60000));return Math.floor(m/60)+"h "+String(m%60).padStart(2,"0")+"min";};
const complete=(j:LogisticsJob)=>["collected","received","delivered","cancelled"].includes(j.status);
const labels:Record<JobStatus,string>={requested:"Solicitada",assigned:"Aguardando início",loaded:"Carregada",arrived:"No cliente",collected:"Coletada · falta receber na assistência",received:"Recebida",delivered:"Entregue",cancelled:"Cancelada"};
const nextStatus=(j:LogisticsJob):JobStatus|null=>j.kind==="pickup"?(["assigned","arrived"].includes(j.status)?"collected":null):(["assigned","loaded","arrived"].includes(j.status)?"delivered":null);
const actions:Partial<Record<JobStatus,string>>={collected:"Confirmar coleta",delivered:"Confirmar entrega"};
function GoogleMapsMark(){return <svg aria-hidden="true" width="18" height="20" viewBox="0 0 24 28" fill="none"><path fill="#4285F4" d="M12 0a10 10 0 0 1 10 10c0 5-6 10-10 18-3-6-10-13-10-18A10 10 0 0 1 12 0Z"/><path fill="#34A853" d="M4 4a10 10 0 0 0-2 6c0 3 2 6 5 10l10-10L4 4Z"/><path fill="#FBBC04" d="M12 28c4-8 10-13 10-18a10 10 0 0 0-2-6L7 20l5 8Z"/><path fill="#EA4335" d="M4 4a10 10 0 0 1 15-1L9 13 4 4Z"/><circle cx="12" cy="10" r="4" fill="white"/></svg>}
const name=(j:LogisticsJob)=>(j.kind==="pickup"?"Coleta":"Entrega")+" · "+jobReference(j);
export function DriverPortal(){
 const {activeOrganizationId,employee,user,hasPermission,hasModule,signOut,organizations,setActiveOrganization}=useAuth();
 const dedicatedHost=window.location.hostname==="motorista.unionworld.com.br";
 useOperationalManifest("Union World · Motorista",dedicatedHost?"/motorista-app.webmanifest":"/motorista.webmanifest");
 const [tab,setTab]=useState<Tab>("home");
 const qc=useQueryClient();
 const allowed=Boolean(activeOrganizationId&&user?.id&&employee?.id&&employee?.is_active!==false&&hasModule("field_tracking")&&hasPermission("field_tracking.share"));
 const org=activeOrganizationId??"";
 const q=useQuery({queryKey:["driver-portal",org,user?.id],queryFn:()=>driverPortalContext(org),enabled:allowed,staleTime:0,refetchInterval:15000,refetchIntervalInBackground:false,refetchOnWindowFocus:"always",refetchOnReconnect:"always",retry:false});
 const activeShiftId=q.data?.shift.id;
 // Listen even before a journey exists. RLS restricts visible rows to this driver.
 useEffect(()=>{
  if(!allowed)return;
  let disposed=false;let timer:ReturnType<typeof setTimeout>|undefined;
  const refresh=()=>{if(disposed||timer!==undefined)return;timer=setTimeout(()=>{
   timer=undefined;if(disposed)return;
   void qc.invalidateQueries({queryKey:["driver-portal",org,user?.id]});
   void qc.invalidateQueries({queryKey:["driver-closed-history",org,user?.id]});
   if(activeShiftId){
    void qc.invalidateQueries({queryKey:["logistics-route-plans",org,activeShiftId]});
    void qc.invalidateQueries({queryKey:["logistics-my-jobs",org,activeShiftId]});
   }
  },250);};
  const channel=supabase.channel("driver-schedule:"+org+":"+user?.id+":"+(activeShiftId||"idle"));
  for(const event of ["INSERT","UPDATE"] as const){
   channel.on("postgres_changes",{event,schema:"public",table:"logistics_shifts",filter:"organization_id=eq."+org},refresh);
   if(activeShiftId){
    channel.on("postgres_changes",{event,schema:"public",table:"logistics_route_plans",filter:"shift_id=eq."+activeShiftId},refresh);
    channel.on("postgres_changes",{event,schema:"public",table:"logistics_jobs",filter:"shift_id=eq."+activeShiftId},refresh);
   }
  }
  channel.subscribe(status=>{if(status==="SUBSCRIBED")refresh();});
  const visible=()=>{if(document.visibilityState==="visible")refresh();};
  document.addEventListener("visibilitychange",visible);
  window.addEventListener("online",refresh);
  return()=>{disposed=true;if(timer!==undefined)clearTimeout(timer);document.removeEventListener("visibilitychange",visible);window.removeEventListener("online",refresh);void supabase.removeChannel(channel);};
 },[allowed,org,user?.id,activeShiftId,qc]);
 const companyOptions=organizations.filter(o=>o.is_direct_member||o.organization_id===org);
 const company=<select aria-label="Empresa" className="w-full min-w-0 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-semibold text-foreground" value={org} onChange={e=>void setActiveOrganization(e.target.value)}>{companyOptions.map(o=><option key={o.organization_id} value={o.organization_id}>{o.organization_name}</option>)}</select>;
 return <OperationalShell compact title="Painel do motorista" subtitle={employee?.full_name??undefined} tabs={tabs} active={tab} onChange={t=>{setTab(t);window.scrollTo({top:0});}} company={companyOptions.length?company:undefined} headerActions={allowed&&dedicatedHost?<DriverInstallButton/>:undefined} onSignOut={()=>void signOut()}>
 {allowed&&!dedicatedHost&&<a href="https://motorista.unionworld.com.br/" target="_blank" rel="noopener noreferrer" className="rounded-lg border border-border px-3 py-2 text-sm font-semibold text-primary">Novo endereço do painel do motorista</a>}
 {allowed&&tab==="home"&&q.data?.tracker?.provider==="traccar_client"&&<TraccarJourneyStatus org={org} shiftId={q.data.shift.id} pending={Boolean(q.data.shift.start_pending)} tracker={q.data.tracker} refresh={()=>void q.refetch()}/>}
 {allowed&&tab==="home"&&q.data&&q.data.tracker?.provider!=="traccar_client"&&(!q.data.tracker?.phone_tracking||q.data.shift.start_pending)&&<DriverStartGps tracker={q.data.tracker} pending={Boolean(q.data.shift.start_pending)} refresh={()=>void q.refetch()}/>}
 {allowed&&q.data&&!q.data.shift.start_pending&&q.data.tracker?.phone_tracking&&<DriverGpsStatus key={org+":"+q.data.shift.id} org={org} shiftId={q.data.shift.id} visible={tab==="home"}/>}
 {!allowed?<div className="py-8 text-center text-sm text-muted-foreground">Seu acesso não está habilitado para o painel do motorista. Solicite à gestão a permissão de compartilhamento de localização.</div>:tab==="history"?<DriverClosedHistory key={org+":"+user?.id} org={org} userId={user!.id}/>:q.isPending?<OperationalLoading/>:q.isError&&!q.data?<div className="space-y-3 py-8 text-center"><p>Não foi possível consultar a jornada.</p><AdminButton onClick={()=>void q.refetch()}>Tentar novamente</AdminButton></div>:!q.data?<DriverIdle tab={tab} onTab={setTab}/>:q.data.shift.start_pending?<DriverWaiting key={org+":"+q.data.shift.id} org={org} context={q.data} tab={tab} onStarted={()=>{setTab("home");void q.refetch();void qc.invalidateQueries({queryKey:["driver-trip",org,q.data!.shift.id]});void qc.invalidateQueries({queryKey:["logistics-route-plans",org,q.data!.shift.id]});}}/>:<DriverDay key={org+":"+q.data.shift.id} org={org} context={q.data} tab={tab} onTab={t=>{setTab(t);window.scrollTo({top:0});}} onClosed={()=>{qc.setQueryData(["driver-portal",org,user?.id],null);void q.refetch();void qc.invalidateQueries({queryKey:["driver-closed-history",org,user?.id]});}} refresh={()=>{void q.refetch();void qc.invalidateQueries({queryKey:["driver-closed-history",org,user?.id]});}}/>}
 </OperationalShell>;
}
type DriverInstallEvent=Event&{prompt:()=>Promise<void>;userChoice:Promise<{outcome:string}>};
function DriverInstallButton(){
 const [event,setEvent]=useState<DriverInstallEvent|null>(null);
 const [standalone,setStandalone]=useState(()=>window.matchMedia("(display-mode: standalone)").matches||Boolean((navigator as Navigator&{standalone?:boolean}).standalone));
 const [showHelp,setShowHelp]=useState(false);
 useEffect(()=>{const onPrompt=(e:Event)=>{e.preventDefault();setEvent(e as DriverInstallEvent);};const onInstalled=()=>{setStandalone(true);setEvent(null);};window.addEventListener("beforeinstallprompt",onPrompt);window.addEventListener("appinstalled",onInstalled);return()=>{window.removeEventListener("beforeinstallprompt",onPrompt);window.removeEventListener("appinstalled",onInstalled);};},[]);
 if(standalone)return null;
 return <><button className="grid size-10 place-items-center rounded-lg hover:bg-muted" type="button" aria-label="Instalar painel" title="Instalar painel" onClick={()=>{if(!event){setShowHelp(true);return;}void event.prompt().then(()=>event.userChoice).then(result=>{if(result.outcome==="accepted")setStandalone(true);}).catch(()=>setShowHelp(true)).finally(()=>setEvent(null));}}><Download size={20}/></button>
 <AdminDialog open={showHelp} onClose={()=>setShowHelp(false)} title="Instalar painel" className="max-w-sm" footer={<AdminButton variant="secondary" onClick={()=>setShowHelp(false)}>Fechar</AdminButton>}><p className="text-sm text-muted-foreground">Android: menu do navegador → Instalar aplicativo ou Adicionar à tela inicial. iPhone: Safari → Compartilhar → Adicionar à Tela de Início. No computador, use a opção de instalação do navegador, quando disponível.</p></AdminDialog></>;
}
function DriverIdle({tab,onTab}:{tab:Tab;onTab:(t:Tab)=>void}){
 const states={home:{title:"Nenhuma jornada aberta",description:"Aguardando a abertura de uma jornada pela gestão. O GPS do painel fica desligado fora da jornada. Se usar o Traccar Client, mantenha o serviço parado.",icon:Truck},route:{title:"Rota",description:"As paradas e os destinos serão exibidos quando uma jornada for aberta.",icon:Route},expenses:{title:"Despesas",description:"Abra uma jornada para registrar despesas. Consulte os lançamentos anteriores no histórico.",icon:Wallet},vehicle:{title:"Veículo",description:"Nenhum veículo vinculado a uma jornada ativa. Consulte os veículos das jornadas anteriores no histórico.",icon:CarFront},history:{title:"Histórico",description:"Consulte suas jornadas encerradas.",icon:History}};
 const {title,description,icon:Icon}=states[tab];
 return <><h2 className="text-lg font-semibold">{tab==="home"?"Visão geral":title}</h2><div className="flex min-h-52 flex-1 flex-col items-center justify-center gap-3 px-4 py-8 text-center"><Icon size={36} className="text-muted-foreground"/>{tab==="home"&&<h3 className="font-semibold">{title}</h3>}<p className="max-w-sm text-sm text-muted-foreground">{description}</p><AdminButton variant="secondary" onClick={()=>onTab("history")}>Histórico de jornadas</AdminButton></div></>;
}
function freshGps(stamp:string|null|undefined,now=Date.now()){const lag=now-Date.parse(stamp??"");return Number.isFinite(lag)&&lag>=-30000&&lag<=120000;}
function canStartGps(tracker:DriverPortalContext["tracker"],now=Date.now()){return Boolean(tracker?.is_active&&(tracker.phone_tracking||freshGps(tracker.last_seen_at,now)&&(tracker.provider==="traccar_client"||tracker.is_sharing&&freshGps(tracker.last_recorded_at,now)&&tracker.latitude!=null&&tracker.longitude!=null)));}
function DriverStartGps({tracker,pending,refresh}:{tracker:DriverPortalContext["tracker"];pending:boolean;refresh:()=>void}){
 const [now,setNow]=useState(Date.now());useEffect(()=>{const t=setInterval(()=>setNow(Date.now()),5000);return()=>clearInterval(t);},[]);
 const native=Boolean(pending&&tracker?.phone_tracking),live=Boolean(tracker?.is_active&&freshGps(tracker.last_seen_at,now)&&tracker.is_sharing&&freshGps(tracker.last_recorded_at,now));
 return <AdminCard className="flex items-center justify-between gap-2 p-2.5"><div><p className="text-xs font-medium text-muted-foreground">GPS</p><span className={"text-xs font-semibold "+(live?"text-emerald-600 dark:text-emerald-300":"text-amber-700 dark:text-amber-300")}>{native?"Será verificado ao iniciar":live?"Conectado":tracker?"Sem sinal recente":"Rastreador não vinculado"}</span></div>{!native&&!live&&<AdminButton size="sm" variant="secondary" onClick={refresh}>Verificar</AdminButton>}</AdminCard>;
}
function DriverWaiting({org,context,tab,onStarted}:{org:string;context:DriverPortalContext;tab:Tab;onStarted:()=>void}){
 const {shift,vehicle}=context;
 const [gpsNow,setGpsNow]=useState(Date.now());useEffect(()=>{const t=setInterval(()=>setGpsNow(Date.now()),5000);return()=>clearInterval(t);},[]);
 const gpsReady=canStartGps(context.tracker,gpsNow);
 const [busy,setBusy]=useState(false),[error,setError]=useState("");
 const jobs=useQuery({queryKey:["logistics-my-jobs",org,shift.id],queryFn:()=>myShiftJobs(org,shift.id),retry:false,refetchInterval:30000,refetchIntervalInBackground:false,refetchOnWindowFocus:"always",refetchOnReconnect:"always",staleTime:10000});
 const plans=useQuery({queryKey:["logistics-route-plans",org,shift.id],queryFn:()=>listRoutePlans(org,shift.id),retry:false,refetchInterval:30000,refetchIntervalInBackground:false,refetchOnWindowFocus:"always",refetchOnReconnect:"always",staleTime:10000});
 const order=plans.data?.[0]?.stops.map(s=>s.id)??[];
 const waitingPlan=plans.data?.[0];const plannedDeparture=waitingPlan?.planned_departure??shift.planned_start_at;const waitingDestination=waitingPlan?planDestination(waitingPlan):null;
 const rows=[...(jobs.data??[])].filter(j=>j.status!=="cancelled").sort((a,b)=>(order.includes(a.id)?order.indexOf(a.id):999)-(order.includes(b.id)?order.indexOf(b.id):999));
 const start=async()=>{if(busy||!canStartGps(context.tracker))return;setBusy(true);setError("");try{const position=context.tracker?.phone_tracking?await requestDriverPosition():undefined;await beginDriverJourney(org,shift.id,position);onStarted();}catch(e){setError(systemErrorMessage(e));setBusy(false);}};
 return <>{tab==="home"&&<AdminCard className="space-y-2.5 p-3"><div className="flex items-center gap-2.5"><div className="grid size-9 shrink-0 place-items-center rounded-lg bg-amber-500/10 text-amber-600"><CarFront size={20}/></div><div className="min-w-0 flex-1"><h2 className="font-bold">{vehicle.name}</h2><p className="text-xs text-muted-foreground">{vehicle.plate}</p></div><span className="rounded-full bg-amber-500/10 px-2 py-1 text-xs font-semibold text-amber-700 dark:text-amber-300">Em espera</span></div>
 <div className="grid grid-cols-2 gap-2 border-t border-border pt-2 text-xs"><div className="min-w-0"><p className="text-muted-foreground">Saída prevista</p><strong>{plannedDeparture?new Date(plannedDeparture).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"}):"Não informada"}</strong></div><div className="min-w-0"><p className="text-muted-foreground">Operações</p><strong>{jobs.isSuccess?rows.length:"—"}</strong></div>{waitingDestination&&waitingDestination.mode!=="none"&&<div className="col-span-2 min-w-0"><p className="text-muted-foreground">Destino final</p><strong className="break-words">{waitingDestination.mode==="address"?waitingDestination.name:"Origem da jornada"}</strong></div>}</div>
 <details className="text-xs text-muted-foreground"><summary className="w-fit cursor-pointer font-medium">Orientações da jornada</summary><p className="mt-1">Confira as operações antes de sair. Tempo e distância começam a contar ao iniciar. {context.tracker?.phone_tracking?"Autorize a localização precisa.":context.tracker?.provider==="traccar_client"?"Mantenha o rastreamento ativo no aplicativo GPS.":"A posição vem do rastreador vinculado."} {waitingPlan?.origin_mode==="gps"?"A origem será registrada pelo GPS ao iniciar.":""}</p></details>
 <AdminButton className="min-h-11 w-full" loading={busy} disabled={busy||!gpsReady||jobs.isPending||jobs.isError||plans.isPending||plans.isError} onClick={()=>void start()}><Flag size={17}/> Iniciar jornada</AdminButton>
 {!gpsReady&&<p className="text-xs text-amber-700 dark:text-amber-300">Aguardando conexão GPS para iniciar.</p>}{error&&<p role="alert" className="text-xs text-red-600">{error}</p>}</AdminCard>}
 {tab==="route"&&<><h2 className="text-lg font-semibold">Rota planejada</h2><Suspense fallback={<OperationalLoading/>}><JourneyMap org={org} shiftId={shift.id} jobs={rows} tracker={context.tracker??undefined}/></Suspense></>}
 {(tab==="home"||tab==="route")&&<AdminCard className="space-y-2 p-3"><div className="flex items-center justify-between gap-2"><h2 className="text-sm font-semibold">Operações planejadas</h2>{jobs.isSuccess&&<span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">{rows.length}</span>}</div>{jobs.isPending||plans.isPending?<OperationalLoading/>:jobs.isError||plans.isError?<div className="space-y-2"><p className="text-sm text-muted-foreground">Não foi possível consultar as operações.</p><AdminButton variant="secondary" onClick={()=>{void jobs.refetch();void plans.refetch();}}>Tentar novamente</AdminButton></div>:!rows.length?<p className="text-sm text-muted-foreground">Nenhuma operação atribuída.</p>:rows.map(j=><div key={j.id} className="space-y-1.5 rounded-lg border border-border p-2.5"><div className="flex flex-wrap items-center justify-between gap-1"><strong className={"text-xs "+(j.kind==="delivery"?"text-emerald-600 dark:text-emerald-300":"text-primary")}>{name(j)}</strong><span className="text-xs text-muted-foreground">{jobWindow(j)}</span></div><p className="break-words text-sm font-semibold">{j.pickup_contact||context.contacts.find(x=>x.id===j.id)?.name||"Cliente não informado"}</p><p className="flex gap-1.5 break-words text-xs text-muted-foreground"><MapPin size={14} className="mt-0.5 shrink-0"/><span className="min-w-0">{j.address}</span></p>{!complete(j)&&<DriverJobEquipment org={org} jobId={j.id} fallback={j.pickup_equipment||context.contacts.find(x=>x.id===j.id)?.equipment}/>}{j.kind==="delivery"&&!complete(j)&&<DriverDeliveryLabel org={org} jobId={j.id}/>}</div>)}</AdminCard>}
 {tab==="expenses"&&<><h2 className="text-lg font-semibold">Despesas</h2><div className="flex min-h-48 flex-1 flex-col items-center justify-center gap-2 p-4 text-center"><Wallet size={32} className="text-muted-foreground"/><p className="text-sm text-muted-foreground">Inicie a jornada para registrar despesas.</p></div></>}
 {tab==="vehicle"&&<><h2 className="text-lg font-semibold">Veículo</h2><AdminCard className="space-y-2 p-3"><div className="flex items-center gap-2"><CarFront size={24} className="shrink-0 text-primary"/><div><strong>{vehicle.name}</strong><p className="text-xs text-muted-foreground">{vehicle.plate}</p></div></div><p className="text-sm text-muted-foreground">{vehicle.brand} {vehicle.model}</p></AdminCard></>}</>;
}
function DriverDay({org,context,tab,onTab,refresh,onClosed}:{org:string;context:DriverPortalContext;tab:Tab;onTab:(t:Tab)=>void;refresh:()=>void;onClosed:()=>void}){
 const {shift,vehicle,tracker,contacts,displacements}=context;
 const qc=useQueryClient();
 const jobs=useQuery({queryKey:["logistics-my-jobs",org,shift.id],queryFn:()=>myShiftJobs(org,shift.id),retry:false,refetchInterval:30000,refetchIntervalInBackground:false,refetchOnWindowFocus:"always",refetchOnReconnect:"always",staleTime:10000});
 const plans=useQuery({queryKey:["logistics-route-plans",org,shift.id],queryFn:()=>listRoutePlans(org,shift.id),retry:false,refetchInterval:30000,refetchIntervalInBackground:false,refetchOnWindowFocus:"always",refetchOnReconnect:"always",staleTime:10000});
 const trip=useQuery({queryKey:["driver-trip",org,shift.id,shift.tracker_id],queryFn:()=>driverTrip(org,shift.id),enabled:tab==="home"||tab==="route"||tab==="vehicle",staleTime:120000,refetchInterval:120000,refetchIntervalInBackground:false,retry:false,refetchOnWindowFocus:false});
 const gps=useMemo(()=>trip.data?summarizeFieldTrip(trip.data.points):null,[trip.data]);
 const [now,setNow]=useState(Date.now());
 useEffect(()=>{const id=window.setInterval(()=>setNow(Date.now()),15000);return()=>window.clearInterval(id);},[]);
 const [selected,setSelected]=useState<LogisticsJob|null>(null),[person,setPerson]=useState(""),[notes,setNotes]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [proof,setProof]=useState<File|null>(null),[proofUploaded,setProofUploaded]=useState(false),[payment,setPayment]=useState<File|null>(null),[paymentUploaded,setPaymentUploaded]=useState(false);
 const [returnOpen,setReturnOpen]=useState(false),[cargo,setCargo]=useState(false),[damage,setDamage]=useState("");
 const [paid,setPaid]=useState<DriverPaymentForm>(emptyDriverPayment(null)),[paidOp,setPaidOp]=useState("");
 const status=selected?nextStatus(selected):null,requiresPerson=Boolean(status),requiresProof=status==="collected"||status==="delivered",requiresPayment=status==="delivered"&&Boolean(selected?.collect_payment);
 const paymentProblem=requiresPayment?driverPaymentError(selected,paid):"";
 const terms=useQuery({queryKey:["driver-portal-terms",org,jobs.dataUpdatedAt],queryFn:()=>driverDeliveryTerms(org),enabled:Boolean(jobs.data?.some(job=>job.collect_payment)),placeholderData:previous=>previous});
 const reload=async()=>{await Promise.all([jobs.refetch(),plans.refetch(),qc.invalidateQueries({queryKey:["driver-portal",org]}),qc.invalidateQueries({queryKey:["logistics-jobs",org]})]);};
 const act=async(fn:()=>Promise<unknown>,after?:()=>void)=>{if(busy)return;setBusy(true);setError("");try{await fn();after?.();await reload();}catch(e){setError(systemErrorMessage(e));void reload().catch(()=>{});}finally{setBusy(false);}};
 const select=(j:LogisticsJob)=>{setSelected(j);setPerson("");setNotes("");setProof(null);setProofUploaded(false);setPayment(null);setPaymentUploaded(false);setPaid(emptyDriverPayment(j));setPaidOp(crypto.randomUUID());setError("");};
 const confirm=()=>{if(!selected||!status||!person.trim()||(!proof&&!proofUploaded)||(requiresPayment&&!paid.requestConfirmation&&!payment&&!paymentUploaded)||paymentProblem)return;void act(async()=>{
  const job=selected;
  // Prepara antes de avançar, para que um arquivo inválido nunca registre a etapa.
  const prepared=proof&&!proofUploaded?(isEvidenceVideoFile(proof)?await prepareEvidenceVideo(proof):await prepareEvidencePhoto(proof)):null;
  if(prepared){await uploadEvidence(org,job.id,"photo",prepared);setProofUploaded(true);void qc.invalidateQueries({queryKey:["logistics-evidence",org,job.id]});}
  if(requiresPayment&&payment&&!paymentUploaded){await uploadEvidence(org,job.id,"payment",await prepareEvidencePhoto(payment));setPaymentUploaded(true);}
  // O recebimento vai antes da confirmação; repetir com a mesma operação não duplica.
  if(requiresPayment&&job.payment_amount!=null&&paid.method)await recordDeliveryPayment(org,job.id,paidOp,{method:paid.method.id,amount:Number(paid.amount),installments:paid.installments,condition:paid.condition,seenAmount:Number(job.payment_amount),seenCash:job.payment_cash_amount!=null?Number(job.payment_cash_amount):null,seenMax:job.payment_max_installments??1,...(paid.requestConfirmation?{confirmationReason:paid.confirmationReason,confirmationDetail:paid.confirmationDetail}:{})});
  await advanceJob(org,job,status,{recipient:person.trim(),...(notes.trim()?{notes:notes.trim()}:{})});
 },()=>setSelected(null));};
 const list=(jobs.data?.slice(0,200)??[]).map(job=>({...job,...terms.data?.[job.id]})),plan=plans.data?.[0];
 const destination=plan?planDestination(plan):null;
 const finalPoint=destination?.mode==="address"?destination:destination?.mode==="origin"&&plan?(plan.origin_lat!=null&&plan.origin_lon!=null?{latitude:plan.origin_lat,longitude:plan.origin_lon}:plan.origin_address):null;
 const order=plan?.stops.map(s=>s.id)??[];
 const ordered=[...list].sort((a,b)=>(order.includes(a.id)?order.indexOf(a.id):999)-(order.includes(b.id)?order.indexOf(b.id):999));
 const outdated=Boolean(plan?.stops.some(s=>{const j=list.find(x=>x.id===s.id);return j&&!complete(j)&&(Date.parse(s.window_start)!==Date.parse(j.window_start)||Date.parse(s.window_end)!==Date.parse(j.window_end));}));
 const next=ordered.find(j=>!complete(j)&&nextStatus(j)),done=ordered.filter(j=>complete(j)&&j.status!=="cancelled").length,total=ordered.filter(j=>j.status!=="cancelled").length,pending=ordered.filter(j=>!["received","delivered","cancelled"].includes(j.status));
 const speed=tracker?currentSpeedKmh(tracker,now):null;
 function renderJobCard(job:LogisticsJob,compact=false){
  const contact=contacts.find(c=>c.id===job.id),started=displacements.find(d=>d.job_id===job.id)?.started_at;
  const action=nextStatus(job);
  // Sem etapa própria: abrir a rota já registra a saída para o endereço.
  const depart=()=>{if(action&&job.status!=="arrived"&&!started)void startDisplacement(org,job.id).then(reload).catch(e=>setError(systemErrorMessage(e)));};
  const target=plan?.stops.find(s=>s.id===job.id);
  const destination=target&&target.latitude!=null&&target.longitude!=null?{latitude:target.latitude,longitude:target.longitude}:null;
  return <div className={"space-y-2.5 rounded-xl border border-border bg-card p-3 "+(compact?"":"shadow-sm")}>
   <div className="flex items-start justify-between gap-2"><div><p className="text-xs font-semibold text-muted-foreground">{job===next?"PRÓXIMA PARADA":"PARADA "+(ordered.indexOf(job)+1)}</p><h3 className="mt-1 text-base font-bold">{name(job)}</h3></div><span className="rounded-md bg-muted px-2 py-1 text-sm font-semibold">{jobWindow(job)}</span></div>
   <p className="text-xs font-medium text-muted-foreground">{started&&action&&job.status!=="arrived"?"Em deslocamento desde "+time(started):labels[job.status]}</p>
   {!complete(job)&&<><div className="space-y-1"><p className="break-words text-sm font-semibold">{job.pickup_contact||contact?.name||"Cliente não informado"}</p><p className="flex gap-1.5 text-xs text-muted-foreground"><MapPin size={14} className="mt-0.5 shrink-0"/><span className="min-w-0 break-words">{job.address}</span></p><DriverJobEquipment org={org} jobId={job.id} fallback={job.pickup_equipment||contact?.equipment}/></div>{job.kind==="delivery"&&<DriverDeliveryLabel org={org} jobId={job.id}/>}

   {destination?<div className="grid gap-2"><a className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border text-sm font-semibold" href={googleNavigationUrl(destination)} target="_blank" rel="noopener noreferrer" onClick={depart}><GoogleMapsMark/> Rota</a></div>:<div className="space-y-2"><p className="text-xs text-amber-700 dark:text-amber-300">Localização ainda não confirmada pela gestão. Confira o endereço antes de navegar.</p><a className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border text-sm font-semibold" href={"https://www.google.com/maps/search/?api=1&query="+encodeURIComponent(job.address)} target="_blank" rel="noopener noreferrer" onClick={depart}><GoogleMapsMark/> Rota</a></div>}
   {job.collect_payment&&<p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Pagamento na entrega{(job as {payment_settled?:boolean}).payment_settled?": OS já quitada, não cobre o cliente. Anexe o comprovante apresentado.":job.payment_amount!=null?" · A receber "+formatCurrency(job.payment_amount):": fotografe o comprovante."}</p>}
   {action&&<AdminButton className="min-h-12 w-full" disabled={busy} onClick={()=>select(job)}>{actions[action]}</AdminButton>}
   <LogisticsJobTools org={org} job={job}/></>}
  </div>;
 }
 const jobError=jobs.isError||plans.isError,loading=jobs.isPending||plans.isPending;
 return <>
 {(tab==="home"||tab==="route")&&error&&!selected&&!returnOpen&&<p role="alert" className="rounded-lg border border-red-300 bg-red-500/10 p-3 text-sm text-red-600">{error}</p>}
 {tab==="home"&&<><AdminCard className="space-y-2.5 p-3"><div className="flex items-center gap-2.5"><div className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><CarFront size={20}/></div><div className="min-w-0 flex-1"><h2 className="font-bold">{vehicle.name}</h2><p className="text-xs text-muted-foreground">{vehicle.plate} · Jornada em andamento</p></div><span className="rounded-full bg-primary/10 px-2 py-1 text-xs font-semibold text-primary">Em andamento</span></div>
 <div className="grid grid-cols-2 gap-2"><div className="rounded-lg bg-muted/50 p-3"><p className="text-xs text-muted-foreground">Distância GPS observada</p><strong className="text-lg">{gps&&trip.data&&trip.data.points.length>=2?fmt(gps.distanceKm)+" km":"—"}</strong>{(trip.data?.limited||Boolean(gps?.gaps))&&<p className="text-[10px] text-muted-foreground">Parcial · lacunas ou limite</p>}</div><div className="rounded-lg bg-muted/50 p-3"><p className="text-xs text-muted-foreground">Tempo de jornada</p><strong className="text-lg">{duration(now-Date.parse(shift.started_at))}</strong>{speed!=null&&<p className="text-xs text-muted-foreground">{speed} km/h</p>}</div></div>
 <div><div className="flex justify-between text-sm"><strong>Progresso da rota</strong><span>{done}/{total}</span></div><div className="mt-2 h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{width:(total?done/total*100:0)+"%"}}/></div></div></AdminCard>
 {loading?<OperationalLoading/>:jobError?<AdminCard className="p-4">Não foi possível consultar a rota. <AdminButton variant="secondary" onClick={()=>void reload()}>Tentar novamente</AdminButton></AdminCard>:next?renderJobCard(next):<AdminCard className="space-y-2 p-5 text-center"><CheckCircle2 size={32} className="mx-auto text-emerald-600"/><strong>{total?"Paradas atendidas":"Aguardando operações"}</strong><p className="text-sm text-muted-foreground">{pending.length?"Retorne à assistência para confirmar o recebimento.":"A gestão pode adicionar novas paradas."}</p><AdminButton variant="secondary" onClick={()=>onTab("route")}>Ver rota</AdminButton></AdminCard>}</>}
 {tab==="route"&&<><Suspense fallback={<OperationalLoading/>}><JourneyMap org={org} shiftId={shift.id} jobs={ordered} tracker={tracker??undefined} observed={gps?.segments} gpsPoints={trip.data?.points}/></Suspense><div className="flex items-center justify-between gap-2"><div><h2 className="text-lg font-bold">Rota da jornada</h2><p className="text-xs text-muted-foreground">{done} de {total} paradas atendidas</p></div></div>
 {!loading&&!jobError&&!plan&&<p className="text-sm text-muted-foreground">Sem roteiro salvo. Ordem de agendamento.</p>}{outdated&&<p role="alert" className="text-sm text-amber-600">Horários alterados. Confirme a sequência com a gestão.</p>}
 {loading?<OperationalLoading/>:jobError?<p role="alert">Rota indisponível.</p>:!ordered.length?<AdminCard className="p-4 text-sm">Nenhuma parada atribuída.</AdminCard>:ordered.map((j,i)=><div className="flex gap-3" key={j.id}><div className="flex w-6 shrink-0 flex-col items-center"><span className={"grid size-7 place-items-center rounded-full text-xs font-bold "+(complete(j)?"bg-emerald-500/10 text-emerald-600":"bg-primary/10 text-primary")}>{complete(j)?<CheckCircle2 size={17}/>:i+1}</span>{i<ordered.length-1&&<span className="mt-1 w-px flex-1 bg-border"/>}</div><div className="min-w-0 flex-1">{renderJobCard(j,true)}</div></div>)}
 {destination&&destination.mode!=="none"&&<AdminCard className="space-y-2 p-4"><p className="flex gap-2 font-semibold"><Flag size={18}/> Destino final · {destination.mode==="address"?destination.name:"Origem da jornada"}</p>{destination.mode==="address"&&<p className="text-sm text-muted-foreground">{destination.address}</p>}{finalPoint&&<a href={googleNavigationUrl(finalPoint)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-sm">Navegar para o destino final</a>}</AdminCard>}</>}
 {tab==="expenses"&&<Expenses org={org} shift={shift.id} allowFinance={false}/>}
 {tab==="vehicle"&&<><AdminCard className="space-y-3 p-4"><h2 className="font-bold">{vehicle.name} · {vehicle.plate}</h2><p className="text-sm text-muted-foreground">{vehicle.brand} {vehicle.model}</p><div className="grid grid-cols-2 gap-3 text-sm"><div><p className="text-xs text-muted-foreground">Distância GPS observada</p><strong>{gps&&trip.data&&trip.data.points.length>=2?fmt(gps.distanceKm)+" km":"—"}</strong></div><div><p className="text-xs text-muted-foreground">Consumo urbano previsto</p><strong>{vehicle.fuel_type==="gnv"?(vehicle.gnv_urban_kmm3!=null?fmt(Number(vehicle.gnv_urban_kmm3))+" km/m³":"—"):vehicle.urban_kml!=null?fmt(Number(vehicle.urban_kml))+" km/L":"—"}</strong></div></div>
 <div className="border-t border-border pt-3"><h3 className="flex items-center gap-2 text-sm font-semibold"><ClipboardCheck size={18}/> Checklist de saída</h3>{[["Pneus",shift.departure_checklist.tires],["Iluminação",shift.departure_checklist.lights],["Carga",shift.departure_checklist.cargo]].map(([label,ok])=><p key={String(label)} className="mt-2 flex items-center gap-2 text-sm"><CheckCircle2 size={16} className={ok?"text-emerald-600":"text-muted-foreground"}/>{String(label)} · {ok?"Conferido":"Não conferido"}</p>)}</div>
 <AdminButton variant="secondary" className="min-h-12 w-full" onClick={()=>onTab("expenses")}><Wallet size={18}/> Registrar combustível ou despesa</AdminButton>
 <AdminButton variant="primary" className="min-h-12 w-full" disabled={loading||jobError||pending.length>0||busy} onClick={()=>{setReturnOpen(true);setCargo(false);setDamage("");setError("");}}><Flag size={18}/> Encerrar jornada</AdminButton>
 {pending.length>0&&<p className="text-xs text-muted-foreground">Finalize todas as operações e confirme o recebimento na assistência antes de encerrar.</p>}</AdminCard></>}
 <AdminDialog open={Boolean(selected)} onClose={()=>{if(!busy){setSelected(null);setError("");}}} title={status?actions[status]:"Operação"} description={selected?name(selected):undefined} className="max-w-lg" minimizable={false} footer={<div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={()=>{setSelected(null);setError("");}}>Cancelar</AdminButton><AdminButton disabled={busy||!status||requiresPerson&&!person.trim()||requiresProof&&!proof&&!proofUploaded||requiresPayment&&!paid.requestConfirmation&&!payment&&!paymentUploaded||Boolean(paymentProblem)} loading={busy} onClick={confirm}>{status?actions[status]:"Confirmar"}</AdminButton></div>}>
 {selected&&<div className="space-y-3">{requiresPerson&&<label className="block text-xs font-semibold">{status==="delivered"?"Nome de quem recebeu":"Nome de quem entregou"}<input className={field} value={person} onChange={e=>setPerson(e.target.value)} maxLength={200} required/></label>}{requiresProof&&<div className="space-y-1.5"><p className="text-xs font-semibold">Foto ou vídeo de evidência {status==="delivered"?"da entrega":"da coleta"} *</p><input id="driver-operation-photo" type="file" accept="image/*" capture="environment" className="sr-only" disabled={busy||proofUploaded} onChange={e=>{const file=e.target.files?.[0];if(file)setProof(file);e.target.value="";}}/><input id="driver-operation-video" type="file" accept="video/mp4,video/quicktime,video/webm" capture="environment" className="sr-only" disabled={busy||proofUploaded} onChange={e=>{const file=e.target.files?.[0];if(file)setProof(file);e.target.value="";}}/><div className="grid grid-cols-2 gap-2"><label htmlFor="driver-operation-photo" className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-border p-2 text-sm font-medium"><Camera size={17}/>{proofUploaded?"Evidência registrada":proof&&!isEvidenceVideoFile(proof)?"Trocar foto":"Tirar foto"}</label><label htmlFor="driver-operation-video" className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-border p-2 text-sm font-medium"><Video size={17}/>{proof&&isEvidenceVideoFile(proof)&&!proofUploaded?"Trocar vídeo":"Gravar vídeo"}</label></div>{proof&&!proofUploaded&&<p className="break-all text-xs text-muted-foreground">{proof.name}</p>}<p className="text-xs text-muted-foreground">Registre uma imagem ou um vídeo de até 30 segundos que comprove a operação.</p></div>}{requiresPayment&&selected.payment_amount!=null&&<DriverPaymentFields org={org} job={selected} form={paid} onChange={setPaid} disabled={busy}/>}{requiresPayment&&paymentProblem&&paid.method&&<p role="alert" className="text-xs font-semibold text-destructive">{paymentProblem}</p>}{requiresPayment&&<EvidenceFileField id="driver-payment-proof" label={paid.requestConfirmation?"Comprovante de pagamento (opcional)":"Comprovante de pagamento"} file={payment} onChange={setPayment} disabled={busy||paymentUploaded}/>}<label className="block text-xs font-semibold">Observações (opcional)<textarea className={field} value={notes} maxLength={1000} onChange={e=>setNotes(e.target.value)}/></label>{error&&<p role="alert" className="text-sm text-red-600">{error}</p>}</div>}</AdminDialog>
 <AdminDialog open={returnOpen} onClose={()=>{if(!busy)setReturnOpen(false);}} title="Encerrar jornada" className="max-w-lg" minimizable={false} footer={<div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={()=>setReturnOpen(false)}>Cancelar</AdminButton><AdminButton disabled={busy||!cargo} loading={busy} onClick={()=>void act(()=>closeDriverShift(org,shift.id,null,cargo,damage),()=>{setReturnOpen(false);onClosed();})}>Encerrar</AdminButton></div>}>
 <div className="space-y-3"><p className="text-sm text-muted-foreground">O GPS do painel será desligado ao encerrar a jornada. Se usar o Traccar Client, pare o serviço no aplicativo. A distância registrada pelo GPS será salva automaticamente no histórico. Se houver lacunas, a medição será indicada como parcial.</p><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={cargo} onChange={e=>setCargo(e.target.checked)}/>Carga conferida no encerramento</label><label className="block text-sm">Avarias ou observações<textarea className={field} maxLength={1000} value={damage} onChange={e=>setDamage(e.target.value)}/></label>{error&&<p role="alert" className="text-sm text-red-600">{error}</p>}</div></AdminDialog>
 </>;
}
