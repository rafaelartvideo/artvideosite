import {Fragment,useEffect,useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {Copy,Download,Printer,Server,ShieldCheck,Trash2,Link2,Pause,Play,Monitor,Settings2,Star} from "lucide-react";
import {supabase} from "@/lib/supabase";
import {AdminButton,AdminCard,AdminCardHeader,AdminDialog,AdminIconButton} from "@/shared/ui/admin/AdminLayout";
import {AdminSelect,FInput} from "@/shared/ui/admin/AdminFormControls";
import {notifyAdmin,StatusBadge} from "@/shared/ui/admin/AdminFeedback";
import {systemErrorMessage} from "@/shared/domain/error-message";

const db=supabase as any;
import {fetchSharedPrinters,dispatchSharedLabel} from "../application/shared-label-dispatch";
import {printerMedia,readBrowserLabelPaper,saveBrowserLabelPaper,type PrinterMedia} from "../domain/adaptive-label";
import {DEFAULT_PAPER,PAPER_A4,initialDesign,validPaper,paperWidth,type LabelPaper} from "../domain/label-design";
import {serverOnline,probeLocalPrintStation,localPrintProbeMessage,isMobilePrintClient,readBoundPrintStation,bindPrintStation,savePreferredPrinter,isDocumentPrinter,isVirtualPrinter,type LocalStationProbe,type SharedPrinterServer} from "../domain/printer-preference";
export {serverOnline};
export type PrintServer=SharedPrinterServer;
export function usePrintServers(org:string,uid:string,enabled:boolean,autoRefresh=false){
 return useQuery({queryKey:["print-center",org,uid,"servers"],enabled,staleTime:30_000,refetchInterval:autoRefresh?30_000:false,refetchOnWindowFocus:autoRefresh,queryFn:()=>fetchSharedPrinters(org)});
}
type NamedPaper={id:string;name:string;paper:LabelPaper};
const cleanPaper=(p:LabelPaper):LabelPaper=>({width:p.width,height:p.height,columns:p.columns,gap:p.gap,margin:p.margin,maxWidth:p.maxWidth,offset:0});
const paperPresets:NamedPaper[]=[
 {id:"elgin",name:"32 × 23 mm · 3 colunas",paper:DEFAULT_PAPER},
 {id:"40x30",name:"40 × 30 mm · 1 coluna",paper:{width:40,height:30,columns:1,gap:0,margin:1,maxWidth:42,offset:0}},
 {id:"50x50",name:"50 × 50 mm · 1 coluna",paper:{width:50,height:50,columns:1,gap:0,margin:1,maxWidth:52,offset:0}},
 {id:"100x50",name:"100 × 50 mm · 1 coluna",paper:{width:100,height:50,columns:1,gap:0,margin:1,maxWidth:102,offset:0}},
 {id:"a4",name:"A4 · 210 × 297 mm",paper:PAPER_A4}
];
function PrinterCalibration({org,server,printer,profiles,canEdit,onSaved,onClose}:{org:string;server:PrintServer;printer:string;profiles:NamedPaper[];canEdit:boolean;onSaved:()=>Promise<unknown>;onClose:()=>void}){
 const stored=printerMedia(server,printer);
 const configured=server.printer_offsets&&Object.prototype.hasOwnProperty.call(server.printer_offsets,printer)?server.printer_offsets[printer]:undefined;
 const [draft,setDraft]=useState<{media:PrinterMedia;vertical:number|null}|null>(null),[saving,setSaving]=useState(false);
 const current=draft??{media:stored??{paper:null,horizontalOffset:0,dpi:203},vertical:configured??null};
 const media=current.media,vertical=current.vertical??0,paper=media.paper;
 const options=[...paperPresets,...profiles.filter(p=>validPaper(p.paper))];
 const selected=paper?options.find(p=>JSON.stringify(cleanPaper(p.paper))===JSON.stringify(cleanPaper(paper)))?.id??"custom":"model";
 const change=(patch:Partial<PrinterMedia>)=>setDraft({...current,media:{...media,...patch}});
 const changePaper=(patch:Partial<LabelPaper>)=>change({paper:cleanPaper({...(paper??DEFAULT_PAPER),...patch})});
 const valid=(!paper||validPaper(paper))&&Number.isFinite(vertical)&&Math.abs(vertical)<=5&&Number.isFinite(media.horizontalOffset)&&Math.abs(media.horizontalOffset)<=5;
 const save=async(reset=false)=>{
  if(!canEdit||saving||(!reset&&!valid))return;setSaving(true);
  try{const {error}=await db.rpc("set_union_printer_media",{p_organization_id:org,p_server_id:server.id,p_printer:printer,p_media:reset?null:{...media,paper:paper?cleanPaper(paper):null},p_vertical:reset?null:current.vertical});if(error)throw error;await onSaved();setDraft(null);notifyAdmin("Configuração da impressora salva.","success");}
  catch(e){notifyAdmin(systemErrorMessage(e),"error");}finally{setSaving(false);}
 };
 const test=async()=>{
  if(saving||draft||!serverOnline(server))return;setSaving(true);
  try{const d=initialDesign(stored?.paper??DEFAULT_PAPER);d.elements[0].value="TESTE DE IMPRESSÃO\n"+d.paper.width+" × "+d.paper.height+" mm";
   await dispatchSharedLabel({org,destination:JSON.stringify([server.id,printer]),servers:[server],design:d,quantity:1,start:1,name:"Teste de calibração",values:{},labelOnly:false});notifyAdmin("Teste enviado à impressora selecionada.","success");}
  catch(e){notifyAdmin(systemErrorMessage(e),"error");}finally{setSaving(false);}
 };
 const number=(label:string,value:number,min:number,max:number,onChange:(n:number)=>void,step=.5)=><FInput label={label} type="number" min={min} max={max} step={step} value={Number.isFinite(value)?value:""} disabled={!canEdit||saving} onChange={e=>onChange(e.target.value===""?NaN:Number(e.target.value))}/>;
 const isDefault=server.default_label_printer===printer;
 const canSetDefault=!!stored?.paper&&!isDocumentPrinter(server,printer)&&!isVirtualPrinter(printer);
 const changeDefault=async()=>{
  if(!canEdit||saving||draft||(!isDefault&&!canSetDefault))return;
  setSaving(true);
  try{
   let request=db.from("union_print_servers").update({default_label_printer:isDefault?null:printer}).eq("organization_id",org).eq("id",server.id).eq("archived",false);
   if(!isDefault)request=request.contains("printers",[printer]);else request=request.eq("default_label_printer",printer);
   const {error}=await request.select("id").single();
   if(error)throw error;
   await onSaved();notifyAdmin(isDefault?"Padrão removido desta estação.":"Impressora padrão definida para esta estação.","success");
  }catch(e){notifyAdmin(systemErrorMessage(e),"error");}finally{setSaving(false);}
 };
 return <AdminDialog open onClose={()=>{if(!saving)onClose();}} closable={!saving} minimizable={false} showOverlay={false} modal={false} nestedScrollAssist title="Configurar impressora" description={server.name+" · "+printer} className="!max-w-[720px]" bodyClassName="space-y-4" footer={<div className="flex w-full flex-wrap items-center justify-end gap-2">{canEdit&&<AdminButton size="sm" variant="secondary" disabled={saving||(!stored&&configured===undefined&&!draft)} onClick={()=>void save(true)}>Restaurar modelo</AdminButton>}<AdminButton size="sm" variant="secondary" disabled={saving||!!draft||!serverOnline(server)||isVirtualPrinter(printer)} onClick={()=>void test()}><Printer size={14}/> Teste de impressão</AdminButton>{canEdit&&<AdminButton size="sm" loading={saving} disabled={saving||!valid||!draft} onClick={()=>void save()}>Salvar</AdminButton>}</div>}>
  <section className="space-y-2 border-b border-border pb-4">
   <div className="flex flex-wrap items-center justify-between gap-2">
    <div><p className="text-sm font-semibold">Destino desta estação</p><p className="text-xs text-muted-foreground">{isDefault&&!canSetDefault?"Padrão incompatível com o papel atual. Remova ou ajuste o papel.":isDefault?"Padrão para etiquetas da OS, estoque e impressão rápida.":isVirtualPrinter(printer)?"Impressora virtual — não disponível para impressão direta.":isDocumentPrinter(server,printer)?"Documentos A4":!stored?.paper?"Configure e salve o papel para definir o padrão de etiquetas.":"Não definida como padrão de etiquetas."}</p></div>
    {canEdit&&(isDefault||canSetDefault)&&<AdminButton size="sm" variant="secondary" disabled={saving||!!draft} onClick={()=>void changeDefault()}><Star size={15} className={isDefault?"fill-current":""}/>{isDefault?"Remover padrão":"Definir como padrão"}</AdminButton>}
   </div>
  </section>
  <section className="space-y-3">
   <h3 className="text-sm font-semibold">Papel</h3>
   <div><label className="mb-1 block text-xs font-semibold">Papel ativo</label><AdminSelect disabled={!canEdit||saving} value={selected} onValueChange={id=>change({paper:id==="model"?null:id==="custom"?cleanPaper(paper??DEFAULT_PAPER):cleanPaper(options.find(p=>p.id===id)?.paper??DEFAULT_PAPER)})} options={[{value:"model",label:"Usar papel do modelo"},{value:"custom",label:"Personalizado"},...options.map(p=>({value:p.id,label:p.name}))]}/></div>
   {paper&&<><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{number("Largura da etiqueta (mm)",paper.width,10,200,n=>changePaper({width:n}))}{number("Altura da etiqueta (mm)",paper.height,10,297,n=>changePaper({height:n}))}{number("Colunas",paper.columns,1,6,n=>changePaper({columns:n}),1)}{number("Intervalo (mm)",paper.gap,0,15,n=>changePaper({gap:n}))}{number("Margem lateral (mm)",paper.margin,0,20,n=>changePaper({margin:n}))}{number("Largura útil máxima (mm)",paper.maxWidth,20,210,n=>changePaper({maxWidth:n}))}</div><p className="text-xs text-muted-foreground">Bobina: {Number.isFinite(paperWidth(paper))?paperWidth(paper).toFixed(1):"—"} mm de largura por fileira.</p></>}
  </section><section className="space-y-3 border-t border-border pt-4"><h3 className="text-sm font-semibold">Calibração</h3>
   <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{number("Vertical (mm)",vertical,-5,5,n=>setDraft({...current,vertical:n}))}{number("Horizontal (mm)",media.horizontalOffset,-5,5,n=>change({horizontalOffset:n}))}<div><label className="mb-1 block text-xs font-semibold">Resolução</label><AdminSelect disabled={!canEdit||saving} value={String(media.dpi)} onValueChange={v=>change({dpi:Number(v)===300?300:203})} options={[{value:"203",label:"203 dpi"},{value:"300",label:"300 dpi"}]}/></div></div>
   <p className="text-xs text-muted-foreground">Vertical positivo desce; horizontal positivo move à direita. A área segura impede que o conteúdo ultrapasse o papel.</p>
   {!valid&&<p className="text-xs text-destructive">Confira medidas, colunas e limites de calibração.</p>}
  </section>
 </AdminDialog>;
}
export function PrintServersPanel({org,uid,canCreate,canEdit}:{org:string;uid:string;canCreate:boolean;canEdit:boolean}){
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
 const [legacy,setLegacy]=useState(false);
 const [pair,setPair]=useState<{server_id:string;code:string;expires_at:string}|null>(null);
 const archived=useQuery({queryKey:["print-center",org,uid,"archived-servers"],enabled:canEdit,queryFn:async()=>{const {data,error}=await db.from("union_print_servers").select("id,name").eq("organization_id",org).eq("archived",true).order("name").limit(100);if(error)throw error;return (data||[]) as {id:string;name:string}[];}});
 const [showArchived,setShowArchived]=useState(false);
 const refresh=()=>Promise.all([qc.invalidateQueries({queryKey:["print-center",org,uid,"servers"],exact:true}),qc.invalidateQueries({queryKey:["print-center",org,uid,"archived-servers"],exact:true})]);
 const restoreServer=async(s:{id:string;name:string})=>{
  if(!canEdit||busy||!window.confirm("Restaurar "+s.name+" à Central de impressão?"))return;
  setBusy(true);
  try{const {error}=await db.from("union_print_servers").update({archived:false,enabled:true}).eq("organization_id",org).eq("id",s.id).eq("archived",true).select("id").single();if(error)throw error;await refresh();notifyAdmin("Estação restaurada.","success");}catch(e){notifyAdmin(systemErrorMessage(e),"error");}finally{setBusy(false);}
 };
 const issue=async(serverId:string|null)=>{
  const {data,error}=await db.rpc("issue_union_print_pairing",{p_organization_id:org,p_server_id:serverId,p_name:serverId?null:"Nova estação · "+crypto.randomUUID().slice(0,8)});
  if(error)throw error;setPair(data);await refresh();
 };
 const create=async()=>{
  if(!canCreate||busy)return;setBusy(true);setPair(null);
  try{await issue(null);}catch(e){notifyAdmin(systemErrorMessage(e),"error");}finally{setBusy(false);}
 };
 const change=async(s:PrintServer,rotate=false)=>{
  if(!canEdit||busy)return;
  if(!window.confirm(rotate?"Gerar código de pareamento? O agente atual será desconectado.":s.enabled?"Desativar servidor? Novos trabalhos serão bloqueados, mas o pareamento será preservado.":"Ativar este servidor?"))return;
  setBusy(true);setPair(null);
  try{if(rotate)await issue(s.id);else{const {error}=await db.from("union_print_servers").update({enabled:!s.enabled}).eq("organization_id",org).eq("id",s.id).select("id").single();if(error)throw error;await refresh();}}catch(e){notifyAdmin(systemErrorMessage(e),"error");}finally{setBusy(false);}
 };
 const removeServer=async(s:PrintServer)=>{
  if(!canEdit||busy||!window.confirm("Excluir "+s.name+"? A estação será retirada apenas da Central de impressão. O vínculo do computador e o histórico serão preservados. Você poderá restaurá-la."))return;
  setBusy(true);setPair(null);
  try{const {error}=await db.from("union_print_servers").update({enabled:false,archived:true}).eq("organization_id",org).eq("id",s.id).select("id").single();if(error)throw error;await refresh();notifyAdmin("Servidor excluído.","success");}catch(e){notifyAdmin(systemErrorMessage(e),"error");}finally{setBusy(false);}
 };
 return <div className="space-y-4">
  <section className="space-y-2 border-b border-border pb-3">
   <div className="flex flex-wrap items-center justify-between gap-2">
    <div className="flex min-w-0 items-center gap-2"><Monitor size={17} className="shrink-0 text-muted-foreground"/><div><p className="text-sm font-semibold">{localServer?.name||"Estação deste navegador"}</p>{localServer&&<p className="text-xs text-muted-foreground">{serverOnline(localServer)?"Identificada automaticamente":"Identificada · sem conexão de impressão"}</p>}</div></div>
    {!isMobilePrintClient()&&!localServer&&<AdminButton variant="secondary" size="sm" loading={probing} disabled={probing} onClick={()=>void identify()}><Monitor size={15}/> Identificar</AdminButton>}
   </div>
   {!localServer&&<div className="max-w-md space-y-1"><AdminSelect ariaLabel="Estação deste navegador" value={boundStation||"none"} disabled={query.isPending} onValueChange={changeBinding} options={[{value:"none",label:"Selecione este computador"},...(query.data||[]).map(s=>({value:s.id,label:s.name+(s.enabled?"":" · pausada")})),...(boundStation&&!query.data?.some(s=>s.id===boundStation)?[{value:boundStation,label:"Estação vinculada indisponível"}]:[])]}/>{!boundStation&&<p className="text-xs text-muted-foreground">Selecione o computador correto se a identificação automática não estiver disponível.</p>}</div>}
   {probe&&!localServer&&!boundStation&&probe.reason!=="mobile"&&<p role="status" className="text-xs text-muted-foreground">{localPrintProbeMessage(probe.reason)}</p>}
  </section>
  <AdminCard square>
   <AdminCardHeader><h2 className="text-sm font-semibold">Estações de impressão</h2><AdminButton variant="tertiary" size="sm" onClick={()=>setLegacy(v=>!v)}><Server size={15}/> {legacy?"Ocultar legado":"Agente legado"}</AdminButton></AdminCardHeader>
  {legacy&&<div className="space-y-2 border-b border-border px-4 py-3"><p className="text-xs text-muted-foreground">Somente para computadores que ainda usam o antigo Union Print Agent. O Union World Agent não aceita estes códigos.</p><div className="flex flex-wrap items-center gap-2"><a href="https://github.com/rafaelartvideo/artvideosite/releases/download/union-print-agent/UnionWorld-PrintAgent-Setup.exe" className="inline-flex items-center gap-2 text-sm text-primary hover:underline" target="_blank" rel="noopener noreferrer"><Download size={15}/> Instalador legado</a>{canCreate&&<AdminButton disabled={busy} size="sm" variant="secondary" onClick={()=>void create()}><Link2 size={15}/> Vincular agente legado</AdminButton>}</div></div>}
  {pair&&<div className="space-y-2 border-b border-border px-4 py-3"><p className="text-xs font-bold"><ShieldCheck size={14} className="mr-1 inline"/> Código de pareamento · uso único</p><p className="text-xs text-muted-foreground">Cole este código no Union Print Agent do computador que deseja vincular. Expira às {new Date(pair.expires_at).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"})}. Não é necessário cadastrar e-mail ou acessar o Supabase.</p><div className="flex flex-wrap items-center gap-2"><span className="text-xs text-muted-foreground">Código protegido · copie para o agente legado.</span><AdminButton variant="secondary" size="sm" onClick={()=>void navigator.clipboard.writeText(pair.code).then(()=>notifyAdmin("Código copiado.","success")).catch(()=>notifyAdmin("Não foi possível copiar.","error"))}><Copy size={15}/> Copiar código</AdminButton></div></div>}
  {query.isPending?<div className="py-10 text-center text-sm text-muted-foreground">Consultando estações...</div>:query.isError?<div className="space-y-2 py-8 text-center"><p className="text-sm text-destructive">Não foi possível consultar estações.</p><AdminButton variant="secondary" size="sm" onClick={()=>void query.refetch()}>Tentar novamente</AdminButton></div>:!query.data?.length&&!(showArchived&&archived.data?.length)?<p className="py-8 text-center text-sm text-muted-foreground">Nenhuma estação cadastrada.</p>:
   <table className="w-full table-fixed text-sm mobile-table-preserve">
    <thead><tr><th className="text-left">Estação / impressora</th><th className="hidden w-[20%] text-left sm:table-cell">Tipo</th><th className="hidden w-[17%] text-left sm:table-cell">Papel</th><th className="hidden w-[8.5rem] text-left sm:table-cell">Situação</th><th className="w-[7rem] text-right sm:w-[9.5rem]">Ações</th></tr></thead>
    <tbody>{query.data?.map(s=>{
     const status=!s.enabled?"Pausada":serverOnline(s)?"Conectada":"Offline";
     return <Fragment key={s.id}>
      <tr className="bg-muted/40">
       <td><div className="flex min-w-0 items-center gap-2"><Monitor size={16} className="shrink-0 text-muted-foreground"/><div className="min-w-0"><h3 className="truncate text-sm font-semibold" title={s.name}>{s.name}</h3>{(!s.workstation_id||(localServer?.id||boundStation)===s.id)&&<p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">{!s.workstation_id&&<span>Legado</span>}{(localServer?.id||boundStation)===s.id&&<span className="font-medium text-primary">Neste navegador</span>}</p>}<p className="text-xs text-muted-foreground sm:hidden">{status}</p></div></div></td>
       <td className="hidden sm:table-cell"/><td className="hidden sm:table-cell"/>
       <td className="hidden sm:table-cell"><StatusBadge status={status} color={!s.enabled?"#d97706":status==="Conectada"?"#059669":"#64748b"}/></td>
       <td><div className="flex flex-wrap justify-end gap-1">{canEdit&&<>{!s.workstation_id&&legacy&&<AdminIconButton ariaLabel="Parear servidor" title="Parear servidor" variant="secondary" disabled={busy||!s.enabled} onClick={()=>void change(s,true)}><Link2 size={15}/></AdminIconButton>}<AdminIconButton ariaLabel={s.enabled?"Pausar estação":"Ativar estação"} title={s.enabled?"Pausar":"Ativar"} variant={s.enabled?"warning":"success"} disabled={busy} onClick={()=>void change(s)}>{s.enabled?<Pause size={15}/>:<Play size={15}/>}</AdminIconButton><AdminIconButton ariaLabel="Excluir servidor" title="Excluir servidor" variant="quaternary" disabled={busy} onClick={()=>void removeServer(s)}><Trash2 size={15}/></AdminIconButton></>}</div></td>
      </tr>
      {s.printers.length===0?<tr><td><span className="block pl-6 text-xs text-muted-foreground">Nenhuma impressora detectada.</span></td><td className="hidden sm:table-cell"/><td className="hidden sm:table-cell"/><td className="hidden sm:table-cell"/><td/></tr>:s.printers.map(printer=>{
       const media=printerMedia(s,printer),virtual=isVirtualPrinter(printer),document=isDocumentPrinter(s,printer),isDefault=s.default_label_printer===printer;
       const type=virtual?"Virtual":document?"Documentos A4":media?.paper?"Etiquetas":"Não configurada";
       const open=()=>setConfiguring({server:s.id,printer});
       return <tr key={printer} onClick={open}>
        <td><button type="button" className="flex w-full min-w-0 items-center gap-2 pl-6 text-left text-sm font-medium" onClick={e=>{e.stopPropagation();open();}}><Printer size={15} className="shrink-0 text-muted-foreground"/><span className="min-w-0"><span className="block truncate" title={printer}>{printer}</span><span className="block truncate text-xs font-normal text-muted-foreground sm:hidden">{type}</span></span>{isDefault&&<Star size={14} className="shrink-0 fill-primary text-primary" aria-label="Padrão de etiquetas"/>}</button></td>
        <td className="hidden text-muted-foreground sm:table-cell">{type}</td>
        <td className="hidden text-muted-foreground sm:table-cell">{media?.paper?document?"A4 · 210 × 297":media.paper.width+" × "+media.paper.height+" mm":"—"}</td>
        <td className="hidden sm:table-cell"/>
        <td><div className="flex justify-end"><AdminIconButton ariaLabel={"Configurar "+printer} title="Configurar impressora" variant="secondary" onClick={e=>{e.stopPropagation();open();}}><Settings2 size={15}/></AdminIconButton></div></td>
       </tr>;
      })}
     </Fragment>;
    })}
    {showArchived&&archived.data?.map(s=><tr key={s.id}>
     <td><div className="flex min-w-0 items-center gap-2 text-muted-foreground"><Monitor size={16} className="shrink-0"/><span className="min-w-0"><span className="block truncate" title={s.name}>{s.name}</span><span className="block text-xs sm:hidden">Excluída</span></span></div></td>
     <td className="hidden sm:table-cell"/><td className="hidden sm:table-cell"/>
     <td className="hidden sm:table-cell"><StatusBadge status="Excluída" color="#64748b"/></td>
     <td><div className="flex justify-end"><AdminButton variant="secondary" size="sm" disabled={busy} onClick={()=>void restoreServer(s)}>Restaurar</AdminButton></div></td>
    </tr>)}
    </tbody>
   </table>}
   {canEdit&&!!archived.data?.length&&<div className="border-t border-border px-4 py-2"><AdminButton variant="tertiary" size="sm" aria-expanded={showArchived} onClick={()=>setShowArchived(v=>!v)}>{showArchived?"Ocultar excluídas":"Estações excluídas"} ({archived.data.length})</AdminButton></div>}
  </AdminCard>
  {configuring&&selectedServer&&<PrinterCalibration key={org+":"+configuring.server+":"+configuring.printer} org={org} server={selectedServer} printer={configuring.printer} profiles={profiles.data||[]} canEdit={canEdit} onSaved={refresh} onClose={()=>setConfiguring(null)}/>}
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

