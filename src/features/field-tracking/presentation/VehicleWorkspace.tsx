import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/shared/ui/primitives/table";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import {AdminSubsectionTabs} from "@/shared/ui/admin/AdminSubsectionTabs";
import {useState,useRef,useEffect} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {AdminButton,AdminCard,AdminDialog} from "@/shared/ui/admin/AdminLayout";
import {systemErrorMessage} from "@/shared/domain/error-message";
import {createPortal} from "react-dom";
import {UnionWhatsAppMediaViewer} from "@/features/whatsapp-channels/presentation/UnionWhatsAppMediaViewer";
import {useCrmStorageRotation,useCrmStorageRotations,rotatedThumbnailStyle} from "@/shared/application/useCrmImageRotation";
import {rotatePhotoFile} from "@/shared/application/upload-file-optimizer";
import {OrderImageThumb,type OrderImage} from "@/features/orders/presentation/OrderImages";
import {CarFront,Plus,Camera,Upload,ChevronDown} from "lucide-react";
import {Popover,PopoverAnchor,PopoverContent} from "@/shared/ui/primitives/popover";
import {FInput,FSelect,FTextarea,AdminFieldLabel,INPUT} from "@/shared/ui/admin/AdminFormControls";
import {DeviceCaptureBridge} from "@/features/orders/presentation/DeviceCaptureBridge";
import {fuelSummary} from "../domain/vehicle-consumption.mjs";
import {vehicleProfile,saveVehicleProfile,listVehicleRecords,addVehicleRecord,vehicleOdometer,listVehicleFiles,vehicleFileUrls,vehicleFileUrl,addVehicleFile,type VehicleProfile,type VehicleRecord,type VehicleType} from "../infrastructure/vehicle-profile.repository";
import type {Vehicle,Shift} from "../infrastructure/logistics.repository";
import {useAuth} from "@/lib/auth";
import {VehicleCostsSection} from "./VehicleCostsSection";
const field="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground";
const fmt=(v:number)=>v.toLocaleString("pt-BR",{maximumFractionDigits:2});
const money=(v:number)=>v.toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const types:Record<VehicleType,string>={car:"Carro",motorcycle:"Moto",van:"Van",pickup:"Picape",truck:"Caminhão",utility:"Utilitário"};
const fuels:Record<string,string>={gasoline:"Gasolina",ethanol:"Etanol",diesel:"Diesel",flex:"Flex",hybrid:"Híbrido",electric:"Elétrico",gnv:"GNV",other:"Outro"};
const availability={available:"Disponível",maintenance:"Em manutenção",unavailable:"Indisponível"};
const recordKinds={fuel:"Abastecimento",preventive:"Manutenção preventiva",corrective:"Manutenção corretiva",other:"Outras despesas"};
const photoKinds:Record<string,string>={plate:"Placa",vehicle:"Foto do veículo",front:"Frente",rear:"Traseira",left:"Lateral esquerda",right:"Lateral direita",interior:"Interior",cargo:"Compartimento de carga",odometer:"Painel / hodômetro",damage:"Avarias",document:"Documento",receipt:"Comprovante"};
const empty:VehicleProfile={owner_driver_id:null,name:"",plate:"",vehicle_type:"car",brand:null,model:null,model_year:null,color_hex:"#94a3b8",color_name:null,gnv_capacity_m3:null,gnv_urban_kmm3:null,gnv_highway_kmm3:null,fuel_type:null,tank_liters:null,urban_kml:null,highway_kml:null,capacity_kg:null,capacity_m3:null,baseline_odometer_km:null,availability:"available",is_active:true,licensing_due:null,insurance_due:null,maintenance_due:null,maintenance_due_km:null,renavam:null,chassis:null,notes:null};
const localDate=()=>new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16);
const dateText=(s:string)=>new Date(s).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"});
const dateOnly=(s:string)=>s.split("-").reverse().join("/");
function warnDate(s:string|null){if(!s)return null;const d=Math.ceil((Date.parse(s+"T23:59:59")-Date.now())/86400000);return d<=0?"Vencido":d<=30?"Vence em até 30 dias":null;}
function status(v:Vehicle){return v.registration_pending?"Cadastro pendente":!v.is_active?"Inativo":availability[v.availability??"available"];}
function VehicleStatus({v,inShift=false}:{v:Vehicle;inShift?:boolean}){
 const label=inShift?"Em jornada":status(v);const green=label==="Disponível",blue=label==="Em jornada",amber=label==="Em manutenção";
 return <span className={"inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-1 text-xs font-medium "+(green?"bg-emerald-500/10 text-emerald-600 dark:text-emerald-400":blue?"bg-blue-500/10 text-blue-600 dark:text-blue-400":amber?"bg-amber-500/10 text-amber-600 dark:text-amber-400":"bg-red-500/10 text-red-600 dark:text-red-400")}><span className="relative flex size-2 shrink-0">{green&&<span className="absolute inset-0 animate-ping rounded-full bg-current opacity-40"/>}<span className="relative size-2 rounded-full bg-current"/></span>{label}</span>;
}
type DriverChoice={value:string;label:string};
export function VehicleWorkspace({org,vehicles,activeShifts,driverName,driverChoices,onRefresh}:{org:string;vehicles:Vehicle[];activeShifts:Shift[];driverName:(id:string)=>string;driverChoices:DriverChoice[];onRefresh:()=>void}){
 const [selected,setSelected]=useState<string|null>(null);const [creating,setCreating]=useState(false);
 const [search,setSearch]=useState(""),[limit,setLimit]=useState(15),[platePreview,setPlatePreview]=useState<OrderImage|null>(null);
 const normalize=(v:string)=>v.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g,"");
 const filtered=vehicles.filter(v=>normalize([v.name,v.plate,v.brand,v.model,v.model_year,v.owner_driver_id?driverName(v.owner_driver_id):"Da empresa",types[v.vehicle_type??"car"]].filter(Boolean).join(" ")).includes(normalize(search.trim())));
 const visible=filtered.slice(0,limit);
 const platePath=(v:Vehicle)=>v.registration_photos?.find(p=>p.startsWith(org+"/"+v.id+"/")&&p.split("/").pop()?.startsWith("plate-"));
 const paths=visible.flatMap(v=>{const p=platePath(v);return p?[p]:[]});
 const urls=useQuery({queryKey:["fleet-plate-thumbnails",org,paths],queryFn:()=>vehicleFileUrls(paths),enabled:paths.length>0,staleTime:180000,gcTime:300000,retry:false});
 const rotations=useCrmStorageRotations("logistics-vehicle-files",paths);
 return <><div className="flex items-center justify-between gap-2"><h2 className="flex items-center gap-2 text-base font-semibold">Veículos <span className="inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-[#0057e7] px-1.5 text-xs font-bold tabular-nums text-white">{vehicles.length}</span></h2><AdminButton onClick={()=>setCreating(true)}><Plus size={16}/> Novo veículo</AdminButton></div>
 <FInput value={search} placeholder="Buscar veículo, placa ou proprietário" onChange={e=>{setSearch(e.target.value);setLimit(15);}}/>
 <AdminProgressiveTable square fadeBottom backToTopMode="long-table" countLabel="veículos" hasActiveFilters={!!search.trim()} className="[&_th]:md:py-2 [&_td]:md:py-2.5" loadedCount={visible.length} totalCount={filtered.length} hasMore={limit<filtered.length} loadingMore={false} onLoadMore={()=>setLimit(n=>n+15)} onRetry={()=>setLimit(n=>n+15)}>
 <Table aria-label="Veículos" className="min-w-[720px]"><TableHeader><TableRow>{["Veículo","Tipo","Proprietário","Marca / modelo","Situação","Capacidade","Ações"].map(h=><TableHead key={h} className="!h-auto !text-[10px] !font-bold !text-muted-foreground">{h}</TableHead>)}</TableRow></TableHeader><TableBody>
 {visible.length?visible.map(v=>{const path=platePath(v),url=path?urls.data?.[path]:undefined;return <TableRow key={v.id} className="cursor-pointer" onClick={()=>setSelected(v.id)}>
 <TableCell><div className="flex items-center gap-2.5">{url&&path?<button type="button" aria-label={"Visualizar foto da placa "+v.plate} className="relative h-9 w-14 shrink-0 overflow-hidden rounded-md border border-border bg-muted" style={{containerType:"size"}} onClick={e=>{e.stopPropagation();setPlatePreview({key:path,url,name:"Placa "+v.plate+".jpg",storageImage:{bucket:"logistics-vehicle-files",path}});}}><img alt={"Placa "+v.plate} src={url} loading="lazy" className="object-contain" style={rotatedThumbnailStyle(rotations.degrees[path]||0)}/></button>:<span className="grid h-9 w-14 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"><CarFront size={20}/></span>}<button type="button" className="min-w-0 text-left" onClick={e=>{e.stopPropagation();setSelected(v.id);}}><strong className="block max-w-[180px] truncate hover:underline">{v.name}</strong><span className="block text-xs text-muted-foreground">{v.plate}</span></button></div></TableCell>
 <TableCell>{types[v.vehicle_type??"car"]}</TableCell><TableCell className="max-w-[220px]"><span className="block truncate">{v.owner_driver_id?driverName(v.owner_driver_id):"Da empresa"}</span>{v.owner_driver_id&&<span className="block text-xs text-muted-foreground">Particular</span>}</TableCell>
 <TableCell><span className="block max-w-[220px] truncate">{[v.brand,v.model].filter(Boolean).join(" · ")||"—"}</span>{v.model_year&&<span className="block text-xs text-muted-foreground">{v.model_year}</span>}</TableCell>
 <TableCell><VehicleStatus v={v} inShift={activeShifts.some(s=>s.vehicle_id===v.id)}/></TableCell><TableCell>{v.capacity_kg==null?"—":v.capacity_kg+" kg"}</TableCell><TableCell className="text-right"><AdminButton size="sm" variant="secondary" onClick={e=>{e.stopPropagation();setSelected(v.id);}}>Detalhes</AdminButton></TableCell>
 </TableRow>;}):<TableRow><TableCell colSpan={7} className="py-5 text-center text-muted-foreground">Nenhum veículo encontrado.</TableCell></TableRow>}
 </TableBody></Table></AdminProgressiveTable>
 {platePreview&&<VehiclePhotoViewer image={platePreview} onClose={()=>setPlatePreview(null)}/>}
 {creating&&<VehicleEditor key="new" org={org} id={null} initial={empty} driverChoices={driverChoices} onClose={()=>setCreating(false)} onSaved={id=>{setCreating(false);setSelected(id);onRefresh();}}/>}
 {selected&&<VehicleDetail key={selected} org={org} id={selected} inShift={activeShifts.some(s=>s.vehicle_id===selected)} currentDriver={activeShifts.find(s=>s.vehicle_id===selected)?.driver_id} driverName={driverName} driverChoices={driverChoices} onBack={()=>{setSelected(null);onRefresh();}} onSaved={onRefresh}/>}
