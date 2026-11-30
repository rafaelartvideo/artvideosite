import {AdminSubsectionTabs} from "@/shared/ui/admin/AdminSubsectionTabs";
import {useState,useRef} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {AdminButton,AdminCard,AdminDialog} from "@/shared/ui/admin/AdminLayout";
import {systemErrorMessage} from "@/shared/domain/error-message";
import {OrderImageLightbox,type OrderImage} from "@/features/orders/presentation/OrderImages";
import {CarFront,Plus,Search} from "lucide-react";
import {fuelSummary} from "../domain/vehicle-consumption.mjs";
import {vehicleProfile,saveVehicleProfile,listVehicleRecords,addVehicleRecord,vehicleOdometer,listVehicleFiles,vehicleFileUrls,vehicleFileUrl,addVehicleFile,type VehicleProfile,type VehicleRecord,type VehicleType} from "../infrastructure/vehicle-profile.repository";
import type {Vehicle,Shift} from "../infrastructure/logistics.repository";
const field="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground";
const fmt=(v:number)=>v.toLocaleString("pt-BR",{maximumFractionDigits:2});
const money=(v:number)=>v.toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const types:Record<VehicleType,string>={car:"Carro",motorcycle:"Moto",van:"Van",pickup:"Picape",truck:"Caminhão",utility:"Utilitário"};
const fuels:Record<string,string>={gasoline:"Gasolina",ethanol:"Etanol",diesel:"Diesel",flex:"Flex",hybrid:"Híbrido",electric:"Elétrico",other:"Outro"};
const availability={available:"Disponível",maintenance:"Em manutenção",unavailable:"Indisponível"};
const recordKinds={fuel:"Abastecimento",preventive:"Manutenção preventiva",corrective:"Manutenção corretiva",other:"Outras despesas"};
const photoKinds:Record<string,string>={front:"Frente",rear:"Traseira",left:"Lateral esquerda",right:"Lateral direita",interior:"Interior",cargo:"Compartimento de carga",odometer:"Painel / hodômetro",damage:"Avarias",document:"Documento",receipt:"Comprovante"};
const empty:VehicleProfile={name:"",plate:"",vehicle_type:"car",brand:null,model:null,model_year:null,color_hex:"#94a3b8",fuel_type:null,tank_liters:null,urban_kml:null,highway_kml:null,capacity_kg:null,capacity_m3:null,baseline_odometer_km:null,availability:"available",is_active:true,licensing_due:null,insurance_due:null,maintenance_due:null,maintenance_due_km:null,renavam:null,chassis:null,notes:null};
const localDate=()=>new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16);
const dateText=(s:string)=>new Date(s).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"});
const dateOnly=(s:string)=>s.split("-").reverse().join("/");
function warnDate(s:string|null){if(!s)return null;const d=Math.ceil((Date.parse(s+"T23:59:59")-Date.now())/86400000);return d<=0?"Vencido":d<=30?"Vence em até 30 dias":null;}
function status(v:Vehicle){return !v.is_active?"Inativo":availability[v.availability??"available"];}
function VehicleStatus({v,inShift=false}:{v:Vehicle;inShift?:boolean}){
 const label=inShift?"Em jornada":status(v);const green=label==="Disponível",blue=label==="Em jornada",amber=label==="Em manutenção";
 return <span className={"inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-1 text-xs font-medium "+(green?"bg-emerald-500/10 text-emerald-600 dark:text-emerald-400":blue?"bg-blue-500/10 text-blue-600 dark:text-blue-400":amber?"bg-amber-500/10 text-amber-600 dark:text-amber-400":"bg-red-500/10 text-red-600 dark:text-red-400")}><span className="relative flex size-2 shrink-0">{green&&<span className="absolute inset-0 animate-ping rounded-full bg-current opacity-40"/>}<span className="relative size-2 rounded-full bg-current"/></span>{label}</span>;
}
export function VehicleWorkspace({org,vehicles,activeShifts,onRefresh}:{org:string;vehicles:Vehicle[];activeShifts:Shift[];onRefresh:()=>void}){
 const [selected,setSelected]=useState<string|null>(null);const [creating,setCreating]=useState(false);const [search,setSearch]=useState("");
 const filtered=vehicles.filter(v=>(v.name+" "+v.plate).toLowerCase().includes(search.toLowerCase()));
 return <><div className="flex items-center gap-2"><div className="relative min-w-0 flex-1"><Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"/><input className={field+" pl-9"} value={search} onChange={e=>setSearch(e.target.value)} placeholder="Buscar veículo por nome ou placa" aria-label="Buscar veículo"/></div><AdminButton onClick={()=>setCreating(true)}><Plus size={16}/> Novo veículo</AdminButton></div>
 {!filtered.length&&<p className="py-12 text-center text-sm text-muted-foreground">Nenhum veículo encontrado.</p>}
 <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{filtered.map(v=><button type="button" key={v.id} onClick={()=>setSelected(v.id)} className="space-y-3 rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-primary/40 hover:bg-muted/20"><div className="flex items-start gap-3"><div className="grid size-12 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"><CarFront size={24}/></div><div className="min-w-0 flex-1"><strong className="block truncate">{v.name}</strong><p className="text-xs text-muted-foreground">{v.plate} · {types[v.vehicle_type??"car"]}</p></div></div><VehicleStatus v={v} inShift={activeShifts.some(s=>s.vehicle_id===v.id)}/><p className="text-sm">{[v.brand,v.model,v.model_year].filter(Boolean).join(" · ")||"Modelo não informado"}</p><div className="flex justify-between border-t border-border pt-3 text-xs text-muted-foreground"><span>Capacidade: {v.capacity_kg??"—"} kg</span><span className="font-medium text-primary">Ver detalhes</span></div></button>)}</div>
 {creating&&<VehicleEditor key="new" org={org} id={null} initial={empty} onClose={()=>setCreating(false)} onSaved={id=>{setCreating(false);setSelected(id);onRefresh();}}/>}
 {selected&&<VehicleDetail key={selected} org={org} id={selected} inShift={activeShifts.some(s=>s.vehicle_id===selected)} onBack={()=>{setSelected(null);onRefresh();}} onSaved={onRefresh}/>}
</>;
}
function VehicleDetail({org,id,inShift,onBack,onSaved}:{org:string;id:string;inShift:boolean;onBack:()=>void;onSaved:()=>void}){
 const [tab,setTab]=useState<"profile"|"photos"|"records">("profile");const [editing,setEditing]=useState(false);
 const q=useQuery({queryKey:["fleet-vehicle-profile",org,id],queryFn:()=>vehicleProfile(org,id),retry:false});
 if(q.isPending)return <AdminDialog open onClose={onBack} title="Veículo" className="max-w-2xl"><p className="p-4 text-center text-sm text-muted-foreground">Carregando veículo...</p></AdminDialog>;
 if(q.isError)return <AdminDialog open onClose={onBack} title="Veículo" className="max-w-2xl" footer={<AdminButton variant="secondary" onClick={onBack}>Fechar</AdminButton>}><p className="p-4 text-center text-sm">Veículo indisponível.</p></AdminDialog>;
 const v=q.data;
 if(editing)return <VehicleEditor org={org} id={id} initial={v} onClose={()=>setEditing(false)} onSaved={()=>{setEditing(false);void q.refetch();onSaved();}}/>;
 return <AdminDialog open onClose={onBack} title={v.name+" · "+v.plate} description={[v.brand,v.model,v.model_year].filter(Boolean).join(" · ")} className="max-w-5xl" footer={<div className="flex justify-end gap-2"><AdminButton variant="secondary" onClick={onBack}>Fechar</AdminButton><AdminButton onClick={()=>setEditing(true)}>Editar</AdminButton></div>}>
 <div className="space-y-3"><VehicleStatus v={v} inShift={inShift}/><AdminSubsectionTabs value={tab} items={[{id:"profile",label:"Dados"},{id:"photos",label:"Fotos e documentos"},{id:"records",label:"Abastecimentos e manutenção"}]} onChange={setTab} ariaLabel="Detalhes do veículo"/>
 {tab==="profile"&&<VehicleOverview org={org} v={v}/>}
 {tab==="photos"&&<VehicleFiles org={org} id={id}/>}
 {tab==="records"&&<VehicleRecords org={org} id={id} v={v}/>}</div></AdminDialog>;
}
function VehicleOverview({org,v}:{org:string;v:Vehicle&VehicleProfile}){
 const records=useQuery({queryKey:["fleet-vehicle-records",org,v.id],queryFn:()=>listVehicleRecords(org,v.id),retry:false,staleTime:30000});
 const odo=useQuery({queryKey:["fleet-vehicle-odometer",org,v.id],queryFn:()=>vehicleOdometer(org,v.id),retry:false});
 const latest=Math.max(Number(v.baseline_odometer_km??0),Number(odo.data??0),...(records.data??[]).map(r=>Number(r.odometer_km)));
 const hasOdo=v.baseline_odometer_km!=null||odo.data!=null||Boolean(records.data?.length);
 const hasRange=v.tank_liters!=null&&v.urban_kml!=null&&v.fuel_type!=="electric";
 const real=fuelSummary((records.data??[]).slice(0,200));
 const alerts=[["Licenciamento",v.licensing_due],["Seguro",v.insurance_due],["Manutenção",v.maintenance_due]].filter(([,d])=>d&&warnDate(d)).map(([label,d])=>label+": "+warnDate(d));
 if(hasOdo&&v.maintenance_due_km!=null&&Number(v.maintenance_due_km)-latest<=500)alerts.push(latest>=Number(v.maintenance_due_km)?"Manutenção por KM vencida":"Manutenção por KM próxima");
 return <div className="grid gap-3 lg:grid-cols-2"><AdminCard className="space-y-3 p-4"><h3 className="font-semibold">Identificação e consumo</h3><div className="grid grid-cols-2 gap-3 text-sm">{[["Tipo",types[v.vehicle_type]],["Combustível",fuels[v.fuel_type??""]??"—"],["Tanque",v.tank_liters==null?"—":fmt(Number(v.tank_liters))+" L"],["Hodômetro",hasOdo?fmt(latest)+" km":"—"],["Consumo urbano previsto",v.urban_kml==null?"—":fmt(Number(v.urban_kml))+" km/L"],["Consumo rodoviário previsto",v.highway_kml==null?"—":fmt(Number(v.highway_kml))+" km/L"],["Autonomia urbana teórica",hasRange?fmt(Number(v.tank_liters)*Number(v.urban_kml))+" km":"—"],["Consumo real",records.isSuccess&&real.kml!=null?fmt(real.kml)+" km/L":"—"],["Custo real de combustível/km",records.isSuccess&&real.fuelCostPerKm!=null?money(real.fuelCostPerKm):"—"],["Capacidade", (v.capacity_kg??"—")+" kg · "+(v.capacity_m3??"—")+" m³"]].map(([k,value])=><div key={k}><p className="text-xs text-muted-foreground">{k}</p><strong>{value}</strong></div>)}</div>
 <p className="text-xs text-muted-foreground">Consumo real calculado pelos ciclos completos de tanque cheio nas últimas 200 entradas. Autonomia teórica não considera combustível restante.</p>
 {records.isError||odo.isError?<p className="text-xs text-red-600">Parte do histórico está indisponível.</p>:null}
 {v.notes&&<p className="text-sm whitespace-pre-wrap">{v.notes}</p>}</AdminCard>
 <AdminCard className="space-y-3 p-4"><h3 className="font-semibold">Vencimentos</h3>{[["Licenciamento",v.licensing_due],["Seguro",v.insurance_due],["Próxima manutenção",v.maintenance_due]].map(([k,d])=><p key={k} className="text-sm">{k}: {d?dateOnly(d):"—"}</p>)}<p className="text-sm">Próxima manutenção (KM): {v.maintenance_due_km??"—"}</p>{alerts.map(a=><p key={a} role="status" className="rounded-md bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-300">{a}</p>)}</AdminCard></div>;
}
function VehicleEditor({org,id,initial,onClose,onSaved}:{org:string;id:string|null;initial:VehicleProfile;onClose:()=>void;onSaved:(id:string)=>void}){
 const [step,setStep]=useState(0);
 const [v,setV]=useState<VehicleProfile>(()=>Object.fromEntries(Object.keys(empty).map(k=>[k,initial[k as keyof VehicleProfile]])) as VehicleProfile);const [busy,setBusy]=useState(false),[error,setError]=useState("");
 const update=<K extends keyof VehicleProfile>(k:K,value:VehicleProfile[K])=>setV(old=>({...old,[k]:value}));
 const text=(k:keyof VehicleProfile,label:string,max=120)=><label className="text-xs" key={k}>{label}<input className={field} value={String(v[k]??"")} maxLength={max} onChange={e=>setV(o=>({...o,[k]:e.target.value||null}))}/></label>;
 const number=(k:keyof VehicleProfile,label:string,min=0,step="0.01",max=100000000)=><label className="text-xs" key={k}>{label}<input className={field} type="number" min={min} max={max} step={step} value={String(v[k]??"")} onChange={e=>setV(o=>({...o,[k]:e.target.value===""?null:Number(e.target.value)}))}/></label>;
 const date=(k:"licensing_due"|"insurance_due"|"maintenance_due",label:string)=><label className="text-xs">{label}<input className={field} type="date" value={v[k]??""} onChange={e=>update(k,e.target.value||null)}/></label>;
 const plate=v.plate.toUpperCase().replace(/[^A-Z0-9]/g,"");const valid=v.name.trim()&&/^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(plate);
 const save=async()=>{if(!valid||busy)return;setBusy(true);setError("");try{const key=await saveVehicleProfile(org,id,{...v,name:v.name.trim(),plate,...(v.fuel_type==="electric"?{tank_liters:null,urban_kml:null,highway_kml:null}:{})});onSaved(key);}catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 return <AdminDialog open onClose={()=>{if(!busy)onClose();}} title={id?"Editar veículo":"Novo veículo"} className="max-w-2xl" footer={<div className="flex justify-between gap-2"><AdminButton variant="secondary" disabled={busy} onClick={step===0?onClose:()=>setStep(s=>s-1)}>{step===0?"Cancelar":"Voltar"}</AdminButton><AdminButton type="submit" form="fleet-vehicle-form" loading={busy} disabled={busy||!valid}>{step===2?"Salvar veículo":"Continuar"}</AdminButton></div>}>
 <form id="fleet-vehicle-form" className="space-y-4" onSubmit={e=>{e.preventDefault();if(step<2)setStep(s=>s+1);else void save();}}>
 <div className="grid grid-cols-3 gap-2">{["Identificação","Consumo e carga","Documentação"].map((label,i)=><div key={label} className={"border-b-2 pb-2 text-xs font-semibold "+(i===step?"border-primary text-primary":"border-border text-muted-foreground")}>{i+1}. {label}</div>)}</div>
 {step===0&&<><h3 className="text-sm font-semibold">Identificação</h3><div className="grid gap-3 sm:grid-cols-2">
 <label className="text-xs">Nome *<input className={field} required maxLength={120} value={v.name} onChange={e=>update("name",e.target.value)}/></label><label className="text-xs">Placa *<input className={field} required maxLength={8} value={v.plate} onChange={e=>update("plate",e.target.value.toUpperCase())} placeholder="ABC1D23"/></label>
 <label className="text-xs">Categoria<select className={field} value={v.vehicle_type} onChange={e=>update("vehicle_type",e.target.value as VehicleType)}>{Object.entries(types).map(([k,n])=><option key={k} value={k}>{n}</option>)}</select></label>
 {text("brand","Marca",100)}{text("model","Modelo")}{number("model_year","Ano do modelo",1900,"1",2100)}
 <label className="text-xs">Cor<input className={field+" h-10 p-1"} type="color" value={v.color_hex} onChange={e=>update("color_hex",e.target.value)}/></label>
 <label className="text-xs">Disponibilidade<select className={field} value={v.availability} onChange={e=>update("availability",e.target.value as VehicleProfile["availability"])}>{Object.entries(availability).map(([k,n])=><option key={k} value={k}>{n}</option>)}</select></label>
 <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.is_active} onChange={e=>update("is_active",e.target.checked)}/>Veículo ativo</label>
 </div></>}{step===1&&<><h3 className="text-sm font-semibold">Combustível e consumo previsto</h3><div className="grid gap-3 sm:grid-cols-2">{number("capacity_kg","Capacidade (kg)",0.01)}{number("capacity_m3","Capacidade (m³)",0.001,"0.001")}{number("baseline_odometer_km","Hodômetro inicial (km)",0,"0.1")}
 <label className="text-xs">Combustível<select className={field} value={v.fuel_type??""} onChange={e=>update("fuel_type",e.target.value||null)}><option value="">Não informado</option>{Object.entries(fuels).map(([k,n])=><option key={k} value={k}>{n}</option>)}</select></label>
 {v.fuel_type!=="electric"&&<>{number("tank_liters","Tanque (L)",0.01,"0.01",2000)}{number("urban_kml","Consumo urbano (km/L)",0.01,"0.01",200)}{number("highway_kml","Consumo rodoviário (km/L)",0.01,"0.01",200)}</>}</div></>}
 {step===2&&<><h3 className="border-t border-border pt-3 text-sm font-semibold">Documentação e manutenção</h3><div className="grid gap-3 sm:grid-cols-2">{text("renavam","RENAVAM",20)}{text("chassis","Chassi",30)}{date("licensing_due","Vencimento do licenciamento")}{date("insurance_due","Vencimento do seguro")}{date("maintenance_due","Próxima manutenção")}{number("maintenance_due_km","Próxima manutenção (km)",0,"0.1")}</div>
 <label className="block text-xs">Observações<textarea className={field} value={v.notes??""} maxLength={2000} onChange={e=>update("notes",e.target.value||null)}/></label></>}
 {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}</form></AdminDialog>;
}
function VehicleRecords({org,id,v}:{org:string;id:string;v:VehicleProfile}){
 const [kind,setKind]=useState<VehicleRecord["kind"]>(v.fuel_type==="electric"?"preventive":"fuel"),[at,setAt]=useState(localDate),[odo,setOdo]=useState(""),[amount,setAmount]=useState(""),[liters,setLiters]=useState(""),[full,setFull]=useState(false),[description,setDescription]=useState(""),[supplier,setSupplier]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const qc=useQueryClient();const q=useQuery({queryKey:["fleet-vehicle-records",org,id],queryFn:()=>listVehicleRecords(org,id),retry:false});
 const rows=(q.data??[]).slice(0,200);const real=fuelSummary(rows);
 const valid=Boolean(at&&Number.isFinite(Date.parse(at))&&odo!==""&&Number(odo)>=0&&amount!==""&&Number(amount)>=0&&description.trim()&&(kind!=="fuel"||(Number(liters)>0&&Number(amount)>0)));
 const save=async()=>{if(!valid||busy)return;setBusy(true);setError("");try{await addVehicleRecord(org,id,{kind,occurred_at:new Date(at).toISOString(),odometer_km:Number(odo),amount:Number(amount),liters:kind==="fuel"?Number(liters):null,full_tank:kind==="fuel"&&full,description:description.trim(),supplier:supplier.trim()||null});setOdo("");setAmount("");setLiters("");setFull(false);setDescription("");setSupplier("");setAt(localDate());await qc.invalidateQueries({queryKey:["fleet-vehicle-records",org,id]});}catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 return <AdminCard className="space-y-3 p-4"><h3 className="font-semibold">Histórico e consumo real</h3><div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{[["Consumo real",real.kml==null?"—":fmt(real.kml)+" km/L"],["Combustível/km",real.fuelCostPerKm==null?"—":money(real.fuelCostPerKm)],["Ciclos completos",real.cycles],["Gastos registrados",money(rows.reduce((n,r)=>n+Number(r.amount),0))]].map(([k,val])=><div key={k} className="rounded-lg border border-border p-3"><p className="text-xs text-muted-foreground">{k}</p><strong>{val}</strong></div>)}</div>
 <p className="text-xs text-muted-foreground">Histórico próprio do veículo: não soma automaticamente nas despesas de jornada nem gera contas a pagar. Evite registrar o mesmo gasto nas duas áreas. Consumo por ciclos completos de tanque cheio.</p>
 <form className="grid gap-3 sm:grid-cols-2" onSubmit={e=>{e.preventDefault();void save();}}>
 <label className="text-xs">Tipo<select className={field} value={kind} onChange={e=>setKind(e.target.value as VehicleRecord["kind"])}>{Object.entries(recordKinds).filter(([k])=>k!=="fuel"||v.fuel_type!=="electric").map(([k,n])=><option key={k} value={k}>{n}</option>)}</select></label><label className="text-xs">Data e hora<input required className={field} type="datetime-local" value={at} onChange={e=>setAt(e.target.value)}/></label>
 <label className="text-xs">Hodômetro (km)<input required className={field} type="number" min="0" step="0.1" value={odo} onChange={e=>setOdo(e.target.value)}/></label><label className="text-xs">Valor (R$)<input required className={field} type="number" min={kind==="fuel"?"0.01":"0"} step="0.01" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
 {kind==="fuel"&&<><label className="text-xs">Litros<input required className={field} type="number" min="0.001" max="2000" step="0.001" value={liters} onChange={e=>setLiters(e.target.value)}/></label><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={full} onChange={e=>setFull(e.target.checked)}/>Completou o tanque</label></>}
 <label className="text-xs">Posto / fornecedor<input className={field} maxLength={200} value={supplier} onChange={e=>setSupplier(e.target.value)}/></label><label className="text-xs">Descrição<input required className={field} maxLength={500} value={description} onChange={e=>setDescription(e.target.value)}/></label>
 <button disabled={busy||!valid} className="rounded-lg bg-primary p-2 text-sm text-primary-foreground disabled:opacity-50 sm:col-span-2">Registrar</button></form>
 {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
 {q.isError?<p>Histórico indisponível.</p>:q.isPending?<p>Carregando...</p>:!rows.length?<p className="text-sm text-muted-foreground">Nenhum registro.</p>:rows.map(r=><div className="flex justify-between gap-2 border-t border-border pt-2 text-sm" key={r.id}><div><strong>{recordKinds[r.kind]} · {r.description}</strong><p className="text-xs text-muted-foreground">{dateText(r.occurred_at)} · {fmt(Number(r.odometer_km))} km {r.supplier?" · "+r.supplier:""}{r.liters!=null?" · "+fmt(Number(r.liters))+" L"+(r.full_tank?" · Tanque cheio":"")+" · "+money(Number(r.amount)/Number(r.liters))+"/L":""}</p></div><strong>{money(Number(r.amount))}</strong></div>)}
 {q.data&&q.data.length>200&&<p className="text-xs">Exibindo as últimas 200 entradas; totais parciais.</p>}</AdminCard>;
}
function VehicleFiles({org,id}:{org:string;id:string}){
 const [kind,setKind]=useState("front"),[busy,setBusy]=useState(false),[error,setError]=useState(""),[preview,setPreview]=useState<OrderImage|null>(null),[documentLink,setDocumentLink]=useState<{url:string;name:string}|null>(null);
 const input=useRef<HTMLInputElement>(null);const qc=useQueryClient();
 const q=useQuery({queryKey:["fleet-vehicle-files",org,id],queryFn:()=>listVehicleFiles(org,id),retry:false,refetchOnWindowFocus:false});
 const rows=(q.data??[]).slice(0,100);const paths=rows.filter(r=>!r.path.endsWith(".pdf")).map(r=>r.path);
 const urls=useQuery({queryKey:["fleet-vehicle-file-urls",org,id,paths],queryFn:()=>vehicleFileUrls(paths),enabled:paths.length>0,staleTime:180000,gcTime:300000,retry:false});
 const add=async(file:File)=>{if(busy)return;setBusy(true);setError("");try{await addVehicleFile(org,id,kind,file);await qc.invalidateQueries({queryKey:["fleet-vehicle-files",org,id]});}catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);if(input.current)input.current.value="";}};
 const open=async(path:string)=>{setError("");try{const url=await vehicleFileUrl(path);const name=photoKinds[path.split("/").pop()!.split("-")[0]]??"Arquivo";if(path.endsWith(".pdf"))setDocumentLink({url,name});else setPreview({key:path,url,name:name+".jpg"});}catch(e){setError(systemErrorMessage(e));}};
 return <AdminCard className="space-y-3 p-4"><h3 className="font-semibold">Fotos e documentos</h3><div className="flex flex-wrap gap-2 items-end"><label className="flex-1 text-xs">Categoria<select className={field} value={kind} onChange={e=>setKind(e.target.value)}>{Object.entries(photoKinds).map(([k,n])=><option value={k} key={k}>{n}</option>)}</select></label><input ref={input} type="file" className="sr-only" accept={["document","receipt"].includes(kind)?"image/*,application/pdf":"image/*"} onChange={e=>{const file=e.target.files?.[0];if(file)void add(file);}}/><AdminButton variant="primary" disabled={busy} onClick={()=>input.current?.click()}>{busy?"Enviando...":"Adicionar arquivo"}</AdminButton></div>
 <p className="text-xs text-muted-foreground">Arquivos privados de até 5 MB. Fotos são compactadas antes do envio. O histórico é preservado.</p>
 {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}{documentLink&&<p className="text-sm"><a href={documentLink.url} target="_blank" rel="noopener noreferrer" className="underline text-primary">Abrir {documentLink.name} (link temporário)</a></p>}
 {q.isPending?<p>Carregando...</p>:q.isError?<p>Arquivos indisponíveis.</p>:!rows.length?<p className="text-sm text-muted-foreground">Nenhum arquivo registrado.</p>:<div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{rows.map(r=><button key={r.path} type="button" className="overflow-hidden rounded-lg border border-border text-left" onClick={()=>void open(r.path)}>{urls.data?.[r.path]?<img alt="Foto do veículo" src={urls.data[r.path]} className="h-28 w-full bg-white object-contain" loading="lazy"/>:<div className="grid h-28 place-items-center bg-muted text-xs">{r.path.endsWith(".pdf")?"PDF":"Visualizar"}</div>}<div className="p-2 text-xs"><strong>{photoKinds[r.path.split("/").pop()!.split("-")[0]]??"Arquivo"}</strong><p className="text-muted-foreground">{dateText(r.created_at)}</p></div></button>)}</div>}
 {q.data&&q.data.length>100&&<p className="text-xs">Exibindo os últimos 100 arquivos.</p>}{preview&&<OrderImageLightbox image={preview} onClose={()=>setPreview(null)}/>}</AdminCard>;
}
