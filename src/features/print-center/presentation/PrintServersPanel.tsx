import {Fragment,useEffect,useState} from "react";
import {createPortal} from "react-dom";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {ChevronDown,Printer,Trash2,Pause,Play,Monitor,Settings2,Star} from "lucide-react";
import {supabase} from "@/lib/supabase";
import {AdminButton,AdminCard,AdminCardHeader,AdminIconButton} from "@/shared/ui/admin/AdminLayout";
import {AdminSelect,FInput} from "@/shared/ui/admin/AdminFormControls";
import {notifyAdmin,StatusBadge} from "@/shared/ui/admin/AdminFeedback";
import {systemErrorMessage} from "@/shared/domain/error-message";

const db=supabase as any;
import {fetchSharedPrinters} from "../application/shared-label-dispatch";
import {PrinterCalibrationDialog,cleanPaper,paperPresets,type NamedPaper} from "./PrinterCalibrationDialog";
import {printerMedia,readBrowserLabelPaper,saveBrowserLabelPaper} from "../domain/adaptive-label";
import {DEFAULT_PAPER,validPaper,type LabelPaper} from "../domain/label-design";
import {serverOnline,probeLocalPrintStation,localPrintProbeMessage,isMobilePrintClient,readBoundPrintStation,bindPrintStation,savePreferredPrinter,isDocumentPrinter,isReceiptPrinter,isVirtualPrinter,type LocalStationProbe,type SharedPrinterServer} from "../domain/printer-preference";
export {serverOnline};
export type PrintServer=SharedPrinterServer;
export function usePrintServers(org:string,uid:string,enabled:boolean,autoRefresh=false){
 return useQuery({queryKey:["print-center",org,uid,"servers"],enabled,staleTime:30_000,refetchInterval:autoRefresh?30_000:false,refetchOnWindowFocus:autoRefresh,queryFn:()=>fetchSharedPrinters(org)});
}
export function PrintServersPanel({org,uid,canEdit,headerSlot}:{org:string;uid:string;canEdit:boolean;headerSlot:HTMLElement|null}){
 const query=usePrintServers(org,uid,true,true),qc=useQueryClient();
 const [probe,setProbe]=useState<LocalStationProbe|null>(null),[probing,setProbing]=useState(false);
 const identify=async()=>{if(probing)return;setProbing(true);try{const result=await probeLocalPrintStation();setProbe(result);qc.setQueryData(["print-local-station",org,uid],result.station);await query.refetch();}finally{setProbing(false);}};
 useEffect(()=>{
  let cancelled=false;
  const detect=()=>{if(!isMobilePrintClient())void probeLocalPrintStation(false).then(result=>{
   if(!cancelled){setProbe(result);qc.setQueryData(["print-local-station",org,uid],result.station);}
  });};
  detect();const timer=window.setInterval(detect,30_000);
  return ()=>{cancelled=true;window.clearInterval(timer);};
 },[org,uid,qc]);
 const [boundStation,setBoundStation]=useState(()=>readBoundPrintStation(org));
 const [configuring,setConfiguring]=useState<{server:string;printer:string}|null>(null);
 useEffect(()=>{setBoundStation(readBoundPrintStation(org));setConfiguring(null);},[org]);
 const localServer=query.data?.find(s=>s.id===probe?.station?.serverId);
 const selectedServer=query.data?.find(s=>s.id===configuring?.server);
 const changeBinding=(id:string)=>{
  try{bindPrintStation(org,id==="none"?null:id);savePreferredPrinter(org,uid,"none");setBoundStation(id==="none"?null:id);notifyAdmin("Estação de impressão deste navegador atualizada.","success");}
  catch{notifyAdmin("Não foi possível vincular a estação.","error");}
 };
 const profiles=useQuery({queryKey:["print-center",org,uid,"printer-media-profiles"],queryFn:async()=>{const {data,error}=await db.from("union_printer_profiles").select("id,name,paper").eq("organization_id",org).eq("archived",false).order("name").limit(100);if(error)throw error;return (data||[]) as NamedPaper[];}});
 const [busy,setBusy]=useState(false);
 const [expanded,setExpanded]=useState<ReadonlySet<string>>(new Set());
 const toggle=(id:string)=>setExpanded(current=>{const next=new Set(current);if(!next.delete(id))next.add(id);return next;});
 const refresh=()=>qc.invalidateQueries({queryKey:["print-center",org,uid,"servers"],exact:true});
 const change=async(s:PrintServer)=>{
  if(!canEdit||busy)return;
  if(!window.confirm(s.enabled?"Desativar servidor? Novos trabalhos serão bloqueados, mas o pareamento será preservado.":"Ativar este servidor?"))return;
  setBusy(true);
  try{const {error}=await db.from("union_print_servers").update({enabled:!s.enabled}).eq("organization_id",org).eq("id",s.id).select("id").single();if(error)throw error;await refresh();}catch(e){notifyAdmin(systemErrorMessage(e),"error");}finally{setBusy(false);}
 };
 const removeServer=async(s:PrintServer)=>{
  if(!canEdit||busy||!window.confirm("Excluir "+s.name+"? A estação sai da Central de impressão e não pode ser restaurada por esta tela. O histórico de impressão é preservado."))return;
  setBusy(true);
  try{const {error}=await db.from("union_print_servers").update({enabled:false,archived:true}).eq("organization_id",org).eq("id",s.id).select("id").single();if(error)throw error;await refresh();notifyAdmin("Servidor excluído.","success");}catch(e){notifyAdmin(systemErrorMessage(e),"error");}finally{setBusy(false);}
 };
 // Até a primeira resposta do agente não há o que escolher: o seletor não aparece para sumir em seguida.
 const identifying=query.isPending||(!probe&&!isMobilePrintClient());
 const identity=<div className="flex min-w-0 items-center gap-2 sm:mr-2">
  <Monitor size={17} className="hidden shrink-0 text-muted-foreground sm:block"/>
  {localServer?<div className="min-w-0 max-w-[6rem] sm:max-w-[18rem]"><p className="truncate text-sm font-semibold" title={localServer.name}>{localServer.name}</p><p className="hidden truncate text-xs text-muted-foreground sm:block">{serverOnline(localServer)?"Identificada automaticamente":"Identificada · sem conexão de impressão"}</p></div>
  :identifying?<p role="status" className="text-xs text-muted-foreground">Identificando...</p>
  :<><div className="w-28 sm:w-60"><AdminSelect ariaLabel="Estação deste navegador" value={boundStation||"none"} onValueChange={changeBinding} options={[{value:"none",label:"Selecione este computador"},...(query.data||[]).map(s=>({value:s.id,label:s.name+(s.enabled?"":" · pausada")})),...(boundStation&&!query.data?.some(s=>s.id===boundStation)?[{value:boundStation,label:"Estação vinculada indisponível"}]:[])]}/></div>
  {!isMobilePrintClient()&&<AdminButton variant="secondary" size="sm" loading={probing} disabled={probing} onClick={()=>void identify()}><Monitor size={15}/> Identificar</AdminButton>}</>}
 </div>;
 return <div className="space-y-4">
  {headerSlot&&createPortal(identity,headerSlot)}
  {probe&&!localServer&&!boundStation&&probe.reason!=="mobile"&&<p role="status" className="text-xs text-muted-foreground">{localPrintProbeMessage(probe.reason)}</p>}
  <AdminCard square>
   <AdminCardHeader><h2 className="text-sm font-semibold">Estações de impressão</h2></AdminCardHeader>
  {query.isPending?<div className="py-10 text-center text-sm text-muted-foreground">Consultando estações...</div>:query.isError?<div className="space-y-2 py-8 text-center"><p className="text-sm text-destructive">Não foi possível consultar estações.</p><AdminButton variant="secondary" size="sm" onClick={()=>void query.refetch()}>Tentar novamente</AdminButton></div>:!query.data?.length?<p className="py-8 text-center text-sm text-muted-foreground">Nenhuma estação cadastrada.</p>:
   <table className="w-full table-fixed text-sm mobile-table-preserve">
    <thead><tr><th className="text-left">Estação / impressora</th><th className="hidden w-[16%] text-left sm:table-cell">Tipo</th><th className="hidden w-[14%] text-left sm:table-cell">Papel</th><th className="hidden w-[8.5rem] text-left sm:table-cell">Situação</th><th className="w-[7rem] text-right sm:w-[9.5rem]">Ações</th></tr></thead>
    <tbody>{query.data?.map(s=>{
     const status=!s.enabled?"Pausada":serverOnline(s)?"Conectada":"Offline";
     const opened=expanded.has(s.id);
     return <Fragment key={s.id}>
      <tr className="bg-muted/40">
       <td><div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 sm:flex-nowrap"><div className="flex min-w-0 items-center gap-2"><Monitor size={16} className="shrink-0 text-muted-foreground"/><div className="min-w-0"><h3 className="truncate text-sm font-semibold" title={s.name}>{s.name}</h3>{(!s.workstation_id||(localServer?.id||boundStation)===s.id)&&<p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">{!s.workstation_id&&<span>Legado</span>}{(localServer?.id||boundStation)===s.id&&<span className="font-medium text-primary">Neste navegador</span>}</p>}<p className="text-xs text-muted-foreground sm:hidden">{status}</p></div></div><AdminButton className="shrink-0" variant="tertiary" size="sm" aria-expanded={opened} aria-label={(opened?"Ocultar":"Mostrar")+" impressoras de "+s.name} onClick={()=>toggle(s.id)}>Impressoras <ChevronDown size={14} className={"motion-rotate"+(opened?" rotate-180":"")}/></AdminButton></div></td>
       <td className="hidden sm:table-cell"/><td className="hidden sm:table-cell"/>
       <td className="hidden sm:table-cell"><StatusBadge status={status} color={!s.enabled?"#d97706":status==="Conectada"?"#059669":"#64748b"}/></td>
       <td><div className="flex flex-wrap justify-end gap-1">{canEdit&&<><AdminIconButton ariaLabel={s.enabled?"Pausar estação":"Ativar estação"} title={s.enabled?"Pausar":"Ativar"} variant={s.enabled?"warning":"success"} disabled={busy} onClick={()=>void change(s)}>{s.enabled?<Pause size={15}/>:<Play size={15}/>}</AdminIconButton><AdminIconButton ariaLabel="Excluir servidor" title="Excluir servidor" variant="quaternary" disabled={busy} onClick={()=>void removeServer(s)}><Trash2 size={15}/></AdminIconButton></>}</div></td>
      </tr>
      {!opened?null:s.printers.length===0?<tr><td><span className="block pl-6 text-xs text-muted-foreground">Nenhuma impressora detectada.</span></td><td className="hidden sm:table-cell"/><td className="hidden sm:table-cell"/><td className="hidden sm:table-cell"/><td/></tr>:s.printers.map(printer=>{
       const media=printerMedia(s,printer),virtual=isVirtualPrinter(printer),document=isDocumentPrinter(s,printer),receipt=isReceiptPrinter(s,printer),isDefault=[s.default_label_printer,s.default_document_printer,s.default_receipt_printer].includes(printer);
       const type=virtual?"Virtual":document?"Documentos A4":receipt?"Cupons térmicos":media?.paper?"Etiquetas":"Não configurada";
       const open=()=>setConfiguring({server:s.id,printer});
       return <tr key={printer} onClick={open}>
        <td><button type="button" className="flex w-full min-w-0 items-center gap-2 pl-6 text-left text-sm font-medium" onClick={e=>{e.stopPropagation();open();}}><Printer size={15} className="shrink-0 text-muted-foreground"/><span className="min-w-0"><span className="block truncate" title={printer}>{printer}</span><span className="block truncate text-xs font-normal text-muted-foreground sm:hidden">{type}</span></span>{isDefault&&<Star size={14} className="shrink-0 fill-primary text-primary" aria-label={"Padrão de "+type.toLowerCase()}/>}</button></td>
        <td className="hidden text-muted-foreground sm:table-cell">{type}</td>
        <td className="hidden text-muted-foreground sm:table-cell">{media?.paper?document?"A4 · 210 × 297":media.paper.width+" × "+media.paper.height+" mm":"—"}</td>
        <td className="hidden sm:table-cell"/>
        <td><div className="flex justify-end"><AdminIconButton ariaLabel={"Configurar "+printer} title="Configurar impressora" variant="secondary" onClick={e=>{e.stopPropagation();open();}}><Settings2 size={15}/></AdminIconButton></div></td>
       </tr>;
      })}
     </Fragment>;
    })}
    </tbody>
   </table>}
  </AdminCard>
  {configuring&&selectedServer&&<PrinterCalibrationDialog key={org+":"+configuring.server+":"+configuring.printer} org={org} server={selectedServer} printer={configuring.printer} profiles={profiles.data||[]} canEdit={canEdit} onSaved={refresh} onClose={()=>setConfiguring(null)}/>}
 </div>;
}
export function ServerPrinterPicker({servers,value,onChange}:{servers:PrintServer[];value:string;onChange:(value:string)=>void}){
 return <AdminSelect value={value} onValueChange={onChange} ariaLabel="Impressora compartilhada" options={[{value:"none",label:"Selecione uma impressora compartilhada"},...servers.filter(serverOnline).flatMap(s=>s.printers.map(p=>({value:JSON.stringify([s.id,p]),label:s.name+" · "+p})))]}/>;
}

