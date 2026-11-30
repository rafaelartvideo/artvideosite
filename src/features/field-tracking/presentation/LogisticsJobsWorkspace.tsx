import { useLayoutEffect, useRef, useState } from "react";
import { Truck, History, Pencil, MapPin, RotateCcw } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AdminButton, AdminCard, AdminDialog, AdminIconButton, Section, AdminCardHeader, AdminCardContent, AdminSectionEmpty } from "@/shared/ui/admin/AdminLayout";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { FInput, FSelect, FTextarea, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { AddressFields, normalizeAddress } from "@/shared/ui/address/AddressFields";
import { emptyAddress, formatZipCode, getAddressMapUrl, validateCustomerAddress, type Address } from "@/lib/address";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { useAuth } from "@/lib/auth";
import { advanceJob, listJobs, requestJob, type JobKind, type JobStatus, type LogisticsJob } from "../infrastructure/logistics-jobs.repository";
import { NavigationLinks } from "./NavigationLinks";
import { LogisticsJobTools } from "./LogisticsJobTools";
import {NewPreorderPickup,LinkPreorderPickup} from "./LogisticsPreorder";
import { listFleet } from "../infrastructure/logistics.repository";

const field = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground";
const labels:Record<JobStatus,string>={requested:"Solicitada",assigned:"Atribuída",loaded:"Carregada",arrived:"Chegada ao cliente",collected:"Coletada · em transporte",received:"Recebida na assistência",delivered:"Entregue ao cliente",cancelled:"Cancelada"};
const title=(kind:JobKind)=>kind==="pickup"?"Coleta":"Entrega";
const date=(value:string)=>new Date(value).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"});
const next=(job:LogisticsJob):JobStatus|null=>{
  if(job.status==="requested")return "assigned";
  if(job.kind==="pickup")return ({assigned:"arrived",arrived:"collected",collected:"received"} as Partial<Record<JobStatus,JobStatus>>)[job.status]??null;
  return ({assigned:"loaded",loaded:"arrived",arrived:"delivered"} as Partial<Record<JobStatus,JobStatus>>)[job.status]??null;
};

export function canUseOrderLogistics(order:any,org:string|null|undefined,hasModule:(module:string)=>boolean,hasPermission:(permission:string)=>boolean){
 return Boolean(org&&order?.organization_id===org&&!order.cancelled_at&&String(order.order_status?.name??"").toLowerCase()!=="cancelada"&&order.service_type?.is_disposal!==true&&hasModule("field_tracking")&&hasPermission("field_tracking.view")&&hasPermission("field_tracking.manage"));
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
export function OrderLogisticsSection({order,menuOpen,onMenuClose}:{order:any;menuOpen?:boolean;onMenuClose?:()=>void}) {
 const {activeOrganizationId,hasPermission,hasModule}=useAuth();
 if(!activeOrganizationId||!canUseOrderLogistics(order,activeOrganizationId,hasModule,hasPermission))return null;
 return <OrderLogisticsDialog key={activeOrganizationId+":"+order.id} org={activeOrganizationId} order={order} menuOpen={menuOpen} onMenuClose={onMenuClose}/>;
}
function OrderLogisticsDialog({org,order,menuOpen,onMenuClose}:{org:string;order:any;menuOpen?:boolean;onMenuClose?:()=>void}){
 const [localOpen,setLocalOpen]=useState(false);
 const open=menuOpen??localOpen;
 const [step,setStep]=useState<"request"|"history">("request");
 const dialogBodyRef=useRef<HTMLDivElement>(null);
 // Each view starts at the top; avoid interpolating a previous view's height,
 // which temporarily makes the dialog body overflow during the switch.
 useLayoutEffect(()=>{
  if(open&&dialogBodyRef.current)dialogBodyRef.current.scrollTop=0;
 },[open,step]);
 const [kind,setKind]=useState<JobKind>("pickup");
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
 const valid=!active&&addressValid&&destination.trim().length>=5&&Number.isFinite(Date.parse(scheduled))&&Date.parse(scheduled)>Date.now()&&jobs.isSuccess;
 const close=()=>{if(busy)return;setStep("request");setError("");setSuccess("");setScheduledDate("");setScheduledTime("");setCustom(false);setAddress({...emptyAddress});setKind("pickup");if(menuOpen!==undefined)onMenuClose?.();else setLocalOpen(false);};
 const save=async()=>{if(!valid||busy)return;setBusy(true);setError("");setSuccess("");try{
 const start=new Date(scheduled);
 // Keep the existing internal planning window: one hour from the requested appointment.
 await requestJob(org,order.id,{kind,address:destination.trim(),window_start:start.toISOString(),window_end:new Date(start.getTime()+3600000).toISOString()});
 setSuccess("Solicitação registrada.");setScheduledDate("");setScheduledTime("");await qc.invalidateQueries({queryKey:["logistics-jobs",org]});
 }catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 return <>
 {menuOpen===undefined&&<div className="min-w-0 flex-1 md:flex-none"><button type="button" onClick={()=>{setStep("request");setLocalOpen(true);setError("");setSuccess("");}} className="inline-flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-card px-3 py-2 text-xs font-bold text-foreground hover:bg-muted"><Truck size={14}/> Logística{latest&&<span className={"max-w-28 truncate rounded-full px-1.5 py-0.5 text-[10px] "+(active?"bg-primary/10 text-primary":"bg-muted text-muted-foreground")} title={title(latest.kind)+" · "+labels[latest.status]}>{labels[latest.status]}</span>}</button></div>}
 <AdminDialog open={open} onClose={close} title={step==="history"?"Histórico logístico":"Logística"} description={"OS "+(order.os_number??"—")} className="max-w-xl" bodyRef={dialogBodyRef} bodyClassName="overflow-x-hidden overscroll-contain" minimizable={!busy}
 headerActions={step==="request"&&<AdminIconButton variant="ghost" ariaLabel="Histórico logístico" title="Histórico logístico" disabled={busy} onClick={()=>{setStep("history");setError("");}}><History size={17}/></AdminIconButton>}
 footer={<div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={step==="history"?()=>setStep("request"):close}>{step==="history"?"Voltar":"Fechar"}</AdminButton>{step==="request"&&<AdminButton disabled={!valid||busy} loading={busy} onClick={()=>void save()}>Registrar</AdminButton>}</div>}>
 {step==="history"?<div className="space-y-3">
 {jobs.isError?<p role="alert" className="py-6 text-center text-sm text-muted-foreground">Não foi possível consultar o histórico.</p>:jobs.isPending?<p className="py-6 text-center text-sm text-muted-foreground">Carregando...</p>:!rows.length?<div className="py-10 text-center text-sm text-muted-foreground">Nenhum histórico logístico.</div>:rows.map(job=><div key={job.id} className="space-y-2 rounded-lg border border-border p-3 text-sm"><div className="flex flex-wrap items-center justify-between gap-2"><strong>{title(job.kind)}</strong><span className="rounded-full bg-muted px-2 py-1 text-xs font-semibold">{labels[job.status]}</span></div><p className="text-xs text-muted-foreground">Agendado: {date(job.window_start)}</p><p>{job.address}</p><LogisticsJobTools org={org} job={job} manager/></div>)}</div>:
 <form className="space-y-4" onSubmit={e=>{e.preventDefault();void save();}}>
 {latest&&<div className="rounded-lg border border-border bg-muted/30 p-3"><p className="text-xs text-muted-foreground">Status logístico {active?"atual":"mais recente"}</p><div className="mt-1 flex flex-wrap items-center justify-between gap-2"><strong className="text-sm">{title(latest.kind)} · {labels[latest.status]}</strong><span className="text-xs">{date(latest.window_start)}</span></div><p className="mt-1 text-xs text-muted-foreground">{latest.address}</p>{active&&<p className="mt-2 text-xs text-muted-foreground">Existe uma operação em andamento. Consulte o histórico para acompanhar ou reagendar.</p>}</div>}
 <FSelect label="Operação" required value={kind} disabled={Boolean(active)||busy}
   onChange={(e:any)=>setKind(e.target.value as JobKind)}
   options={[{value:"pickup",label:"Solicitar coleta"},{value:"delivery",label:"Solicitar entrega"}]}/>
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
 {jobs.isError&&<p role="alert" className="text-xs text-red-600">Não foi possível consultar o status logístico.</p>}
 {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}{success&&<p role="status" className="text-sm text-emerald-600">{success}</p>}
 </form>}
 </AdminDialog></>;
}
export function LogisticsJobsWorkspace({organizationId:org}:{organizationId:string}) {
  const jobs=useQuery({queryKey:["logistics-jobs",org],queryFn:()=>listJobs(org),staleTime:30000,retry:false,refetchOnWindowFocus:false});
  const fleet=useQuery({queryKey:["logistics-fleet",org],queryFn:()=>listFleet(org),staleTime:60000,retry:false,refetchOnWindowFocus:false});
  const qc=useQueryClient();
  const [filter,setFilter]=useState<"all"|"pickup"|"delivery"|"unlinked">("all");
  const [search,setSearch]=useState("");
  const [selected,setSelected]=useState<{job:LogisticsJob;status:JobStatus}|null>(null);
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
      setSelected(null);notifyAdmin("Operação atualizada com sucesso.","success");await qc.invalidateQueries({queryKey:["logistics-jobs",org]});
    }catch(e){const message=systemErrorMessage(e);setError(message);notifyAdmin(message,"error");}finally{setBusy(false);}
  };
  if(jobs.isPending||fleet.isPending)return <AdminCard className="p-4">Carregando operações...</AdminCard>;
  if(jobs.isError||fleet.isError||!fleet.data)return <AdminCard className="space-y-2 p-4"><p role="alert" className="text-sm">Não foi possível consultar operações e jornadas.</p><AdminButton variant="secondary" onClick={()=>{void jobs.refetch();void fleet.refetch();}}>Tentar novamente</AdminButton></AdminCard>;
  const {drivers,employees,vehicles,activeShifts}=fleet.data;
  const shiftName=(id:string)=>{const s=activeShifts.find(x=>x.id===id);if(!s)return "Jornada indisponível";return (employees.find(e=>e.id===drivers.find(d=>d.id===s.driver_id)?.employee_id)?.full_name??"Motorista")+" · "+(vehicles.find(v=>v.id===s.vehicle_id)?.name??"Veículo");};
  const visible=(jobs.data??[]).filter(j=>(filter==="all"||(filter==="unlinked"?!j.order_id&&j.status==="received":j.kind===filter))&&[j.order_number,j.pickup_contact,j.pickup_equipment,j.address].join(" ").toLocaleLowerCase("pt-BR").includes(search.trim().toLocaleLowerCase("pt-BR")));
  return <section className="space-y-3 border-t border-border pt-5">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="flex items-center gap-2 text-base font-semibold">Coletas e entregas <span className="inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-[#0057e7] px-1.5 text-xs font-bold tabular-nums text-white">{(jobs.data??[]).length}{(jobs.data??[]).length===200?"+":""}</span></h2></div>
    <div className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_210px_auto]"><FInput value={search} onChange={(e:any)=>setSearch(e.target.value)} placeholder="Buscar OS, cliente ou endereço" aria-label="Buscar operação"/><FSelect value={filter} onChange={(e:any)=>setFilter(e.target.value as typeof filter)} options={[{value:"all",label:"Todas as operações"},{value:"pickup",label:"Coletas"},{value:"delivery",label:"Entregas"},{value:"unlinked",label:"Aguardando vínculo à OS"}]}/><NewPreorderPickup org={org}/></div>
    <div role="separator" className="border-t border-border"/>
    <div className="min-w-0 rounded-xl border border-dashed border-border p-3">
    {!visible.length&&<AdminSectionEmpty className="min-h-32">Nenhuma operação encontrada.</AdminSectionEmpty>}
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{visible.map(job=><AdminCard key={job.id} className="flex h-full flex-col">
      <AdminCardHeader className="!px-3 !py-2.5"><div className="min-w-0"><strong className="text-sm">{title(job.kind)} · {job.order_number?"OS "+job.order_number:"Pré-OS "+job.id.slice(0,8).toUpperCase()}</strong><p className="text-xs text-muted-foreground">{labels[job.status]}</p></div><span className="shrink-0 text-xs">{date(job.window_start)}</span></AdminCardHeader>
      <AdminCardContent className="flex-1 space-y-2 !p-3"><p className="text-sm">{job.address}</p>{job.pickup_contact&&<p className="text-sm">{job.pickup_contact} · {job.pickup_phone} · {job.pickup_equipment}</p>}
      {job.address.trim()&&<NavigationLinks destination={job.address}/>}
      {job.shift_id&&<p className="text-xs text-muted-foreground">{shiftName(job.shift_id)}</p>}
      <LogisticsJobTools org={org} job={job} manager/><LinkPreorderPickup org={org} job={job}/></AdminCardContent>
      <div className="flex flex-wrap items-center justify-center gap-2 border-t border-border p-3">{next(job)&&<AdminButton variant="primary" onClick={()=>choose(job,next(job)!)}>{({assigned:"Atribuir jornada",loaded:"Confirmar carregamento",arrived:"Confirmar chegada",collected:"Confirmar coleta",received:"Confirmar recebimento",delivered:"Confirmar entrega"} as Partial<Record<JobStatus,string>>)[next(job)!]}</AdminButton>}{["requested","assigned"].includes(job.status)&&<AdminButton variant="secondary" onClick={()=>choose(job,"cancelled")}>Cancelar</AdminButton>}</div>
    </AdminCard>)}</div></div>
    <AdminDialog open={Boolean(selected)} onClose={()=>{if(!busy)setSelected(null);}} title={selected?labels[selected.status]:"Operação"} className="max-w-lg" footer={<div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={()=>setSelected(null)}>Cancelar</AdminButton><AdminButton type="submit" form="logistics-operation-form" loading={busy} disabled={!selected||busy||(selected.status==="assigned"&&!shift)||(Boolean(needsPerson)&&!person.trim())||(selected.status==="cancelled"&&!notes.trim())}>Confirmar</AdminButton></div>}>
      {selected&&<form id="logistics-operation-form" className="space-y-3" onSubmit={e=>{e.preventDefault();void confirm();}}>
        {selected.status==="assigned"&&<FSelect label="Jornada aberta" required value={shift} onChange={(e:any)=>setShift(e.target.value)} options={[{value:"",label:"Selecione"},...activeShifts.map(s=>({value:s.id,label:shiftName(s.id)}))]}/>}
        {needsPerson&&<FInput label="Nome de quem entregou ou recebeu" required maxLength={200} value={person} onChange={(e:any)=>setPerson(e.target.value)}/>}
        <FTextarea label={selected.status==="cancelled"?"Motivo do cancelamento":"Observação (opcional)"} value={notes} onChange={(e:any)=>setNotes(e.target.value)} maxLength={1000} required={selected.status==="cancelled"}/>
        {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
      </form>}
    </AdminDialog>
  </section>;
}
