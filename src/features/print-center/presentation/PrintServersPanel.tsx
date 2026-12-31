import {useEffect,useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {Copy,Download,Printer,RefreshCw,Server,ShieldCheck,Trash2,Link2,Power,Monitor} from "lucide-react";
import {supabase} from "@/lib/supabase";
import {AdminButton,AdminIconButton} from "@/shared/ui/admin/AdminLayout";
import {AdminSelect,FInput} from "@/shared/ui/admin/AdminFormControls";
import {notifyAdmin} from "@/shared/ui/admin/AdminFeedback";
import {systemErrorMessage} from "@/shared/domain/error-message";

const db=supabase as any;
import {fetchSharedPrinters,dispatchSharedLabel} from "../application/shared-label-dispatch";
import {printerMedia,readBrowserLabelPaper,saveBrowserLabelPaper,type PrinterMedia} from "../domain/adaptive-label";
import {DEFAULT_PAPER,PAPER_A4,initialDesign,validPaper,paperWidth,type LabelPaper} from "../domain/label-design";
import {serverOnline,probeLocalPrintStation,localPrintProbeMessage,isMobilePrintClient,labelPrinterOptions,readPreferredPrinter,savePreferredPrinter,isDocumentPrinter,type LocalStationProbe,type SharedPrinterServer} from "../domain/printer-preference";
export {serverOnline};
export type PrintServer=SharedPrinterServer;
export function usePrintServers(org:string,uid:string,enabled:boolean){
 return useQuery({queryKey:["print-center",org,uid,"servers"],enabled,staleTime:60_000,refetchOnWindowFocus:false,queryFn:()=>fetchSharedPrinters(org)});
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
function PrinterCalibration({org,server,printer,profiles,canEdit,onSaved}:{org:string;server:PrintServer;printer:string;profiles:NamedPaper[];canEdit:boolean;onSaved:()=>Promise<unknown>}){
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
 return <details className="border-t border-border py-2">
  <summary className="cursor-pointer text-sm font-semibold"><Printer size={14} className="mr-1 inline"/>{printer}<span className="ml-2 text-xs font-normal text-muted-foreground">{isDocumentPrinter(server,printer)?"Documentos A4":"Etiquetas / papel do modelo"}</span><span className="ml-2 text-xs font-normal text-muted-foreground">{stored?.paper?stored.paper.width+" × "+stored.paper.height+" mm · ":""}{configured===undefined?"Usa ajuste do modelo":"Vertical: "+configured+" mm"}</span></summary>
  <div className="mt-3 space-y-3">
   <p className="text-xs text-muted-foreground">Escolha o papel realmente instalado e confira as mesmas medidas no driver Windows. Os ajustes se aplicam somente a esta impressora.</p>
   <div><label className="mb-1 block text-xs font-semibold">Papel ativo</label><AdminSelect disabled={!canEdit||saving} value={selected} onValueChange={id=>change({paper:id==="model"?null:id==="custom"?cleanPaper(paper??DEFAULT_PAPER):cleanPaper(options.find(p=>p.id===id)?.paper??DEFAULT_PAPER)})} options={[{value:"model",label:"Usar papel do modelo"},{value:"custom",label:"Personalizado"},...options.map(p=>({value:p.id,label:p.name}))]}/></div>
   {paper&&<><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{number("Largura da etiqueta (mm)",paper.width,10,200,n=>changePaper({width:n}))}{number("Altura da etiqueta (mm)",paper.height,10,297,n=>changePaper({height:n}))}{number("Colunas",paper.columns,1,6,n=>changePaper({columns:n}),1)}{number("Intervalo (mm)",paper.gap,0,15,n=>changePaper({gap:n}))}{number("Margem lateral (mm)",paper.margin,0,20,n=>changePaper({margin:n}))}{number("Largura útil máxima (mm)",paper.maxWidth,20,210,n=>changePaper({maxWidth:n}))}</div><p className="text-xs text-muted-foreground">Bobina: {Number.isFinite(paperWidth(paper))?paperWidth(paper).toFixed(1):"—"} mm de largura por fileira.</p></>}
   <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{number("Vertical (mm)",vertical,-5,5,n=>setDraft({...current,vertical:n}))}{number("Horizontal (mm)",media.horizontalOffset,-5,5,n=>change({horizontalOffset:n}))}<div><label className="mb-1 block text-xs font-semibold">Resolução</label><AdminSelect disabled={!canEdit||saving} value={String(media.dpi)} onValueChange={v=>change({dpi:Number(v)===300?300:203})} options={[{value:"203",label:"203 dpi"},{value:"300",label:"300 dpi"}]}/></div></div>
   <p className="text-xs text-muted-foreground">Vertical positivo desce; horizontal positivo move à direita. A área segura impede que o conteúdo ultrapasse o papel.</p>
   {!valid&&<p className="text-xs text-destructive">Confira medidas, colunas e limites de calibração.</p>}
   <div className="flex flex-wrap justify-end gap-2">{canEdit&&<><AdminButton size="sm" variant="secondary" disabled={saving||(!stored&&configured===undefined&&!draft)} onClick={()=>void save(true)}>Restaurar modelo</AdminButton><AdminButton size="sm" disabled={saving||!valid||!draft} onClick={()=>void save()}>Salvar</AdminButton></>}<AdminButton size="sm" variant="secondary" disabled={saving||!!draft||!serverOnline(server)} onClick={()=>void test()}><Printer size={14}/> Teste de impressão</AdminButton></div>
  </div>
 </details>;
}
export function PrintServersPanel({org,uid,canCreate,canEdit}:{org:string;uid:string;canCreate:boolean;canEdit:boolean}){
 const query=usePrintServers(org,uid,true),qc=useQueryClient();
 const [probe,setProbe]=useState<LocalStationProbe|null>(null),[probing,setProbing]=useState(false);
 const identify=async()=>{if(probing)return;setProbing(true);try{const result=await probeLocalPrintStation();setProbe(result);qc.setQueryData(["print-local-station",org,uid],result.station);await query.refetch();}finally{setProbing(false);}};
 useEffect(()=>{
  let cancelled=false;
  if(!isMobilePrintClient())void probeLocalPrintStation(false).then(result=>{
   if(!cancelled){setProbe(result);qc.setQueryData(["print-local-station",org,uid],result.station);}
  });
  return ()=>{cancelled=true;};
 },[org,uid,qc]);
 const [labelDestination,setLabelDestination]=useState(()=>readPreferredPrinter(org,uid));
 useEffect(()=>setLabelDestination(readPreferredPrinter(org,uid)),[org,uid]);
 const localServer=query.data?.find(s=>s.id===probe?.station?.serverId);
 const profiles=useQuery({queryKey:["print-center",org,uid,"printer-media-profiles"],queryFn:async()=>{const {data,error}=await db.from("union_printer_profiles").select("id,name,paper").eq("organization_id",org).eq("archived",false).order("name").limit(100);if(error)throw error;return (data||[]) as NamedPaper[];}});
 const [busy,setBusy]=useState(false);
 const [legacy,setLegacy]=useState(false);
 const [pair,setPair]=useState<{server_id:string;code:string;expires_at:string}|null>(null);
 const refresh=()=>qc.invalidateQueries({queryKey:["print-center",org,uid,"servers"],exact:true});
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
  if(!canEdit||busy||!window.confirm("Excluir "+s.name+"? O servidor será desativado e removido da lista. O histórico será preservado."))return;
  setBusy(true);setPair(null);
  try{const {error}=await db.from("union_print_servers").update({enabled:false,archived:true}).eq("organization_id",org).eq("id",s.id).select("id").single();if(error)throw error;await refresh();notifyAdmin("Servidor excluído.","success");}catch(e){notifyAdmin(systemErrorMessage(e),"error");}finally{setBusy(false);}
 };
 return <div className="space-y-4">
  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3"><div className="min-w-0"><p className="text-sm font-medium">Union World Agent</p><p className="text-xs text-muted-foreground">O vínculo em Estações de trabalho registra as impressoras automaticamente.</p></div><AdminIconButton ariaLabel="Atualizar servidores" onClick={()=>void query.refetch()}><RefreshCw size={16}/></AdminIconButton></div>
  {!isMobilePrintClient()&&<div className="space-y-2 border-b border-border pb-3"><div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-sm font-bold">Agente deste computador</p><p className="text-xs text-muted-foreground">Identifique a estação e selecione a impressora de etiquetas. O padrão do Windows não será usado.</p></div><AdminButton variant="secondary" size="sm" loading={probing} disabled={probing} onClick={()=>void identify()}><Monitor size={15}/> Identificar agente</AdminButton></div>{probe&&<p role="status" className="text-xs text-muted-foreground">{probe.station?(localServer?(serverOnline(localServer)?"Identificado: "+localServer.name:"Agente identificado, mas servidor desativado ou offline."):"Agente identificado, mas não pertence à empresa atual."):localPrintProbeMessage(probe.reason)}</p>}</div>}
  <section className="space-y-2 border-b border-border pb-4">
   <label className="block text-xs font-semibold">Impressora padrão de etiquetas</label>
   <AdminSelect ariaLabel="Impressora padrão de etiquetas" value={labelDestination} disabled={query.isPending||probing} onValueChange={value=>{try{savePreferredPrinter(org,uid,value);setLabelDestination(value);notifyAdmin("Destino de etiquetas atualizado neste navegador.","success");}catch{notifyAdmin("Não foi possível salvar a preferência.","error");}}} options={[{value:"none",label:"Selecionar ao imprimir"},...labelPrinterOptions((query.data||[]).filter(s=>!probe?.station||s.id===probe.station.serverId)).filter(p=>p.online).map(p=>({value:p.value,label:p.label})),...(labelDestination!=="none"&&!labelPrinterOptions((query.data||[]).filter(s=>!probe?.station||s.id===probe.station.serverId)).some(p=>p.online&&p.value===labelDestination)?[{value:labelDestination,label:"Impressora salva indisponível"}]:[])]}/>
   <p className="text-xs text-muted-foreground">Válida para OS, estoque e impressão rápida, neste navegador e empresa. Configure o papel A4 nas impressoras de documentos.</p>
  </section>
  <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-semibold">Servidores</h2><AdminButton variant="secondary" size="sm" onClick={()=>setLegacy(v=>!v)}><Server size={15}/> {legacy?"Ocultar opções antigas":"Agente legado"}</AdminButton></div>
  {legacy&&<div className="space-y-2 border-b border-border pb-3"><p className="text-xs text-muted-foreground">Somente para computadores que ainda usam o antigo Union Print Agent. O Union World Agent não aceita estes códigos.</p><div className="flex flex-wrap items-center gap-2"><a href="https://github.com/rafaelartvideo/artvideosite/releases/download/union-print-agent/UnionWorld-PrintAgent-Setup.exe" className="inline-flex items-center gap-2 text-sm text-primary hover:underline" target="_blank" rel="noopener noreferrer"><Download size={15}/> Instalador legado</a>{canCreate&&<AdminButton disabled={busy} size="sm" variant="secondary" onClick={()=>void create()}><Link2 size={15}/> Vincular agente legado</AdminButton>}</div></div>}
  {pair&&<div className="space-y-2 border-b border-border pb-3"><p className="text-xs font-bold"><ShieldCheck size={14} className="mr-1 inline"/> Código de pareamento · uso único</p><p className="text-xs text-muted-foreground">Cole este código no Union Print Agent do computador que deseja vincular. Expira às {new Date(pair.expires_at).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"})}. Não é necessário cadastrar e-mail ou acessar o Supabase.</p><div className="flex flex-wrap items-center gap-2"><span className="text-xs text-muted-foreground">Código protegido · copie para o agente legado.</span><AdminButton variant="secondary" size="sm" onClick={()=>void navigator.clipboard.writeText(pair.code).then(()=>notifyAdmin("Código copiado.","success")).catch(()=>notifyAdmin("Não foi possível copiar.","error"))}><Copy size={15}/> Copiar código</AdminButton></div></div>}
  <div className="divide-y divide-border">{query.isPending?<p className="p-3 text-sm text-muted-foreground">Consultando servidores...</p>:query.isError?<p className="p-3 text-sm text-destructive">Não foi possível consultar servidores.</p>:!query.data?.length?<p className="p-4 text-center text-sm text-muted-foreground">Nenhum servidor cadastrado.</p>:query.data.map(s=><div className="space-y-3 py-3" key={s.id}><div className="min-w-0 flex-1"><p className="text-sm font-semibold">{s.name} <span className="ml-1 text-xs font-normal text-muted-foreground">{s.workstation_id?"· Union World":"· Legado"}</span></p><p className="text-xs text-muted-foreground">{!s.enabled?"Desativado":serverOnline(s)?"Conectado recentemente":s.printers.length?"Aguardando conexão":"Aguardando agente"} · {s.printers.length} impressora(s)</p><div className="mt-2 space-y-2">{s.printers.map(p=><PrinterCalibration key={org+":"+s.id+":"+p} org={org} server={s} printer={p} profiles={profiles.data||[]} canEdit={canEdit} onSaved={refresh}/>)}</div></div>{canEdit&&<div className="flex flex-wrap justify-end gap-2">{!s.workstation_id&&legacy&&<AdminButton size="sm" variant="secondary" disabled={busy||!s.enabled} onClick={()=>void change(s,true)}><Link2 size={15}/> Parear servidor</AdminButton>}<AdminButton size="sm" variant="secondary" disabled={busy} onClick={()=>void change(s)}><Power size={15}/>{s.enabled?"Desativar":"Ativar"}</AdminButton>{!s.workstation_id&&<AdminIconButton ariaLabel="Excluir servidor" variant="quaternary" disabled={busy} onClick={()=>void removeServer(s)}><Trash2 size={15}/></AdminIconButton>}</div>}</div>)}</div>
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