export function BrowserPaperSettings({org,uid,canEdit}:{org:string;uid:string;canEdit:boolean}){
 const profiles=useQuery({queryKey:["print-center",org,uid,"printer-media-profiles"],queryFn:async()=>{const {data,error}=await db.from("union_printer_profiles").select("id,name,paper").eq("organization_id",org).eq("archived",false).order("name").limit(100);if(error)throw error;return (data||[]) as NamedPaper[];}});
 const [paper,setPaper]=useState<LabelPaper|null>(()=>readBrowserLabelPaper(org));
 const [dirty,setDirty]=useState(false);
 const options=[...paperPresets,...(profiles.data||[]).filter(p=>validPaper(p.paper))];
 const selected=paper?options.find(p=>JSON.stringify(cleanPaper(p.paper))===JSON.stringify(cleanPaper(paper)))?.id??"custom":"legacy";
 const change=(patch:Partial<LabelPaper>)=>{setPaper(p=>({...(p??DEFAULT_PAPER),...patch}));setDirty(true);};
 const valid=!paper||validPaper(paper);
 const number=(label:string,value:number,min:number,max:number,onChange:(n:number)=>void,step=.5)=><FInput label={label} type="number" min={min} max={max} step={step} value={Number.isFinite(value)?value:""} disabled={!canEdit} onChange={e=>onChange(e.target.value===""?NaN:Number(e.target.value))}/>;
 return <div className="space-y-3"><p className="text-xs text-muted-foreground">Medidas padrão do editor de etiquetas neste navegador. O papel configurado na impressora de etiquetas tem prioridade.</p>
 <AdminSelect disabled={!canEdit} value={selected} onValueChange={id=>{setPaper(id==="legacy"?null:id==="custom"?{...(paper??DEFAULT_PAPER)}:{...(options.find(p=>p.id===id)?.paper??DEFAULT_PAPER)});setDirty(true);}} options={[{value:"legacy",label:"Usar medidas legadas de OS"},{value:"custom",label:"Personalizado"},...options.map(p=>({value:p.id,label:p.name}))]}/>
 {paper&&<div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{number("Largura (mm)",paper.width,10,200,n=>change({width:n}))}{number("Altura (mm)",paper.height,10,297,n=>change({height:n}))}{number("Colunas",paper.columns,1,6,n=>change({columns:n}),1)}{number("Intervalo (mm)",paper.gap,0,15,n=>change({gap:n}))}{number("Margem (mm)",paper.margin,0,20,n=>change({margin:n}))}{number("Largura útil máxima (mm)",paper.maxWidth,20,210,n=>change({maxWidth:n}))}{number("Vertical (mm)",paper.offset,-5,5,n=>change({offset:n}))}{number("Horizontal (mm)",paper.horizontalOffset??0,-5,5,n=>change({horizontalOffset:n}))}</div>}
 {!valid&&<p className="text-xs text-destructive">Confira as dimensões e largura total da bobina.</p>}
 {canEdit&&<div className="flex justify-end"><AdminButton size="sm" disabled={!dirty||!valid} onClick={()=>{try{saveBrowserLabelPaper(org,paper);setDirty(false);notifyAdmin("Papel local salvo. Use a mesma medida no driver.","success");}catch(e){notifyAdmin(systemErrorMessage(e),"error");}}}>Salvar papel padrão</AdminButton></div>}
 </div>;
}
