import { useState } from "react";
import { Plus, RefreshCw, CarFront, UsersRound, ArrowUp, ArrowDown, Search } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { AdminButton, AdminCard, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { systemErrorMessage } from "@/shared/domain/error-message";
import type { FieldTrackingUnit } from "../domain/field-tracking";
import { addDriver, finishShift, listFleet, createJourney, listDriverAvatars, type Shift } from "../infrastructure/logistics.repository";

import {listJobs,jobReference} from "../infrastructure/logistics-jobs.repository";
import {LogisticsJobsWorkspace} from "./LogisticsJobsWorkspace";
import {RoutesWorkspace} from "./RoutesWorkspace";
import { VehicleWorkspace } from "./VehicleWorkspace";

const inputClass = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground";
const numberText = (n: number) => Number(n).toLocaleString("pt-BR", { maximumFractionDigits: 1 });
const dateText = (s: string) => new Date(s).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

export function FleetWorkspace({ organizationId, units, mode="fleet" }: {organizationId:string; units:FieldTrackingUnit[];mode?:"fleet"|"operations"}) {
  const query = useQuery({ queryKey:["logistics-fleet",organizationId], queryFn:()=>listFleet(organizationId), staleTime:60000, refetchOnWindowFocus:false, retry:false });
  const [section,setSection] = useState<"shifts"|"drivers"|"vehicles">(mode==="operations"?"shifts":"vehicles");
  const [newDriver,setNewDriver]=useState(false);
  const [newShift,setNewShift]=useState(false);
  const [step,setStep]=useState(0);
  const [jobIds,setJobIds]=useState<string[]>([]);
  const [origin,setOrigin]=useState("");
  const [returnToOrigin,setReturnToOrigin]=useState(true);
  const [planned,setPlanned]=useState(()=>{const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);});
  const [search,setSearch]=useState("");
  const [driverFilter,setDriverFilter]=useState("all");
  const [jobSearch,setJobSearch]=useState("");
  const [showHistory,setShowHistory]=useState(false);
  const [driverDetail,setDriverDetail]=useState<string|null>(null);
  const [routeShift,setRouteShift]=useState<string|null>(null);
  const jobs=useQuery({queryKey:["logistics-jobs",organizationId],queryFn:()=>listJobs(organizationId),enabled:mode==="operations",retry:false});
  const profileIds=(query.data?.employees??[]).filter(e=>query.data?.drivers.some(d=>d.employee_id===e.id)).flatMap(e=>e.profile_id?[e.profile_id]:[]);
  const avatars=useQuery({queryKey:["fleet-driver-avatars",organizationId,profileIds],queryFn:()=>listDriverAvatars(profileIds),enabled:mode==="fleet"&&section==="drivers"&&profileIds.length>0,staleTime:1800000,retry:false});
  const [employee,setEmployee] = useState("");
  const [driver,setDriver] = useState("");
  const [vehicle,setVehicle] = useState("");
  const [tracker,setTracker] = useState("");
  const [initial,setInitial] = useState("");
  const [departure,setDeparture] = useState({tires:false,lights:false,cargo:false});
  const [closing,setClosing] = useState<Shift|null>(null);
  const [final,setFinal] = useState("");
  const [cargo,setCargo] = useState(false);
  const [notes,setNotes] = useState("");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [success,setSuccess] = useState("");
  const perform = async (action:()=>Promise<unknown>, reset:()=>void) => {
    if(busy) return;
    setBusy(true);setError("");setSuccess("");
    try { await action(); reset(); setSuccess("Registro salvo."); await query.refetch(); }
    catch(e) { setError(systemErrorMessage(e)); }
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
  const freeVehicles=vehicles.filter(v=>v.is_active&&(!v.availability||v.availability==="available")&&!activeShifts.some(s=>s.vehicle_id===v.id));
  const freeTrackers=orgUnits.filter(u=>u.is_active&&!activeShifts.some(s=>s.tracker_id===u.id));
  const validInitial=initial.trim()!==""&&Number.isFinite(Number(initial))&&Number(initial)>=0;
  const availableJobs=(jobs.data??[]).filter(j=>j.status==="requested"&&!j.shift_id);
  const matchingJobs=availableJobs.filter(j=>[jobReference(j),j.address,j.pickup_contact].join(" ").toLowerCase().includes(jobSearch.toLowerCase()));
  const matchingDrivers=drivers.filter(d=>{const e=employees.find(e=>e.id===d.employee_id);const active=d.is_active&&e?.is_active===true;const assigned=activeShifts.some(s=>s.driver_id===d.id);const situation=!active?"inactive":assigned?"busy":"available";return (driverFilter==="all"||driverFilter===situation)&&[employeeName(d.employee_id),e?.phone,e?.function_name].join(" ").toLowerCase().includes(search.toLowerCase());});
  const validIdentity=validInitial&&freeDrivers.some(d=>d.id===driver)&&freeVehicles.some(v=>v.id===vehicle)&&freeTrackers.some(t=>t.id===tracker);
  const validRoute=Number.isFinite(Date.parse(planned))&&(!jobIds.length||(origin.trim().length>=5&&origin.trim().length<=250&&jobIds.every(id=>availableJobs.some(j=>j.id===id))));
  const moveJob=(i:number,delta:number)=>setJobIds(ids=>{const copy=[...ids];[copy[i],copy[i+delta]]=[copy[i+delta],copy[i]];return copy;});
  const validFinal=closing&&final.trim()!==""&&Number.isFinite(Number(final))&&Number(final)>=Number(closing.initial_odometer_km);
  return <div className="space-y-3">
    {mode==="fleet"&&<div className="flex items-center justify-between gap-2"><div className="flex rounded-lg border border-border p-1"><AdminButton variant={section==="vehicles"?"primary":"ghost"} onClick={()=>setSection("vehicles")}><CarFront size={16}/> Veículos ({vehicles.length})</AdminButton><AdminButton variant={section==="drivers"?"primary":"ghost"} onClick={()=>setSection("drivers")}><UsersRound size={16}/> Motoristas ({drivers.length})</AdminButton></div><AdminButton variant="secondary" ariaLabel="Atualizar frota" loading={query.isFetching} onClick={()=>void query.refetch()}><RefreshCw size={16}/></AdminButton></div>}
    {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
    {success&&<p role="status" className="text-sm text-emerald-600">{success}</p>}
    {section==="drivers"&&<>
      <div className="flex items-center gap-2"><div className="relative min-w-0 flex-1"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"/><input className={inputClass+" pl-9"} value={search} onChange={e=>setSearch(e.target.value)} placeholder="Buscar motorista" aria-label="Buscar motorista"/></div><select className="rounded-lg border border-border bg-background px-2 py-2 text-sm" aria-label="Situação do motorista" value={driverFilter} onChange={e=>setDriverFilter(e.target.value)}><option value="all">Todos</option><option value="available">Disponíveis</option><option value="busy">Em jornada</option><option value="inactive">Inativos</option></select><AdminButton onClick={()=>{setError("");setEmployee("");setNewDriver(true);}}><Plus size={16}/> Novo motorista</AdminButton></div>
      <AdminDialog open={newDriver} onClose={()=>{if(!busy)setNewDriver(false);}} title="Novo motorista" className="max-w-lg" footer={<div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={()=>setNewDriver(false)}>Cancelar</AdminButton><AdminButton type="submit" form="fleet-driver-form" disabled={busy||!employee} loading={busy}>Cadastrar</AdminButton></div>}>
      <form id="fleet-driver-form" className="space-y-3" onSubmit={e=>{e.preventDefault();if(employee)void perform(()=>addDriver(organizationId,employee),()=>{setEmployee("");setNewDriver(false);});}}>
        <label className="flex-1 min-w-[180px] text-xs">Funcionário<select className={inputClass} value={employee} onChange={e=>setEmployee(e.target.value)} required><option value="">Selecione</option>{employees.filter(e=>e.is_active&&!drivers.some(d=>d.employee_id===e.id)).map(e=><option key={e.id} value={e.id}>{e.full_name}</option>)}</select></label>
        {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
      </form></AdminDialog>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{matchingDrivers.map(d=>{const e=employees.find(e=>e.id===d.employee_id);const s=activeShifts.find(s=>s.driver_id===d.id);const active=d.is_active&&e?.is_active===true;const photo=e?.profile_id?avatars.data?.[e.profile_id]:undefined;return <button key={d.id} type="button" onClick={()=>setDriverDetail(d.id)} className="space-y-3 rounded-xl border border-border bg-card p-4 text-left hover:border-primary/40"><div className="flex items-center gap-3">{photo?<img src={photo} alt="" className="size-12 rounded-full object-cover"/>:<span className="grid size-12 place-items-center rounded-full bg-primary/10 font-bold text-primary">{employeeName(d.employee_id).split(" ").slice(0,2).map(n=>n[0]).join("")}</span>}<div className="min-w-0"><strong className="block truncate">{employeeName(d.employee_id)}</strong><p className="text-xs text-muted-foreground">{e?.function_name??"Motorista"}</p></div></div><span className={"inline-flex items-center gap-1.5 text-xs font-semibold "+(!active?"text-red-600":s?"text-blue-500":"text-emerald-600")}><span className="size-2 rounded-full bg-current"/>{!active?"Inativo":s?"Em jornada":"Disponível"}</span><p className="text-sm">{e?.phone??"Telefone não informado"}</p><p className="text-xs text-muted-foreground">{s?vehicleName(s.vehicle_id):"Sem veículo em jornada"}</p><p className="border-t border-border pt-2 text-xs text-primary">Ver detalhes</p></button>;})}</div>
      {!matchingDrivers.length&&<p className="py-10 text-center text-sm text-muted-foreground">Nenhum motorista encontrado.</p>}
      {driverDetail&&(()=>{const d=drivers.find(d=>d.id===driverDetail);if(!d)return null;const e=employees.find(e=>e.id===d.employee_id);const s=activeShifts.find(s=>s.driver_id===d.id);const photo=e?.profile_id?avatars.data?.[e.profile_id]:undefined;return <AdminDialog open onClose={()=>setDriverDetail(null)} title={employeeName(d.employee_id)} className="max-w-lg" footer={<AdminButton variant="secondary" onClick={()=>setDriverDetail(null)}>Fechar</AdminButton>}><div className="space-y-4">{photo&&<img src={photo} alt="" className="size-20 rounded-full object-cover"/>}<div className="grid grid-cols-2 gap-3 text-sm">{[["Função",e?.function_name??"Motorista"],["Telefone",e?.phone??"—"],["CPF",e?.cpf?"***.***.***-"+e.cpf.replace(/\D/g,"").slice(-2):"—"],["Situação",!d.is_active||!e?.is_active?"Inativo":s?"Em jornada":"Disponível"],["Veículo",s?vehicleName(s.vehicle_id):"—"]].map(([k,v])=><div key={k}><p className="text-xs text-muted-foreground">{k}</p><strong>{v}</strong></div>)}</div><h3 className="border-t border-border pt-3 text-sm font-semibold">Jornadas recentes</h3>{recentShifts.filter(s=>s.driver_id===d.id).slice(0,10).map(s=><p key={s.id} className="text-sm">{dateText(s.started_at)} · {vehicleName(s.vehicle_id)}</p>)}</div></AdminDialog>;})()}
    </>}
    {section==="vehicles"&&<VehicleWorkspace org={organizationId} vehicles={vehicles} activeShifts={activeShifts} onRefresh={()=>void query.refetch()}/>}
    {section==="shifts"&&<>
      <AdminDialog open={newShift} onClose={()=>{if(!busy)setNewShift(false);}} title="Nova jornada" className="max-w-3xl" transitionKey={String(step)} footer={<div className="flex justify-between gap-2"><AdminButton variant="secondary" disabled={busy} onClick={()=>step===0?setNewShift(false):setStep(s=>s-1)}>{step===0?"Cancelar":"Voltar"}</AdminButton><AdminButton loading={busy} disabled={busy||(step===0&&!validIdentity)||(step===1&&jobs.isError)||(step===2&&!validRoute)||(step===3&&(!validIdentity||!validRoute||!Object.values(departure).every(Boolean)))} onClick={()=>{if(step<3){setStep(s=>s+1);return;}void perform(async()=>{await createJourney(organizationId,{driver,vehicle,tracker,initial:Number(initial),checklist:departure,departure:new Date(planned).toISOString(),origin:origin.trim(),returnToOrigin,jobs:jobIds});await jobs.refetch();},()=>{setNewShift(false);setJobIds([]);});}}>{step===3?"Iniciar jornada":"Continuar"}</AdminButton></div>}>
      <div className="space-y-4"><div className="grid grid-cols-4 gap-2">{["Identificação","Operações","Rota","Revisão"].map((label,i)=><div key={label} className={"border-b-2 pb-2 text-xs font-semibold "+(i===step?"border-primary text-primary":"border-border text-muted-foreground")}>{i+1}. {label}</div>)}</div>
      {step===0&&<div className="grid gap-3 sm:grid-cols-2">          <label className="text-xs">Motorista<select className={inputClass} required value={driver} onChange={e=>setDriver(e.target.value)}><option value="">Selecione</option>{freeDrivers.map(d=><option key={d.id} value={d.id}>{employeeName(d.employee_id)}</option>)}</select></label>
          <label className="text-xs">Veículo<select className={inputClass} required value={vehicle} onChange={e=>{setVehicle(e.target.value);const v=vehicles.find(v=>v.id===e.target.value);const last=recentShifts.find(s=>s.vehicle_id===e.target.value);setInitial(String(Math.max(Number(v?.baseline_odometer_km??0),Number(last?.final_odometer_km??0))));}}><option value="">Selecione</option>{freeVehicles.map(v=><option key={v.id} value={v.id}>{v.name} · {v.plate}</option>)}</select></label>
          <label className="text-xs">Rastreador<select className={inputClass} required value={tracker} onChange={e=>setTracker(e.target.value)}><option value="">Selecione</option>{freeTrackers.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <label className="text-xs">Hodômetro inicial (km)<input className={inputClass} type="number" min="0" step="0.1" value={initial} onChange={e=>setInitial(e.target.value)} required/></label>
</div>}
      {step===1&&<div className="space-y-2"><p className="text-sm">Selecione as coletas e entregas pendentes ({jobIds.length}/30).</p><input className={inputClass} value={jobSearch} onChange={e=>setJobSearch(e.target.value)} placeholder="Buscar OS, cliente ou endereço"/>{jobs.isPending?<p>Carregando...</p>:jobs.isError?<p role="alert">Não foi possível consultar operações.</p>:!availableJobs.length?<p className="text-sm text-muted-foreground">Nenhuma solicitação pendente. Você pode iniciar sem paradas.</p>:<div className="max-h-80 space-y-2 overflow-y-auto">{matchingJobs.map(j=><label key={j.id} className="flex gap-3 rounded-lg border border-border p-3 text-sm"><input type="checkbox" checked={jobIds.includes(j.id)} disabled={!jobIds.includes(j.id)&&jobIds.length>=30} onChange={e=>setJobIds(ids=>e.target.checked?[...ids,j.id]:ids.filter(id=>id!==j.id))}/><span><strong>{j.kind==="pickup"?"Coleta":"Entrega"} · {jobReference(j)}</strong><span className="block text-xs text-muted-foreground">{j.address} · {dateText(j.window_start)}</span></span></label>)}</div>}</div>}
      {step===2&&<div className="space-y-3"><label className="block text-xs">Endereço de saída<input className={inputClass} value={origin} maxLength={250} onChange={e=>setOrigin(e.target.value)} placeholder="Rua, número, bairro e cidade"/></label><label className="block text-xs">Horário previsto de saída<input type="datetime-local" className={inputClass} value={planned} onChange={e=>setPlanned(e.target.value)}/></label><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={returnToOrigin} onChange={e=>setReturnToOrigin(e.target.checked)}/> Retornar à origem</label>{jobIds.map((id,i)=>{const j=availableJobs.find(j=>j.id===id);return <div key={id} className="flex items-center gap-2 rounded-lg border border-border p-3 text-sm"><span className="font-bold text-primary">{i+1}</span><span className="min-w-0 flex-1">{j?jobReference(j)+" · "+j.address:"Operação indisponível"}</span><button type="button" aria-label="Subir parada" disabled={i===0} onClick={()=>moveJob(i,-1)}><ArrowUp size={16}/></button><button type="button" aria-label="Descer parada" disabled={i===jobIds.length-1} onClick={()=>moveJob(i,1)}><ArrowDown size={16}/></button></div>;})}<p className="text-xs text-muted-foreground">O percurso pelas ruas será calculado no Google Maps ou Waze. A ordem pode ser ajustada depois.</p></div>}
      {step===3&&<div className="space-y-3"><div className="rounded-lg border border-border p-3 text-sm"><strong>{driverName(driver)} · {vehicleName(vehicle)}</strong><p>{trackerName(tracker)} · {initial} km</p><p>{jobIds.length} paradas · {origin||"Sem roteiro"}</p><p>A jornada começa ao confirmar. Horário previsto: {dateText(new Date(planned).toISOString())}.</p></div>          <fieldset className="space-y-2 sm:col-span-2"><legend className="text-xs font-semibold">Checklist de saída</legend>
            {(["tires","lights","cargo"] as const).map(k=><label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={departure[k]} onChange={e=>setDeparture(d=>({...d,[k]:e.target.checked}))}/>{k==="tires"?"Pneus conferidos":k==="lights"?"Luzes conferidas":"Carga conferida"}</label>)}
          </fieldset>
</div>}
      {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}</div></AdminDialog>
      <AdminCard className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">Jornadas em andamento ({activeShifts.length})</h2><AdminButton onClick={()=>{setError("");setStep(0);setDriver("");setVehicle("");setTracker("");setInitial("");setJobIds([]);setJobSearch("");setOrigin("");setReturnToOrigin(true);setPlanned((()=>{const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);})());setDeparture({tires:false,lights:false,cargo:false});setNewShift(true);}}><Plus size={16}/> Nova jornada</AdminButton></div>
        {!activeShifts.length&&<p className="text-sm text-muted-foreground">Nenhuma jornada aberta.</p>}
        <div className="grid gap-3 lg:grid-cols-2">{activeShifts.map(s=>{const assigned=(jobs.data??[]).filter(j=>j.shift_id===s.id);const pending=assigned.filter(j=>!["collected","received","delivered","cancelled"].includes(j.status)).length;return <div className="space-y-3 rounded-xl border border-border p-4" key={s.id}><div className="flex items-start justify-between gap-2"><div><strong className="text-sm">{driverName(s.driver_id)} · {vehicleName(s.vehicle_id)}</strong><p className="text-xs text-muted-foreground">{trackerName(s.tracker_id)} · {dateText(s.started_at)}</p></div><span className="inline-flex items-center gap-1 text-xs text-emerald-600"><span className="size-2 rounded-full bg-current"/> Em andamento</span></div><div className="grid grid-cols-2 gap-2 text-sm"><div><p className="text-xs text-muted-foreground">Paradas pendentes na lista</p><strong>{jobs.isSuccess?pending:"—"}</strong></div><div><p className="text-xs text-muted-foreground">Hodômetro de saída</p><strong>{numberText(s.initial_odometer_km)} km</strong></div></div><div className="flex flex-wrap gap-2 border-t border-border pt-3"><AdminButton variant="secondary" onClick={()=>setRouteShift(s.id)}>Gerenciar rota</AdminButton><AdminButton variant="secondary" onClick={()=>{setError("");setClosing(s);setFinal("");setCargo(false);setNotes("");}}>Encerrar</AdminButton></div></div>;})}</div>
        {closing&&<AdminDialog open onClose={()=>{if(!busy)setClosing(null);}} title="Encerrar jornada" description={vehicleName(closing.vehicle_id)} className="max-w-lg" footer={<div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={()=>setClosing(null)}>Cancelar</AdminButton><AdminButton type="submit" form="fleet-close-form" loading={busy} disabled={busy||!validFinal||(!cargo&&!notes.trim())}>Confirmar</AdminButton></div>}><form id="fleet-close-form" className="space-y-3" onSubmit={e=>{e.preventDefault();if(validFinal&&(cargo||notes.trim()))void perform(()=>finishShift(organizationId,closing.id,Number(final),{cargo,damage_notes:notes.trim()}),()=>setClosing(null));}}>
          <label className="block text-xs">Hodômetro final (km)<input className={inputClass} type="number" min={closing.initial_odometer_km} step="0.1" value={final} onChange={e=>setFinal(e.target.value)} required/></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={cargo} onChange={e=>setCargo(e.target.checked)}/>Carga conferida no retorno</label>
          <label className="block text-xs">Ocorrências ou avarias<textarea className={inputClass} value={notes} onChange={e=>setNotes(e.target.value)} required={!cargo} maxLength={1000}/></label>
          {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
        </form></AdminDialog>}
      </AdminCard>
      <AdminCard className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">Jornadas encerradas</h2><AdminButton variant="secondary" onClick={()=>setShowHistory(v=>!v)}>{showHistory?"Ocultar":"Ver histórico"}</AdminButton></div>
        {showHistory&&!recentShifts.length&&<p className="text-sm text-muted-foreground">Nenhuma jornada encerrada.</p>}
        {showHistory&&recentShifts.map(s=><div key={s.id} className="flex justify-between gap-2 border-t border-border pt-2 text-sm"><div><strong>{driverName(s.driver_id)} · {vehicleName(s.vehicle_id)}</strong><p className="text-xs text-muted-foreground">{dateText(s.started_at)} – {s.ended_at?dateText(s.ended_at):"—"}</p></div><strong className="shrink-0">{s.final_odometer_km==null?"—":numberText(Number(s.final_odometer_km)-Number(s.initial_odometer_km))+" km"}</strong></div>)}
      </AdminCard>
      <LogisticsJobsWorkspace organizationId={organizationId}/>
      {routeShift&&<AdminDialog open onClose={()=>setRouteShift(null)} title="Gerenciar rota" className="max-w-6xl" footer={<AdminButton variant="secondary" onClick={()=>setRouteShift(null)}>Fechar</AdminButton>}><RoutesWorkspace organizationId={organizationId} units={units} initialShift={routeShift}/></AdminDialog>}
    </>}
  </div>;
}
