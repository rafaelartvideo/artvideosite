import { useState, useEffect, useRef } from "react";
import { Plus, ArrowUp, ArrowDown, Pin, PinOff, Settings2, Flag, UserRound, CarFront, ChevronLeft, ChevronRight, History, Clock3, PackagePlus, PackageCheck } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AdminButton, AdminCard, AdminDialog, AdminCardHeader, AdminCardContent, AdminIconButton, AdminSectionEmpty } from "@/shared/ui/admin/AdminLayout";
import { FInput, FSelect, FTextarea, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { useAuth } from "@/lib/auth";
import { useLogisticsRealtime } from "./useLogisticsRealtime";
import { formatPhone } from "@/shared/domain/formatters";
import { systemErrorMessage } from "@/shared/domain/error-message";
import type { FieldTrackingUnit } from "../domain/field-tracking";
import { addDriver, finishShift, listFleet, listClosedShifts, createJourney, listDriverAvatars, listDriverRegistrationPhotos, listDriverWhatsapps, type Shift } from "../infrastructure/logistics.repository";

import {listJobs,jobReference,advanceJob} from "../infrastructure/logistics-jobs.repository";
import {LogisticsJobsWorkspace,LOGISTICS_DRAG_TYPE} from "./LogisticsJobsWorkspace";
import {RoutesWorkspace} from "./RoutesWorkspace";
import { ClosedJourneyDetails } from "./ClosedJourneyHistory";
import { VehicleWorkspace, PersonalVehicleEditor } from "./VehicleWorkspace";
import { TabRegistrations } from "@/features/registrations/presentation/TabRegistrations";

const inputClass = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground";
const numberText = (n: number) => Number(n).toLocaleString("pt-BR", { maximumFractionDigits: 1 });
const dateText = (s: string) => new Date(s).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

export function FleetWorkspace({ organizationId, units, mode="fleet" }: {organizationId:string; units:FieldTrackingUnit[];mode?:"fleet"|"operations"}) {
  const query = useQuery({ queryKey:["logistics-fleet",organizationId], queryFn:()=>listFleet(organizationId), staleTime:60000, refetchOnWindowFocus:false, retry:false });
  const [newDriver,setNewDriver]=useState(false);
  const [createDriverUser,setCreateDriverUser]=useState(false);
  const [newShift,setNewShift]=useState(false);
  const [step,setStep]=useState(0);
  const [jobIds,setJobIds]=useState<string[]>([]);
  const [origin,setOrigin]=useState("");
  const [returnToOrigin,setReturnToOrigin]=useState(true);
  const [planned,setPlanned]=useState(()=>{const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);});
  const [jobSearch,setJobSearch]=useState("");
  const {user,hasPermission}=useAuth();
  const canCreateDriverUser=hasPermission("customers.view")&&hasPermission("customers.menu.view")&&hasPermission("customers.module.create")&&hasPermission("customers.create")&&hasPermission("employees.create");
  const pinKey="union-logistics-pins:"+organizationId+":"+(user?.id??"");
  const [pinned,setPinned]=useState<string[]>(()=>{try{const value=JSON.parse(localStorage.getItem(pinKey)??"[]");return Array.isArray(value)?value.filter(x=>typeof x==="string"):[];}catch{return [];}});
  useEffect(()=>{try{const value=JSON.parse(localStorage.getItem(pinKey)??"[]");setPinned(Array.isArray(value)?value.filter(x=>typeof x==="string"):[]);}catch{setPinned([]);}},[pinKey]);
  const togglePin=(id:string)=>{setPinned(old=>{const next=old.includes(id)?old.filter(x=>x!==id):[...old,id];try{localStorage.setItem(pinKey,JSON.stringify(next));}catch{}return next;});};
  useLogisticsRealtime(organizationId,mode==="operations");
  const [driverDetail,setDriverDetail]=useState<string|null>(null);
  const [personalVehicleDriver,setPersonalVehicleDriver]=useState<string|null>(null);
  const [routeShift,setRouteShift]=useState<string|null>(null);
  const jobs=useQuery({queryKey:["logistics-jobs",organizationId],queryFn:()=>listJobs(organizationId),enabled:mode==="operations",retry:false});
  const profileIds=(query.data?.employees??[]).filter(e=>query.data?.drivers.some(d=>d.employee_id===e.id)).flatMap(e=>e.profile_id?[e.profile_id]:[]);
  const avatars=useQuery({queryKey:["fleet-driver-avatars",organizationId,profileIds],queryFn:()=>listDriverAvatars(profileIds),enabled:mode==="fleet"&&profileIds.length>0,staleTime:1800000,retry:false});
  const registrationPhotos=useQuery({queryKey:["fleet-driver-avatars",organizationId,"registration"],queryFn:()=>listDriverRegistrationPhotos(organizationId),enabled:mode==="fleet"&&!!query.data?.drivers.length,staleTime:10*60_000,retry:false});
  const driverEmployeeIds=(query.data?.drivers??[]).map(d=>d.employee_id);
  const whatsappContacts=useQuery({queryKey:["fleet-driver-whatsapp",organizationId,driverEmployeeIds],queryFn:()=>listDriverWhatsapps(organizationId,driverEmployeeIds),enabled:mode==="fleet"&&driverEmployeeIds.length>0&&hasPermission("customers.view"),staleTime:30000,retry:false});
  const [employee,setEmployee] = useState("");
  const [driver,setDriver] = useState("");
  const [vehicle,setVehicle] = useState("");
  const [tracker,setTracker] = useState("");
  const [departure,setDeparture] = useState({tires:false,lights:false,cargo:false});
  const [closing,setClosing] = useState<Shift|null>(null);
  const [cargo,setCargo] = useState(false);
  const [notes,setNotes] = useState("");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [historyPage,setHistoryPage]=useState(0);
  const [historyOpen,setHistoryOpen]=useState(false);
  const [draggedJob,setDraggedJob]=useState<string|null>(null);
  const [dropTarget,setDropTarget]=useState<string|null>(null);
  const [assigningJob,setAssigningJob]=useState<string|null>(null);
  const assigningRef=useRef(false);
  const qc=useQueryClient();
  const [closedDetail,setClosedDetail]=useState<string|null>(null);
  const history=useQuery({queryKey:["logistics-closed-shifts",organizationId,historyPage],queryFn:()=>listClosedShifts(organizationId,historyPage),enabled:mode==="operations"&&historyOpen,staleTime:60000,retry:false});
  const perform = async (action:()=>Promise<unknown>, reset:()=>void, message="Registro salvo.") => {
    if(busy) return;
    setBusy(true);setError("");
    try { await action(); reset(); notifyAdmin(message,"success"); await query.refetch(); if(mode==="operations"){void qc.invalidateQueries({queryKey:["logistics-closed-shifts",organizationId]});void qc.invalidateQueries({queryKey:["logistics-jobs",organizationId]});} }
    catch(e) { const message=systemErrorMessage(e);setError(message);notifyAdmin(message,"error"); }
    finally { setBusy(false); }
  };
  if(query.isPending) return <AdminCard className="p-4">Carregando frota...</AdminCard>;
  if(query.isError || !query.data) return <AdminCard className="space-y-2 p-4">
    <p className="text-sm font-semibold" role="alert">Não foi possível carregar a frota. Confira a disponibilidade da estrutura logística e as permissões.</p>
    <AdminButton variant="secondary" onClick={()=>void query.refetch()}>Tentar novamente</AdminButton>
  </AdminCard>;
  const {drivers,vehicles,employees,activeShifts,recentShifts}=query.data;
  const orgUnits=units.filter(u=>u.organization_id===organizationId);
  const employeeName=(id:string)=>employees.find(e=>e.id===id)?.full_name??"Funcionário não disponível";
  const driverName=(id:string)=>employeeName(drivers.find(d=>d.id===id)?.employee_id??"");
  const vehicleName=(id:string)=>vehicles.find(v=>v.id===id)?.name??"Veículo não disponível";
  const trackerName=(id:string)=>orgUnits.find(u=>u.id===id)?.name??"Rastreador não disponível";
  const freeDrivers=drivers.filter(d=>d.is_active&&employees.some(e=>e.id===d.employee_id&&e.is_active)&&!activeShifts.some(s=>s.driver_id===d.id));
  const freeVehicles=vehicles.filter(v=>(!v.owner_driver_id||v.owner_driver_id===driver)&&v.is_active&&(!v.availability||v.availability==="available")&&!activeShifts.some(s=>s.vehicle_id===v.id));
  const freeTrackers=orgUnits.filter(u=>u.is_active&&!activeShifts.some(s=>s.tracker_id===u.id));
  const availableJobs=(jobs.data??[]).filter(j=>j.status==="requested"&&!j.shift_id);
  const matchingJobs=availableJobs.filter(j=>[jobReference(j),j.address,j.pickup_contact].join(" ").toLowerCase().includes(jobSearch.toLowerCase()));
  const validIdentity=freeDrivers.some(d=>d.id===driver)&&freeVehicles.some(v=>v.id===vehicle)&&freeTrackers.some(t=>t.id===tracker);
  const validRoute=Number.isFinite(Date.parse(planned))&&(!jobIds.length||(origin.trim().length>=5&&origin.trim().length<=250&&jobIds.every(id=>availableJobs.some(j=>j.id===id))));
  const moveJob=(i:number,delta:number)=>setJobIds(ids=>{const copy=[...ids];[copy[i],copy[i+delta]]=[copy[i+delta],copy[i]];return copy;});
  const assignDroppedJob=async(jobId:string,shiftId:string)=>{
    setDraggedJob(null);setDropTarget(null);
    if(assigningRef.current||busy)return;
    const job=(jobs.data??[]).find(j=>j.id===jobId&&j.status==="requested"&&!j.shift_id);
    if(!job||!activeShifts.some(s=>s.id===shiftId)){notifyAdmin("Operação ou jornada indisponível.","error");return;}
    assigningRef.current=true;setAssigningJob(jobId);
    try{
      await advanceJob(organizationId,job,"assigned",{shift_id:shiftId});
      await Promise.all([qc.invalidateQueries({queryKey:["logistics-jobs",organizationId]}),qc.invalidateQueries({queryKey:["logistics-route-jobs",organizationId]}),qc.invalidateQueries({queryKey:["logistics-my-jobs",organizationId]})]);
      notifyAdmin("Operação atribuída à jornada.","success");
    }catch(e){notifyAdmin(systemErrorMessage(e),"error");void jobs.refetch();}
    finally{assigningRef.current=false;setAssigningJob(null);}
  };
  const orderedShifts=[...activeShifts].sort((a,b)=>Date.parse(a.started_at)-Date.parse(b.started_at)||a.id.localeCompare(b.id)).map((shift,index)=>({shift,number:index+1})).sort((a,b)=>Number(pinned.includes(b.shift.id))-Number(pinned.includes(a.shift.id))||a.number-b.number);
  return <div className="space-y-3">
    {closedDetail&&<ClosedJourneyDetails org={organizationId} shift={closedDetail} onClose={()=>setClosedDetail(null)}/>}
    {mode==="fleet"&&<div className="space-y-7"><section className="space-y-3"><VehicleWorkspace org={organizationId} vehicles={vehicles} activeShifts={activeShifts} driverName={driverName} driverChoices={drivers.map(d=>({value:d.id,label:driverName(d.id)}))} onRefresh={()=>void query.refetch()}/></section><section className="space-y-3 border-t border-border pt-5"><div className="flex items-center justify-between gap-2"><h2 className="flex items-center gap-2 text-base font-semibold">Motoristas <span className="inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-[#0057e7] px-1.5 text-xs font-bold tabular-nums text-white">{drivers.length}</span></h2><AdminButton onClick={()=>{setError("");setEmployee("");setCreateDriverUser(false);setNewDriver(true);}}><Plus size={16}/> Novo motorista</AdminButton></div>
      <AdminDialog open={newDriver&&!createDriverUser} onClose={()=>{if(!busy)setNewDriver(false);}} title="Novo motorista" className="max-w-lg" footer={<div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={()=>setNewDriver(false)}>Cancelar</AdminButton><AdminButton type="submit" form="fleet-driver-form" disabled={busy||!employee} loading={busy}>Cadastrar</AdminButton></div>}>
      <form id="fleet-driver-form" className="space-y-3" onSubmit={e=>{e.preventDefault();if(employee)void perform(()=>addDriver(organizationId,employee),()=>{setEmployee("");setNewDriver(false);},"Motorista cadastrado com sucesso.");}}>
        <FSelect label="Usuário existente" required value={employee} options={[{value:"",label:"Selecione"},...employees.filter(e=>e.is_active&&e.profile_id&&!drivers.some(d=>d.employee_id===e.id)).map(e=>({value:e.id,label:e.full_name}))]} onChange={(e:any)=>setEmployee(e.target.value)}/>
        {canCreateDriverUser&&<AdminButton type="button" variant="secondary" onClick={()=>{setError("");setCreateDriverUser(true);}}><Plus size={16}/> Cadastrar novo usuário</AdminButton>}
        {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
      </form></AdminDialog>
      {newDriver&&createDriverUser&&canCreateDriverUser&&<TabRegistrations routeResourceId="new" routeSubpage="edit" driverQuickCreate onRouteChange={()=>{setCreateDriverUser(false);void query.refetch();}} onDriverCreated={async id=>{setEmployee(id);await query.refetch();setCreateDriverUser(false);}}/>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{drivers.map(d=>{const e=employees.find(e=>e.id===d.employee_id);const s=activeShifts.find(s=>s.driver_id===d.id);const active=d.is_active&&e?.is_active===true;const photo=registrationPhotos.data?.[d.employee_id]??(e?.profile_id?avatars.data?.[e.profile_id]:undefined);return <button key={d.id} type="button" onClick={()=>setDriverDetail(d.id)} className="space-y-3 rounded-xl border border-border bg-card p-4 text-left hover:border-primary/40"><div className="flex items-center gap-3">{photo?<img src={photo} alt="" className="size-12 rounded-full object-cover"/>:<span className="grid size-12 place-items-center rounded-full bg-primary/10 font-bold text-primary">{employeeName(d.employee_id).split(" ").slice(0,2).map(n=>n[0]).join("")}</span>}<div className="min-w-0"><strong className="block truncate">{employeeName(d.employee_id)}</strong><p className="text-xs text-muted-foreground">{e?.function_name??"Motorista"}</p></div></div><span className={"inline-flex items-center gap-1.5 text-xs font-semibold "+(!active?"text-red-600":s?"text-blue-500":"text-emerald-600")}><span className="size-2 rounded-full bg-current"/>{!active?"Inativo":s?"Em jornada":"Disponível"}</span><p className="text-sm">{whatsappContacts.data?.[d.employee_id]?formatPhone(whatsappContacts.data[d.employee_id]):whatsappContacts.isFetching?"Consultando WhatsApp…":"WhatsApp não disponível"}</p><p className="text-xs text-muted-foreground">{s?vehicleName(s.vehicle_id):"Sem veículo em jornada"}</p>{vehicles.some(v=>v.owner_driver_id===d.id)&&<p className="text-xs text-muted-foreground">Veículo próprio: {vehicles.filter(v=>v.owner_driver_id===d.id).map(v=>v.name+" · "+v.plate).join(", ")}</p>}<p className="border-t border-border pt-2 text-xs text-primary">Ver detalhes</p></button>;})}</div>
      {!drivers.length&&<p className="py-10 text-center text-sm text-muted-foreground">Nenhum motorista encontrado.</p>}
      {driverDetail&&!personalVehicleDriver&&(()=>{const d=drivers.find(d=>d.id===driverDetail);if(!d)return null;const e=employees.find(e=>e.id===d.employee_id);const s=activeShifts.find(s=>s.driver_id===d.id);const photo=registrationPhotos.data?.[d.employee_id]??(e?.profile_id?avatars.data?.[e.profile_id]:undefined);return <AdminDialog open onClose={()=>setDriverDetail(null)} title={employeeName(d.employee_id)} className="max-w-lg" footer={<AdminButton variant="secondary" onClick={()=>setDriverDetail(null)}>Fechar</AdminButton>}><div className="space-y-4">{photo&&<img src={photo} alt="" className="size-20 rounded-full object-cover"/>}<div className="grid grid-cols-2 gap-3 text-sm">{[["Função",e?.function_name??"Motorista"],["WhatsApp",whatsappContacts.data?.[d.employee_id]?formatPhone(whatsappContacts.data[d.employee_id]):"—"],["Telefone",e?.phone?formatPhone(e.phone):"—"],["CPF",e?.cpf?"***.***.***-"+e.cpf.replace(/\D/g,"").slice(-2):"—"],["Situação",!d.is_active||!e?.is_active?"Inativo":s?"Em jornada":"Disponível"],["Veículo",s?vehicleName(s.vehicle_id):"—"]].map(([k,v])=><div key={k}><p className="text-xs text-muted-foreground">{k}</p><strong>{v}</strong></div>)}</div><div className="flex items-center justify-between gap-2 border-t border-border pt-3"><h3 className="text-sm font-semibold">Veículos próprios</h3><AdminButton size="sm" onClick={()=>setPersonalVehicleDriver(d.id)}><Plus size={15}/> Cadastrar veículo</AdminButton></div>{vehicles.filter(v=>v.owner_driver_id===d.id).length?vehicles.filter(v=>v.owner_driver_id===d.id).map(v=><p key={v.id} className="text-sm">{v.name} · {v.plate}</p>):<p className="text-sm text-muted-foreground">Nenhum veículo próprio cadastrado.</p>}<h3 className="border-t border-border pt-3 text-sm font-semibold">Jornadas recentes</h3>{recentShifts.filter(s=>s.driver_id===d.id).slice(0,10).map(s=><button type="button" key={s.id} className="block w-full rounded-lg border border-border p-2 text-left text-sm hover:bg-muted" onClick={()=>setClosedDetail(s.id)}>{dateText(s.started_at)} · {vehicleName(s.vehicle_id)} · Ver detalhes</button>)}</div></AdminDialog>;})()}
    {personalVehicleDriver&&<PersonalVehicleEditor org={organizationId} driverId={personalVehicleDriver} driverChoices={drivers.map(d=>({value:d.id,label:driverName(d.id)}))} onClose={()=>setPersonalVehicleDriver(null)} onSaved={()=>{setPersonalVehicleDriver(null);notifyAdmin("Veículo particular cadastrado com sucesso.","success");void query.refetch();}}/>}
    </section></div>}
    {mode==="operations"&&<>
      <AdminDialog open={newShift} onClose={()=>{if(!busy)setNewShift(false);}} title="Nova jornada" className="max-w-3xl" bodyClassName="h-[min(490px,60dvh)] overflow-y-auto" transitionKey={String(step)} footer={<div className="flex justify-between gap-2"><AdminButton variant="secondary" disabled={busy} onClick={()=>step===0?setNewShift(false):setStep(s=>s-1)}>{step===0?"Cancelar":"Voltar"}</AdminButton><AdminButton loading={busy} disabled={busy||(step===0&&!validIdentity)||(step===1&&jobs.isError)||(step===2&&!validRoute)||(step===3&&(!validIdentity||!validRoute||!Object.values(departure).every(Boolean)))} onClick={()=>{if(step<3){setStep(s=>s+1);return;}void perform(async()=>{await createJourney(organizationId,{driver,vehicle,tracker,initial:null,checklist:departure,departure:new Date(planned).toISOString(),origin:origin.trim(),returnToOrigin,jobs:jobIds});await jobs.refetch();},()=>{setNewShift(false);setJobIds([]);},"Jornada criada. Aguardando o motorista iniciar.");}}>{step===3?"Criar jornada":"Continuar"}</AdminButton></div>}>
      <div className="space-y-4"><div className="grid grid-cols-4 gap-2">{["Identificação","Operações","Rota","Revisão"].map((label,i)=><div key={label} className={"border-b-[3px] pb-3 text-sm font-bold "+(i===step?"border-primary text-primary":i<step?"border-primary/50 text-foreground":"border-border text-muted-foreground")}>{i+1}. {label}</div>)}</div>
      {step===0&&<div className="grid gap-4 sm:grid-cols-2">
        <FSelect label="Motorista" required value={driver} options={[{value:"",label:"Selecione"},...freeDrivers.map(d=>({value:d.id,label:employeeName(d.employee_id)}))]} onChange={(e:any)=>{setDriver(e.target.value);setVehicle("");}}/>
        <FSelect label="Veículo" required value={vehicle} options={[{value:"",label:"Selecione"},...freeVehicles.map(v=>({value:v.id,label:v.name+" · "+v.plate+(v.owner_driver_id?" · Próprio":" · Empresa")}))]} onChange={(e:any)=>setVehicle(e.target.value)}/>
        <FSelect label="Rastreador" required value={tracker} options={[{value:"",label:"Selecione"},...freeTrackers.map(t=>({value:t.id,label:t.name}))]} onChange={(e:any)=>setTracker(e.target.value)}/>
        <p className="self-end text-xs text-muted-foreground">A distância será registrada automaticamente pelo rastreador durante a jornada.</p>
        {(!freeDrivers.length||!freeVehicles.length||!freeTrackers.length)&&<p className="text-sm text-muted-foreground sm:col-span-2">É necessário ter motorista, veículo e rastreador disponíveis.</p>}
      </div>}
      {step===1&&<div className="space-y-2"><p className="text-sm">Selecione as coletas e entregas pendentes ({jobIds.length}/30).</p><FInput value={jobSearch} onChange={(e:any)=>setJobSearch(e.target.value)} placeholder="Buscar OS, cliente ou endereço"/>{jobs.isPending?<p>Carregando...</p>:jobs.isError?<p role="alert">Não foi possível consultar operações.</p>:!availableJobs.length?<p className="text-sm text-muted-foreground">Nenhuma solicitação pendente. Você pode iniciar sem paradas.</p>:<div className="max-h-80 space-y-2 overflow-y-auto">{matchingJobs.map(j=><label key={j.id} className="flex gap-3 rounded-lg border border-border p-3 text-sm"><input type="checkbox" checked={jobIds.includes(j.id)} disabled={!jobIds.includes(j.id)&&jobIds.length>=30} onChange={e=>setJobIds(ids=>e.target.checked?[...ids,j.id]:ids.filter(id=>id!==j.id))}/><span><strong>{j.kind==="pickup"?"Coleta":"Entrega"} · {jobReference(j)}</strong><span className="block text-xs text-muted-foreground">{j.address} · {dateText(j.window_start)}</span></span></label>)}</div>}</div>}
      {step===2&&<div className="space-y-3"><FInput label="Endereço de saída" required={jobIds.length>0} value={origin} maxLength={250} onChange={(e:any)=>setOrigin(e.target.value)} placeholder="Rua, número, bairro e cidade"/><FInput label="Horário previsto de saída" required type="datetime-local" value={planned} onChange={(e:any)=>setPlanned(e.target.value)}/><FToggle label="Retornar à origem" checked={returnToOrigin} onChange={setReturnToOrigin}/>{jobIds.map((id,i)=>{const j=availableJobs.find(j=>j.id===id);return <div key={id} className="flex items-center gap-2 rounded-lg border border-border p-3 text-sm"><span className="font-bold text-primary">{i+1}</span><span className="min-w-0 flex-1">{j?jobReference(j)+" · "+j.address:"Operação indisponível"}</span><button type="button" aria-label="Subir parada" disabled={i===0} onClick={()=>moveJob(i,-1)}><ArrowUp size={16}/></button><button type="button" aria-label="Descer parada" disabled={i===jobIds.length-1} onClick={()=>moveJob(i,1)}><ArrowDown size={16}/></button></div>;})}<p className="text-xs text-muted-foreground">O percurso pelas ruas será calculado no Google Maps ou Waze. A ordem pode ser ajustada depois.</p></div>}
      {step===3&&<div className="space-y-3"><div className="rounded-lg border border-border p-3 text-sm"><strong>{driverName(driver)} · {vehicleName(vehicle)}</strong><p>{trackerName(tracker)} · Quilometragem automática por GPS</p><p>{jobIds.length} paradas · {origin||"Sem roteiro"}</p><p>A jornada ficará em espera até o motorista iniciá-la. Horário previsto: {dateText(new Date(planned).toISOString())}.</p></div>          <fieldset className="space-y-2 sm:col-span-2"><legend className="text-xs font-semibold">Checklist de saída</legend>
            {(["tires","lights","cargo"] as const).map(k=><FToggle key={k} label={k==="tires"?"Pneus conferidos":k==="lights"?"Luzes conferidas":"Carga conferida"} checked={departure[k]} onChange={checked=>setDeparture(d=>({...d,[k]:checked}))}/>)}
          </fieldset>
</div>}
      {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}</div></AdminDialog>
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex flex-wrap items-center gap-2"><h2 className="text-base font-semibold">Jornadas</h2><AdminButton variant="secondary" size="sm" onClick={()=>{setHistoryPage(0);setHistoryOpen(true);}}><History size={16}/> Histórico</AdminButton></div><AdminButton onClick={()=>{setError("");setStep(0);setDriver("");setVehicle("");setTracker("");setJobIds([]);setJobSearch("");setOrigin("");setReturnToOrigin(true);setPlanned((()=>{const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);})());setDeparture({tires:false,lights:false,cargo:false});setNewShift(true);}}><Plus size={16}/> Nova jornada</AdminButton></div>
        <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
          {[false,true].map(waiting=>{const rows=orderedShifts.filter(({shift:s})=>Boolean(s.start_pending)===waiting);return <section key={String(waiting)} aria-label={waiting?"Jornadas em espera":"Jornadas em andamento"} className="min-w-0 space-y-3 rounded-xl border border-dashed border-border p-3">
            <div className="flex items-center gap-2">{waiting?<Clock3 size={16} className="text-amber-500"/>:<span className="size-2 rounded-full bg-emerald-500"/>}<h3 className="text-sm font-semibold">{waiting?"Em espera":"Em andamento"}</h3><span className="inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-[#0057e7] px-1.5 text-xs font-bold tabular-nums text-white">{rows.length}</span></div>
            {!rows.length&&<AdminSectionEmpty className="min-h-32 rounded-lg">{waiting?"Nenhuma jornada em espera.":"Nenhuma jornada em andamento."}</AdminSectionEmpty>}
        <div className="grid gap-3 min-[1900px]:grid-cols-2">{rows.map(({shift:s,number})=>{const assigned=(jobs.data??[]).filter(j=>j.shift_id===s.id);const pending=assigned.filter(j=>!["received","delivered","cancelled"].includes(j.status)).length;const fixed=pinned.includes(s.id);return <div key={s.id} className={"min-w-0 rounded-xl transition-colors "+(dropTarget===s.id?"ring-2 ring-primary bg-primary/5":draggedJob?"ring-1 ring-dashed ring-primary/40":"")} onDragOver={e=>{if(draggedJob&&e.dataTransfer.types.includes(LOGISTICS_DRAG_TYPE)&&!assigningJob&&!busy){e.preventDefault();e.dataTransfer.dropEffect="move";setDropTarget(s.id);}}} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setDropTarget(current=>current===s.id?null:current);}} onDrop={e=>{if(!e.dataTransfer.types.includes(LOGISTICS_DRAG_TYPE))return;e.preventDefault();const id=e.dataTransfer.getData(LOGISTICS_DRAG_TYPE);if(id===draggedJob)void assignDroppedJob(id,s.id);else{setDraggedJob(null);setDropTarget(null);}}}><AdminCard className="flex h-full flex-col">
          <AdminCardHeader className="!px-3 !py-2.5"><span className="text-sm font-bold">Jornada {String(number).padStart(2,"0")}</span><div className="flex items-center gap-1"><span className={"inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-1 text-xs font-semibold "+(waiting?"bg-amber-500/10 text-amber-700 dark:text-amber-300":"bg-emerald-500/10 text-emerald-600 dark:text-emerald-400")}><span className="size-2 rounded-full bg-current"/> {waiting?"Em espera":"Em andamento"}</span><AdminIconButton variant="ghost" ariaLabel={fixed?"Desafixar jornada":"Fixar jornada"} title={fixed?"Desafixar jornada":"Fixar jornada"} aria-pressed={fixed} onClick={()=>togglePin(s.id)} className={fixed?"text-primary":""}>{fixed?<PinOff size={16}/>:<Pin size={16}/>}</AdminIconButton></div></AdminCardHeader>
          <AdminCardContent className="flex-1 space-y-3 !p-3"><div className="space-y-1.5 text-sm"><p className="flex items-center gap-2"><UserRound size={15} className="shrink-0 text-muted-foreground"/><strong>{driverName(s.driver_id)}</strong></p><p className="flex items-center gap-2"><CarFront size={15} className="shrink-0 text-muted-foreground"/>{vehicleName(s.vehicle_id)}</p><p className="text-xs text-muted-foreground">{waiting?"Prevista: "+(s.planned_start_at?dateText(s.planned_start_at):"—"):"Início: "+dateText(s.started_at)} · {trackerName(s.tracker_id)}</p></div><div className="grid grid-cols-2 gap-2 border-t border-border pt-3 text-sm"><div><p className="text-xs text-muted-foreground">Paradas pendentes</p><strong>{jobs.isSuccess?pending:"—"}</strong></div><div><p className="text-xs text-muted-foreground">Quilometragem</p><strong>{waiting?"Aguardando início":"GPS automático"}</strong></div></div><div className="space-y-2 border-t border-border pt-3"><div className="flex items-center justify-between gap-2"><h4 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Operações atribuídas</h4>{dropTarget===s.id&&<span className="text-xs font-semibold text-primary">Solte para atribuir</span>}</div>{assigned.filter(j=>!["received","delivered","cancelled"].includes(j.status)).length?<div className="flex flex-wrap gap-1.5">{assigned.filter(j=>!["received","delivered","cancelled"].includes(j.status)).map(j=><span key={j.id} className={"inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs "+(j.kind==="pickup"?"text-blue-600 dark:text-blue-400":"text-emerald-600 dark:text-emerald-400")}>{j.kind==="pickup"?<PackagePlus size={13}/>:<PackageCheck size={13}/>} {jobReference(j)}</span>)}</div>:<p className="rounded-lg border border-dashed border-border py-3 text-center text-xs text-muted-foreground">Arraste uma coleta ou entrega até aqui.</p>}</div></AdminCardContent>
          <div className="flex flex-wrap items-center justify-center gap-2 border-t border-border px-3 py-3">{!waiting&&<AdminButton variant="quaternary" size="sm" onClick={()=>{setError("");setClosing(s);setCargo(false);setNotes("");}}><Flag size={15}/> Encerrar</AdminButton>}{waiting&&<span className="text-xs text-muted-foreground">Aguardando o motorista</span>}<AdminButton size="sm" onClick={()=>setRouteShift(s.id)}><Settings2 size={15}/> Gerenciar</AdminButton></div>
        </AdminCard></div>;})}</div>
          </section>;})}
        </div>
          <AdminDialog open={historyOpen&&!closedDetail} onClose={()=>setHistoryOpen(false)} title="Histórico de jornadas encerradas" className="max-w-5xl" footer={<AdminButton variant="secondary" onClick={()=>setHistoryOpen(false)}>Fechar</AdminButton>}><section aria-label="Jornadas encerradas" className="min-w-0 space-y-3 rounded-xl border border-dashed border-border p-3">
            <div className="flex items-center gap-2"><History size={15} className="text-muted-foreground"/><h3 className="text-sm font-semibold">Encerradas</h3><span className="inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-[#0057e7] px-1.5 text-xs font-bold tabular-nums text-white">{history.data?.total??"—"}</span></div>
            {history.isPending?<AdminSectionEmpty className="min-h-32">Carregando histórico...</AdminSectionEmpty>:history.isError?<AdminSectionEmpty className="min-h-32"><span>Não foi possível carregar o histórico.</span><AdminButton variant="secondary" size="sm" onClick={()=>void history.refetch()}>Tentar novamente</AdminButton></AdminSectionEmpty>:!history.data?.rows.length?<AdminSectionEmpty className="min-h-32">Nenhuma jornada encerrada.</AdminSectionEmpty>:<div className="grid gap-3 min-[1900px]:grid-cols-2">{history.data.rows.map(s=><AdminCard key={s.id} className="flex flex-col">
              <AdminCardHeader className="!px-3 !py-2.5"><span className="text-sm font-bold">Jornada</span><span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2 py-1 text-xs font-semibold text-muted-foreground"><span className="size-2 rounded-full bg-current"/> Encerrada</span></AdminCardHeader>
              <AdminCardContent className="space-y-3 !p-3"><div className="space-y-1.5 text-sm"><p className="flex items-center gap-2"><UserRound size={15} className="shrink-0 text-muted-foreground"/><strong>{driverName(s.driver_id)}</strong></p><p className="flex items-center gap-2"><CarFront size={15} className="shrink-0 text-muted-foreground"/>{vehicleName(s.vehicle_id)}</p><p className="text-xs text-muted-foreground">Saída: {dateText(s.started_at)}</p><p className="text-xs text-muted-foreground">Encerramento: {s.ended_at?dateText(s.ended_at):"—"}</p></div><div className="grid grid-cols-2 gap-2 border-t border-border pt-3 text-sm"><div><p className="text-xs text-muted-foreground">Planejada (geográfica)</p><strong>{s.planned_geographic_km==null?"—":numberText(s.planned_geographic_km)+" km"}</strong></div><div><p className="text-xs text-muted-foreground">{s.gps_distance_km!=null?(s.gps_quality==="partial"?"GPS parcial":"Distância GPS"):"Distância (hodômetro)"}</p><strong>{s.gps_distance_km!=null?numberText(s.gps_distance_km)+" km":s.final_odometer_km==null||s.initial_odometer_km==null?"—":numberText(Number(s.final_odometer_km)-Number(s.initial_odometer_km))+" km"}</strong></div></div><AdminButton variant="secondary" className="w-full" onClick={()=>setClosedDetail(s.id)}>Ver detalhes</AdminButton></AdminCardContent>
            </AdminCard>)}</div>}
            {!!history.data&&history.data.total>6&&<div className="flex items-center justify-between gap-2 border-t border-border pt-3"><span className="text-xs text-muted-foreground">Página {historyPage+1} de {Math.ceil(history.data.total/6)}</span><div className="flex gap-1"><AdminIconButton variant="secondary" ariaLabel="Página anterior" disabled={historyPage===0||history.isFetching} onClick={()=>setHistoryPage(p=>Math.max(0,p-1))}><ChevronLeft size={16}/></AdminIconButton><AdminIconButton variant="secondary" ariaLabel="Próxima página" disabled={(historyPage+1)*6>=history.data.total||history.isFetching} onClick={()=>setHistoryPage(p=>p+1)}><ChevronRight size={16}/></AdminIconButton></div></div>}
          </section></AdminDialog>
        {closing&&<AdminDialog open onClose={()=>{if(!busy)setClosing(null);}} title="Encerrar jornada" description={vehicleName(closing.vehicle_id)} className="max-w-lg" footer={<div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={()=>setClosing(null)}>Cancelar</AdminButton><AdminButton type="submit" form="fleet-close-form" loading={busy} disabled={busy||(!cargo&&!notes.trim())}>Confirmar</AdminButton></div>}><form id="fleet-close-form" className="space-y-3" onSubmit={e=>{e.preventDefault();if(cargo||notes.trim())void perform(()=>finishShift(organizationId,closing.id,null,{cargo,damage_notes:notes.trim()}),()=>{setClosing(null);setHistoryPage(0);},"Jornada encerrada com sucesso.");}}>
          <p className="text-sm text-muted-foreground">A distância GPS disponível será calculada e salva ao confirmar o encerramento.</p>
          <FToggle label="Carga conferida no retorno" checked={cargo} onChange={setCargo}/>
          <FTextarea label="Ocorrências ou avarias" value={notes} onChange={(e:any)=>setNotes(e.target.value)} required={!cargo} maxLength={1000}/>
          {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
        </form></AdminDialog>}
      </section>
      <LogisticsJobsWorkspace organizationId={organizationId} draggedJob={draggedJob} onDragJob={id=>{setDraggedJob(id);setDropTarget(null);}}/>
      {routeShift&&<AdminDialog open onClose={()=>setRouteShift(null)} title="Gerenciar jornada" className="max-w-6xl" footer={<AdminButton variant="secondary" onClick={()=>setRouteShift(null)}>Fechar</AdminButton>}><RoutesWorkspace organizationId={organizationId} units={units} initialShift={routeShift}/></AdminDialog>}
    </>}
  </div>;
}
