import {JobDistances} from "./JourneyDistances";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/shared/ui/primitives/table";
import {LogisticsEquipmentDetails,useLogisticsEquipment} from "./LogisticsEquipmentDetails";
import { useLayoutEffect, useRef, useState } from "react";
import { Truck, History, Pencil, MapPin, RotateCcw, PackagePlus, PackageCheck, GripVertical, ChevronLeft, ChevronRight, UserRound, CircleCheck, CircleX, CircleHelp, CalendarClock, LoaderCircle, Images, AlertTriangle } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AdminButton, AdminCard, AdminDialog, AdminIconButton, Section, AdminCardToolbar, AdminCardHeader, AdminCardContent, AdminSectionEmpty } from "@/shared/ui/admin/AdminLayout";
import { STATUS_TONE_CLASSES, type StatusTone } from "@/shared/domain/status-tone";
import { Popover, PopoverTrigger, PopoverContent } from "@/shared/ui/primitives/popover";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { FInput, FSelect, FTextarea, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { AddressFields, normalizeAddress } from "@/shared/ui/address/AddressFields";
import { emptyAddress, formatZipCode, getAddressMapUrl, validateCustomerAddress, type Address } from "@/lib/address";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { useAuth } from "@/lib/auth";
import { advanceJob, listJobs, listLogisticsActorNames, canCancelLogisticsJob, listJourneyJobs, jobReference, listJobHistory, LOGISTICS_HISTORY_PAGE_SIZE, requestJob, type LogisticsHistoryFilter, type JobKind, type JobStatus, type LogisticsJob } from "../infrastructure/logistics-jobs.repository";
import { NavigationLinks } from "./NavigationLinks";
import { LogisticsJobTools, type LogisticsAction } from "./LogisticsJobTools";
import { LogisticsEvidence } from "./LogisticsEvidence";
import {NewPreorderPickup,LinkPreorderPickup} from "./LogisticsPreorder";
import { listFleet } from "../infrastructure/logistics.repository";
import { AdminLegendFilter, AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";

const field = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground";
const labels:Record<JobStatus,string>={requested:"Solicitada",assigned:"Atribuída",loaded:"Carregada",arrived:"Chegada ao cliente",collected:"Coletada · em transporte",received:"Recebida na assistência",delivered:"Entregue ao cliente",cancelled:"Cancelada"};
const title=(kind:JobKind)=>kind==="pickup"?"Coleta":"Entrega";
export const LOGISTICS_DRAG_TYPE="application/x-union-logistics-job";
const statusStyle:Record<JobStatus,string>={
 requested:"bg-amber-500/10 text-amber-700 dark:text-amber-300",
 assigned:"bg-blue-500/10 text-blue-700 dark:text-blue-300",
 loaded:"bg-violet-500/10 text-violet-700 dark:text-violet-300",
 arrived:"bg-cyan-500/10 text-cyan-700 dark:text-cyan-300",
 collected:"bg-indigo-500/10 text-indigo-700 dark:text-indigo-300",
 received:"bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
 delivered:"bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
 cancelled:"bg-red-500/10 text-red-700 dark:text-red-300"
};
const date=(value:string)=>new Date(value).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"});
const next=(job:LogisticsJob):JobStatus|null=>{
  if(job.status==="requested")return "assigned";
  if(job.kind==="pickup")return ({assigned:"arrived",arrived:"collected",collected:"received"} as Partial<Record<JobStatus,JobStatus>>)[job.status]??null;
  return ({assigned:"loaded",loaded:"arrived",arrived:"delivered"} as Partial<Record<JobStatus,JobStatus>>)[job.status]??null;
};

export function canManageOrderLogistics(hasPermission:(permission:string)=>boolean){
 return hasPermission("field_tracking.view")&&hasPermission("field_tracking.manage");
}
export function allowedOrderLogisticsKinds(hasPermission:(permission:string)=>boolean):JobKind[]{
 if(canManageOrderLogistics(hasPermission))return ["pickup","delivery"];
 if(!hasPermission("orders.view")||!hasPermission("field_tracking.jobs.view"))return [];
 return ([["pickup","field_tracking.jobs.request_pickup"],["delivery","field_tracking.jobs.request_delivery"]] as const).filter(([,key])=>hasPermission(key)).map(([kind])=>kind);
}
export function canUseOrderLogistics(order:any,org:string|null|undefined,hasModule:(module:string)=>boolean,hasPermission:(permission:string)=>boolean){
 return Boolean(org&&order?.organization_id===org&&!order.cancelled_at&&String(order.order_status?.name??"").toLowerCase()!=="cancelada"&&order.service_type?.is_disposal!==true&&hasModule("field_tracking")&&(canManageOrderLogistics(hasPermission)||(hasPermission("orders.view")&&hasPermission("field_tracking.jobs.view"))));
}
function orderAddressFields(order:any):Address{
 const snapshot=normalizeAddress({
  street:order.service_street||"",number:order.service_number||"",
  complement:order.service_complement||"",neighborhood:order.service_neighborhood||"",
  city:order.service_city||"",state:order.service_state||"",zip_code:formatZipCode(order.service_zip_code||""),
 });
 if(snapshot.street&&snapshot.city)return snapshot;
 const addresses=Array.isArray(order.customer?.addresses)?order.customer.addresses:[];
 const selected=addresses.find((x:any)=>x.id===order.service_customer_address_id)||addresses.find((x:any)=>x.is_default)||addresses[0];
 if(!selected)return snapshot;
 return normalizeAddress({
  street:selected.street||"",number:selected.number||"",complement:selected.complement||"",
  neighborhood:selected.neighborhood||"",city:selected.city||"",state:selected.state||"",
  zip_code:formatZipCode(selected.zip_code||""),
 });
}
function formatDestination(address:Address){
 return [address.street,address.number,address.complement,address.neighborhood,address.city,address.state,address.zip_code]
  .map(value=>String(value||"").trim()).filter(Boolean).join(", ");
}
const terminal=(j:LogisticsJob)=>["received","delivered","cancelled"].includes(j.status);
const logisticsTone:Record<JobStatus,StatusTone>={requested:"pending",assigned:"progress",loaded:"review",arrived:"info",collected:"progress",received:"success",delivered:"success",cancelled:"danger"};
function LogisticsStatusBadge({job,compact=false}:{job:LogisticsJob;compact?:boolean}){
 const tone=STATUS_TONE_CLASSES[logisticsTone[job.status]];
 return <span title={title(job.kind)+" · "+labels[job.status]} className={"inline-flex max-w-full shrink-0 items-center gap-1.5 rounded-full border font-bold "+(compact?"px-1.5 py-0.5 text-[10px]":"px-2.5 py-1 text-xs")+" "+tone.badge}>
  {!terminal(job)?<span aria-hidden="true" className="relative inline-flex size-2 shrink-0"><span className={"absolute inset-0 rounded-full opacity-60 motion-safe:animate-ping "+tone.dot}/><span className={"relative size-2 rounded-full "+tone.dot}/></span>:job.status==="cancelled"?<CircleX size={12} aria-hidden="true" className="shrink-0"/>:<CircleCheck size={12} aria-hidden="true" className="shrink-0"/>}
  <span className="truncate">{compact&&job.status==="collected"?"Em transporte":labels[job.status]}</span>
 </span>;
}
function LogisticsHelp({active}:{active:boolean}){
 return <Popover><PopoverTrigger asChild><button type="button" aria-label="Ajuda: status logístico" className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-primary"><CircleHelp size={15}/></button></PopoverTrigger><PopoverContent align="start" className="z-[350] w-72 max-w-[calc(100vw-2rem)] border-border bg-popover p-3 text-xs leading-relaxed">{active?"Existe uma operação em andamento. Acompanhe as etapas no histórico. Uma nova solicitação só poderá ser registrada após o encerramento da atual.":"Este é o último registro de logística da OS. Consulte o histórico para acompanhar as etapas e evidências."}</PopoverContent></Popover>;
}
const actionTitles:Record<LogisticsAction,string>={evidence:"Evidências",incident:"Ocorrências",schedule:"Reagendar",cancel:"Cancelar operação"};
function OrderLogisticsHistoryCard({job,manager,names,onAction}:{job:LogisticsJob;manager:boolean;names:Record<string,string>;onAction:(action:LogisticsAction)=>void}){
 const events=job.events??[];
 const hasEvents=events.some(event=>Boolean(event.at||event.notes||event.recipient));
 return <div className="overflow-hidden rounded-lg border border-border bg-card text-sm">
  <div className="space-y-3 p-3 sm:p-4">
   <div className="flex flex-wrap items-center justify-between gap-2"><strong className="flex items-center gap-2">{job.kind==="pickup"?<PackagePlus size={17} className="text-primary"/>:<Truck size={17} className="text-primary"/>}{title(job.kind)}</strong><LogisticsStatusBadge job={job}/></div>
   <div className="flex items-start gap-2 text-xs text-muted-foreground"><CalendarClock size={15} className="shrink-0"/> <span>Agendado: {date(job.window_start)}</span></div>
   <div className="flex items-start gap-2"><MapPin size={15} className="mt-0.5 shrink-0 text-muted-foreground"/><p className="min-w-0 break-words">{job.address}</p></div>
   {hasEvents?<div className="space-y-2 border-t border-border pt-3">{events.map((event,i)=>{
    const label=event.action==="rescheduled"?"Reagendada":event.status?labels[event.status]:event.action==="linked"?"OS vinculada":"Atualização";
    const person=event.actor?names[event.actor]:undefined;
    return <div key={i} className="flex gap-2 text-xs"><span className="mt-1.5 size-2 shrink-0 rounded-full bg-muted-foreground/50"/><div className="min-w-0 flex-1 space-y-1"><div className="flex flex-wrap items-center justify-between gap-1"><strong>{label}</strong>{event.at&&<span className="text-muted-foreground">{date(event.at)}</span>}</div>{person&&<p className="text-muted-foreground">Registrado por: {person}</p>}{event.recipient&&<p className="break-words">{event.status==="collected"?"Entregou ao motorista":event.status==="delivered"?"Recebeu a entrega":event.status==="received"?"Recebeu na assistência":"Responsável informado"}: {event.recipient}</p>}{event.notes&&<p className="break-words text-muted-foreground">{event.status==="cancelled"?"Motivo: ":""}{event.notes}</p>}</div></div>;
   })}</div>:<div className="space-y-1 text-xs text-muted-foreground">{job.collected_at&&<p>Coletada em: {date(job.collected_at)}</p>}{job.finished_at&&<p>Encerrada em: {date(job.finished_at)}</p>}{job.last_actor&&names[job.last_actor]&&<p>Registrado por: {names[job.last_actor]}</p>}{job.recipient&&<p>Responsável informado: {job.recipient}</p>}{job.notes&&<p className="break-words">{job.notes}</p>}</div>}
  </div>
  {manager&&<div className="flex flex-wrap items-center justify-center gap-2 border-t border-border p-3"><AdminButton variant="secondary" size="sm" onClick={()=>onAction("evidence")}><Images size={15}/> Evidências</AdminButton><AdminButton variant="secondary" size="sm" onClick={()=>onAction("incident")}><AlertTriangle size={15}/> Ocorrências</AdminButton>{["requested","assigned","arrived","loaded"].includes(job.status)&&<AdminButton variant="secondary" size="sm" onClick={()=>onAction("schedule")}><CalendarClock size={15}/> Reagendar</AdminButton>}{canCancelLogisticsJob(job)&&<AdminButton variant="quaternary" size="sm" onClick={()=>onAction("cancel")}><CircleX size={15}/> Cancelar</AdminButton>}</div>}
 </div>;
}
export function OrderLogisticsSection({order,menuOpen,onMenuClose}:{order:any;menuOpen?:boolean;onMenuClose?:()=>void}) {
 const {activeOrganizationId,hasPermission,hasModule}=useAuth();
 if(!activeOrganizationId||!canUseOrderLogistics(order,activeOrganizationId,hasModule,hasPermission))return null;
 const manager=canManageOrderLogistics(hasPermission),allowedKinds=allowedOrderLogisticsKinds(hasPermission);
 return <OrderLogisticsDialog key={activeOrganizationId+":"+order.id+":"+manager+":"+allowedKinds.join(",")} org={activeOrganizationId} order={order} manager={manager} allowedKinds={allowedKinds} menuOpen={menuOpen} onMenuClose={onMenuClose}/>;
}
function OrderLogisticsDialog({org,order,manager,allowedKinds,menuOpen,onMenuClose}:{org:string;order:any;manager:boolean;allowedKinds:JobKind[];menuOpen?:boolean;onMenuClose?:()=>void}){
 const canRequest=allowedKinds.length>0;
 const initialStep=canRequest?"request":"history";
 const initialKind=allowedKinds[0]??"pickup";
 const [localOpen,setLocalOpen]=useState(false);
 const open=menuOpen??localOpen;
 const [step,setStep]=useState<"request"|"history"|LogisticsAction>(initialStep);
 const [actionJobId,setActionJobId]=useState<string|null>(null);
 const [actionBusy,setActionBusy]=useState(false);
 const dialogBodyRef=useRef<HTMLDivElement>(null);
 // Each view starts at the top; avoid interpolating a previous view's height,
 // which temporarily makes the dialog body overflow during the switch.
 useLayoutEffect(()=>{
  if(open&&dialogBodyRef.current)dialogBodyRef.current.scrollTop=0;
 },[open,step]);
 const [kind,setKind]=useState<JobKind>(initialKind);
 const [custom,setCustom]=useState(false),[address,setAddress]=useState<Address>({...emptyAddress});
 const [scheduledDate,setScheduledDate]=useState(""),[scheduledTime,setScheduledTime]=useState("");
 const scheduled=scheduledDate&&scheduledTime?scheduledDate+"T"+scheduledTime:"";
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[success,setSuccess]=useState("");
 const qc=useQueryClient();
 const defaultFields=orderAddressFields(order);
 const defaultAddress=formatDestination(defaultFields);
 const destination=custom?formatDestination(address):defaultAddress;
 const mapUrl=getAddressMapUrl(custom?address:defaultFields);
 const addressValid=!custom||Object.keys(validateCustomerAddress(address)).length===0;
 const jobs=useQuery({queryKey:["logistics-jobs",org,order.id],queryFn:()=>listJobs(org,order.id),enabled:menuOpen===undefined||open,retry:false,refetchOnWindowFocus:false,staleTime:30000});
 const rows=[...(jobs.data??[])].sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));
 const active=rows.find(j=>!terminal(j));const latest=active??rows[0];
 const actionJob=rows.find(j=>j.id===actionJobId);
 const inAction=step!=="request"&&step!=="history";
 const actorIds=Array.from(new Set(rows.flatMap(job=>[job.last_actor,...(job.events??[]).map(event=>event.actor)]).filter((id):id is string=>Boolean(id)))).sort();
 const actorNames=useQuery({queryKey:["logistics-actor-names",org,actorIds],queryFn:()=>listLogisticsActorNames(org,actorIds),enabled:open&&step==="history"&&manager&&actorIds.length>0,staleTime:300000,retry:false});
 const back=()=>{if(busy||actionBusy)return;setError("");if(inAction){setActionJobId(null);setStep("history");}else setStep("request");};
 const goAction=(job:LogisticsJob,action:LogisticsAction)=>{setActionJobId(job.id);setStep(action);setError("");};
 const valid=canRequest&&allowedKinds.includes(kind)&&!active&&addressValid&&destination.trim().length>=5&&Number.isFinite(Date.parse(scheduled))&&Date.parse(scheduled)>Date.now()&&jobs.isSuccess;
 const close=()=>{if(busy||actionBusy)return;setActionJobId(null);setStep(initialStep);setError("");setSuccess("");setScheduledDate("");setScheduledTime("");setCustom(false);setAddress({...emptyAddress});setKind(initialKind);if(menuOpen!==undefined)onMenuClose?.();else setLocalOpen(false);};
 const save=async()=>{if(!valid||busy)return;setBusy(true);setError("");setSuccess("");try{
 const start=new Date(scheduled);
 // Keep the existing internal planning window: one hour from the requested appointment.
 await requestJob(org,order.id,{kind,address:destination.trim(),window_start:start.toISOString(),window_end:new Date(start.getTime()+3600000).toISOString()});
 setSuccess("Solicitação registrada.");setScheduledDate("");setScheduledTime("");await qc.invalidateQueries({queryKey:["logistics-jobs",org]});
 }catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 return <>
 {menuOpen===undefined&&<div className="min-w-0 flex-1 md:flex-none"><button type="button" onClick={()=>{setStep(initialStep);setLocalOpen(true);setError("");setSuccess("");}} className="admin-action-neutral-outline inline-flex min-h-10 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-2 text-xs font-bold transition-colors"><Truck size={14}/> Logística{latest&&<LogisticsStatusBadge job={latest} compact/>}</button></div>}
 <AdminDialog open={open} onClose={close} title={<span className="flex min-w-0 items-center gap-2">{(inAction||(step==="history"&&canRequest))&&<button type="button" aria-label="Voltar" title="Voltar" disabled={busy||actionBusy} onClick={back} className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-border hover:bg-muted disabled:opacity-50"><ChevronLeft size={18}/></button>}{step==="history"?"Histórico logístico":step==="request"?"Logística":actionTitles[step]}</span>} description={"OS "+(order.os_number??"—")} className="max-w-xl" bodyRef={dialogBodyRef} bodyClassName="overflow-x-hidden overscroll-contain" minimizable={!busy&&!actionBusy}
 headerActions={step==="request"&&<AdminButton variant="secondary" size="sm" aria-label="Histórico logístico" title="Histórico logístico" disabled={busy} onClick={()=>{setStep("history");setError("");}}><History size={16}/>{latest&&<LogisticsStatusBadge job={latest} compact/>}</AdminButton>}
 footer={inAction?undefined:<div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={close}>Fechar</AdminButton>{step==="request"&&canRequest&&!active&&<AdminButton disabled={!valid||busy} loading={busy} onClick={()=>void save()}>Registrar</AdminButton>}</div>}>
 {inAction?(actionJob?(step==="evidence"?<LogisticsEvidence key={actionJob.id} org={org} job={actionJob} embedded onBusyChange={setActionBusy}/>:<LogisticsJobTools key={actionJob.id+":"+step} org={org} job={actionJob} manager={manager} embeddedAction={step as Exclude<LogisticsAction,"evidence">} onBack={()=>{setActionJobId(null);setStep("history");}} onBusyChange={setActionBusy}/>):<p className="py-8 text-center text-sm text-muted-foreground">Operação indisponível.</p>):step==="history"?<div className="space-y-3">
 {jobs.isError?<p role="alert" className="py-6 text-center text-sm text-muted-foreground">Não foi possível consultar o histórico.</p>:jobs.isPending?<div role="status" aria-label="Consultando histórico" className="flex min-h-32 items-center justify-center text-primary"><LoaderCircle size={20} className="animate-spin"/></div>:!rows.length?<div className="py-10 text-center text-sm text-muted-foreground">Nenhum histórico logístico.</div>:rows.map(job=><OrderLogisticsHistoryCard key={job.id} job={job} manager={manager} names={actorNames.data??{}} onAction={action=>goAction(job,action)}/>)}</div>:
 <form className="space-y-4" onSubmit={e=>{e.preventDefault();void save();}}>
 {latest&&<div className="space-y-2 rounded-lg border border-border p-3"><div className="flex items-center justify-between gap-2"><span className="flex items-center gap-1 text-xs font-semibold text-muted-foreground">Status logístico <LogisticsHelp active={Boolean(active)}/></span><LogisticsStatusBadge job={latest}/></div><div className="flex flex-wrap items-center justify-between gap-2"><strong className="flex items-center gap-2 text-sm"><Truck size={16} className="text-primary"/>{title(latest.kind)}</strong><span className="flex items-center gap-1 text-xs text-muted-foreground"><CalendarClock size={14}/>{date(latest.window_start)}</span></div><p className="flex items-start gap-2 break-words text-xs text-muted-foreground"><MapPin size={14} className="shrink-0"/>{latest.address}</p>{active&&<div className="flex justify-end border-t border-border pt-2"><AdminButton variant="secondary" size="sm" onClick={()=>setStep("history")}><History size={15}/> Acompanhar operação</AdminButton></div>}</div>}
 {!active&&<>
 <FSelect label="Operação" required value={kind} disabled={Boolean(active)||busy}
   onChange={(e:any)=>setKind(e.target.value as JobKind)}
   options={allowedKinds.map(value=>({value,label:value==="pickup"?"Solicitar coleta":"Solicitar entrega"}))}/>
 <Section title="Endereço" actions={<>
   {mapUrl&&<a href={mapUrl} target="_blank" rel="noopener noreferrer" aria-label="Abrir mapa" title="Abrir mapa"
     className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-card-foreground transition-colors hover:bg-muted md:w-auto md:gap-1.5 md:px-3">
     <MapPin size={16} className="shrink-0"/><span className="hidden text-xs font-semibold md:inline">Mapa</span>
   </a>}
   <AdminButton variant="secondary" size="sm" aria-label={custom?"Usar endereço da OS":"Editar endereço"}
     title={custom?"Usar endereço da OS":"Editar endereço"} disabled={Boolean(active)||busy} onClick={()=>{
       if(custom){setCustom(false);setAddress({...emptyAddress});}
       else{setAddress(defaultFields);setCustom(true);}
     }}>{custom?<><RotateCcw size={15}/> Usar endereço da OS</>:<><Pencil size={15}/> Editar</>}</AdminButton>
 </>} contentClassName="!p-3 sm:!p-4">
   {custom?<AddressFields value={address} onChange={setAddress} inputClassName={INPUT}
     labelClassName="text-[11px] font-bold uppercase tracking-wider text-muted-foreground"
     required disabled={Boolean(active)||busy} lookupInitialZip={false}/>:<p className="break-words text-sm leading-relaxed text-foreground">
     {defaultAddress||"Nenhum endereço cadastrado. Clique em Editar."}
   </p>}
 </Section>
 <div className="grid grid-cols-2 gap-3">
   <FInput id="logistics-scheduled-date" label={kind==="pickup"?"Data da coleta":"Data da entrega"} type="date" required disabled={Boolean(active)||busy} value={scheduledDate} onChange={(e:any)=>setScheduledDate(e.target.value)}/>
   <FInput id="logistics-scheduled-time" label="Horário" type="time" required disabled={Boolean(active)||busy} value={scheduledTime} onChange={(e:any)=>setScheduledTime(e.target.value)}/>
 </div></>}
 {jobs.isError&&<p role="alert" className="text-xs text-red-600">Não foi possível consultar o status logístico.</p>}
 {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}{success&&<p role="status" className="text-sm text-emerald-600">{success}</p>}
 </form>}
 </AdminDialog></>;
}
export function LogisticsJobsWorkspace({organizationId:org,scope="all",shiftId,onDragJob,draggedJob}:{organizationId:string;scope?:"all"|"waiting"|"journey";shiftId?:string;onDragJob?:(id:string|null)=>void;draggedJob?:string|null}) {
  const jobs=useQuery({queryKey:scope==="journey"?["logistics-jobs",org,"journey",shiftId]:["logistics-jobs",org],queryFn:()=>scope==="journey"&&shiftId?listJourneyJobs(org,shiftId):listJobs(org),enabled:scope!=="journey"||Boolean(shiftId),staleTime:30000,retry:false,refetchOnWindowFocus:false});
  const equipment=useLogisticsEquipment(org,jobs.data??[]);
  const fleet=useQuery({queryKey:["logistics-fleet",org],queryFn:()=>listFleet(org),staleTime:60000,retry:false,refetchOnWindowFocus:false});
  const qc=useQueryClient();
  const [filter,setFilter]=useState<"all"|"pickup"|"delivery"|"unlinked">("all");
  const [legendKinds,setLegendKinds]=useState<JobKind[]>([]);
  const toggleKind=(value:JobKind)=>{
    const next=legendKinds.includes(value)?legendKinds.filter(item=>item!==value):[...legendKinds,value];
    setLegendKinds(next);
    setFilter(next.length===1?next[0]:"all");
  };
  const changeOperationFilter=(value:typeof filter)=>{
    setFilter(value);
    setLegendKinds(value==="pickup"||value==="delivery"?[value]:[]);
  };
  useLayoutEffect(()=>{setLegendKinds([]);setFilter("all");},[org,scope,shiftId]);
  const [search,setSearch]=useState("");
  const [operationLimit,setOperationLimit]=useState(20);
  useLayoutEffect(()=>{setOperationLimit(20);},[org,scope,shiftId,filter,search,legendKinds]);
  const [historyOpen,setHistoryOpen]=useState(false),[historyPage,setHistoryPage]=useState(0),[historyFilter,setHistoryFilter]=useState<LogisticsHistoryFilter>("all"),[historyKind,setHistoryKind]=useState<"all"|JobKind>("all");
  const history=useQuery({queryKey:["logistics-jobs",org,"history",historyPage,historyFilter,historyKind],queryFn:()=>listJobHistory(org,historyPage,historyFilter,historyKind),enabled:scope==="all"&&historyOpen,staleTime:30000,retry:false,refetchOnWindowFocus:false});
  const historyEquipment=useLogisticsEquipment(org,historyOpen?history.data?.rows??[]:[]);
  const [selected,setSelected]=useState<{job:LogisticsJob;status:JobStatus}|null>(null);
  const [detailJob,setDetailJob]=useState<{id:string;historical:boolean}|null>(null);
  const [shift,setShift]=useState("");
  const [person,setPerson]=useState("");
  const [notes,setNotes]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const choose=(job:LogisticsJob,status:JobStatus)=>{setSelected({job,status});setShift("");setPerson("");setNotes("");setError("");};
  const needsPerson=selected&&["loaded","collected","received","delivered"].includes(selected.status);
  const confirm=async()=>{
    if(!selected||busy||(selected.status==="assigned"&&!shift)||(needsPerson&&!person.trim())||(selected.status==="cancelled"&&!notes.trim()))return;
    setBusy(true);setError("");
    try{
      await advanceJob(org,selected.job,selected.status,{...(selected.status==="assigned"?{shift_id:shift}:{}),...(needsPerson?{recipient:person.trim()}:{}),...(notes.trim()?{notes:notes.trim()}: {})});
      setSelected(null);notifyAdmin("Operação atualizada com sucesso.","success");await Promise.all([qc.invalidateQueries({queryKey:["logistics-jobs",org]}),qc.invalidateQueries({queryKey:["logistics-route-jobs",org]}),qc.invalidateQueries({queryKey:["logistics-my-jobs",org]})]);
    }catch(e){const message=systemErrorMessage(e);setError(message);notifyAdmin(message,"error");}finally{setBusy(false);}
  };
  if(jobs.isPending||fleet.isPending)return <AdminCard className="p-4">Carregando operações...</AdminCard>;
  if(jobs.isError||fleet.isError||!fleet.data)return <AdminCard className="space-y-2 p-4"><p role="alert" className="text-sm">Não foi possível consultar operações e jornadas.</p><AdminButton variant="secondary" onClick={()=>{void jobs.refetch();void fleet.refetch();}}>Tentar novamente</AdminButton></AdminCard>;
  const {drivers,employees,vehicles,activeShifts}=fleet.data;
  const scoped=(jobs.data??[]).filter(j=>scope==="all"||scope==="journey"?(scope==="all"||j.shift_id===shiftId):!j.shift_id||!activeShifts.some(s=>s.id===j.shift_id)||terminal(j));
  const operational=scope==="all"?scoped.filter(j=>!terminal(j)):scoped;
  const visible=operational.filter(j=>(filter==="all"||(filter==="unlinked"?!j.order_id&&j.status==="received":j.kind===filter))&&(!legendKinds.length||legendKinds.includes(j.kind))&&[j.order_number,j.pickup_contact,j.pickup_equipment,j.address].join(" ").toLocaleLowerCase("pt-BR").includes(search.trim().toLocaleLowerCase("pt-BR")));
  const shiftName=(id:string)=>{const s=activeShifts.find(x=>x.id===id);return s?(employees.find(e=>e.id===drivers.find(d=>d.id===s.driver_id)?.employee_id)?.full_name??"Motorista")+" · "+(vehicles.find(v=>v.id===s.vehicle_id)?.name??"Veículo"):"Jornada indisponível";};
  const detail=detailJob?(detailJob.historical?history.data?.rows:jobs.data)?.find(j=>j.id===detailJob.id):undefined;
  const renderTable=(rows:LogisticsJob[],limit:number,historical=false)=><Table aria-label="Coletas e entregas" className="min-w-[780px]"><TableHeader><TableRow>{["Operação","Cliente","Agendamento","Situação","Jornada","Percorrida","Estimada","Ações"].map(h=><TableHead key={h} className="!h-auto !text-[10px] !font-bold !text-muted-foreground">{h}</TableHead>)}</TableRow></TableHeader><TableBody>
  {rows.length?rows.slice(0,limit).map(job=>{const draggable=!historical&&job.status==="requested"&&!job.shift_id&&Boolean(onDragJob);const details=historical?historyEquipment.data:equipment.data;const customer=(job.order_id?details?.[job.order_id]?.customerName:undefined)||job.pickup_contact;const open=()=>setDetailJob({id:job.id,historical});return <TableRow key={job.id} className={"!cursor-pointer "+(draggedJob===job.id?"opacity-50":"")} draggable={draggable} onDragStart={e=>{if(!draggable){e.preventDefault();return;}e.dataTransfer.effectAllowed="move";e.dataTransfer.setData(LOGISTICS_DRAG_TYPE,job.id);onDragJob?.(job.id);}} onDragEnd={()=>onDragJob?.(null)} onClick={open}>
  <TableCell><button type="button" className="inline-flex items-center gap-2 text-left font-semibold hover:underline" onClick={e=>{e.stopPropagation();open();}}>{draggable&&<GripVertical size={14} className="text-muted-foreground"/>}{job.kind==="pickup"?<PackagePlus size={15} className="text-blue-500"/>:<PackageCheck size={15} className="text-emerald-500"/>}{jobReference(job)}<span className="text-xs font-normal text-muted-foreground">{title(job.kind)}</span></button></TableCell>
  <TableCell><span className="block max-w-56 truncate" title={customer??undefined}>{customer||"—"}</span><span className="block max-w-56 truncate text-xs text-muted-foreground" title={job.address}>{job.address}</span></TableCell><TableCell className="tabular-nums">{date(job.window_start)}</TableCell><TableCell><span className={"inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-semibold "+statusStyle[job.status]}><span className="size-2 rounded-full bg-current"/>{labels[job.status]}</span></TableCell><TableCell>{job.shift_id?scope==="journey"?"Esta jornada":activeShifts.some(s=>s.id===job.shift_id)?shiftName(job.shift_id):"Jornada registrada":"Em espera"}</TableCell><TableCell><JobDistances org={org} job={job} shift={activeShifts.find(s=>s.id===job.shift_id)} kind="actual"/></TableCell><TableCell><JobDistances org={org} job={job} shift={activeShifts.find(s=>s.id===job.shift_id)} kind="estimated"/></TableCell><TableCell><AdminButton size="sm" variant="secondary" onClick={e=>{e.stopPropagation();open();}}>Detalhes</AdminButton></TableCell></TableRow>; }):<TableRow><TableCell colSpan={8} className="py-5 text-center text-muted-foreground">Nenhuma operação encontrada.</TableCell></TableRow>}
  </TableBody></Table>;

  const compactJourneyTable=(rows:LogisticsJob[],limit:number)=><div className="min-w-0 overflow-hidden [&_[data-slot=table-container]]:!overflow-x-hidden"><Table aria-label="Coletas e entregas" className="w-full table-fixed text-xs"><TableHeader><TableRow>{[{label:"Operação",cls:"w-[19%] sm:w-[14%]"},{label:"Cliente",cls:"w-[30%] sm:w-[33%]"},{label:"Agendamento",cls:"w-[23%] sm:w-[15%]"},{label:"Situação",cls:"w-[28%] sm:w-[16%]"},{label:"Percorrida",cls:"hidden sm:table-cell sm:w-[11%]"},{label:"Estimada",cls:"hidden sm:table-cell sm:w-[11%]"}].map(h=><TableHead key={h.label} className={"!h-auto !whitespace-normal !px-2 !py-2 !text-[10px] !font-bold !text-muted-foreground "+h.cls}>{h.label}</TableHead>)}</TableRow></TableHeader><TableBody>
  {rows.length?rows.slice(0,limit).map(job=>{const customer=(job.order_id?equipment.data?.[job.order_id]?.customerName:undefined)||job.pickup_contact;const open=()=>setDetailJob({id:job.id,historical:false});const assigned=activeShifts.find(s=>s.id===job.shift_id);return <TableRow key={job.id} className="!cursor-pointer [&_td]:!whitespace-normal [&_td]:!px-2 [&_td]:!py-2" onClick={open}>
   <TableCell><div className="min-w-0"><div className="flex min-w-0 items-center gap-1">{job.kind==="pickup"?<PackagePlus size={14} className="hidden shrink-0 text-blue-500 sm:block"/>:<PackageCheck size={14} className="hidden shrink-0 text-emerald-500 sm:block"/>}{job.order_id?<a href={"/admin/orders/"+encodeURIComponent(job.order_id)} target="_blank" rel="noopener noreferrer" title="Abrir OS em outra aba" className="min-w-0 break-words font-semibold text-primary hover:underline" onClick={e=>e.stopPropagation()}>{jobReference(job)}</a>:<button type="button" onClick={e=>{e.stopPropagation();open();}} className="min-w-0 break-all text-left font-semibold hover:underline">{jobReference(job)}</button>}</div><span className="block text-[11px] text-muted-foreground">{title(job.kind)}</span></div></TableCell>
   <TableCell><span className="block overflow-hidden whitespace-nowrap font-medium [mask-image:linear-gradient(to_right,black_calc(100%_-_16px),transparent)]" title={customer??undefined}>{customer||"—"}</span><span className="block overflow-hidden whitespace-nowrap text-[11px] text-muted-foreground [mask-image:linear-gradient(to_right,black_calc(100%_-_16px),transparent)]" title={job.address}>{job.address}</span><div className="mt-1 text-[10px] text-muted-foreground sm:hidden"><span>Perc.: <JobDistances org={org} job={job} shift={assigned} kind="actual"/></span><span className="block">Est.: <JobDistances org={org} job={job} shift={assigned} kind="estimated"/></span></div></TableCell>
   <TableCell className="tabular-nums"><span className="block">{new Date(job.window_start).toLocaleDateString("pt-BR")}</span><span className="block text-[11px] text-muted-foreground">{new Date(job.window_start).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"})}</span></TableCell>
   <TableCell><span className={"inline-flex max-w-full items-start gap-1 rounded-lg px-1.5 py-1 text-[10px] font-semibold leading-tight "+statusStyle[job.status]}><span className="mt-1 size-1.5 shrink-0 rounded-full bg-current"/><span className="min-w-0 break-words">{labels[job.status]}</span></span></TableCell>
   <TableCell className="hidden sm:table-cell"><JobDistances org={org} job={job} shift={assigned} kind="actual"/></TableCell><TableCell className="hidden sm:table-cell"><JobDistances org={org} job={job} shift={assigned} kind="estimated"/></TableCell>
  </TableRow>;}):<TableRow><TableCell colSpan={6} className="py-5 text-center text-muted-foreground">Nenhuma operação encontrada.</TableCell></TableRow>}</TableBody></Table></div>;
  const renderCards=(rows:LogisticsJob[],limit:number,emptyMessage:string,historical=false)=><>
    {!rows.length&&(scope==="journey"?<p className="rounded-lg border border-dashed border-border py-3 text-center text-xs text-muted-foreground">Solte uma coleta ou entrega aqui.</p>:<AdminSectionEmpty className={scope==="all"&&!historical?"!min-h-full h-full":"min-h-32"}>{emptyMessage}</AdminSectionEmpty>)}
    <div className={historical?"grid gap-3 md:grid-cols-2":scope==="all"?"grid gap-3 min-[1900px]:grid-cols-2":"grid gap-3"}>{rows.slice(0,limit).map(job=>{const draggable=!historical&&job.status==="requested"&&!job.shift_id&&Boolean(onDragJob);const KindIcon=job.kind==="pickup"?PackagePlus:PackageCheck;const assignedShift=activeShifts.find(s=>s.id===job.shift_id);const details=historical?historyEquipment.data:equipment.data;const customerName=(job.order_id?details?.[job.order_id]?.customerName:undefined)||job.pickup_contact;const driverName=assignedShift?employees.find(e=>e.id===drivers.find(d=>d.id===assignedShift.driver_id)?.employee_id)?.full_name??"Motorista":undefined;const duplicateName=Boolean(customerName&&driverName&&customerName.trim().toLocaleLowerCase("pt-BR")===driverName.trim().toLocaleLowerCase("pt-BR"));return <div key={job.id} draggable={draggable} onDragStart={e=>{if(!draggable){e.preventDefault();return;}e.dataTransfer.effectAllowed="move";e.dataTransfer.setData(LOGISTICS_DRAG_TYPE,job.id);onDragJob?.(job.id);}} onDragEnd={()=>onDragJob?.(null)} className={(draggable?"cursor-grab active:cursor-grabbing ":"")+(draggedJob===job.id?"opacity-50 ":"")+"min-w-0 transition-opacity"}><AdminCard className={"flex h-full flex-col overflow-hidden border-l-[3px] "+(job.kind==="pickup"?"!border-l-blue-500":"!border-l-emerald-500")}>
      <AdminCardHeader className={"!px-3 !py-2.5 "+(job.kind==="pickup"?"!bg-blue-500/5":"!bg-emerald-500/5")}><div className="flex min-w-0 items-start gap-2">{draggable&&<GripVertical aria-hidden="true" size={16} className="mt-1 shrink-0 text-muted-foreground"/>}<span className={"grid size-9 shrink-0 place-items-center rounded-lg "+(job.kind==="pickup"?"bg-blue-500/10 text-blue-600 dark:text-blue-400":"bg-emerald-500/10 text-emerald-600 dark:text-emerald-400")}><KindIcon size={19}/></span><div className="min-w-0"><div className="flex flex-wrap items-center gap-1 text-sm font-bold"><span>{title(job.kind)} ·</span>{job.order_id?<a draggable={false} href={"/admin/orders/"+encodeURIComponent(job.order_id)} target="_blank" rel="noopener noreferrer" className="text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary" title="Abrir ordem de serviço em outra aba">OS {job.order_number??"Ver OS"}</a>:<span>Pré-OS {job.id.slice(0,8).toUpperCase()}</span>}</div><span className={"mt-1 inline-flex max-w-full items-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-semibold "+statusStyle[job.status]}><span className="relative flex size-2 shrink-0">{!terminal(job)&&<span className="absolute inline-flex size-full rounded-full bg-current opacity-50 motion-safe:animate-ping"/>}<span className="relative inline-flex size-2 rounded-full bg-current"/></span>{labels[job.status]}</span></div></div><div className="flex shrink-0 flex-col items-end gap-1"><LogisticsJobTools org={org} job={job} manager cardHeader/><span className="max-w-[100px] text-right text-xs tabular-nums text-muted-foreground">{date(job.window_start)}</span></div></AdminCardHeader>
      <AdminCardContent className="flex-1 space-y-3 !p-3"><p className="text-sm">{job.address}</p>{customerName&&!duplicateName&&<p className="flex items-start gap-1.5 text-sm font-medium"><UserRound size={15} className="mt-0.5 shrink-0 text-muted-foreground"/><span>{customerName}{job.pickup_phone&&<span className="block text-xs font-normal text-muted-foreground">{job.pickup_phone}</span>}</span></p>}{job.shift_id&&scope!=="journey"&&<div className="space-y-1"><div className="flex flex-wrap items-center gap-2 text-xs"><span className="inline-flex items-center gap-1.5 font-semibold text-sm"><UserRound size={15} className="shrink-0 text-muted-foreground"/>{driverName??"Jornada indisponível"}</span>{assignedShift&&<span className={"inline-flex items-center gap-1.5 rounded-full px-2 py-1 font-semibold "+(assignedShift.start_pending?"bg-amber-500/10 text-amber-700 dark:text-amber-300":"bg-emerald-500/10 text-emerald-700 dark:text-emerald-300")}><span className="relative flex size-2 shrink-0"><span className="absolute size-full rounded-full bg-current opacity-40 motion-safe:animate-ping"/><span className="relative size-2 rounded-full bg-current"/></span>{assignedShift.start_pending?"Jornada em espera":"Jornada em andamento"}</span>}</div></div>}<LogisticsEquipmentDetails org={org} job={job} details={details} stacked/>
      {job.address.trim()&&<NavigationLinks destination={job.address}/>}
      {historical&&job.finished_at&&<p className="text-xs text-muted-foreground">Encerrada em: {date(job.finished_at)}</p>}
      <LinkPreorderPickup org={org} job={job}/></AdminCardContent>
      {!terminal(job)&&<div className="flex flex-wrap items-center justify-center gap-2 border-t border-border p-3">{next(job)&&<AdminButton variant="primary" disabled={job.status!=="requested"&&activeShifts.some(s=>s.id===job.shift_id&&s.start_pending)} onClick={()=>choose(job,next(job)!)}><CircleCheck size={16}/> {({assigned:"Atribuir jornada",loaded:"Confirmar carregamento",arrived:"Confirmar chegada",collected:"Confirmar coleta",received:"Confirmar recebimento",delivered:"Confirmar entrega"} as Partial<Record<JobStatus,string>>)[next(job)!]}</AdminButton>}{["requested","assigned"].includes(job.status)&&<AdminButton variant="quaternary" onClick={()=>choose(job,"cancelled")}><CircleX size={16}/> Cancelar</AdminButton>}</div>}
    </AdminCard></div>;})}</div>
  </>;
  return <div className="min-w-0 space-y-4">
    {scope!=="journey"&&<AdminCard square><AdminCardHeader className="!border-b-0"><h3 className="min-w-0 flex-1 break-words text-xs font-black uppercase leading-tight tracking-[0.12em] text-foreground">{scope==="waiting"?"Em espera":"Coletas e entregas"}</h3>{<div className="flex shrink-0 flex-wrap items-center justify-end gap-2 [&_button]:!h-9 [&_button]:!min-h-9 [&_button]:!w-9 [&_button]:!min-w-9 [&_button]:!justify-center [&_button]:!gap-0 [&_button]:!px-0 [&_button]:!text-[0px] md:[&_button]:!w-auto md:[&_button]:!min-w-0 md:[&_button]:!gap-1.5 md:[&_button]:!px-3 md:[&_button]:!text-xs">{scope==="all"&&<AdminButton variant="secondary" size="sm" onClick={()=>{setHistoryPage(0);setHistoryFilter("all");setHistoryKind("all");setHistoryOpen(true);}}><History size={16}/> Histórico</AdminButton>}<NewPreorderPickup org={org}/></div>}</AdminCardHeader>
      {<AdminCardToolbar className="!min-h-0 !border-b-0 !py-3"><div className="grid w-full min-w-0 items-center gap-2 sm:grid-cols-[minmax(0,1fr)_210px]"><FInput value={search} onChange={(e:any)=>setSearch(e.target.value)} placeholder="Buscar OS, cliente ou endereço" aria-label="Buscar operação"/><FSelect value={filter} onChange={(e:any)=>changeOperationFilter(e.target.value as typeof filter)} options={[{value:"all",label:"Todas as operações"},{value:"pickup",label:"Coletas"},{value:"delivery",label:"Entregas"},...(scope==="all"?[]:[{value:"unlinked",label:"Aguardando vínculo à OS"}])]}/></div></AdminCardToolbar>}
    </AdminCard>}
      <div role="region" aria-label="Lista de coletas e entregas" className={scope==="journey"?"min-w-0":"min-w-0 max-h-[min(75dvh,900px)] overflow-y-auto overscroll-y-auto"}>
      <AdminProgressiveTable square className="[&_th]:md:py-2 [&_td]:md:py-2.5" loadedCount={Math.min(operationLimit,visible.length)} totalCount={visible.length} hasMore={operationLimit<visible.length} loadingMore={false} onLoadMore={()=>setOperationLimit(n=>n+20)} onRetry={()=>setOperationLimit(n=>n+20)}
        legend={scope==="journey"?undefined:<div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-4 py-3 text-[11px] md:py-2 font-semibold text-muted-foreground" aria-label="Legenda das coletas e entregas"><span className="font-bold text-foreground">Legenda:</span><AdminLegendFilter label="Coleta" color="#3b82f6" selected={legendKinds.includes("pickup")} onToggle={()=>toggleKind("pickup")}/><AdminLegendFilter label="Entrega" color="#10b981" selected={legendKinds.includes("delivery")} onToggle={()=>toggleKind("delivery")}/>{(filter!=="all"||legendKinds.length>0||search.trim())&&<span className="font-normal text-primary">Total do filtro: {visible.length} operações</span>}{onDragJob&&<span title="Arraste uma operação solicitada até uma jornada ou use Atribuir jornada nos detalhes." className="inline-flex items-center gap-1 font-normal"><GripVertical size={13}/> Arraste para atribuir</span>}<span className="ml-auto font-normal tabular-nums" aria-live="polite">{Math.min(operationLimit,visible.length)} de {visible.length} operações{scope!=="journey"&&(jobs.data??[]).length===200?"+":""}</span></div>}>
        {scope==="journey"?compactJourneyTable(visible,operationLimit):renderTable(visible,operationLimit)}
      </AdminProgressiveTable>
      </div>
    {detail&&<AdminDialog open={!selected} onClose={()=>setDetailJob(null)} title={title(detail.kind)+" · "+jobReference(detail)} className="max-w-2xl" footer={<AdminButton variant="secondary" onClick={()=>setDetailJob(null)}>Fechar</AdminButton>}>
      <div className="mb-3 flex justify-end"><LogisticsEvidence org={org} job={detail}/></div>
      {renderCards([detail],1,"",Boolean(detailJob?.historical))}
      <div className="mt-3"><JobDistances org={org} job={detail} shift={activeShifts.find(s=>s.id===detail.shift_id)} kind="both"/></div>
      <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2"><p>Chegada: {detail.arrived_at?date(detail.arrived_at):"—"}</p><p>Coleta: {detail.collected_at?date(detail.collected_at):"—"}</p><p>Conclusão: {detail.finished_at?date(detail.finished_at):"—"}</p><p>Responsável: {detail.recipient||"—"}</p>{detail.notes&&<p className="sm:col-span-2">Observações: {detail.notes}</p>}</div>
    </AdminDialog>}
    {scope==="all"&&<AdminDialog open={historyOpen&&!detailJob} onClose={()=>setHistoryOpen(false)} title="Histórico de coletas e entregas" className="max-w-6xl" bodyClassName="h-[min(580px,70dvh)] min-h-0 overflow-y-auto" footer={<div className="flex flex-wrap items-center justify-end gap-2">
      <div className="flex items-center gap-2"><AdminIconButton variant="secondary" ariaLabel="Página anterior" disabled={historyPage===0||history.isFetching} onClick={()=>setHistoryPage(p=>Math.max(0,p-1))}><ChevronLeft size={16}/></AdminIconButton><span className="text-xs text-muted-foreground">Página {historyPage+1} de {Math.max(1,Math.ceil((history.data?.total??0)/LOGISTICS_HISTORY_PAGE_SIZE))}</span><AdminIconButton variant="secondary" ariaLabel="Próxima página" disabled={!history.data||history.isFetching||(historyPage+1)*LOGISTICS_HISTORY_PAGE_SIZE>=history.data.total} onClick={()=>setHistoryPage(p=>p+1)}><ChevronRight size={16}/></AdminIconButton></div>
      <AdminButton variant="secondary" onClick={()=>setHistoryOpen(false)}>Fechar</AdminButton></div>}>
      <div className="space-y-3"><div className="grid grid-cols-1 gap-2 sm:grid-cols-2"><FSelect label="Situação" value={historyFilter} onChange={(e:any)=>{setHistoryPage(0);setHistoryFilter(e.target.value as LogisticsHistoryFilter);}} options={[{value:"all",label:"Todas as encerradas"},{value:"completed",label:"Concluídas"},{value:"cancelled",label:"Canceladas"},{value:"unlinked",label:"Aguardando vínculo à OS"}]}/><FSelect label="Operação" value={historyKind} onChange={(e:any)=>{setHistoryPage(0);setHistoryKind(e.target.value as "all"|JobKind);}} options={[{value:"all",label:"Todas as operações"},{value:"pickup",label:"Coletas"},{value:"delivery",label:"Entregas"}]}/></div>
        {history.isPending?<div aria-busy="true" aria-label="Consultando operações" className="min-h-48"/>:history.isError?<AdminSectionEmpty className="min-h-48"><span>Não foi possível consultar o histórico.</span><AdminButton variant="secondary" size="sm" onClick={()=>void history.refetch()}>Tentar novamente</AdminButton></AdminSectionEmpty>:<><p className="text-xs text-muted-foreground">{history.data.total} operações no histórico</p><Section title="Operações encerradas" flush>{renderTable(history.data.rows,LOGISTICS_HISTORY_PAGE_SIZE,true)}</Section></>}
      </div></AdminDialog>}
    <AdminDialog open={Boolean(selected)} onClose={()=>{if(!busy)setSelected(null);}} title={selected?labels[selected.status]:"Operação"} className="max-w-lg" footer={<div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={()=>setSelected(null)}>Cancelar</AdminButton><AdminButton type="submit" form="logistics-operation-form" loading={busy} disabled={!selected||busy||(selected.status==="assigned"&&!shift)||(Boolean(needsPerson)&&!person.trim())||(selected.status==="cancelled"&&!notes.trim())}>Confirmar</AdminButton></div>}>
      {selected&&<form id="logistics-operation-form" className="space-y-3" onSubmit={e=>{e.preventDefault();void confirm();}}>
        {selected.status==="assigned"&&<FSelect label="Jornada" required value={shift} onChange={(e:any)=>setShift(e.target.value)} options={[{value:"",label:"Selecione"},...activeShifts.map(s=>({value:s.id,label:shiftName(s.id)+(s.start_pending?" · Em espera":" · Em andamento")}))]}/>}
        {needsPerson&&<FInput label="Nome de quem entregou ou recebeu" required maxLength={200} value={person} onChange={(e:any)=>setPerson(e.target.value)}/>}
        <FTextarea label={selected.status==="cancelled"?"Motivo do cancelamento":"Observação (opcional)"} value={notes} onChange={(e:any)=>setNotes(e.target.value)} maxLength={1000} required={selected.status==="cancelled"}/>
        {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
      </form>}
    </AdminDialog>
  </div>;
}
