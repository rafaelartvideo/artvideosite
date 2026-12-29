import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/shared/ui/primitives/table";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import {useEffect,useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {Plus,MapPin,Pencil,Star} from "lucide-react";
import {supabase} from "@/lib/supabase";
import {AdminButton,AdminCard,AdminDialog,AdminSectionEmpty} from "@/shared/ui/admin/AdminLayout";
import {FInput,FSelect,FToggle} from "@/shared/ui/admin/AdminFormControls";
import {notifyAdmin} from "@/shared/ui/admin/AdminFeedback";
import {systemErrorMessage} from "@/shared/domain/error-message";
import {JourneyOriginFields,InitialJourneyMap,JourneyPointInput,routePointFromAddress,validJourneyOriginAddress,validManualJourneyOrigin} from "./JourneyOriginFields";
import {useHeiGITLocations} from "./useHeiGITRouting";
import type {JourneyDestination,RoutePoint} from "../infrastructure/logistics-routes.repository";

export type SavedLocation=RoutePoint&{id:string;name:string;address:string;is_default:boolean;is_active:boolean};
export function useJourneyLocations(org:string,enabled=true){
 return useQuery({queryKey:["logistics-locations",org],enabled:Boolean(org&&enabled),staleTime:60000,retry:false,queryFn:async()=>{
  const {data,error}=await supabase.from("logistics_locations").select("id,name,address,latitude,longitude,is_default,is_active").eq("organization_id",org).eq("is_active",true).order("name").limit(500);
  if(error)throw error;return (data??[]) as SavedLocation[];
 }});
}
const asDestination=(x:SavedLocation):JourneyDestination=>({mode:"address",name:x.name,address:x.address,latitude:x.latitude,longitude:x.longitude,locationId:x.id});
export function LocationEditor({org,initial,saveLocal=true,onClose,onSaved}:{org:string;initial?:SavedLocation;saveLocal?:boolean;onClose:()=>void;onSaved:(location:JourneyDestination)=>void}){
 const qc=useQueryClient();
 const [name,setName]=useState(initial?.name??""),[address,setAddress]=useState(initial?.address??""),[point,setPoint]=useState<RoutePoint|null>(initial?{latitude:initial.latitude,longitude:initial.longitude}:null);
 const [lookup,setLookup]=useState(""),[target,setTarget]=useState<string|null>(null),[makeDefault,setMakeDefault]=useState(initial?.is_default??false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const found=useHeiGITLocations(org,lookup?[lookup]:[],Boolean(lookup));
 const exact=found.point(lookup),suggestion=found.approximatePoint(lookup);
 const searching=Boolean(lookup)&&(found.status.isPending||found.loading);
 useEffect(()=>{if(lookup&&lookup===address&&exact&&!searching){setPoint({latitude:exact.latitude,longitude:exact.longitude});setTarget(null);}},[lookup,address,exact,searching]);
 const pick=(p:RoutePoint)=>{setPoint(p);setLookup("");setTarget(null);};
 const save=async()=>{if(!point||!validManualJourneyOrigin(address)||!name.trim()||busy)return;setBusy(true);setError("");try{
  const input={name:name.trim(),address:address.trim(),latitude:point.latitude,longitude:point.longitude};
  let id=initial?.id;
  if(saveLocal){
   const result=initial?await supabase.from("logistics_locations").update({...input,...(!makeDefault?{is_default:false}:{})}).eq("organization_id",org).eq("id",initial.id).select("id").single():await supabase.from("logistics_locations").insert({...input,organization_id:org}).select("id").single();
   if(result.error)throw result.error;id=result.data.id;
   if(makeDefault){const r=await supabase.rpc("set_logistics_default_location",{p_org:org,p_location:id});if(r.error)throw r.error;}
   await qc.invalidateQueries({queryKey:["logistics-locations",org]});
   notifyAdmin("Local salvo.","success");
  }
  onSaved({mode:"address",...input,locationId:saveLocal?id:undefined});onClose();
 }catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 return <AdminDialog open title={saveLocal?(initial?"Editar local":"Novo local"):"Outro endereço"} className="max-w-3xl h-[min(720px,calc(100dvh-2rem))]" onClose={()=>{if(!busy)onClose();}} footer={<div className="flex flex-wrap justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={onClose}>Cancelar</AdminButton><AdminButton loading={busy} disabled={busy||!point||!validManualJourneyOrigin(address)||!name.trim()} onClick={()=>void save()}>Salvar</AdminButton></div>}>
 <div className="space-y-3"><FInput label="Nome do local" required value={name} maxLength={100} onChange={(e:any)=>setName(e.target.value)} placeholder="Loja principal, depósito..."/>
 <JourneyOriginFields value={address} onChange={v=>{setAddress(v);setPoint(null);setLookup("");setTarget(null);}} point={point} onMark={()=>{const p=routePointFromAddress(address);if(p){pick(p);return;}setTarget("location");if(validJourneyOriginAddress(address)&&!searching){if(lookup===address&&!point)found.retry();else setLookup(address);}}}/>
 {suggestion&&!point&&<div className="space-y-2 rounded-lg border border-amber-500/30 p-3 text-xs"><p>{suggestion.label}{suggestion.postalMismatch?" · CEP divergente":" · Localização aproximada"}</p><AdminButton size="sm" variant="secondary" onClick={()=>pick(suggestion)}>Confirmar ponto encontrado</AdminButton></div>}
 <InitialJourneyMap origin={point} points={[]} center={[-14.235,-51.9253]} target={target} onPick={pick} approximateOrigin={suggestion} searching={searching} onCancelPick={()=>{setTarget(null);setLookup("");}}/>
 {target&&<JourneyPointInput key={target} org={org} onPick={pick}/>}
 {saveLocal&&<FToggle label="Destino final padrão da empresa" checked={makeDefault} onChange={setMakeDefault}/>}
 {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}</div></AdminDialog>;
}
export function JourneyDestinationField({org,value,onChange,disabled=false,selectedExplicitly=true}:{org:string;value:JourneyDestination;onChange:(v:JourneyDestination)=>void;disabled?:boolean;selectedExplicitly?:boolean}){
 const q=useJourneyLocations(org);const [editor,setEditor]=useState<"new"|"other"|null>(null);
 const selected=!selectedExplicitly?"":value.mode==="address"?(value.locationId&&q.data?.some(x=>x.id===value.locationId)?"loc:"+value.locationId:"snapshot"):value.mode;
 return <div className="space-y-2"><FSelect label="Retornar para" required value={selected} loading={q.isFetching} disabled={disabled} onChange={(e:any)=>{const v=e.target.value;if(v==="new"||v==="other"){setEditor(v);return;}if(v==="none"||v==="origin"){onChange({mode:v});return;}const loc=q.data?.find(x=>"loc:"+x.id===v);if(loc)onChange(asDestination(loc));}} options={[...(!selectedExplicitly?[{value:"",label:"Selecionar destino final"}]:[]),{value:"none",label:"Sem retorno"},{value:"origin",label:"Origem da jornada"},...(q.data??[]).map(x=>({value:"loc:"+x.id,label:x.name+(x.is_default?" · Padrão":"")})),...(selected==="snapshot"&&value.mode==="address"?[{value:"snapshot",label:value.name}]:[]),{value:"other",label:"Outro endereço"},{value:"new",label:"+ Cadastrar endereço padrão"}]}/>
 {value.mode==="address"&&<p className="flex items-start gap-1 text-xs text-muted-foreground"><MapPin size={14} className="shrink-0"/>{value.address}</p>}
 {q.isError&&<p className="text-xs text-amber-600">Não foi possível carregar os locais cadastrados.</p>}
 {editor&&<LocationEditor org={org} saveLocal={editor==="new"} onClose={()=>setEditor(null)} onSaved={onChange}/>}</div>;
}
export function SavedOriginField({org,onSelect}:{org:string;onSelect:(loc:SavedLocation)=>void}){
 const q=useJourneyLocations(org);return (q.isFetching||q.data?.length)?<FSelect label="Usar local cadastrado" loading={q.isFetching} value="" onChange={(e:any)=>{const p=q.data?.find(x=>x.id===e.target.value);if(p)onSelect(p);}} options={[{value:"",label:"Selecionar local"},...(q.data??[]).map(x=>({value:x.id,label:x.name}))]}/>:null;
}
export function JourneyLocationsWorkspace({org}:{org:string}){
 const q=useJourneyLocations(org),qc=useQueryClient();const [editor,setEditor]=useState<SavedLocation|"new"|null>(null),[search,setSearch]=useState(""),[limit,setLimit]=useState(15),[busy,setBusy]=useState(false);
 const update=async(fn:()=>PromiseLike<{error:unknown}>)=>{if(busy)return;setBusy(true);try{const r=await fn();if(r.error)throw r.error;await qc.invalidateQueries({queryKey:["logistics-locations",org]});}catch(e){notifyAdmin(systemErrorMessage(e),"error");}finally{setBusy(false);}};
 const rows=(q.data??[]).filter(x=>(x.name+" "+x.address).toLowerCase().includes(search.toLowerCase()));
 return <section className="min-w-0 space-y-3"><div className="flex items-center justify-between gap-2"><h2 className="text-base font-semibold">Locais <span className="ml-1 rounded-full bg-primary px-2 py-1 text-xs text-primary-foreground">{q.data?.length??0}</span></h2><AdminButton onClick={()=>setEditor("new")}><Plus size={16}/> Novo local</AdminButton></div>
 <FInput value={search} onChange={(e:any)=>{setSearch(e.target.value);setLimit(15);}} placeholder="Buscar local"/>
 <AdminProgressiveTable square fadeBottom backToTopMode="long-table" pending={q.isPending} pendingText="Consultando locais..." countLabel="locais" hasActiveFilters={!!search.trim()} className="[&_th]:md:py-2 [&_td]:md:py-2.5" loadedCount={Math.min(limit,rows.length)} totalCount={rows.length} hasMore={limit<rows.length} loadingMore={false} onLoadMore={()=>setLimit(n=>n+15)} onRetry={()=>void q.refetch()}>
 {q.isError?<AdminSectionEmpty>Não foi possível consultar os locais. <AdminButton variant="secondary" size="sm" onClick={()=>void q.refetch()}>Tentar novamente</AdminButton></AdminSectionEmpty>:<Table aria-label="Locais" className="min-w-[600px]"><TableHeader><TableRow>{["Local","Endereço","Situação","Ações"].map(h=><TableHead key={h} className="!h-auto !text-[10px] !font-bold !text-muted-foreground">{h}</TableHead>)}</TableRow></TableHeader><TableBody>
 {rows.length?rows.slice(0,limit).map(x=><TableRow key={x.id}><TableCell><div className="flex items-center gap-2"><MapPin size={16} className="shrink-0 text-muted-foreground"/><button type="button" className="max-w-[220px] truncate font-semibold hover:underline" onClick={()=>setEditor(x)}>{x.name}</button>{x.is_default&&<Star size={14} className="shrink-0 fill-amber-500 text-amber-500" aria-label="Local padrão"/>}</div></TableCell><TableCell className="max-w-[440px]"><span className="block truncate" title={x.address}>{x.address}</span></TableCell><TableCell><span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2 py-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400"><span className="size-2 rounded-full bg-current"/>{x.is_default?"Padrão":"Ativo"}</span></TableCell><TableCell><div className="flex justify-end gap-2"><AdminButton variant="secondary" size="sm" onClick={()=>setEditor(x)}><Pencil size={14}/> Editar</AdminButton>{!x.is_default&&<AdminButton variant="secondary" size="sm" disabled={busy} onClick={()=>void update(()=>supabase.rpc("set_logistics_default_location",{p_org:org,p_location:x.id}))}>Definir padrão</AdminButton>}<AdminButton variant="secondary" size="sm" disabled={busy} onClick={()=>{if(window.confirm("Inativar este local? Jornadas existentes serão preservadas."))void update(()=>supabase.from("logistics_locations").update({is_active:false,is_default:false}).eq("organization_id",org).eq("id",x.id));}}>Inativar</AdminButton></div></TableCell></TableRow>):<TableRow><TableCell colSpan={4} className="py-5 text-center text-muted-foreground">Nenhum local encontrado.</TableCell></TableRow>}
 </TableBody></Table>}</AdminProgressiveTable>
 {editor&&<LocationEditor org={org} initial={editor==="new"?undefined:editor} onClose={()=>setEditor(null)} onSaved={()=>{}}/>}</section>;
}
