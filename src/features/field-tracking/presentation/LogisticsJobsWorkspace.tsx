import {JobDistances} from "./JourneyDistances";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/shared/ui/primitives/table";
import {LogisticsEquipmentDetails,useLogisticsEquipment} from "./LogisticsEquipmentDetails";
import { useEffect, useId, useLayoutEffect, useState } from "react";
import { Truck, History, Pencil, MapPin, RotateCcw, PackagePlus, PackageCheck, GripVertical, ChevronLeft, ChevronRight, CircleCheck, CircleX, CircleHelp, CalendarClock, Images, AlertTriangle, Plus, Save } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AdminButton, AdminCard, AdminDialog, AdminModalMenu, AdminIconButton, Section, AdminCardHeader, AdminSectionEmpty } from "@/shared/ui/admin/AdminLayout";
import { STATUS_TONE_CLASSES, type StatusTone } from "@/shared/domain/status-tone";
import { Popover, PopoverTrigger, PopoverContent } from "@/shared/ui/primitives/popover";
import { LoadingState, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { FInput, FSelect, FTextarea, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { AddressFields, normalizeAddress } from "@/shared/ui/address/AddressFields";
import { emptyAddress, formatZipCode, getAddressMapUrl, validateCustomerAddress, type Address } from "@/lib/address";
import { systemErrorMessage } from "@/shared/domain/error-message";
import {supabase} from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { DeliveryPaymentStatus, DeliveryPaymentBadge, DeliveryPaymentEditor, canEditDeliveryPayment, deliveryPaymentActionLabel, DeliveryPaymentTermsSection, deliveryTermsFormError, emptyDeliveryTerms, useDeliveryPaymentOptions, type DeliveryTermsForm } from "./DeliveryPaymentTerms";
import { deliveryTermsPayload } from "@/features/orders/domain/delivery-payment.mjs";
import { hasLogisticsSchedule, advanceJob, listJobs, listLogisticsActorNames, canCancelLogisticsJob, canEditLogisticsRequest, editLogisticsRequest, listJourneyJobs, jobReference, listJobHistory, LOGISTICS_HISTORY_PAGE_SIZE, requestJob, type LogisticsHistoryFilter, type JobKind, type JobStatus, type LogisticsJob } from "../infrastructure/logistics-jobs.repository";
import { NavigationLinks } from "./NavigationLinks";
import { getOperationObservations, isOperationConfirmationEvent } from "../domain/logistics-operation-observations.mjs";
import { LogisticsJobTools, type LogisticsAction } from "./LogisticsJobTools";
import { CreateAssignedJourney } from "./CreateAssignedJourney";
import { LogisticsEvidence, canShowLogisticsEvidence, EvidenceSignatureAction, evidenceTitle } from "./LogisticsEvidence";
import {EvidenceFileField} from "./EvidenceFileField";
import {prepareEvidencePhoto,uploadEvidence} from "../infrastructure/logistics-evidence.repository";
import {LinkPreorderPickup} from "./LogisticsPreorder";
import {ManualJobDialog} from "./ManualJobDialog";
import { listFleet } from "../infrastructure/logistics.repository";
import { AdminLegendFilter, AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";

const field = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground";
const labels:Record<JobStatus,string>={requested:"Solicitada",assigned:"Atribuída",loaded:"Carregada",arrived:"Chegada ao cliente",collected:"Coletada · em transporte",received:"Recebida na assistência",delivered:"Entregue ao cliente",cancelled:"Cancelada"};
const title=(kind:JobKind,service?:boolean)=>service?"Serviço":kind==="pickup"?"Coleta":"Entrega";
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
const date=(value:string|null|undefined)=>value?new Date(value).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short",timeZone:"America/Maceio"}):"Pendente de agendamento";
const period=(job:LogisticsJob)=>hasLogisticsSchedule(job)?`${date(job.window_start)} – ${date(job.window_end)}`:"Pendente de agendamento";
// A gestão só atribui a jornada: coleta e entrega são confirmadas pelo motorista, com foto.
// Resta à gestão o recebimento da coleta na assistência.
const next=(job:LogisticsJob):JobStatus|null=>{
  if(job.status==="requested")return hasLogisticsSchedule(job)?"assigned":null;
  return job.kind==="pickup"&&job.status==="collected"?"received":null;
};
async function confirmReceipt(org:string,job:LogisticsJob,recipient:string,photo:File,notes?:string){
  await uploadEvidence(org,job.id,"photo",await prepareEvidencePhoto(photo));
  await advanceJob(org,job,"received",{recipient,...(notes?{notes}:{})});
}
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
 return <span style={{borderColor:"color-mix(in srgb, currentColor 35%, transparent)"}} title={title(job.kind,job.is_service)+" · "+labels[job.status]} className={"inline-flex max-w-full shrink-0 items-center gap-1.5 rounded-full border font-bold "+(compact?"px-1.5 py-0.5 text-[10px]":"px-2.5 py-1 text-xs")+" "+tone.badge}>
  {!terminal(job)?<span aria-hidden="true" className="relative inline-flex size-2 shrink-0"><span className={"absolute inset-0 rounded-full opacity-60 motion-safe:animate-ping bg-current"}/><span className={"relative size-2 rounded-full bg-current"}/></span>:job.status==="cancelled"?<CircleX size={12} aria-hidden="true" className="shrink-0"/>:<CircleCheck size={12} aria-hidden="true" className="shrink-0"/>}
  <span className="truncate">{compact&&job.status==="collected"?"Em transporte":labels[job.status]}</span>
 </span>;
}
function LogisticsHelp({active}:{active:boolean}){
 return <Popover><PopoverTrigger asChild><button type="button" aria-label="Ajuda: status logístico" className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-primary"><CircleHelp size={15}/></button></PopoverTrigger><PopoverContent align="start" className="z-[350] w-72 max-w-[calc(100vw-2rem)] border-border bg-popover p-3 text-xs leading-relaxed">{active?"Existe uma operação em andamento. Acompanhe as etapas no histórico. Uma nova solicitação só poderá ser registrada após o encerramento da atual.":"Este é o último registro de logística da OS. Consulte o histórico para acompanhar as etapas e evidências."}</PopoverContent></Popover>;
}
type LogisticsViewAction=LogisticsAction|"payment";
const logisticsModalClass="max-w-xl";
const logisticsModalBody="max-h-[min(65dvh,520px)] min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain";
const displayLabel="text-[11px] font-bold uppercase tracking-wider text-muted-foreground";
const actionTitles:Record<LogisticsViewAction,string>={payment:"Pagamento na entrega",evidence:"Evidências",incident:"Ocorrências",schedule:"Reagendar",cancel:"Cancelar operação"};
function LogisticsOperationObservations({job,names={}}:{job:LogisticsJob;names?:Record<string,string>}){
 const observations=getOperationObservations(job);
 if(!observations.length)return null;
 return <div className="min-w-0 space-y-2">
   <p className={displayLabel}>Observações {job.is_service?"do serviço":job.kind==="pickup"?"da coleta":"da entrega"}</p>
   {observations.map((observation,index)=><div key={index} className="min-w-0 space-y-0.5">
     <p className="whitespace-pre-wrap break-words text-sm text-foreground">{observation.text}</p>
     {(observation.fromDriverApp||observation.at||(observation.actor&&names[observation.actor]))&&<p className="text-xs text-muted-foreground">{[observation.fromDriverApp?"Registrado pelo motorista":null,observation.actor?names[observation.actor]:null,observation.at?date(observation.at):null].filter(Boolean).join(" · ")}</p>}
   </div>)}
 </div>;
}
function OrderLogisticsHistoryCard({job,manager,names,onAction}:{job:LogisticsJob;manager:boolean;names:Record<string,string>;onAction:(action:LogisticsAction)=>void}){
 const events=job.events??[];
 const hasEvents=events.some(event=>Boolean(event.at||event.notes||event.recipient));
 return <div className="overflow-hidden rounded-lg border border-border bg-card text-sm">
  <div className="space-y-3 p-3 sm:p-4">
   <div className="flex flex-wrap items-center justify-between gap-2"><strong className="flex items-center gap-2">{job.kind==="pickup"?<PackagePlus size={17} className="text-primary"/>:<Truck size={17} className="text-primary"/>}{title(job.kind,job.is_service)}</strong><LogisticsStatusBadge job={job}/></div>
   <div className="flex items-start gap-2 text-xs text-muted-foreground"><CalendarClock size={15} className="shrink-0"/> <span>Agendado: {period(job)}</span></div>
   <div className="flex items-start gap-2"><MapPin size={15} className="mt-0.5 shrink-0 text-muted-foreground"/><p className="min-w-0 break-words">{job.address}</p></div>
   <LogisticsOperationObservations job={job} names={names}/>
   {hasEvents?<div className="space-y-2 border-t border-border pt-3">{events.map((event,i)=>{
    const label=event.action==="edited"?"Solicitação editada":event.action==="rescheduled"?"Reagendada":event.status?labels[event.status]:event.action==="linked"?"OS vinculada":"Atualização";
    const person=event.actor?names[event.actor]:undefined;
    return <div key={i} className="flex gap-2 text-xs"><span className="mt-1.5 size-2 shrink-0 rounded-full bg-muted-foreground/50"/><div className="min-w-0 flex-1 space-y-1"><div className="flex flex-wrap items-center justify-between gap-1"><strong>{label}</strong>{event.at&&<span className="text-muted-foreground">{date(event.at)}</span>}</div>{person&&<p className="text-muted-foreground">Registrado por: {person}</p>}{event.action==="edited"&&<div className="space-y-1 text-muted-foreground">{event.previous_kind&&event.kind&&event.previous_kind!==event.kind&&<p>{title(event.previous_kind)} → {title(event.kind)}</p>}{event.previous_address!==event.address&&<><p className="break-words">Endereço anterior: {event.previous_address}</p><p className="break-words">Novo endereço: {event.address}</p></>}{(event.previous_start!==event.window_start||event.previous_end!==event.window_end)&&<p>Agendamento: {date(event.previous_start)} – {date(event.previous_end)} → {date(event.window_start)} – {date(event.window_end)}</p>}</div>}{event.recipient&&<p className="break-words">{event.status==="collected"?"Entregou ao motorista":event.status==="delivered"?"Recebeu a entrega":event.status==="received"?"Recebeu na assistência":"Responsável informado"}: {event.recipient}</p>}{event.notes&&!isOperationConfirmationEvent(job,event)&&<p className="whitespace-pre-wrap break-words text-muted-foreground">{event.status==="cancelled"?"Motivo: ":""}{event.notes}</p>}</div></div>;
   })}</div>:<div className="space-y-1 text-xs text-muted-foreground">{job.collected_at&&<p>Coletada em: {date(job.collected_at)}</p>}{job.finished_at&&<p>Encerrada em: {date(job.finished_at)}</p>}{job.last_actor&&names[job.last_actor]&&<p>Registrado por: {names[job.last_actor]}</p>}{job.recipient&&<p>Responsável informado: {job.recipient}</p>}{job.notes&&!getOperationObservations(job).some(note=>note.text===job.notes?.trim())&&<p className="whitespace-pre-wrap break-words">{job.notes}</p>}</div>}
  </div>
  {manager&&<div className="flex flex-wrap items-center justify-center gap-2 border-t border-border p-3">{canShowLogisticsEvidence(job)&&<AdminButton variant="secondary" size="sm" onClick={()=>onAction("evidence")}><Images size={15}/> Evidências</AdminButton>}<AdminButton variant="secondary" size="sm" onClick={()=>onAction("incident")}><AlertTriangle size={15}/> Ocorrências</AdminButton>{["requested","assigned","arrived","loaded"].includes(job.status)&&<AdminIconButton variant="tertiary" ariaLabel={hasLogisticsSchedule(job)?"Reagendar":"Agendar"} onClick={()=>onAction("schedule")}><CalendarClock size={16}/></AdminIconButton>}{canCancelLogisticsJob(job)&&<AdminIconButton variant="quaternary" ariaLabel="Cancelar operação" onClick={()=>onAction("cancel")}><CircleX size={16}/></AdminIconButton>}</div>}
 </div>;
}
export function OrderLogisticsSection({order,menuOpen,onMenuClose}:{order:any;menuOpen?:boolean;onMenuClose?:()=>void}) {
 const {activeOrganizationId,hasPermission,hasModule}=useAuth();
 if(!activeOrganizationId||!canUseOrderLogistics(order,activeOrganizationId,hasModule,hasPermission))return null;
 const manager=canManageOrderLogistics(hasPermission),allowedKinds=order.completed_at?[]:allowedOrderLogisticsKinds(hasPermission).filter(kind=>kind!=="pickup"||!order.is_solved);
 return <OrderLogisticsDialog key={activeOrganizationId+":"+order.id+":"+manager+":"+allowedKinds.join(",")} org={activeOrganizationId} order={order} manager={manager} allowedKinds={allowedKinds} menuOpen={menuOpen} onMenuClose={onMenuClose}/>;
}
function OrderLogisticsDialog({org,order,manager,allowedKinds,menuOpen,onMenuClose}:{org:string;order:any;manager:boolean;allowedKinds:JobKind[];menuOpen?:boolean;onMenuClose?:()=>void}){
 const canRequest=allowedKinds.length>0;
 const initialStep=canRequest?"request":"history";
 const initialKind=allowedKinds[0]??"pickup";
 const [localOpen,setLocalOpen]=useState(false);
 const open=menuOpen??localOpen;
 const [step,setStep]=useState<"request"|"history"|LogisticsViewAction>(initialStep);
 const [newJourney,setNewJourney]=useState(false);
 const [actionOrigin,setActionOrigin]=useState<"request"|"history">("request");
 const [editDraft,setEditDraft]=useState<{job:LogisticsJob;kind:JobKind;address:string;start:string;end:string}|null>(null);
 const [actionJobId,setActionJobId]=useState<string|null>(null);
 const [actionBusy,setActionBusy]=useState(false);
 const [signing,setSigning]=useState(false);

 const [kind,setKind]=useState<JobKind>(initialKind);
 const [custom,setCustom]=useState(false),[address,setAddress]=useState<Address>({...emptyAddress});
 const [scheduledDate,setScheduledDate]=useState(""),[scheduledTime,setScheduledTime]=useState("");
 const scheduled=scheduledDate&&scheduledTime?scheduledDate+"T"+scheduledTime:"";
 const [busy,setBusy]=useState(false),[error,setError]=useState("");
 const qc=useQueryClient();
 const defaultFields=orderAddressFields(order);
 const defaultAddress=formatDestination(defaultFields);
 const destination=custom?formatDestination(address):defaultAddress;
 const mapUrl=getAddressMapUrl(custom?address:defaultFields);
 const addressValid=!custom||Object.keys(validateCustomerAddress(address)).length===0;
 const jobs=useQuery({queryKey:["logistics-jobs",org,order.id],queryFn:()=>listJobs(org,order.id),enabled:menuOpen===undefined||open,retry:false,refetchOnWindowFocus:"always",refetchOnMount:"always",refetchInterval:query=>query.state.data?.some(job=>!terminal(job))?15000:false,staleTime:30000});
 const orderChannelId=useId();
 // The order page is outside FleetWorkspace; subscribe to just this order.
 useEffect(()=>{
  if(!org||!order.id||(menuOpen!==undefined&&!open))return;
  const refresh=()=>{void qc.invalidateQueries({queryKey:["logistics-jobs",org,order.id]});};
  const channel=supabase.channel("order-logistics:"+org+":"+order.id+":"+orderChannelId);
  for(const event of ["INSERT","UPDATE"] as const)channel.on("postgres_changes",{event,schema:"public",table:"logistics_jobs",filter:"order_id=eq."+order.id},refresh);
  channel.subscribe(status=>{if(status==="SUBSCRIBED")refresh();});
  return()=>{void supabase.removeChannel(channel);};
 },[org,order.id,orderChannelId,menuOpen===undefined,open,qc]);
 useEffect(()=>{if(open)void jobs.refetch();},[open]);
 const rows=[...(jobs.data??[])].sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));
 const active=rows.find(j=>!terminal(j));
 const delivered=rows.find(j=>j.kind==="delivery"&&j.status==="delivered");
 const canCreateRequest=canRequest&&jobs.isSuccess&&!active&&!delivered&&!order.completed_at&&!order.cancelled_at&&!order.logistics_counter_confirmed;
 const nextStatus=active&&manager?next(active):null;
 const [operationOpen,setOperationOpen]=useState(false),[operationPerson,setOperationPerson]=useState(""),[operationShift,setOperationShift]=useState(""),[operationPhoto,setOperationPhoto]=useState<File|null>(null),[collectPayment,setCollectPayment]=useState(false);
 const [terms,setTerms]=useState<DeliveryTermsForm>(emptyDeliveryTerms);
 const fleet=useQuery({queryKey:["logistics-fleet",org],queryFn:()=>listFleet(org),enabled:Boolean(open&&manager&&operationOpen&&nextStatus==="assigned"),staleTime:0,retry:false});
 const operationLabels:Partial<Record<JobStatus,string>>={assigned:"Atribuir jornada",received:"Confirmar recebimento"};
 const needsReceipt=nextStatus==="received";
 const confirmOperation=async()=>{
  if(!manager||!active||!nextStatus||busy||(nextStatus==="assigned"&&!operationShift)||(needsReceipt&&(!operationPerson.trim()||!operationPhoto)))return;
  setBusy(true);setError("");
  try{
   if(needsReceipt)await confirmReceipt(org,active,operationPerson.trim(),operationPhoto!);
   else await advanceJob(org,active,nextStatus,{shift_id:operationShift});
   setOperationOpen(false);setOperationPerson("");setOperationPhoto(null);setOperationShift("");
   await Promise.all([qc.invalidateQueries({queryKey:["logistics-jobs",org]}),qc.invalidateQueries({queryKey:["logistics-route-jobs",org]}),qc.invalidateQueries({queryKey:["logistics-my-jobs",org]}),qc.invalidateQueries({queryKey:["orders"]})]);
   notifyAdmin("Operação atualizada com sucesso.","success");
  }catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}
 };
 useLayoutEffect(()=>{if(open){setOperationOpen(false);setOperationPerson("");setOperationPhoto(null);setOperationShift("");}},[active?.id,active?.status,open]);
 useLayoutEffect(()=>{if(open){setEditDraft(null);setActionJobId(null);setStep(initialStep);setNewJourney(false);setError("");setScheduledDate("");setScheduledTime("");setCollectPayment(false);setTerms(emptyDeliveryTerms);setCustom(false);setAddress({...emptyAddress});setKind(initialKind);}},[open,initialStep,initialKind]);

 // Cancelled requests belong exclusively to history. Do not resurrect an older terminal request.
 const latest=delivered??active??(rows[0]?.status==="cancelled"?undefined:rows[0]);
 const actionJob=rows.find(j=>j.id===actionJobId);
 const inAction=step!=="request"&&step!=="history";
 const actorIds=Array.from(new Set(rows.flatMap(job=>[job.last_actor,...(job.events??[]).map(event=>event.actor)]).filter((id):id is string=>Boolean(id)))).sort();
 const actorNames=useQuery({queryKey:["logistics-actor-names",org,actorIds],queryFn:()=>listLogisticsActorNames(org,actorIds),enabled:open&&step==="history"&&manager&&actorIds.length>0,staleTime:300000,retry:false});
 const back=()=>{if(busy||actionBusy)return;setError("");if(newJourney){setNewJourney(false);return;}if(editDraft){setEditDraft(null);return;}if(inAction){setActionJobId(null);setStep(actionOrigin);}else setStep("request");};
 const goAction=(job:LogisticsJob,action:LogisticsViewAction)=>{setActionOrigin(step==="history"?"history":"request");setActionJobId(job.id);setSigning(false);setStep(action);setError("");};
 const chargeOnDelivery=kind==="delivery"&&collectPayment;
 const paymentOptions=useDeliveryPaymentOptions(org,order.id,Boolean(open&&canCreateRequest&&chargeOnDelivery));
 const valid=canCreateRequest&&allowedKinds.includes(kind)&&addressValid&&destination.trim().length>=5&&Number.isFinite(Date.parse(scheduled))&&Date.parse(scheduled)>Date.now()&&jobs.isSuccess&&(!chargeOnDelivery||!deliveryTermsFormError(terms,paymentOptions.data));
 const close=()=>{if(busy||actionBusy)return;if(menuOpen!==undefined)onMenuClose?.();else setLocalOpen(false);};
 const localDateTime=(value:string|null)=>{if(!value)return "";const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Maceio",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(value));const part=(type:string)=>parts.find(p=>p.type===type)?.value||"";return part("year")+"-"+part("month")+"-"+part("day")+"T"+part("hour")+":"+part("minute");};
 const openEdit=(job:LogisticsJob)=>{if(!manager||!canEditLogisticsRequest(job))return;setError("");setEditDraft({job,kind:job.kind,address:job.address,start:localDateTime(job.window_start),end:localDateTime(job.window_end)});};
 const parseEditDate=(value:string,previous:string|null)=>value===localDateTime(previous)?previous:value&&Number.isFinite(Date.parse(value+"-03:00"))?new Date(value+"-03:00").toISOString():null;
 const editStart=editDraft?parseEditDate(editDraft.start,editDraft.job.window_start):null;
 const editEnd=editDraft?parseEditDate(editDraft.end,editDraft.job.window_end):null;
 const editChanged=Boolean(editDraft&&(editDraft.kind!==editDraft.job.kind||editDraft.address.trim()!==editDraft.job.address||editStart!==editDraft.job.window_start||editEnd!==editDraft.job.window_end));
 const editScheduleValid=Boolean(editDraft&&((!editDraft.start&&!editDraft.end&&editDraft.kind==="pickup")||(editStart&&editEnd&&Date.parse(editEnd)>Date.parse(editStart)&&((editStart===editDraft.job.window_start&&editEnd===editDraft.job.window_end)||Date.parse(editEnd)>Date.now()))));
 const editValid=Boolean(manager&&editDraft&&active&&active.id===editDraft.job.id&&canEditLogisticsRequest(active)&&editChanged&&editScheduleValid&&editDraft.address.trim().length>=5&&editDraft.address.trim().length<=1000);
 const saveEdit=async()=>{if(!editDraft||!editValid||busy)return;setBusy(true);setError("");try{
  await editLogisticsRequest(org,editDraft.job,{kind:editDraft.kind,address:editDraft.address.trim(),window_start:editStart,window_end:editEnd});
  await qc.invalidateQueries({queryKey:["logistics-jobs",org]});setEditDraft(null);
 }catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 const save=async()=>{if(!valid||busy)return;setBusy(true);setError("");try{
 const start=new Date(scheduled);
 // Keep the existing internal planning window: one hour from the requested appointment.
 await requestJob(org,order.id,{kind,address:destination.trim(),window_start:start.toISOString(),window_end:new Date(start.getTime()+3600000).toISOString(),...(chargeOnDelivery?{collect_payment:true,...deliveryTermsPayload(terms)}:{})});
 setTerms(emptyDeliveryTerms);setCollectPayment(false);
 setScheduledDate("");setScheduledTime("");await qc.invalidateQueries({queryKey:["logistics-jobs",org]});
 }catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 return <>
 {menuOpen===undefined&&<div className="min-w-0 flex-1 md:flex-none"><button type="button" onClick={()=>{setStep(initialStep);setLocalOpen(true);setError("");}} className="admin-action-neutral-outline inline-flex min-h-10 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-2 text-xs font-bold transition-colors"><Truck size={14}/> Logística{latest&&<LogisticsStatusBadge job={latest} compact/>}</button></div>}
 <AdminModalMenu open={open} onClose={close} viewKey={newJourney?"new-journey":editDraft?"edit":step} onBack={newJourney||editDraft||inAction||(step==="history"&&canRequest)?back:undefined} navigationBusy={busy||actionBusy} title={newJourney?"Nova jornada":editDraft?"Editar solicitação":step==="history"?"Histórico logístico":step==="request"?<span className="flex flex-wrap items-center gap-2">Logística{latest&&<DeliveryPaymentBadge job={latest}/>}</span>:step==="evidence"&&actionJob?evidenceTitle(actionJob):actionTitles[step]} description={step==="evidence"?undefined:"OS "+(order.os_number??"—")} className={logisticsModalClass} bodyClassName={logisticsModalBody} nestedScrollAssist minimizable={!busy&&!actionBusy}
 headerActions={step==="evidence"&&actionJob?<EvidenceSignatureAction job={actionJob} busy={actionBusy} signing={signing} onClick={()=>setSigning(v=>!v)}/>:step==="request"&&!editDraft&&!newJourney&&<>{active&&manager&&["requested","assigned","arrived","loaded"].includes(active.status)&&<AdminIconButton variant="tertiary" ariaLabel={hasLogisticsSchedule(active)?"Reagendar":"Agendar"} disabled={busy} onClick={()=>goAction(active,"schedule")}><CalendarClock size={16}/></AdminIconButton>}{active&&manager&&canCancelLogisticsJob(active)&&<AdminIconButton variant="quaternary" ariaLabel="Cancelar operação" disabled={busy} onClick={()=>goAction(active,"cancel")}><CircleX size={16}/></AdminIconButton>}{active&&manager&&canEditLogisticsRequest(active)&&<AdminButton variant="secondary" size="sm" disabled={busy} onClick={()=>openEdit(active)}><Pencil size={16}/> Editar</AdminButton>}<AdminButton variant="secondary" size="sm" aria-label="Histórico logístico" title="Histórico logístico" disabled={busy} onClick={()=>{setStep("history");setError("");}}><History size={16}/><span className="hidden sm:inline">Histórico</span>{jobs.isSuccess&&<span className="inline-flex min-w-5 items-center justify-center rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-primary" aria-label={rows.length+" operações no histórico"}>{rows.length}</span>}</AdminButton></>}
 footer={newJourney?undefined:editDraft?<div className="flex w-full justify-end gap-2"><AdminButton disabled={!editValid||busy} loading={busy} onClick={()=>void saveEdit()}><Save size={16}/> Salvar</AdminButton></div>:inAction?undefined:<div className="flex w-full flex-wrap items-center justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={close}>Fechar</AdminButton>{step==="request"&&active&&<AdminButton variant="primary" disabled={busy} onClick={()=>{setStep("history");setError("");}}><History size={15}/> Acompanhar operação</AdminButton>}{step==="request"&&canCreateRequest&&<AdminButton disabled={!valid||busy} loading={busy} onClick={()=>void save()}>Registrar</AdminButton>}</div>}>
 {newJourney&&active?<CreateAssignedJourney org={org} job={active} onBusyChange={setActionBusy} onCreated={()=>{setNewJourney(false);setOperationOpen(false);}}/>:editDraft?<form className="space-y-4" onSubmit={e=>{e.preventDefault();void saveEdit();}}>
 <FSelect label="Operação" required value={editDraft.kind} disabled={busy} onChange={(e:any)=>setEditDraft(d=>d?{...d,kind:e.target.value as JobKind}:d)} options={[{value:"pickup",label:"Coleta"},{value:"delivery",label:"Entrega"}]}/>
 <FTextarea label="Endereço" required value={editDraft.address} disabled={busy} onChange={(e:any)=>setEditDraft(d=>d?{...d,address:e.target.value}:d)}/>
 <div className="grid gap-3 sm:grid-cols-2">
 <FInput label="Agendamento de" type="datetime-local" value={editDraft.start} disabled={busy} onChange={(e:any)=>setEditDraft(d=>d?{...d,start:e.target.value}:d)}/>
 <FInput label="Agendamento até" type="datetime-local" value={editDraft.end} disabled={busy} onChange={(e:any)=>setEditDraft(d=>d?{...d,end:e.target.value}:d)}/>
 </div>
 <p className="text-xs text-muted-foreground">A alteração será registrada no histórico. Horário de Brasília.</p>
 {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
 </form>:inAction?(actionJob?(step==="evidence"?<LogisticsEvidence key={actionJob.id} org={org} job={actionJob} embedded onBusyChange={setActionBusy} signingOpen={signing} onSigningChange={setSigning}/>:step==="payment"?<DeliveryPaymentEditor key={actionJob.id} org={org} job={actionJob} onBusyChange={setActionBusy} onBack={()=>{setActionJobId(null);setStep(actionOrigin);}}/>:<LogisticsJobTools key={actionJob.id+":"+step} org={org} job={actionJob} manager={manager} embeddedAction={step as Exclude<LogisticsAction,"evidence">} onBack={()=>{setActionJobId(null);setStep(actionOrigin);}} onBusyChange={setActionBusy}/>):<p className="py-8 text-center text-sm text-muted-foreground">Operação indisponível.</p>):step==="history"?<div className="space-y-3">
 {jobs.isError?<p role="alert" className="py-6 text-center text-sm text-muted-foreground">Não foi possível consultar o histórico.</p>:jobs.isPending?<LoadingState text="Consultando histórico..." delayMs={700} />:!rows.length?<div className="py-10 text-center text-sm text-muted-foreground">Nenhum histórico logístico.</div>:rows.map(job=><OrderLogisticsHistoryCard key={job.id} job={job} manager={manager} names={actorNames.data??{}} onAction={action=>goAction(job,action)}/>)}</div>:
 <form className="space-y-4" onSubmit={e=>{e.preventDefault();void save();}}>
 {latest&&<section className="min-w-0 space-y-4" aria-label="Status logístico"><div className="flex flex-wrap items-center justify-between gap-2"><div className="flex min-w-0 items-center gap-2"><span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">{latest.kind==="pickup"?<PackagePlus size={19}/>:<Truck size={19}/>}</span><h3 className="text-sm font-bold text-foreground">{title(latest.kind,latest.is_service)}</h3><LogisticsHelp active={Boolean(active)}/></div><LogisticsStatusBadge job={latest}/></div><div className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2"><div className="flex min-w-0 items-start gap-2"><CalendarClock size={16} className="mt-0.5 shrink-0 text-muted-foreground"/><div className="min-w-0"><p className={displayLabel}>Agendamento de</p><p className="break-words text-sm font-medium text-foreground">{date(latest.window_start)}</p></div></div><div className="flex min-w-0 items-start gap-2"><CalendarClock size={16} className="mt-0.5 shrink-0 text-muted-foreground"/><div className="min-w-0"><p className={displayLabel}>Agendamento até</p><p className="break-words text-sm font-medium text-foreground">{hasLogisticsSchedule(latest)?date(latest.window_end):"—"}</p></div></div><div className="flex min-w-0 items-start gap-2 sm:col-span-2"><MapPin size={16} className="mt-0.5 shrink-0 text-muted-foreground"/><div className="min-w-0"><p className={displayLabel}>Endereço</p><div className="flex items-center gap-2"><p className="min-w-0 flex-1 break-words text-sm leading-relaxed text-foreground">{latest.address||"—"}</p>{latest.address?.trim()&&<NavigationLinks destination={latest.address} iconOnly/>}</div></div></div></div><LogisticsOperationObservations job={latest} names={actorNames.data??{}}/>{latest.collect_payment&&latest.kind==="delivery"&&<DeliveryPaymentStatus job={latest}/>}{latest.status==="delivered"&&<div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3"><div><p className="text-xs font-semibold text-muted-foreground">Entrega concluída em</p><p className="text-sm font-medium">{date(latest.finished_at)}</p></div>{canShowLogisticsEvidence(latest)&&<AdminButton type="button" variant="secondary" disabled={busy} onClick={()=>goAction(latest,"evidence")}><Images size={15}/> Evidências</AdminButton>}</div>}{canCreateRequest&&<div className="border-t border-border pt-1"/>}</section>}
 {active&&!delivered&&manager&&<div className="space-y-3">
  <div className="flex flex-wrap items-center justify-center gap-2">
   {nextStatus&&<AdminButton type="button" variant="primary" disabled={busy} onClick={()=>{setOperationOpen(!operationOpen);setError("");}}>{operationLabels[nextStatus]}</AdminButton>}
   {canShowLogisticsEvidence(active)&&<AdminButton type="button" variant="secondary" disabled={busy} onClick={()=>goAction(active,"evidence")}><Images size={15}/> Evidências</AdminButton>}
   <AdminButton type="button" variant="secondary" disabled={busy} onClick={()=>goAction(active,"incident")}><AlertTriangle size={15}/> Ocorrências</AdminButton>
   {canEditDeliveryPayment(active)&&<AdminButton type="button" variant="tertiary" disabled={busy} onClick={()=>goAction(active,"payment")}>{deliveryPaymentActionLabel(active)}</AdminButton>}
  </div>
  {operationOpen&&nextStatus&&<div className="space-y-3 border-t border-border pt-3">
   {nextStatus==="assigned"&&<><FSelect label="Jornada" required value={operationShift} onChange={(e:any)=>setOperationShift(e.target.value)} options={[{value:"",label:fleet.isPending?"Consultando jornadas...":"Selecione uma jornada"},...(fleet.data?.activeShifts??[]).map(shift=>({value:shift.id,label:(fleet.data?.employees.find(e=>e.id===fleet.data?.drivers.find(d=>d.id===shift.driver_id)?.employee_id)?.full_name||"Motorista")+" · "+(fleet.data?.vehicles.find(v=>v.id===shift.vehicle_id)?.name||"Veículo")}))]}/>{fleet.isError&&<p role="alert" className="text-xs text-destructive">Não foi possível consultar as jornadas.</p>}<AdminButton type="button" variant="tertiary" disabled={busy} onClick={()=>setNewJourney(true)}><Plus size={16}/> Nova jornada</AdminButton></>}
   {needsReceipt?<><EvidenceFileField id="logistics-receipt-photo" label="Foto do recebimento na assistência" file={operationPhoto} onChange={setOperationPhoto} disabled={busy}/>
   <FInput id="logistics-operation-person" label="Quem recebeu na assistência" required maxLength={200} value={operationPerson} onChange={(e:any)=>setOperationPerson(e.target.value)} submitAction={{label:operationLabels.received,loading:busy,disabled:!operationPerson.trim()||!operationPhoto,onClick:()=>void confirmOperation()}}/></>
   :<AdminButton type="button" loading={busy} disabled={busy||!operationShift} onClick={()=>void confirmOperation()}>Confirmar</AdminButton>}
  </div>}
 </div>}
 {canCreateRequest&&<>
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
 </div>
 {kind==="delivery"&&<DeliveryPaymentTermsSection checked={collectPayment} onCheckedChange={setCollectPayment} form={terms} onChange={setTerms} options={paymentOptions.data} loadError={paymentOptions.error} disabled={busy}/>}</>}
 {jobs.isError&&<p role="alert" className="text-xs text-red-600">Não foi possível consultar o status logístico.</p>}
 {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
 </form>}
 </AdminModalMenu></>;
}
export function LogisticsJobsWorkspace({organizationId:org,scope="all",shiftId,onDragJob,draggedJob}:{organizationId:string;scope?:"all"|"waiting"|"journey";shiftId?:string;onDragJob?:(id:string|null)=>void;draggedJob?:string|null}) {
  const jobs=useQuery({queryKey:scope==="journey"?["logistics-jobs",org,"journey",shiftId]:["logistics-jobs",org],queryFn:()=>scope==="journey"&&shiftId?listJourneyJobs(org,shiftId):listJobs(org),enabled:scope!=="journey"||Boolean(shiftId),staleTime:30000,retry:false,refetchOnWindowFocus:false});
  const equipment=useLogisticsEquipment(org,jobs.data??[]);
  const fleet=useQuery({queryKey:["logistics-fleet",org],queryFn:()=>listFleet(org),staleTime:60000,retry:false,refetchOnWindowFocus:false});
  const qc=useQueryClient();
  const [filter,setFilter]=useState<"all"|"pickup"|"delivery"|"unlinked">("all");
  const {hasPermission}=useAuth();
  const canCreateManual=hasPermission("field_tracking.manage");
  const [manualOpen,setManualOpen]=useState(false);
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
  const [detailView,setDetailView]=useState<"details"|"assign"|"new-journey"|LogisticsViewAction>("details");
  const [detailBusy,setDetailBusy]=useState(false);
  const [detailSigning,setDetailSigning]=useState(false);
  const openDetail=(id:string,historical:boolean)=>{setDetailView("details");setDetailJob({id,historical});};
  const closeDetail=()=>{if(!detailBusy)setDetailJob(null);};
  const [shift,setShift]=useState("");
  const [person,setPerson]=useState("");
  const [notes,setNotes]=useState("");
  const [receiptPhoto,setReceiptPhoto]=useState<File|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const choose=(job:LogisticsJob,status:JobStatus)=>{setSelected({job,status});setShift("");setPerson("");setNotes("");setReceiptPhoto(null);setError("");};
  const needsPerson=selected?.status==="received";
  const confirm=async()=>{
    if(!selected||busy||(selected.status==="assigned"&&!shift)||(needsPerson&&(!person.trim()||!receiptPhoto))||(selected.status==="cancelled"&&!notes.trim()))return;
    setBusy(true);setError("");
    try{
      if(needsPerson)await confirmReceipt(org,selected.job,person.trim(),receiptPhoto!,notes.trim()||undefined);
      else await advanceJob(org,selected.job,selected.status,{...(selected.status==="assigned"?{shift_id:shift}:{}),...(notes.trim()?{notes:notes.trim()}: {})});
      setSelected(null);notifyAdmin("Operação atualizada com sucesso.","success");await Promise.all([qc.invalidateQueries({queryKey:["logistics-jobs",org]}),qc.invalidateQueries({queryKey:["logistics-route-jobs",org]}),qc.invalidateQueries({queryKey:["logistics-my-jobs",org]})]);
    }catch(e){const message=systemErrorMessage(e);setError(message);notifyAdmin(message,"error");}finally{setBusy(false);}
  };
  const operationsPending=jobs.isPending||fleet.isPending;
  if(jobs.isError||fleet.isError||(!fleet.data&&!operationsPending))return <AdminCard className="space-y-2 p-4"><p role="alert" className="text-sm">Não foi possível consultar operações e jornadas.</p><AdminButton variant="secondary" onClick={()=>{void jobs.refetch();void fleet.refetch();}}>Tentar novamente</AdminButton></AdminCard>;
  const {drivers,employees,vehicles,activeShifts}=fleet.data??{drivers:[],employees:[],vehicles:[],activeShifts:[]};
  const scoped=(jobs.data??[]).filter(j=>scope==="all"||scope==="journey"?(scope==="all"||j.shift_id===shiftId):!j.shift_id||!activeShifts.some(s=>s.id===j.shift_id)||terminal(j));
  const operational=scope==="all"?scoped.filter(j=>!terminal(j)):scoped;
  const visible=operational.filter(j=>(filter==="all"||(filter==="unlinked"?!j.order_id&&!j.is_manual&&j.status==="received":j.kind===filter))&&(!legendKinds.length||legendKinds.includes(j.kind))&&[jobReference(j),j.pickup_contact,j.order_id?equipment.data?.[j.order_id]?.customerName:null,j.pickup_equipment,j.address].join(" ").toLocaleLowerCase("pt-BR").includes(search.trim().toLocaleLowerCase("pt-BR")));
  const shiftName=(id:string)=>{const s=activeShifts.find(x=>x.id===id);return s?(employees.find(e=>e.id===drivers.find(d=>d.id===s.driver_id)?.employee_id)?.full_name??"Motorista")+" · "+(vehicles.find(v=>v.id===s.vehicle_id)?.name??"Veículo"):"Jornada indisponível";};
  const detail=detailJob?(detailJob.historical?history.data?.rows:jobs.data)?.find(j=>j.id===detailJob.id):undefined;
  const renderTable=(rows:LogisticsJob[],limit:number,historical=false)=><Table aria-label="Coletas e entregas" className="min-w-[780px]"><TableHeader><TableRow>{["Operação","Cliente","Agendamento","Situação","Jornada","Percorrida","Estimada"].map(h=><TableHead key={h} className="!h-auto !text-[10px] !font-bold !text-muted-foreground">{h}</TableHead>)}</TableRow></TableHeader><TableBody>
  {rows.length?rows.slice(0,limit).map(job=>{const draggable=!historical&&hasLogisticsSchedule(job)&&job.status==="requested"&&!job.shift_id&&Boolean(onDragJob);const details=historical?historyEquipment.data:equipment.data;const customer=(job.order_id?details?.[job.order_id]?.customerName:undefined)||job.pickup_contact;const open=()=>openDetail(job.id,historical);return <TableRow key={job.id} className={"!cursor-pointer "+(draggedJob===job.id?"opacity-50":"")} draggable={draggable} onDragStart={e=>{if(!draggable){e.preventDefault();return;}e.dataTransfer.effectAllowed="move";e.dataTransfer.setData(LOGISTICS_DRAG_TYPE,job.id);onDragJob?.(job.id);}} onDragEnd={()=>onDragJob?.(null)} onClick={open}>
  <TableCell><button type="button" className="inline-flex items-center gap-2 text-left font-semibold hover:underline" onClick={e=>{e.stopPropagation();open();}}>{draggable&&<GripVertical size={14} className="text-muted-foreground"/>}{job.kind==="pickup"?<PackagePlus size={15} className="text-blue-500"/>:<PackageCheck size={15} className="text-emerald-500"/>}{jobReference(job)}<span className="text-xs font-normal text-muted-foreground">{title(job.kind,job.is_service)}</span></button></TableCell>
  <TableCell><span className="block max-w-56 truncate" title={customer??undefined}>{customer||"—"}</span><span className="block max-w-56 truncate text-xs text-muted-foreground" title={job.address}>{job.address}</span></TableCell><TableCell className="tabular-nums">{period(job)}</TableCell><TableCell><span className={"inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-semibold "+statusStyle[job.status]}><span className="size-2 rounded-full bg-current"/>{labels[job.status]}</span></TableCell><TableCell>{job.shift_id?scope==="journey"?"Esta jornada":activeShifts.some(s=>s.id===job.shift_id)?shiftName(job.shift_id):"Jornada registrada":"Em espera"}</TableCell><TableCell><JobDistances org={org} job={job} shift={activeShifts.find(s=>s.id===job.shift_id)} kind="actual"/></TableCell><TableCell><JobDistances org={org} job={job} shift={activeShifts.find(s=>s.id===job.shift_id)} kind="estimated"/></TableCell></TableRow>; }):<TableRow><TableCell colSpan={7} className="py-5 text-center text-muted-foreground">Nenhuma operação encontrada.</TableCell></TableRow>}
  </TableBody></Table>;

  const compactJourneyTable=(rows:LogisticsJob[],limit:number)=><div className="min-w-0 overflow-hidden [&_[data-slot=table-container]]:!overflow-x-hidden"><Table aria-label="Coletas e entregas" className="w-full table-fixed text-xs"><TableHeader><TableRow>{[{label:"Operação",cls:"w-[19%] sm:w-[14%]"},{label:"Cliente",cls:"w-[30%] sm:w-[33%]"},{label:"Agendamento",cls:"w-[23%] sm:w-[15%]"},{label:"Situação",cls:"w-[28%] sm:w-[16%]"},{label:"Percorrida",cls:"hidden sm:table-cell sm:w-[11%]"},{label:"Estimada",cls:"hidden sm:table-cell sm:w-[11%]"}].map(h=><TableHead key={h.label} className={"!h-auto !whitespace-normal !px-2 !py-2 !text-[10px] !font-bold !text-muted-foreground "+h.cls}>{h.label}</TableHead>)}</TableRow></TableHeader><TableBody>
  {rows.length?rows.slice(0,limit).map(job=>{const customer=(job.order_id?equipment.data?.[job.order_id]?.customerName:undefined)||job.pickup_contact;const open=()=>openDetail(job.id,false);const assigned=activeShifts.find(s=>s.id===job.shift_id);return <TableRow key={job.id} className="!cursor-pointer [&_td]:!whitespace-normal [&_td]:!px-2 [&_td]:!py-2" onClick={open}>
   <TableCell><div className="min-w-0"><div className="flex min-w-0 items-center gap-1">{job.kind==="pickup"?<PackagePlus size={14} className="hidden shrink-0 text-blue-500 sm:block"/>:<PackageCheck size={14} className="hidden shrink-0 text-emerald-500 sm:block"/>}{job.order_id?<a href={"/admin/orders/"+encodeURIComponent(job.order_id)} target="_blank" rel="noopener noreferrer" title="Abrir OS em outra aba" className="min-w-0 break-words font-semibold text-primary hover:underline" onClick={e=>e.stopPropagation()}>{jobReference(job)}</a>:<button type="button" onClick={e=>{e.stopPropagation();open();}} className="min-w-0 break-all text-left font-semibold hover:underline">{jobReference(job)}</button>}</div><span className="block text-[11px] text-muted-foreground">{title(job.kind,job.is_service)}</span></div></TableCell>
   <TableCell><span className="block overflow-hidden whitespace-nowrap font-medium [mask-image:linear-gradient(to_right,black_calc(100%_-_16px),transparent)]" title={customer??undefined}>{customer||"—"}</span><span className="block overflow-hidden whitespace-nowrap text-[11px] text-muted-foreground [mask-image:linear-gradient(to_right,black_calc(100%_-_16px),transparent)]" title={job.address}>{job.address}</span><div className="mt-1 text-[10px] text-muted-foreground sm:hidden"><span>Perc.: <JobDistances org={org} job={job} shift={assigned} kind="actual"/></span><span className="block">Est.: <JobDistances org={org} job={job} shift={assigned} kind="estimated"/></span></div></TableCell>
   <TableCell className="tabular-nums"><span className="block">{date(job.window_start)}</span>{hasLogisticsSchedule(job)&&<span className="block text-[11px] text-muted-foreground">Até {date(job.window_end)}</span>}</TableCell>
   <TableCell><span className={"inline-flex max-w-full items-start gap-1 rounded-lg px-1.5 py-1 text-[10px] font-semibold leading-tight "+statusStyle[job.status]}><span className="mt-1 size-1.5 shrink-0 rounded-full bg-current"/><span className="min-w-0 break-words">{labels[job.status]}</span></span></TableCell>
   <TableCell className="hidden sm:table-cell"><JobDistances org={org} job={job} shift={assigned} kind="actual"/></TableCell><TableCell className="hidden sm:table-cell"><JobDistances org={org} job={job} shift={assigned} kind="estimated"/></TableCell>
  </TableRow>;}):<TableRow><TableCell colSpan={6} className="py-5 text-center text-muted-foreground">Nenhuma operação encontrada.</TableCell></TableRow>}</TableBody></Table></div>;
  const detailEquipment=detailJob?.historical?historyEquipment.data:equipment.data;
  const detailCustomer=detail?(detail.order_id?detailEquipment?.[detail.order_id]?.customerName:undefined)||detail.pickup_contact:undefined;
  const detailShift=detail?activeShifts.find(s=>s.id===detail.shift_id):undefined;
  const detailNext=detail?next(detail):null;
  const detailField=(label:string,value:string|null|undefined)=><div className="min-w-0"><p className={displayLabel}>{label}</p><p className="break-words text-sm font-medium">{value||"—"}</p></div>;
  return <div className="min-w-0 space-y-4">
    {scope!=="journey"&&<AdminCard square><AdminCardHeader className="!border-b-0 flex-wrap gap-3">
      <h3 className="shrink-0 text-xs font-black uppercase leading-tight tracking-[0.12em] text-foreground">{scope==="waiting"?"Em espera":"Coletas e entregas"}</h3>
      <div className="ml-auto flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
        <div className="min-w-[160px] flex-1 sm:max-w-sm"><FInput value={search} onChange={(e:any)=>setSearch(e.target.value)} placeholder="Buscar OS, cliente ou endereço" aria-label="Buscar operação"/></div>
        <div className="min-w-[160px] sm:w-[210px]"><FSelect value={filter} onChange={(e:any)=>changeOperationFilter(e.target.value as typeof filter)} options={[{value:"all",label:"Todas as operações"},{value:"pickup",label:"Coletas"},{value:"delivery",label:"Entregas"},...(scope==="all"?[]:[{value:"unlinked",label:"Aguardando vínculo à OS"}])]}/></div>
        {scope==="all"&&<AdminButton variant="secondary" size="sm" onClick={()=>{setHistoryPage(0);setHistoryFilter("all");setHistoryKind("all");setHistoryOpen(true);}}><History size={16}/> Histórico</AdminButton>}
        {canCreateManual&&<AdminButton variant="secondary" size="sm" onClick={()=>setManualOpen(true)}><Plus size={16}/> Operação manual</AdminButton>}
      </div>
    </AdminCardHeader></AdminCard>}
      <div role="region" aria-label="Lista de coletas e entregas" className="min-w-0">
      <AdminProgressiveTable square backToTopMode="hidden" pending={operationsPending} pendingText="Consultando operações..." className="[&_th]:md:py-2 [&_td]:md:py-2.5" loadedCount={Math.min(operationLimit,visible.length)} totalCount={visible.length} hasMore={operationLimit<visible.length} loadingMore={false} onLoadMore={()=>setOperationLimit(n=>n+20)} onRetry={()=>setOperationLimit(n=>n+20)}
        legend={scope==="journey"?undefined:<div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-4 py-3 text-[11px] md:py-2 font-semibold text-muted-foreground" aria-label="Legenda das coletas e entregas"><span className="font-bold text-foreground">Legenda:</span><AdminLegendFilter label="Coleta" color="#3b82f6" selected={legendKinds.includes("pickup")} onToggle={()=>toggleKind("pickup")}/><AdminLegendFilter label="Entrega" color="#10b981" selected={legendKinds.includes("delivery")} onToggle={()=>toggleKind("delivery")}/>{(filter!=="all"||legendKinds.length>0||search.trim())&&<span className={`min-w-[22ch] font-normal tabular-nums text-primary ${operationsPending?"invisible":""}`}>Total do filtro: {visible.length} operações</span>}{onDragJob&&<span title="Arraste uma operação solicitada até uma jornada ou use Atribuir jornada nos detalhes." className="inline-flex items-center gap-1 font-normal"><GripVertical size={13}/> Arraste para atribuir</span>}<span className="ml-auto min-w-[24ch] min-h-4 text-right font-normal tabular-nums" aria-live="polite">{operationsPending?null:<>{Math.min(operationLimit,visible.length)} de {visible.length} operações{scope!=="journey"&&(jobs.data??[]).length===200?"+":""}</>}</span></div>}>
        {scope==="journey"?compactJourneyTable(visible,operationLimit):renderTable(visible,operationLimit)}
      </AdminProgressiveTable>
      </div>
    {manualOpen&&<ManualJobDialog org={org} onClose={()=>setManualOpen(false)}/>}
    {detail&&<AdminModalMenu open={!selected} onClose={closeDetail} viewKey={detailView} onBack={detailView!=="details"?()=>setDetailView(detailView==="new-journey"?"assign":"details"):undefined} navigationBusy={detailBusy}
      title={<span className="flex min-w-0 flex-wrap items-center gap-2">{detailView==="details"?<><span>{title(detail.kind,detail.is_service)} · {detail.order_id?<a href={"/admin/orders/"+encodeURIComponent(detail.order_id)} target="_blank" rel="noopener noreferrer" className="font-semibold text-primary underline underline-offset-2">{jobReference(detail)}</a>:jobReference(detail)}</span><LogisticsStatusBadge job={detail}/><DeliveryPaymentBadge job={detail}/></>:<span>{detailView==="evidence"?evidenceTitle(detail):detailView==="assign"?"Atribuir jornada":detailView==="new-journey"?"Nova jornada":actionTitles[detailView]}</span>}</span>} description={detailView==="details"||detailView==="evidence"?undefined:jobReference(detail)} className={logisticsModalClass} bodyClassName={logisticsModalBody} nestedScrollAssist minimizable={!detailBusy}
      headerActions={detailView==="details"?<>{["requested","assigned","arrived","loaded"].includes(detail.status)&&<AdminIconButton variant="tertiary" ariaLabel={hasLogisticsSchedule(detail)?"Reagendar":"Agendar"} title={hasLogisticsSchedule(detail)?"Reagendar":"Agendar"} onClick={()=>setDetailView("schedule")}><CalendarClock size={16}/></AdminIconButton>}{canCancelLogisticsJob(detail)&&<AdminIconButton variant="quaternary" ariaLabel="Cancelar operação" title="Cancelar operação" onClick={()=>setDetailView("cancel")}><CircleX size={16}/></AdminIconButton>}{canShowLogisticsEvidence(detail)&&<AdminIconButton variant="secondary" ariaLabel="Evidências" title="Evidências" onClick={()=>{setDetailSigning(false);setDetailView("evidence");}}><Images size={15}/></AdminIconButton>}</>:detailView==="evidence"?<EvidenceSignatureAction job={detail} busy={detailBusy} signing={detailSigning} onClick={()=>setDetailSigning(v=>!v)}/>:undefined}
      footer={<div className="flex w-full flex-wrap items-center justify-end gap-2">{detailView==="details"&&canEditDeliveryPayment(detail)&&<AdminButton variant="tertiary" size="sm" onClick={()=>setDetailView("payment")}>{deliveryPaymentActionLabel(detail)}</AdminButton>}{detailView==="details"&&<AdminButton variant="secondary" size="sm" onClick={()=>setDetailView("incident")}><AlertTriangle size={15}/> Ocorrências</AdminButton>}<AdminButton variant="secondary" disabled={detailBusy} onClick={closeDetail}>Fechar</AdminButton>{detailView==="details"&&!terminal(detail)&&detailNext&&<AdminButton variant="primary" disabled={detail.status!=="requested"&&Boolean(detailShift?.start_pending)} onClick={()=>{if(detailNext==="assigned"){setShift("");setDetailView("assign");}else choose(detail,detailNext);}}><CircleCheck size={16}/> {detailNext==="assigned"?"Atribuir jornada":"Confirmar recebimento"}</AdminButton>}</div>}>
      {detailView==="new-journey"?<CreateAssignedJourney org={org} job={detail} onBusyChange={setDetailBusy} onCreated={()=>setDetailView("details")}/>:detailView==="assign"?<div className="space-y-3"><FSelect label="Jornada" required value={shift} onChange={(e:any)=>setShift(e.target.value)} options={[{value:"",label:"Selecione"},...activeShifts.map(s=>({value:s.id,label:shiftName(s.id)+(s.start_pending?" · Em espera":" · Em andamento")}))]}/><div className="flex flex-wrap justify-center gap-2"><AdminButton variant="tertiary" disabled={detailBusy} onClick={()=>setDetailView("new-journey")}><Plus size={16}/> Nova jornada</AdminButton><AdminButton disabled={!shift||detailBusy} loading={detailBusy} onClick={async()=>{if(detailBusy||!shift||detail.status!=="requested")return;setDetailBusy(true);try{await advanceJob(org,detail,"assigned",{shift_id:shift});await Promise.all(["logistics-jobs","logistics-route-jobs","logistics-my-jobs"].map(key=>qc.invalidateQueries({queryKey:[key,org]})));setDetailView("details");notifyAdmin("Operação atribuída.","success");}catch(e){notifyAdmin(systemErrorMessage(e),"error");}finally{setDetailBusy(false);}}}><CircleCheck size={16}/> Confirmar</AdminButton></div></div>:detailView==="evidence"?<LogisticsEvidence key={detail.id} org={org} job={detail} embedded onBusyChange={setDetailBusy} signingOpen={detailSigning} onSigningChange={setDetailSigning}/>:detailView==="payment"?<DeliveryPaymentEditor key={detail.id} org={org} job={detail} onBusyChange={setDetailBusy} onBack={()=>setDetailView("details")}/>:detailView!=="details"?<LogisticsJobTools key={detail.id+":"+detailView} org={org} job={detail} manager embeddedAction={detailView} onBack={()=>setDetailView("details")} onBusyChange={setDetailBusy}/>:<div className="min-w-0 space-y-4">
        <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">{detailField("Cliente",detailCustomer)}{detail.pickup_phone&&detailField("Telefone",detail.pickup_phone)}{detail.shift_id&&detailField("Jornada",detailShift?shiftName(detail.shift_id):"Jornada registrada")}{detailField("Agendamento de",date(detail.window_start))}{detailField("Agendamento até",date(detail.window_end))}<div className="min-w-0 sm:col-span-2"><p className={displayLabel}>Endereço</p><div className="flex items-center gap-2"><p className="min-w-0 flex-1 break-words text-sm font-medium">{detail.address||"—"}</p>{detail.address.trim()&&<NavigationLinks destination={detail.address} iconOnly/>}</div></div></div>
        {detail.collect_payment&&<div className="border-t border-border pt-3"><DeliveryPaymentStatus job={detail}/></div>}
        <div className="space-y-2 border-t border-border pt-3"><LogisticsEquipmentDetails org={org} job={detail} details={detailEquipment} compact/>{!detail.is_manual&&<LinkPreorderPickup org={org} job={detail}/>}</div>
        <div className="space-y-3 border-t border-border pt-3"><JobDistances org={org} job={detail} shift={detailShift} kind="both"/><div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">{detailField("Chegada",detail.arrived_at?date(detail.arrived_at):null)}{detail.kind==="pickup"&&detailField("Coleta",detail.collected_at?date(detail.collected_at):null)}{detailField("Conclusão",detail.finished_at?date(detail.finished_at):null)}{detailField("Responsável",detail.recipient)}</div><LogisticsOperationObservations job={detail}/>{detail.notes&&!getOperationObservations(detail).some(note=>note.text===detail.notes?.trim())&&detailField("Observações",detail.notes)}</div>
      </div>}
    </AdminModalMenu>}
    {scope==="all"&&<AdminDialog open={historyOpen&&!detailJob} onClose={()=>setHistoryOpen(false)} title="Histórico de coletas e entregas" className="max-w-6xl" bodyClassName="h-[min(580px,70dvh)] min-h-0 overflow-y-auto" footer={<div className="flex flex-wrap items-center justify-end gap-2">
      <div className="flex items-center gap-2"><AdminIconButton variant="secondary" ariaLabel="Página anterior" disabled={historyPage===0||history.isFetching} onClick={()=>setHistoryPage(p=>Math.max(0,p-1))}><ChevronLeft size={16}/></AdminIconButton><span className="text-xs text-muted-foreground">Página {historyPage+1} de {Math.max(1,Math.ceil((history.data?.total??0)/LOGISTICS_HISTORY_PAGE_SIZE))}</span><AdminIconButton variant="secondary" ariaLabel="Próxima página" disabled={!history.data||history.isFetching||(historyPage+1)*LOGISTICS_HISTORY_PAGE_SIZE>=history.data.total} onClick={()=>setHistoryPage(p=>p+1)}><ChevronRight size={16}/></AdminIconButton></div>
      <AdminButton variant="secondary" onClick={()=>setHistoryOpen(false)}>Fechar</AdminButton></div>}>
      <div className="space-y-3"><div className="grid grid-cols-1 gap-2 sm:grid-cols-2"><FSelect label="Situação" value={historyFilter} onChange={(e:any)=>{setHistoryPage(0);setHistoryFilter(e.target.value as LogisticsHistoryFilter);}} options={[{value:"all",label:"Todas as encerradas"},{value:"completed",label:"Concluídas"},{value:"cancelled",label:"Canceladas"},{value:"unlinked",label:"Aguardando vínculo à OS"}]}/><FSelect label="Operação" value={historyKind} onChange={(e:any)=>{setHistoryPage(0);setHistoryKind(e.target.value as "all"|JobKind);}} options={[{value:"all",label:"Todas as operações"},{value:"pickup",label:"Coletas"},{value:"delivery",label:"Entregas"}]}/></div>
        {history.isPending?<LoadingState text="Consultando operações..." delayMs={700} />:history.isError?<AdminSectionEmpty className="min-h-48"><span>Não foi possível consultar o histórico.</span><AdminButton variant="secondary" size="sm" onClick={()=>void history.refetch()}>Tentar novamente</AdminButton></AdminSectionEmpty>:<><p className="text-xs text-muted-foreground">{history.data.total} operações no histórico</p><Section title="Operações encerradas" flush>{renderTable(history.data.rows,LOGISTICS_HISTORY_PAGE_SIZE,true)}</Section></>}
      </div></AdminDialog>}
    <AdminDialog open={Boolean(selected)} onClose={()=>{if(!busy)setSelected(null);}} title={selected?labels[selected.status]:"Operação"} className="max-w-lg" footer={<div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={()=>setSelected(null)}>Cancelar</AdminButton><AdminButton type="submit" form="logistics-operation-form" loading={busy} disabled={!selected||busy||(selected.status==="assigned"&&!shift)||(needsPerson&&(!person.trim()||!receiptPhoto))||(selected.status==="cancelled"&&!notes.trim())}>Confirmar</AdminButton></div>}>
      {selected&&<form id="logistics-operation-form" className="space-y-3" onSubmit={e=>{e.preventDefault();void confirm();}}>
        {selected.status==="assigned"&&<FSelect label="Jornada" required value={shift} onChange={(e:any)=>setShift(e.target.value)} options={[{value:"",label:"Selecione"},...activeShifts.map(s=>({value:s.id,label:shiftName(s.id)+(s.start_pending?" · Em espera":" · Em andamento")}))]}/>}
        {needsPerson&&<><EvidenceFileField id="logistics-workspace-receipt-photo" label="Foto do recebimento na assistência" file={receiptPhoto} onChange={setReceiptPhoto} disabled={busy}/><FInput label="Quem recebeu na assistência" required maxLength={200} value={person} onChange={(e:any)=>setPerson(e.target.value)}/></>}
        <FTextarea label={selected.status==="cancelled"?"Motivo do cancelamento":"Observação (opcional)"} value={notes} onChange={(e:any)=>setNotes(e.target.value)} maxLength={1000} required={selected.status==="cancelled"}/>
        {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
      </form>}
    </AdminDialog>
  </div>;
}


