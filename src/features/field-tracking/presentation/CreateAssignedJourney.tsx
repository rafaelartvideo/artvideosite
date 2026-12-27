import {useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {Plus} from "lucide-react";
import {AdminButton} from "@/shared/ui/admin/AdminLayout";
import {FInput,FSelect} from "@/shared/ui/admin/AdminFormControls";
import {notifyAdmin} from "@/shared/ui/admin/AdminFeedback";
import {systemErrorMessage} from "@/shared/domain/error-message";
import {createJourney,listFleet} from "../infrastructure/logistics.repository";
import {listFieldTrackingUnits} from "../infrastructure/field-tracking.repository";
import {hasLogisticsSchedule,type LogisticsJob} from "../infrastructure/logistics-jobs.repository";
import type {JourneyDestination} from "../infrastructure/logistics-routes.repository";
import {JourneyDestinationField} from "./JourneyLocations";

/** Creates a pending journey and assigns this operation atomically through the existing RPC. */
export function CreateAssignedJourney({org,job,onCreated,onBusyChange}:{org:string;job:LogisticsJob;onCreated:()=>void;onBusyChange:(busy:boolean)=>void}){
 const qc=useQueryClient();
 const fleet=useQuery({queryKey:["logistics-fleet",org],queryFn:()=>listFleet(org),retry:false});
 const units=useQuery({queryKey:["field-tracking-units",org],queryFn:()=>listFieldTrackingUnits(org),retry:false});
 const [driver,setDriver]=useState(""),[vehicle,setVehicle]=useState(""),[tracker,setTracker]=useState("");
 const [departure,setDeparture]=useState(()=>{const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);});
 const [destination,setDestination]=useState<JourneyDestination>({mode:"none"});
 const [destinationSelected,setDestinationSelected]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState("");
 const {drivers,vehicles,employees,activeShifts}=fleet.data??{drivers:[],vehicles:[],employees:[],activeShifts:[]};
 const availableDrivers=drivers.filter(d=>d.is_active&&employees.some(e=>e.id===d.employee_id&&e.is_active)&&!activeShifts.some(s=>s.driver_id===d.id));
 const availableVehicles=vehicles.filter(v=>(!v.owner_driver_id||v.owner_driver_id===driver)&&v.is_active&&(!v.availability||v.availability==="available")&&!activeShifts.some(s=>s.vehicle_id===v.id));
 const profile=employees.find(e=>e.id===drivers.find(d=>d.id===driver)?.employee_id)?.profile_id;
 const orgUnits=(units.data??[]).filter(u=>u.organization_id===org);
 const personal=orgUnits.find(u=>u.unit_type==="technician"&&u.linked_user_id===profile);
 const phoneAvailable=Boolean(profile&&(!personal||personal.is_active&&personal.tracking_provider==="native"&&!activeShifts.some(s=>s.tracker_id===personal.id)));
 const trackers=orgUnits.filter(u=>u.is_active&&!activeShifts.some(s=>s.tracker_id===u.id)&&(!u.linked_user_id||u.linked_user_id===profile)&&!(u.unit_type==="technician"&&u.tracking_provider==="native"));
 const valid=!fleet.isError&&!units.isError&&!fleet.isPending&&!units.isPending&&job.status==="requested"&&!job.shift_id&&hasLogisticsSchedule(job)&&availableDrivers.some(d=>d.id===driver)&&availableVehicles.some(v=>v.id===vehicle)&&(tracker==="phone"?phoneAvailable:trackers.some(t=>t.id===tracker))&&Number.isFinite(Date.parse(departure))&&destinationSelected;
 const save=async()=>{
  if(!valid||busy)return;
  setBusy(true);onBusyChange(true);setError("");
  try{
   await createJourney(org,{driver,vehicle,tracker:tracker==="phone"?null:tracker,initial:null,departure:new Date(departure).toISOString(),origin:"",originMode:"gps",destination,returnToOrigin:destination.mode==="origin",jobs:[job.id]});
   await Promise.all(["logistics-fleet","logistics-jobs","logistics-route-jobs","logistics-my-jobs","orders","field-tracking-units"].map(key=>qc.invalidateQueries({queryKey:key==="orders"?[key]:[key,org]})));
   notifyAdmin("Jornada criada e operação atribuída. Aguardando o motorista iniciar.","success");onCreated();
  }catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);onBusyChange(false);}
 };
 return <div className="space-y-3">
  <FSelect label="Motorista" required disabled={busy} value={driver} onChange={(e:any)=>{const next=e.target.value,user=employees.find(x=>x.id===drivers.find(d=>d.id===next)?.employee_id)?.profile_id,own=orgUnits.find(u=>u.unit_type==="technician"&&u.linked_user_id===user);setDriver(next);setVehicle("");setTracker(user&&(!own||own.is_active&&own.tracking_provider==="native"&&!activeShifts.some(s=>s.tracker_id===own.id))?"phone":"");}} options={[{value:"",label:"Selecione"},...availableDrivers.map(d=>({value:d.id,label:employees.find(e=>e.id===d.employee_id)?.full_name??"Motorista"}))]}/>
  <FSelect label="Veículo" required disabled={busy||!driver} value={vehicle} onChange={(e:any)=>setVehicle(e.target.value)} options={[{value:"",label:"Selecione"},...availableVehicles.map(v=>({value:v.id,label:v.name}))]}/>
  <FSelect label="Rastreador" required disabled={busy||!driver} value={tracker} onChange={(e:any)=>setTracker(e.target.value)} options={[{value:"",label:"Selecione"},...(phoneAvailable?[{value:"phone",label:"Celular do motorista (app Union World)"}]:[]),...trackers.map(t=>({value:t.id,label:t.name}))]}/>
  <FInput label="Partida prevista" type="datetime-local" required disabled={busy} value={departure} onChange={(e:any)=>setDeparture(e.target.value)}/>
  <p className="text-xs text-muted-foreground">A origem será registrada pelo GPS quando o motorista iniciar a jornada. A operação atual será incluída automaticamente.</p>
  <JourneyDestinationField org={org} value={destination} selectedExplicitly={destinationSelected} disabled={busy} onChange={v=>{setDestination(v);setDestinationSelected(true);}}/>
  {(fleet.isError||units.isError)&&<p role="alert" className="text-sm text-destructive">Não foi possível consultar os recursos da jornada.</p>}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  <div className="flex justify-end"><AdminButton type="button" loading={busy} disabled={!valid||busy} onClick={()=>void save()}><Plus size={16}/> Criar e atribuir jornada</AdminButton></div>
 </div>;
}