</>;
}
function VehicleDetail({org,id,inShift,currentDriver,driverName,driverChoices,onBack,onSaved}:{org:string;id:string;inShift:boolean;currentDriver?:string;driverName:(id:string)=>string;driverChoices:DriverChoice[];onBack:()=>void;onSaved:()=>void}){
 const [tab,setTab]=useState<"profile"|"photos"|"records"|"costs">("profile");const [editing,setEditing]=useState(false);
 const {hasPermission}=useAuth();const canViewCosts=hasPermission("field_tracking.costs.view");
 const q=useQuery({queryKey:["fleet-vehicle-profile",org,id],queryFn:()=>vehicleProfile(org,id),retry:false});
 if(q.isPending)return <AdminDialog open onClose={onBack} title="Veículo" className="max-w-2xl"><p className="p-4 text-center text-sm text-muted-foreground">Carregando veículo...</p></AdminDialog>;
 if(q.isError)return <AdminDialog open onClose={onBack} title="Veículo" className="max-w-2xl" footer={<AdminButton variant="secondary" onClick={onBack}>Fechar</AdminButton>}><p className="p-4 text-center text-sm">Veículo indisponível.</p></AdminDialog>;
 const v=q.data;
 if(editing)return <VehicleEditor org={org} id={id} initial={v} driverChoices={driverChoices} ownershipLocked={inShift} onClose={()=>setEditing(false)} onSaved={()=>{setEditing(false);void q.refetch();onSaved();}}/>;
 return <AdminDialog open onClose={onBack} title={<span className="flex flex-wrap items-center gap-2"><span>{v.name} · {v.plate}</span><VehicleStatus v={v} inShift={inShift}/></span>} minimizedTitle={v.name+" · "+v.plate} description={<span className="flex flex-wrap items-center gap-x-3 gap-y-1"><span>{[v.brand,v.model,v.model_year].filter(Boolean).join(" · ")}</span><span>{v.owner_driver_id?"Proprietário: "+driverName(v.owner_driver_id):"Veículo da empresa"}</span>{currentDriver&&<span>Motorista: <strong className="font-semibold text-foreground">{driverName(currentDriver)}</strong></span>}</span>} className="max-w-5xl" bodyClassName="h-[min(560px,65dvh)] overflow-y-auto" footer={<div className="flex justify-end gap-2"><AdminButton variant="secondary" onClick={onBack}>Fechar</AdminButton><AdminButton onClick={()=>setEditing(true)}>Editar</AdminButton></div>}>
 <div className="space-y-3"><AdminSubsectionTabs centered value={tab} items={[{id:"profile",label:"Dados"},{id:"photos",label:"Fotos e documentos"},{id:"records",label:"Abastecimentos e manutenção"},...(canViewCosts?[{id:"costs" as const,label:"Custos operacionais"}]:[])]} onChange={setTab} ariaLabel="Detalhes do veículo"/>
 {tab==="profile"&&<VehicleOverview org={org} v={v}/>}
 {tab==="photos"&&<VehicleFiles org={org} id={id} registrationPhotos={v.registration_photos??[]}/>}
 {tab==="records"&&<VehicleRecords org={org} id={id} v={v}/>}
 {tab==="costs"&&canViewCosts&&<VehicleCostsSection org={org} vehicle={{...v,id}}/>}</div></AdminDialog>;
}
function VehicleOverview({org,v}:{org:string;v:Vehicle&VehicleProfile}){
 const records=useQuery({queryKey:["fleet-vehicle-records",org,v.id],queryFn:()=>listVehicleRecords(org,v.id),retry:false,staleTime:30000});
 const odo=useQuery({queryKey:["fleet-vehicle-odometer",org,v.id],queryFn:()=>vehicleOdometer(org,v.id),retry:false});
 const latest=Math.max(Number(v.baseline_odometer_km??0),Number(odo.data??0),...(records.data??[]).map(r=>Number(r.odometer_km)));
 const hasOdo=v.baseline_odometer_km!=null||odo.data!=null||Boolean(records.data?.length);
 const gnv=v.fuel_type==="gnv",unit=gnv?"m³":"L";const tank=gnv?v.gnv_capacity_m3:v.tank_liters,urban=gnv?v.gnv_urban_kmm3:v.urban_kml,highway=gnv?v.gnv_highway_kmm3:v.highway_kml;const hasRange=tank!=null&&urban!=null&&v.fuel_type!=="electric";
 const real=fuelSummary((records.data??[]).slice(0,200),gnv?"m3":"L");
 const alerts=[["Licenciamento",v.licensing_due],["Seguro",v.insurance_due],["Manutenção",v.maintenance_due]].filter(([,d])=>d&&warnDate(d)).map(([label,d])=>label+": "+warnDate(d));
 if(hasOdo&&v.maintenance_due_km!=null&&Number(v.maintenance_due_km)-latest<=500)alerts.push(latest>=Number(v.maintenance_due_km)?"Manutenção por KM vencida":"Manutenção por KM próxima");
 return <div className="grid gap-3 lg:grid-cols-2"><AdminCard className="space-y-3 p-4"><h3 className="font-semibold">Identificação e consumo</h3><div className="grid grid-cols-2 gap-3 text-sm">{[["Tipo",types[v.vehicle_type]],["Combustível",fuels[v.fuel_type??""]??"—"],[gnv?"Cilindro":"Tanque",tank==null?"—":fmt(Number(tank))+" "+unit],["Hodômetro",hasOdo?fmt(latest)+" km":"—"],["Consumo urbano previsto",urban==null?"—":fmt(Number(urban))+" km/"+unit],["Consumo rodoviário previsto",highway==null?"—":fmt(Number(highway))+" km/"+unit],["Autonomia urbana teórica",hasRange?fmt(Number(tank)*Number(urban))+" km":"—"],["Consumo real",records.isSuccess&&real.kml!=null?fmt(real.kml)+" km/"+unit:"—"],["Custo real de combustível/km",records.isSuccess&&real.fuelCostPerKm!=null?money(real.fuelCostPerKm):"—"],["Capacidade", (v.capacity_kg??"—")+" kg · "+(v.capacity_m3??"—")+" m³"]].map(([k,value])=><div key={k}><p className="text-xs text-muted-foreground">{k}</p><strong>{value}</strong></div>)}</div>
 <p className="text-xs text-muted-foreground">Consumo real calculado pelos ciclos completos de tanque cheio nas últimas 200 entradas. Autonomia teórica não considera combustível restante.</p>
 {records.isError||odo.isError?<p className="text-xs text-red-600">Parte do histórico está indisponível.</p>:null}
 {v.notes&&<p className="text-sm whitespace-pre-wrap">{v.notes}</p>}</AdminCard>
 <AdminCard className="space-y-3 p-4"><h3 className="font-semibold">Vencimentos</h3>{[["Licenciamento",v.licensing_due],["Seguro",v.insurance_due],["Próxima manutenção",v.maintenance_due]].map(([k,d])=><p key={k} className="text-sm">{k}: {d?dateOnly(d):"—"}</p>)}<p className="text-sm">Próxima manutenção (KM): {v.maintenance_due_km??"—"}</p>{alerts.map(a=><p key={a} role="status" className="rounded-md bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-300">{a}</p>)}</AdminCard></div>;
}
const colors=[["Branco","#ffffff"],["Preto","#171717"],["Prata","#bfc3c7"],["Cinza","#808080"],["Azul","#2563eb"],["Vermelho","#dc2626"],["Verde","#16a34a"],["Amarelo","#eab308"],["Marrom","#795548"],["Bege","#d6c7a8"],["Laranja","#ea580c"],["Roxo","#9333ea"],["Dourado","#c49b36"],["Rosa","#db2777"],["Vinho","#7f1d1d"]];
function ColorField({value,hex,onChange}:{value:string|null;hex:string;onChange:(name:string,hex:string)=>void}){
 const [open,setOpen]=useState(false),[search,setSearch]=useState("");
 const input=useRef<HTMLInputElement>(null);
 const [colorList,setColorList]=useState<HTMLDivElement|null>(null);
 // The dialog scroll lock can cancel native wheel scrolling on portaled content.
 useEffect(()=>{
  if(!open)return;
  const list=colorList;if(!list)return;
  const onWheel=(event:WheelEvent)=>{
   if(!event.deltaY)return;
   event.preventDefault();event.stopPropagation();
   const scale=event.deltaMode===1?16:event.deltaMode===2?list.clientHeight:1;
   list.scrollTop+=event.deltaY*scale;
  };
  list.addEventListener("wheel",onWheel,{passive:false});
  return()=>list.removeEventListener("wheel",onWheel);
 },[open,colorList]);
 const label=value??colors.find(([,h])=>h.toLowerCase()===hex.toLowerCase())?.[0]??"";
 const matches=colors.filter(([n])=>n.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g,"").includes(search.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g,"")));
 const choose=(n:string,h:string)=>{onChange(n,h);setOpen(false);};
 return <div className="min-w-0"><AdminFieldLabel label="Cor"/>
 <Popover open={open} onOpenChange={setOpen}>
 <PopoverAnchor asChild><div className="relative"><input ref={input} className={INPUT+" pr-10"} value={open?search:label} placeholder="Selecione ou digite a cor" onFocus={()=>{setSearch("");setOpen(true);}} onClick={()=>{if(!open){setSearch("");setOpen(true);}}} onChange={e=>{setSearch(e.target.value);setOpen(true);}} onKeyDown={e=>{if(e.key==="Escape"&&open){e.stopPropagation();setOpen(false);}if(e.key==="Enter"&&open){e.preventDefault();if(matches.length)choose(matches[0][0],matches[0][1]);}}} aria-expanded={open} role="combobox" aria-autocomplete="list" aria-label="Cor do veículo"/><button type="button" aria-label="Mostrar cores" className="absolute right-1 top-1/2 -translate-y-1/2 p-2 text-muted-foreground" onMouseDown={e=>e.preventDefault()} onClick={()=>{if(open)setOpen(false);else{setSearch("");input.current?.focus();setOpen(true);}}}><ChevronDown size={16}/></button></div></PopoverAnchor>
 <PopoverContent side="bottom" align="start" sideOffset={4} collisionPadding={8} className="z-[300] w-[var(--radix-popover-trigger-width)] max-w-[calc(100vw-24px)] !p-1" style={{width:"var(--radix-popover-trigger-width)"}} onOpenAutoFocus={e=>e.preventDefault()} onCloseAutoFocus={e=>e.preventDefault()} onInteractOutside={e=>{if(e.target===input.current||input.current?.parentElement?.contains(e.target as Node))e.preventDefault();}}>
 <div ref={setColorList} role="listbox" aria-label="Cores" className="max-h-36 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]" onTouchMoveCapture={e=>e.stopPropagation()}>{matches.map(([n,h])=><button key={n} role="option" aria-selected={label===n} type="button" className="flex h-9 w-full items-center gap-2 rounded px-3 text-left text-sm hover:bg-muted focus:bg-muted" onMouseDown={e=>e.preventDefault()} onClick={()=>choose(n,h)}><span className="size-4 rounded-full border border-border" style={{backgroundColor:h}}/>{n}</button>)}{!matches.length&&<p className="px-3 py-2 text-sm text-muted-foreground">Nenhuma cor encontrada.</p>}</div></PopoverContent>
 </Popover></div>;
}
type PhotoChoice=File|string;
// Use the same viewer and portal placement as payment proofs and Atendimentos.
function VehiclePhotoViewer({image,onClose,onSaveFile}:{image:OrderImage;onClose:()=>void;onSaveFile?:(file:File)=>void}){
 const rotation=useCrmStorageRotation(image.storageImage);
 const anchor=useRef<HTMLSpanElement>(null);
 const [host,setHost]=useState<HTMLElement|null>(null);
 useEffect(()=>{const node=anchor.current;if(node)setHost(node.closest<HTMLElement>('[data-admin-dialog-content="true"]')??node.ownerDocument.body);},[]);
 return <><span ref={anchor} hidden/>{host&&image.url&&createPortal(<UnionWhatsAppMediaViewer url={image.url} name={image.name} type="image" placement={host===host.ownerDocument.body?"viewport":"drawer"} onClose={onClose} initialRotation={rotation.degrees} onSaveRotation={rotation.canSave?rotation.save:image.file&&onSaveFile?async degrees=>{onSaveFile(await rotatePhotoFile(image.file!,degrees));onClose();}:undefined}/>,host)}</>;
}
function RegistrationThumb({photo,onRemove,onReplace,label}:{photo:PhotoChoice;onRemove?:()=>void;onReplace?:(file:File)=>void;label:string}){
 const [url,setUrl]=useState(""),[preview,setPreview]=useState(false);
 useEffect(()=>{let live=true;setUrl("");setPreview(false);if(typeof photo==="string"){void vehicleFileUrl(photo).then(u=>{if(live)setUrl(u);}).catch(()=>{});return()=>{live=false;};}const u=URL.createObjectURL(photo);setUrl(u);return()=>URL.revokeObjectURL(u);},[photo]);
 const image:OrderImage={key:typeof photo==="string"?photo:photo.name+":"+photo.lastModified,name:typeof photo==="string"?label+".jpg":photo.name,url,...(typeof photo==="string"?{storageImage:{bucket:"logistics-vehicle-files",path:photo}}:{file:photo})};
 return <><OrderImageThumb image={image} onRemove={onRemove} onView={()=>{if(url)setPreview(true);}}/>{preview&&url&&<VehiclePhotoViewer image={image} onClose={()=>setPreview(false)} onSaveFile={onReplace}/>}</>;
}
function PhotoActions({desktop,disabled,onSelect,onCamera}:{desktop:boolean;disabled:boolean;onSelect:()=>void;onCamera:()=>void}){
 return <div className={"grid gap-2 "+(desktop?"grid-cols-1":"grid-cols-2")}><AdminButton variant="secondary" size="sm" disabled={disabled} className="h-[42px] w-full !border-dashed !border-border" ariaLabel="Selecionar foto" title="Selecionar foto" onClick={onSelect}><Upload size={18}/>{desktop&&"Selecionar"}</AdminButton>{!desktop&&<AdminButton variant="secondary" size="sm" disabled={disabled} className="h-[42px] w-full !border-dashed !border-border" ariaLabel="Abrir câmera" title="Abrir câmera" onClick={onCamera}><Camera size={18}/></AdminButton>}</div>;
}
export function PersonalVehicleEditor({org,driverId,driverChoices,onClose,onSaved}:{org:string;driverId:string;driverChoices:DriverChoice[];onClose:()=>void;onSaved:()=>void}){
 return <VehicleEditor org={org} id={null} initial={{...empty,owner_driver_id:driverId}} driverChoices={driverChoices} ownershipLocked onClose={onClose} onSaved={onSaved}/>;
}
function VehicleEditor({org,id,initial,driverChoices,ownershipLocked=false,onClose,onSaved}:{org:string;id:string|null;initial:VehicleProfile;driverChoices:DriverChoice[];ownershipLocked?:boolean;onClose:()=>void;onSaved:(id:string)=>void}){
 const [step,setStep]=useState(0);
 const [desktopCapture,setDesktopCapture]=useState(()=>typeof window!=="undefined"&&window.matchMedia("(min-width: 768px) and (pointer: fine)").matches);
 useEffect(()=>{const media=window.matchMedia("(min-width: 768px) and (pointer: fine)");const change=()=>setDesktopCapture(media.matches);media.addEventListener("change",change);change();return()=>media.removeEventListener("change",change);},[]);
 const [personal,setPersonal]=useState(Boolean(initial.owner_driver_id));
 const [v,setV]=useState<VehicleProfile>(()=>Object.fromEntries(Object.keys(empty).map(k=>[k,initial[k as keyof VehicleProfile]??empty[k as keyof VehicleProfile]])) as VehicleProfile);
 const [busy,setBusy]=useState(false),[error,setError]=useState("");
 const [platePhoto,setPlatePhoto]=useState<PhotoChoice|null>(()=>initial.registration_photos?.find(p=>p.split("/").pop()?.startsWith("plate-"))??null);
 const [photos,setPhotos]=useState<PhotoChoice[]>(()=>initial.registration_photos?.filter(p=>p.split("/").pop()?.startsWith("vehicle-")).slice(0,5)??[]);
 const plateRef=useRef<HTMLInputElement>(null),photosRef=useRef<HTMLInputElement>(null),cameraRef=useRef<HTMLInputElement>(null),plateCameraRef=useRef<HTMLInputElement>(null);
 const savedId=useRef(id);const uploaded=useRef(new Map<File,string>());const photoCount=useRef(photos.length);photoCount.current=photos.length;
 const addPhotos=(files:File[])=>{const images=files.filter(f=>f.type.startsWith("image/"));const room=Math.max(0,5-photoCount.current);if(images.length>room)setError("Limite de cinco fotos do veículo.");photoCount.current+=Math.min(images.length,room);setPhotos(old=>[...old,...images.slice(0,room)].slice(0,5));};
 const update=<K extends keyof VehicleProfile>(k:K,value:VehicleProfile[K])=>setV(old=>({...old,[k]:value}));
 const text=(k:keyof VehicleProfile,label:string,max=120)=><FInput key={k} label={label} value={String(v[k]??"")} maxLength={max} onChange={(e:any)=>update(k,e.target.value||null)}/>;
 const number=(k:keyof VehicleProfile,label:string,min=0,step="0.01",max=100000000)=><FInput key={k} label={label} type="number" min={min} max={max} step={step} value={String(v[k]??"")} onChange={(e:any)=>update(k,e.target.value===""?null:Number(e.target.value))}/>;
 const date=(k:"licensing_due"|"insurance_due"|"maintenance_due",label:string)=><FInput label={label} type="date" value={v[k]??""} onChange={(e:any)=>update(k,e.target.value||null)}/>;
 const select=(k:"vehicle_type"|"availability"|"fuel_type",label:string,options:Record<string,string>,allowEmpty=false)=><FSelect label={label} value={v[k]??""} options={[...(allowEmpty?[{value:"",label:"Não informado"}]:[]),...Object.entries(options).map(([value,label])=>({value,label}))]} onChange={(e:any)=>update(k,e.target.value||null)}/>;
 const plate=v.plate.toUpperCase().replace(/[-\s]/g,"");const plateValid=/^(?:[A-Z]{3}[0-9]{4}|[A-Z]{3}[0-9][A-Z][0-9]{2})$/.test(plate);const valid=Boolean(v.name.trim()&&plateValid&&(!personal||v.owner_driver_id));
 const gnv=v.fuel_type==="gnv",electric=v.fuel_type==="electric";
 const validPhoto=Boolean(platePhoto&&(typeof platePhoto!=="string"||plate===initial.plate)&&photos.length<=5);
 const save=async()=>{if(!valid||!validPhoto||busy)return;setBusy(true);setError("");try{
 const payload={...v,owner_driver_id:personal?v.owner_driver_id??null:null,name:v.name.trim(),plate,...(electric||gnv?{tank_liters:null,urban_kml:null,highway_kml:null}:{}),...(!gnv?{gnv_capacity_m3:null,gnv_urban_kmm3:null,gnv_highway_kmm3:null}:{})};
 let key=savedId.current;if(!key){key=await saveVehicleProfile(org,null,{...payload,is_active:false,registration_pending:true});savedId.current=key;}
 const upload=async(photo:PhotoChoice,kind:string)=>{if(typeof photo==="string")return photo;const existing=uploaded.current.get(photo);if(existing)return existing;const path=await addVehicleFile(org,key!,kind,photo);uploaded.current.set(photo,path);return path;};
 const paths=[await upload(platePhoto!,"plate")];for(const p of photos)paths.push(await upload(p,"vehicle"));
 await saveVehicleProfile(org,key,{...payload,is_active:initial.registration_pending||!id?true:initial.is_active,registration_pending:false,registration_photos:paths});onSaved(key);
 }catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 return <AdminDialog open onClose={()=>{if(!busy)onClose();}} title={id?"Editar veículo":"Novo veículo"} className="max-w-3xl" bodyClassName="h-[min(490px,60dvh)] overflow-y-auto" footer={<div className="flex flex-wrap justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={step===0?onClose:()=>{setError("");setStep(s=>s-1);}}>{step===0?"Cancelar":"Voltar"}</AdminButton><div className="flex items-center gap-2">{step===3&&desktopCapture&&<DeviceCaptureBridge standalonePhotos disabled={busy} onSerial={()=>{}} onPhoto={(file,kind)=>{if(busy)throw Error("Veículo ocupado.");if(kind==="label")setPlatePhoto(file);else{if(photoCount.current>=5)throw Error("Limite de cinco fotos do veículo.");addPhotos([file]);}}} onRemoveCapturedPhoto={(file,kind)=>{if(busy)throw Error("Veículo ocupado.");if(kind==="label")setPlatePhoto(current=>current===file?null:current);else setPhotos(current=>current.filter(photo=>photo!==file));}} isCapturedPhotoPresent={(file,kind)=>kind==="label"?platePhoto===file:photos.includes(file)}/>}<AdminButton type="submit" form="fleet-vehicle-form" loading={busy} disabled={busy||!valid||(step===3&&!validPhoto)}>{step===3?"Salvar veículo":"Continuar"}</AdminButton></div></div>}>
 <form id="fleet-vehicle-form" className="space-y-5" onSubmit={e=>{e.preventDefault();setError("");if(step<3)setStep(s=>s+1);else void save();}}>
 <div className="grid grid-cols-4 gap-2">{["Identificação","Consumo e carga","Documentação","Fotos"].map((label,i)=><div key={label} className={"border-b-[3px] pb-3 text-sm font-bold "+(i===step?"border-primary text-primary":i<step?"border-primary/50 text-foreground":"border-border text-muted-foreground")}>{i+1}. {label}</div>)}</div>
 {step===0&&<div className="grid gap-4 sm:grid-cols-2">
 <FSelect label="Propriedade" required value={personal?"personal":"company"} disabled={ownershipLocked||busy} options={[{value:"company",label:"Veículo da empresa"},{value:"personal",label:"Veículo próprio do motorista"}]} onChange={(e:any)=>{const own=e.target.value==="personal";setPersonal(own);if(!own)setV(old=>({...old,owner_driver_id:null}));}}/>
 {personal?<FSelect label="Motorista proprietário" required value={v.owner_driver_id??""} disabled={ownershipLocked||busy} options={[{value:"",label:"Selecione"},...driverChoices]} onChange={(e:any)=>setV(old=>({...old,owner_driver_id:e.target.value||null}))}/>:<div className="hidden sm:block"/>}
 
 <FInput label="Nome" required maxLength={120} value={v.name} onChange={(e:any)=>update("name",e.target.value)}/><FInput label="Placa" required maxLength={8} value={v.plate} onChange={(e:any)=>{update("plate",e.target.value.toUpperCase());if(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,"")!==plate)setPlatePhoto(null);}} placeholder="ABC-1234 ou ABC1D23" error={v.plate.length>=7&&!plateValid?"Placa inválida. Use ABC-1234 ou ABC1D23.":undefined}/>
 {select("vehicle_type","Categoria",types)}{text("brand","Marca",100)}{text("model","Modelo")}{number("model_year","Ano do modelo",1900,"1",2100)}
 <ColorField value={v.color_name} hex={v.color_hex} onChange={(name,hex)=>setV(old=>({...old,color_name:name,color_hex:hex}))}/>{select("availability","Disponibilidade",availability)}
 </div>}
 {step===1&&<div className="space-y-4"><div className="grid gap-4 sm:grid-cols-3">{number("capacity_kg","Capacidade (kg)",0.01)}{number("capacity_m3","Capacidade (m³)",0.001,"0.001")}{number("baseline_odometer_km","Hodômetro inicial (km)",0,"0.1")}</div>{select("fuel_type","Combustível",fuels,true)}
 {!electric&&<div className="grid gap-3 sm:grid-cols-3">{gnv?number("gnv_capacity_m3","Cilindro (m³ de GNV)",0.01,"0.01",2000):number("tank_liters","Tanque (L)",0.01,"0.01",2000)}{gnv?number("gnv_highway_kmm3","Consumo rodoviário (km/m³)",0.01,"0.01",200):number("highway_kml","Consumo rodoviário (km/L)",0.01,"0.01",200)}{gnv?number("gnv_urban_kmm3","Consumo urbano (km/m³)",0.01,"0.01",200):number("urban_kml","Consumo urbano (km/L)",0.01,"0.01",200)}</div>}
 {gnv&&<p className="text-xs text-muted-foreground">Informe o volume nominal de gás armazenado em m³, não o volume hidráulico do cilindro em litros.</p>}</div>}
 {step===2&&<div className="space-y-4"><div className="grid gap-4 sm:grid-cols-2">{text("renavam","RENAVAM",20)}{text("chassis","Chassi",30)}{date("licensing_due","Vencimento do licenciamento")}{date("insurance_due","Vencimento do seguro")}{date("maintenance_due","Próxima manutenção")}{number("maintenance_due_km","Próxima manutenção (km)",0,"0.1")}</div><FTextarea label="Observações" value={v.notes??""} maxLength={2000} onChange={(e:any)=>update("notes",e.target.value||null)}/></div>}
 {step===3&&<div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] items-start gap-4 sm:gap-5">
 <div className="min-w-0 space-y-2"><div className="flex h-5 items-center justify-between gap-1"><AdminFieldLabel label="Foto da placa" required className="!mb-0"/></div><PhotoActions desktop={desktopCapture} disabled={busy} onSelect={()=>plateRef.current?.click()} onCamera={()=>plateCameraRef.current?.click()}/>{platePhoto&&<RegistrationThumb photo={platePhoto} label="Placa" onReplace={busy?undefined:setPlatePhoto} onRemove={busy?undefined:()=>setPlatePhoto(null)}/>}
 <input ref={plateRef} type="file" accept="image/*" className="hidden" onChange={e=>{const file=e.target.files?.[0];if(file?.type.startsWith("image/"))setPlatePhoto(file);e.currentTarget.value="";}}/><input ref={plateCameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={e=>{const file=e.target.files?.[0];if(file?.type.startsWith("image/"))setPlatePhoto(file);e.currentTarget.value="";}}/></div>
 <div className="min-w-0 space-y-2 border-l border-border pl-4 sm:pl-5"><div className="flex h-5 items-center justify-between gap-1"><AdminFieldLabel label="Fotos do veículo" className="!mb-0"/><span className="text-xs tabular-nums text-muted-foreground">{photos.length}/5</span></div><PhotoActions desktop={desktopCapture} disabled={busy||photos.length>=5} onSelect={()=>photosRef.current?.click()} onCamera={()=>cameraRef.current?.click()}/><div className="flex flex-wrap gap-2">{photos.map((p,i)=><RegistrationThumb key={typeof p==="string"?p:p.name+":"+p.lastModified+":"+i} photo={p} label={"Veículo "+(i+1)} onReplace={busy?undefined:rotated=>setPhotos(old=>old.map((item,n)=>n===i?rotated:item))} onRemove={busy?undefined:()=>setPhotos(old=>old.filter((_,n)=>n!==i))}/>)}</div>
 <input ref={photosRef} type="file" accept="image/*" multiple className="hidden" onChange={e=>{addPhotos(Array.from(e.target.files??[]));e.currentTarget.value="";}}/><input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={e=>{addPhotos(Array.from(e.target.files??[]));e.currentTarget.value="";}}/></div>
 </div>}
 {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}</form></AdminDialog>;
}
function VehicleRecords({org,id,v}:{org:string;id:string;v:VehicleProfile}){
 const [kind,setKind]=useState<VehicleRecord["kind"]>(v.fuel_type==="electric"?"preventive":"fuel"),[at,setAt]=useState(localDate),[odo,setOdo]=useState(""),[amount,setAmount]=useState(""),[liters,setLiters]=useState(""),[full,setFull]=useState(false),[description,setDescription]=useState(""),[supplier,setSupplier]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const qc=useQueryClient();const q=useQuery({queryKey:["fleet-vehicle-records",org,id],queryFn:()=>listVehicleRecords(org,id),retry:false});
 const gnv=v.fuel_type==="gnv",unit=gnv?"m³":"L";const rows=(q.data??[]).slice(0,200);const real=fuelSummary(rows,gnv?"m3":"L");
 const valid=Boolean(at&&Number.isFinite(Date.parse(at))&&odo!==""&&Number(odo)>=0&&amount!==""&&Number(amount)>=0&&description.trim()&&(kind!=="fuel"||(Number(liters)>0&&Number(amount)>0)));
 const save=async()=>{if(!valid||busy)return;setBusy(true);setError("");try{await addVehicleRecord(org,id,{kind,occurred_at:new Date(at).toISOString(),odometer_km:Number(odo),amount:Number(amount),liters:kind==="fuel"&&!gnv?Number(liters):null,gas_m3:kind==="fuel"&&gnv?Number(liters):null,full_tank:kind==="fuel"&&full,description:description.trim(),supplier:supplier.trim()||null});setOdo("");setAmount("");setLiters("");setFull(false);setDescription("");setSupplier("");setAt(localDate());await qc.invalidateQueries({queryKey:["fleet-vehicle-records",org,id]});}catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 return <AdminCard className="space-y-3 p-4"><h3 className="font-semibold">Histórico e consumo real</h3><div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{[["Consumo real",real.kml==null?"—":fmt(real.kml)+" km/L"],["Combustível/km",real.fuelCostPerKm==null?"—":money(real.fuelCostPerKm)],["Ciclos completos",real.cycles],["Gastos registrados",money(rows.reduce((n,r)=>n+Number(r.amount),0))]].map(([k,val])=><div key={k} className="rounded-lg border border-border p-3"><p className="text-xs text-muted-foreground">{k}</p><strong>{val}</strong></div>)}</div>
 <p className="text-xs text-muted-foreground">Histórico próprio do veículo: não soma automaticamente nas despesas de jornada nem gera contas a pagar. Evite registrar o mesmo gasto nas duas áreas. Consumo por ciclos completos de tanque cheio.</p>
 <form className="grid gap-3 sm:grid-cols-2" onSubmit={e=>{e.preventDefault();void save();}}>
 <label className="text-xs">Tipo<select className={field} value={kind} onChange={e=>setKind(e.target.value as VehicleRecord["kind"])}>{Object.entries(recordKinds).filter(([k])=>k!=="fuel"||v.fuel_type!=="electric").map(([k,n])=><option key={k} value={k}>{n}</option>)}</select></label><label className="text-xs">Data e hora<input required className={field} type="datetime-local" value={at} onChange={e=>setAt(e.target.value)}/></label>
 <label className="text-xs">Hodômetro (km)<input required className={field} type="number" min="0" step="0.1" value={odo} onChange={e=>setOdo(e.target.value)}/></label><label className="text-xs">Valor (R$)<input required className={field} type="number" min={kind==="fuel"?"0.01":"0"} step="0.01" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
 {kind==="fuel"&&<><label className="text-xs">{gnv?"Volume de gás (m³)":"Litros"}<input required className={field} type="number" min="0.001" max="2000" step="0.001" value={liters} onChange={e=>setLiters(e.target.value)}/></label><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={full} onChange={e=>setFull(e.target.checked)}/>{gnv?"Completou o cilindro":"Completou o tanque"}</label></>}
 <label className="text-xs">Posto / fornecedor<input className={field} maxLength={200} value={supplier} onChange={e=>setSupplier(e.target.value)}/></label><label className="text-xs">Descrição<input required className={field} maxLength={500} value={description} onChange={e=>setDescription(e.target.value)}/></label>
 <button disabled={busy||!valid} className="rounded-lg bg-primary p-2 text-sm text-primary-foreground disabled:opacity-50 sm:col-span-2">Registrar</button></form>
 {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
 {q.isError?<p>Histórico indisponível.</p>:q.isPending?<p>Carregando...</p>:!rows.length?<p className="text-sm text-muted-foreground">Nenhum registro.</p>:rows.map(r=><div className="flex justify-between gap-2 border-t border-border pt-2 text-sm" key={r.id}><div><strong>{recordKinds[r.kind]} · {r.description}</strong><p className="text-xs text-muted-foreground">{dateText(r.occurred_at)} · {fmt(Number(r.odometer_km))} km {r.supplier?" · "+r.supplier:""}{(r.liters!=null||r.gas_m3!=null)?" · "+fmt(Number(r.gas_m3??r.liters))+" "+(r.gas_m3!=null?"m³":"L")+(r.full_tank?" · Completo":"")+" · "+money(Number(r.amount)/Number(r.gas_m3??r.liters))+"/"+(r.gas_m3!=null?"m³":"L"):""}</p></div><strong>{money(Number(r.amount))}</strong></div>)}
 {q.data&&q.data.length>200&&<p className="text-xs">Exibindo as últimas 200 entradas; totais parciais.</p>}</AdminCard>;
}
function VehicleFiles({org,id,registrationPhotos}:{org:string;id:string;registrationPhotos:string[]}){
 const [kind,setKind]=useState("document"),[busy,setBusy]=useState(false),[error,setError]=useState(""),[preview,setPreview]=useState<OrderImage|null>(null),[documentLink,setDocumentLink]=useState<{url:string;name:string}|null>(null);
 const input=useRef<HTMLInputElement>(null);const qc=useQueryClient();
 const q=useQuery({queryKey:["fleet-vehicle-files",org,id],queryFn:()=>listVehicleFiles(org,id),retry:false,refetchOnWindowFocus:false});
 const rows=(q.data??[]).filter(r=>!["plate","vehicle"].includes(r.path.split("/").pop()!.split("-")[0])||registrationPhotos.includes(r.path)).slice(0,100);const paths=rows.filter(r=>!r.path.endsWith(".pdf")).map(r=>r.path);
 const urls=useQuery({queryKey:["fleet-vehicle-file-urls",org,id,paths],queryFn:()=>vehicleFileUrls(paths),enabled:paths.length>0,staleTime:180000,gcTime:300000,retry:false});
 const rotations=useCrmStorageRotations("logistics-vehicle-files",paths);
 const add=async(file:File)=>{if(busy)return;setBusy(true);setError("");try{await addVehicleFile(org,id,kind,file);await qc.invalidateQueries({queryKey:["fleet-vehicle-files",org,id]});}catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);if(input.current)input.current.value="";}};
 const open=async(path:string)=>{setError("");try{const url=await vehicleFileUrl(path);const name=photoKinds[path.split("/").pop()!.split("-")[0]]??"Arquivo";if(path.endsWith(".pdf"))setDocumentLink({url,name});else setPreview({key:path,url,name:name+".jpg",storageImage:{bucket:"logistics-vehicle-files",path}});}catch(e){setError(systemErrorMessage(e));}};
 return <AdminCard className="space-y-3 p-4"><h3 className="font-semibold">Fotos e documentos</h3><div className="flex flex-wrap gap-2 items-end"><label className="flex-1 text-xs">Categoria<select className={field} value={kind} onChange={e=>setKind(e.target.value)}>{Object.entries(photoKinds).filter(([k])=>["document","receipt","damage","odometer"].includes(k)).map(([k,n])=><option value={k} key={k}>{n}</option>)}</select></label><input ref={input} type="file" className="sr-only" accept={["document","receipt"].includes(kind)?"image/*,application/pdf":"image/*"} onChange={e=>{const file=e.target.files?.[0];if(file)void add(file);}}/><AdminButton variant="primary" disabled={busy} onClick={()=>input.current?.click()}>{busy?"Enviando...":"Adicionar arquivo"}</AdminButton></div>
 <p className="text-xs text-muted-foreground">Fotos de cadastro (placa e até cinco fotos do veículo) são gerenciadas em Editar. Aqui você pode adicionar documentos, comprovantes e evidências de avaria ou hodômetro. Arquivos privados de até 5 MB.</p>
 {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}{documentLink&&<p className="text-sm"><a href={documentLink.url} target="_blank" rel="noopener noreferrer" className="underline text-primary">Abrir {documentLink.name} (link temporário)</a></p>}
 {q.isPending?<p>Carregando...</p>:q.isError?<p>Arquivos indisponíveis.</p>:!rows.length?<p className="text-sm text-muted-foreground">Nenhum arquivo registrado.</p>:<div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{rows.map(r=><button key={r.path} type="button" className="overflow-hidden rounded-lg border border-border text-left" onClick={()=>void open(r.path)}>{urls.data?.[r.path]?<div className="relative h-28 w-full overflow-hidden bg-white" style={{containerType:"size"}}><img alt="Foto do veículo" src={urls.data[r.path]} style={rotatedThumbnailStyle(rotations.degrees[r.path]||0)} className="object-contain" loading="lazy"/></div>:<div className="grid h-28 place-items-center bg-muted text-xs">{r.path.endsWith(".pdf")?"PDF":"Visualizar"}</div>}<div className="p-2 text-xs"><strong>{photoKinds[r.path.split("/").pop()!.split("-")[0]]??"Arquivo"}</strong><p className="text-muted-foreground">{dateText(r.created_at)}</p></div></button>)}</div>}
 {q.data&&q.data.length>100&&<p className="text-xs">Exibindo os últimos 100 arquivos.</p>}{preview&&<VehiclePhotoViewer image={preview} onClose={()=>setPreview(null)}/>}</AdminCard>;
}
