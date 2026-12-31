import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlignCenter, AlignLeft, AlignRight, Bold, Italic, Underline, Settings2, Edit2, Barcode, Box, Camera, FileSpreadsheet, History, Image, LayoutTemplate, Minus, Plus, Printer, QrCode, Save, Tag, Trash2, Type, RotateCcw, Search, Server, Monitor, Wrench } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { AdminButton, AdminCard, AdminDialog, AdminIconButton, OperationPageHeader } from "@/shared/ui/admin/AdminLayout";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/primitives/dropdown-menu";
import { AdminSectionDialog } from "@/shared/ui/admin/AdminSectionDialog";
import { useLabelDestinationDialog } from "./useLabelDestinationDialog";
import { AdminSubsectionTabs } from "@/shared/ui/admin/AdminSubsectionTabs";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { AdminSelect, AdminFieldLabel, FInput, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { useProgressivePageQuery } from "@/shared/application/useProgressivePageQuery";
import { PrinterSetupPanel } from "@/features/documents/presentation/PrinterSetupPanel";
import { readOrderLabelLayout } from "@/features/orders/domain/order-label-print";
import { listServiceOrdersPage } from "@/features/orders/infrastructure/orders-list.repository";
import { listExactCustomersPage } from "@/features/customers/infrastructure/customers-filtered-page.repository";
import { searchInventoryProductRelations } from "@/features/products/infrastructure/products.repository";
import { LabelCanvas, rasterizeLabelPages } from "./LabelCanvas";
import { inventoryLabelDesign, type InventoryLabelSeed } from "../domain/inventory-label";
import { PrintServersPanel, BrowserPaperSettings, usePrintServers, serverOnline } from "./PrintServersPanel";
import { chooseDocumentDestination } from "../domain/document-print-routing";
import { fetchSharedPrinters,dispatchSharedLabel } from "../application/shared-label-dispatch";
import { preparePrinterLabel,adaptDesignToPaper,safePrintDesign,readBrowserLabelPaper,printerPaper } from "../domain/adaptive-label";
import { resolveStationDestination, stationScopedServers, resolveQuickPrintDestination, availableLabelPrinter, savePreferredPrinter, detectLocalPrintStation, probeLocalPrintStation, isMobilePrintClient, readPreferredPrinter, readBoundPrintStation, isUnavailableQueueRejection } from "../domain/printer-preference";
import { OrderLabelPrintSettings } from "./OrderLabelPrintSettings";
import { createElement, initialDesign, fitElement, validDesign, validTemplate, validPaper, isA4Paper, paperWidth, parseBatch, DEFAULT_PAPER, PAPER_A4, MAX_ELEMENTS, MAX_QUANTITY, type LabelDesign, type LabelPaper, type LabelElement, type ElementKind } from "../domain/label-design";

type Tab="editor"|"templates"|"history";
type SettingsSection="servers"|"browser"|"order"|"profiles"|"setup";
type Model={id:string;name:string;design:LabelDesign;archived:boolean};
type Profile={id:string;name:string;paper:LabelPaper;archived:boolean};
type Job={id:string;dispatch_id?:string|null;document_kind?:"a4"|"receipt"|null;name:string;printer_name:string;quantity:number;start_position:number;created_at:string;user_id:string;design:LabelDesign&{documentKind?:"a4"|"receipt"};variables:Record<string,string>;batch:Record<string,string>[]};
const db=supabase as any;
const PAGE=25;
const kinds=[{kind:"text",label:"Texto",Icon:Type},{kind:"qr",label:"QR Code",Icon:QrCode},{kind:"barcode",label:"Código de barras",Icon:Barcode},{kind:"image",label:"Imagem",Icon:Image},{kind:"line",label:"Linha",Icon:Minus},{kind:"box",label:"Forma",Icon:Box}] as const;
const num=(e:ChangeEvent<HTMLInputElement>)=>Number(e.target.value);
const fromCalibration=(org?:string):LabelPaper=>{const p=readOrderLabelLayout(org);return {...DEFAULT_PAPER,width:p.width,height:p.height,gap:p.gap,margin:p.margin,offset:p.verticalOffset};};
const makeDefault=(org:string)=>initialDesign(fromCalibration(org));
function builtIn(org:string,text:string):LabelDesign {const d=makeDefault(org);d.elements[0].value=text;return d;}
const starterModels=[{name:"Identificação de peça",text:"PLACA PRINCIPAL\nTESTADA - OK"},{name:"Preço",text:"{{produto}}\nR$ {{preco}}"},{name:"Garantia",text:"GARANTIA\n{{data}}\n{{empresa}}"},{name:"Local de estoque",text:"ESTOQUE\n{{local}}"}];

function useRows<T extends {id:string}>(table:string,org:string,user:string,enabled:boolean,history=false) {
 return useProgressivePageQuery<{rows:T[];total:number},T>({
  queryKey:["print-center",org,user,table,{page:1}],
  queryFn:async(page)=>{
   let q=db.from(table).select(history?"id,name,printer_name,quantity,start_position,created_at,user_id,dispatch_id,document_kind":"*",{count:"exact"}).eq("organization_id",org);
   if(!history)q=q.eq("archived",false);
   let {data,error,count}=await q.order(history?"created_at":"name",{ascending:!history}).order("id").range((page-1)*PAGE,page*PAGE-1);
   if(history&&(error?.code==="42703"||error?.code==="PGRST204"))({data,error,count}=await db.from(table).select("id,name,printer_name,quantity,start_position,created_at,user_id,dispatch_id",{count:"exact"}).eq("organization_id",org).order("created_at",{ascending:false}).order("id").range((page-1)*PAGE,page*PAGE-1));
   if(error)throw error;return {rows:(data||[]) as T[],total:count||0};
  },pageSize:PAGE,enabled,staleTime:30000,
 },{rows:d=>d.rows,total:d=>d.total,rowKey:e=>e.id,merge:(first,rows)=>({...first,rows})});
}

export function PrintCenterPage({quick=false,onBack,onClose,initialLabel}:{quick?:boolean;onBack?:()=>void;onClose?:()=>void;initialLabel?:InventoryLabelSeed}){
 const {activeOrganizationId,activeOrganization,user,hasPermission,hasModule}=useAuth();
 const org=activeOrganizationId||"",uid=user?.id||"";
 const allowed=!!org&&!!uid&&hasModule("documents")&&hasPermission(quick?(initialLabel?"documents.print":"documents.quick_print.use"):"documents.print_center.manage");
 const canCreate=allowed&&!quick,canEdit=allowed&&!quick;
 const qc=useQueryClient();
 const [tab,setTab]=useState<Tab>("editor");
 const [settings,setSettings]=useState<SettingsSection|null>(null);
 const [stationSlot,setStationSlot]=useState<HTMLDivElement|null>(null);
 const [modelEditor,setModelEditor]=useState(false);
 const [design,setDesign]=useState(()=>{const paper=readBrowserLabelPaper(org)??fromCalibration(org);return initialLabel?inventoryLabelDesign(paper,initialLabel.values):initialDesign(paper);});
 const [selected,setSelected]=useState(()=>design.elements[0].id);
 const [name,setName]=useState(initialLabel?.name||"Etiqueta avulsa");
 const [modelId,setModelId]=useState<string|null>(null);
 const [quantity,setQuantity]=useState(initialLabel?1:3),[start,setStart]=useState(1);
 const [profile,setProfile]=useState(()=>readBrowserLabelPaper(org)?"custom":"elgin"),[profileName,setProfileName]=useState(""),[busy,setBusy]=useState(false);
 const [savedPrinter,setSavedPrinter]=useState(()=>readPreferredPrinter(org,uid));
 useEffect(()=>setSavedPrinter(readPreferredPrinter(org,uid)),[org,uid]);
 const rememberPrinter=(destination:string)=>{try{savePreferredPrinter(org,uid,destination);setSavedPrinter(readPreferredPrinter(org,uid));}catch{/* printing does not depend on local storage */}};
 const servers=usePrintServers(org,uid,allowed);
 const station=useQuery({queryKey:["print-local-station",org,uid],queryFn:()=>detectLocalPrintStation(false),enabled:allowed,staleTime:0,retry:false,refetchOnWindowFocus:false});
 const mobile=isMobilePrintClient();
 const automatic=(quick?resolveQuickPrintDestination:resolveStationDestination)(servers.isError?[]:servers.data||[],savedPrinter,station.data||null,mobile);
 const resolvingPrinter=station.isPending||servers.isPending;
 const destinationDialog=useLabelDestinationDialog();
 const inFlight=useRef(false);
 const browserPaper=readBrowserLabelPaper(org)??fromCalibration(org);
 const inherited=automatic!=="browser"&&automatic!=="choose"?JSON.parse(automatic) as [string,string]:null;
 const inheritedServer=inherited?servers.data?.find(s=>s.id===inherited[0]):undefined;
 const inheritedPaper=inherited?printerPaper(browserPaper,inheritedServer,inherited[1]):browserPaper;
 // The editor uses the inherited geometry. Calibration is applied once to the outgoing raster.
 const editorPaper={...inheritedPaper,offset:0,horizontalOffset:0};
 const paperKey=JSON.stringify(editorPaper);
 useEffect(()=>{
  if(!quick||resolvingPrinter)return;
  setDesign(d=>validPaper(editorPaper)&&JSON.stringify(d.paper)!==paperKey?adaptDesignToPaper(d,editorPaper):d);
  setStart(s=>Math.min(s,editorPaper.columns));
 },[quick,resolvingPrinter,paperKey]);
 const [jobStatuses,setJobStatuses]=useState<Record<string,string>>({});
 const statusJob=async(job:Job)=>{if(!job.dispatch_id)return;try{const {data,error}=await db.rpc("get_union_print_dispatch_status",{p_organization_id:org,p_job_id:job.dispatch_id});if(error)throw error;setJobStatuses(old=>({...old,[job.id]:data||"not_sent"}));}catch(e){notifyAdmin(systemErrorMessage(e),"error");}};
 const statuses:Record<string,string>={pending:"Na fila",processing:"Enviando",submitted:"Enviado ao spooler",error:"Erro",uncertain:"Conferência necessária",expired:"Expirado",not_sent:"Não enviado"};
 const [batch,setBatch]=useState<Record<string,string>[]>([]);
 const [batchName,setBatchName]=useState("");
 const [sourceOpen,setSourceOpen]=useState(false);
 const [modelSearch,setModelSearch]=useState("");
 const csvInput=useRef<HTMLInputElement>(null),imageInput=useRef<HTMLInputElement>(null),cameraInput=useRef<HTMLInputElement>(null);
 const [custom,setCustom]=useState<Record<string,string>>(()=>initialLabel?{...initialLabel.values}:{});
 type SourceRow={id:string;title:string;values:Record<string,string>};
 const canCustomers=hasModule("customers")&&hasPermission("customers.view"),canOrders=hasModule("orders")&&hasPermission("orders.view"),canProducts=(hasModule("inventory")&&hasPermission("inventory.view"))||(hasModule("products")&&hasPermission("products.view"));
 const [sourceKind,setSourceKind]=useState<"customer"|"order"|"product">(canProducts?"product":canCustomers?"customer":"order");
 const [sourceTerm,setSourceTerm]=useState("");
 const [sourceRows,setSourceRows]=useState<SourceRow[]>([]);
 const [sourceBusy,setSourceBusy]=useState(false);
 const [sourceSearched,setSourceSearched]=useState(false),[sourceName,setSourceName]=useState("");
 const lookup=async()=>{
  if(sourceBusy||sourceTerm.trim().length<2||!allowed)return;
  setSourceBusy(true);setSourceRows([]);setSourceSearched(true);
  try {
   const term=sourceTerm.trim();
   if(sourceKind==="customer"&&canCustomers){
    const result=await listExactCustomersPage({organizationId:org,page:1,pageSize:20,nameSearch:term});
    setSourceRows(result.items.map(c=>({id:c.id,title:c.full_name||c.trade_name||c.legal_name||"Cliente",values:{cliente:c.full_name||c.trade_name||c.legal_name||""}})));
   }else if(sourceKind==="order"&&canOrders){
    const result=await listServiceOrdersPage({organizationId:org,page:1,pageSize:20,osNumberSearch:term,matchOrderNumberOrExternal:true});
    setSourceRows(result.items.map(o=>({id:o.id,title:"OS "+o.os_number+" · "+(o.customer?.full_name||o.customer?.trade_name||""),values:{os:String(o.os_number||""),os_externa:String(o.external_os_number||""),cliente:o.customer?.full_name||o.customer?.trade_name||"",equipamento:o.equipment_type?.name||"",marca:o.equipment_brand?.name||"",modelo:o.equipment_model?.name||""}})));
   }else if(sourceKind==="product"&&canProducts){
    const matches=await searchInventoryProductRelations(org,term);
    const ids=matches.filter(m=>m.is_direct).slice(0,20).map(m=>m.product_id);
    if(ids.length){
     const {data,error}=await db.from("products").select("id,name,sku,barcode,price").eq("organization_id",org).in("id",ids);
     if(error)throw error;
     setSourceRows((data||[]).map((p:any)=>({id:p.id,title:p.name+" · "+(p.sku||""),values:{produto:p.name||"",sku:p.sku||"",codigo:p.barcode||"",preco:p.price==null?"":Number(p.price).toLocaleString("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2})}})));
    }
   }
  }catch(e){fail(e);}finally{setSourceBusy(false);}
 };
 const element=design.elements.find(e=>e.id===selected);
 const baseValues=useMemo(()=>({empresa:(activeOrganization as any)?.name||"",data:new Date().toLocaleDateString("pt-BR"),...custom}),[activeOrganization,custom]);
 const previewValues={...baseValues,...(batch[0]||{})};
 const vars=Array.from(new Set(design.elements.flatMap(e=>Array.from(e.value.matchAll(/\{\{([\w.-]+)\}\}/g),m=>m[1])))).filter(k=>!["empresa","data"].includes(k));
 const templates=useRows<Model>("union_label_templates",org,uid,allowed&&tab==="templates");
 const history=useRows<Job>("union_print_jobs",org,uid,allowed&&tab==="history",true);
 const profiles=useRows<Profile>("union_printer_profiles",org,uid,allowed&&settings==="profiles");
 const profileOptions=useQuery({queryKey:["print-center",org,uid,"profile-options"],enabled:allowed&&(tab==="editor"||modelEditor),queryFn:async()=>{
  const {data,error}=await db.from("union_printer_profiles").select("id,name,paper").eq("organization_id",org).eq("archived",false).order("name").limit(100);
  if(error)throw error;return (data||[]) as Profile[];
 },staleTime:30000});
 const printerName=profile==="elgin"?"Elgin L-42":profile==="a4"?"A4":profile==="custom"?"Personalizada":profileOptions.data?.find(x=>x.id===profile)?.name||"Personalizada";
 const refresh=()=>qc.invalidateQueries({queryKey:["print-center",org,uid]});
 const fail=(error:unknown)=>notifyAdmin(systemErrorMessage(error,"Não foi possível concluir a operação."),"error");
 const update=(id:string,patch:Partial<LabelElement>)=>setDesign(d=>({...d,elements:d.elements.map(e=>e.id===id?fitElement({...e,...patch},d.paper):e)}));
 const changePaper=(paper:LabelPaper)=>{setDesign(d=>({...d,paper,elements:validPaper(paper)&&validPaper(d.paper)?adaptDesignToPaper(d,paper).elements:d.elements}));setStart(1);};
 const chooseProfile=(id:string)=>{setProfile(id);if(id==="elgin")changePaper(fromCalibration(org));else if(id==="a4"){changePaper({...PAPER_A4});setQuantity(1);}else if(id!=="custom"){const p=profileOptions.data?.find(x=>x.id===id);if(p&&validPaper(p.paper))changePaper(p.paper);}};
 const load=(d:LabelDesign,label:string,id:string|null=null,edit=false)=>{if(!validTemplate(d)){notifyAdmin("Modelo inválido.","error");return;}const next=quick?adaptDesignToPaper(d,editorPaper):d;setDesign(next);setSelected(next.elements[0]?.id||"");setName(label);setModelId(id);setProfile("custom");setBatch([]);setBatchName("");setCustom(initialLabel?{...initialLabel.values}:{});setSourceName("");setSourceRows([]);setSourceTerm("");setSourceSearched(false);setStart(1);if(edit){setModelEditor(true);}else setTab("editor");};
 const clearDesign=()=>{setDesign({paper:quick?editorPaper:{...design.paper},elements:[]});setSelected("");setName(initialLabel?.name||"Etiqueta avulsa");setModelId(null);setBatch([]);setBatchName("");setCustom(initialLabel?{...initialLabel.values}:{});setSourceRows([]);setSourceTerm("");setSourceName("");setSourceSearched(false);setQuantity(1);setStart(1);};
 const add=(kind:ElementKind)=>{if(design.elements.length>=MAX_ELEMENTS)return;const e=createElement(kind,design.paper);setDesign(d=>({...d,elements:[...d.elements,e]}));setSelected(e.id);};
 const remove=(id:string)=>{setDesign(d=>({...d,elements:d.elements.filter(e=>e.id!==id)}));if(selected===id)setSelected("");};
 const upload=async(file:File|undefined)=>{if(!file||!element)return;if(!["image/png","image/jpeg","image/webp"].includes(file.type)||file.size>240000){notifyAdmin("Escolha PNG, JPG ou WebP de até 240 KB.","error");return;}const reader=new FileReader();const target=element.id;reader.onload=()=>update(target,{value:String(reader.result)});reader.readAsDataURL(file);};
 const saveModel=async(asNew=false)=>{if(!canCreate||busy||!name.trim()||!validTemplate(design))return;setBusy(true);try{
  const payload={name:name.trim().slice(0,100),design,updated_at:new Date().toISOString()};
  const {data,error}=modelId&&!asNew?await db.from("union_label_templates").update(payload).eq("organization_id",org).eq("id",modelId).select("id").single():await db.from("union_label_templates").insert({...payload,organization_id:org}).select("id").single();
  if(error)throw error;setModelId(data.id);await refresh();notifyAdmin("Modelo salvo.","success");return true;
 }catch(e){fail(e);}finally{setBusy(false);}};
 const saveProfile=async()=>{if(!canCreate||!profileName.trim()||!validPaper(design.paper)||busy)return;setBusy(true);try{const {error}=await db.from("union_printer_profiles").insert({organization_id:org,name:profileName.trim().slice(0,100),paper:design.paper});if(error)throw error;setProfileName("");await refresh();notifyAdmin("Perfil salvo.","success");}catch(e){fail(e);}finally{setBusy(false);}};
 const archive=async(table:string,id:string)=>{if(!canEdit||busy||!window.confirm("Excluir este registro? Ele deixará de aparecer na lista; o histórico será preservado."))return;setBusy(true);try{const {error}=await db.from(table).update({archived:true}).eq("organization_id",org).eq("id",id).select("id").single();if(error)throw error;await refresh();if(table==="union_label_templates"&&modelId===id)setModelId(null);notifyAdmin("Registro excluído da lista.","success");}catch(e){fail(e);}finally{setBusy(false);}};
 const outputDesign=validPaper(design.paper)&&!isA4Paper(design.paper)?adaptDesignToPaper(design,inheritedPaper):design;
 const outputPaper=outputDesign.paper;
 const count=batch.length||quantity;
 const valid=validPaper(design.paper)&&Number.isInteger(count)&&count>=1&&count<=MAX_QUANTITY&&Number.isInteger(start)&&start>=1&&start<=outputPaper.columns&&(batch.length?batch:[{}]).every(row=>{const values={...baseValues,...row};return validDesign(design,values)&&vars.every(k=>Object.prototype.hasOwnProperty.call(values,k));});
 const print=async(job?:Job)=>{
  if(!allowed||busy||inFlight.current||resolvingPrinter||(!job&&!valid))return;
  inFlight.current=true;setBusy(true);
  // Begin local detection directly on the click, including browser permission prompts.
  const preferred=readPreferredPrinter(org,uid);
  const localCheck=Promise.all([fetchSharedPrinters(org),probeLocalPrintStation()]);
  try {
   const [fresh,probe]=await localCheck;
   qc.setQueryData(["print-local-station",org,uid],probe.station);
   const local=probe.station;
   let source=job;
   if(job){const {data,error}=await db.from("union_print_jobs").select("*").eq("organization_id",org).eq("id",job.id).single();if(error)throw error;source=data as Job;}
   if(source?.document_kind||source?.design.documentKind)throw Error("Reimprima o documento pelo módulo de origem.");
   if(isA4Paper((source?.design||design).paper)){
    const target=chooseDocumentDestination(fresh,local,readBoundPrintStation(org),"a4");
    const d=source?.design||design,q=source?.quantity||count;
    await dispatchSharedLabel({org,destination:JSON.stringify([target.server.id,target.printer]),servers:fresh,design:d,quantity:q,start:1,name:source?.name||name.trim().slice(0,100)||"Documento A4",values:source?.variables||baseValues,batch:source?.batch||batch,labelOnly:false});
    notifyAdmin("Documento A4 enviado à fila de impressão.","success");void refresh();return;
   }
   let actualPrinter=quick?resolveQuickPrintDestination(fresh,preferred,local,mobile):resolveStationDestination(fresh,preferred,local,mobile);
   let rememberDestination=false;
   if(actualPrinter==="choose"){
    const message="Escolha a impressora de etiquetas da estação.";
    const selectedDestination=await destinationDialog.choose(stationScopedServers(fresh,preferred,local,mobile),message);
    if(!selectedDestination)return;
    actualPrinter=selectedDestination;
    rememberDestination=true;
   }
   if(!availableLabelPrinter(stationScopedServers(fresh,preferred,local,mobile),actualPrinter))throw Error("Impressora de etiquetas indisponível. Confira o agente e tente novamente.");

   const d=source?.design||design,q=source?.quantity||count,s=source?.start_position||start;
   
   const referenced=new Set(d.elements.flatMap(e=>Array.from(e.value.matchAll(/\{\{([\w.-]+)\}\}/g),m=>m[1])));
   const onlyUsed=(values:Record<string,string>)=>Object.fromEntries(Object.entries(values).filter(([k])=>referenced.has(k)));
   const b=(source?.batch||batch).map(onlyUsed),v=onlyUsed(source?.variables||baseValues);
   let dispatchId:string|null=null,remoteName="",remotePayload:{width:number;height:number;pages:string[]}|null=null,serverId="",printer="",actualStart=1;
   {
    [serverId,printer]=JSON.parse(actualPrinter);
    const server=fresh.find(x=>x.id===serverId&&serverOnline(x)&&x.printers.includes(printer));
    if(server){
     remoteName=server.name+" · "+printer;
     const prepared=preparePrinterLabel(d,server,printer);
     actualStart=Math.min(s,prepared.paper.columns);
     if(Math.ceil((q+actualStart-1)/prepared.paper.columns)>30)throw Error("O servidor aceita até 30 fileiras por impressão. Divida o lote.");
     remotePayload=await rasterizeLabelPages(prepared,q,actualStart,b,v);dispatchId=crypto.randomUUID();
    }
   }
   if(!remotePayload)throw Error("A impressora selecionada não está mais disponível. Identifique o agente e tente novamente.");
   const {error}=await db.from("union_print_jobs").insert({organization_id:org,name:source?.name||name.trim().slice(0,100)||"Etiqueta avulsa",printer_name:remoteName.slice(0,100),quantity:q,start_position:actualStart,design:d,variables:v,batch:b,dispatch_id:dispatchId});
   if(error)throw error;
   if(remotePayload&&dispatchId){const {error:queueError}=await db.rpc("queue_union_print_dispatch",{p_organization_id:org,p_server_id:serverId,p_printer:printer,p_width_mm:remotePayload.width,p_height_mm:remotePayload.height,p_pages:remotePayload.pages,p_request_id:dispatchId});if(queueError){void refresh();if(!isUnavailableQueueRejection(queueError))throw queueError;throw Error("O servidor ou a impressora ficou indisponível. Nenhuma impressão pelo navegador foi iniciada. Confira o agente e tente novamente.");}else {if(rememberDestination)rememberPrinter(actualPrinter);notifyAdmin("Etiqueta enviada ao servidor de impressão.","success");}}
   void refresh();
  }catch(e){fail(e);}finally{inFlight.current=false;setBusy(false);}
 };
 const importCsv=async(file?:File)=>{if(!file)return;try{if(file.size>200000)throw Error("Arquivo de lote muito grande.");const rows=parseBatch(await file.text());setBatch(rows);setBatchName(file.name);setStart(1);}catch(error){fail(error);}};
 const clearBatch=()=>{setBatch([]);setBatchName("");};
 const canPrint=valid&&!busy&&!resolvingPrinter;
 const printActions=<>{(modelId?canEdit:canCreate)&&<AdminButton variant="tertiary" disabled={busy||!name.trim()||!validTemplate(design)} onClick={()=>void saveModel()}><Save size={15}/> Salvar modelo</AdminButton>}{modelId&&canCreate&&<AdminButton variant="tertiary" disabled={busy||!validTemplate(design)} onClick={()=>void saveModel(true)}>Salvar cópia</AdminButton>}<AdminButton disabled={!canPrint} loading={busy} onClick={()=>void print()}><Printer size={15}/> Imprimir</AdminButton></>;
 if(!allowed)return <p className="py-8 text-center text-sm text-muted-foreground">{quick?"Sem permissão para impressão rápida.":"Sem permissão para acessar a Central de impressão."}</p>;
 const inputNumber=(label:string,value:number,change:(n:number)=>void,min:number,max:number,step=1)=><FInput label={label} type="number" min={min} max={max} step={step} value={value} onChange={e=>change(num(e))}/>;
 const paper=design.paper;
 const paperFields=<div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
 {inputNumber("Largura (mm)",paper.width,n=>{setProfile("custom");changePaper({...paper,width:n});},10,200,.5)}
 {inputNumber("Altura (mm)",paper.height,n=>{setProfile("custom");changePaper({...paper,height:n});},10,297,.5)}
 {inputNumber("Colunas",paper.columns,n=>{setProfile("custom");changePaper({...paper,columns:n});},1,6)}
 {inputNumber("Intervalo (mm)",paper.gap,n=>{setProfile("custom");changePaper({...paper,gap:n});},0,15,.5)}
 {inputNumber("Margem (mm)",paper.margin,n=>{setProfile("custom");changePaper({...paper,margin:n});},0,20,.5)}
 {inputNumber("Deslocamento vertical (mm)",paper.offset,n=>{setProfile("custom");changePaper({...paper,offset:n});},-5,5,.5)}
 {inputNumber("Largura máxima (mm)",paper.maxWidth,n=>{setProfile("custom");changePaper({...paper,maxWidth:n});},20,210,.5)}
 </div>;
 const editPanel=<div className={quick?"grid min-w-0 gap-3 md:grid-cols-[minmax(280px,1fr)_minmax(0,1fr)]":"grid min-w-0 gap-4 lg:grid-cols-[minmax(280px,1fr)_minmax(0,1.1fr)]"}>
 <section className={quick?"min-w-0 space-y-2":"min-w-0 space-y-4"}>
 <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-bold">Editor</h2><AdminButton variant="tertiary" size="sm" disabled={busy} onClick={clearDesign}><RotateCcw size={14}/> Limpar</AdminButton></div>
 <FInput label={modelEditor?"Nome do modelo":"Nome da impressão"} value={name} maxLength={100} onChange={e=>setName(e.target.value)}/>
 {!quick&&<div><label className="mb-1 block text-xs font-semibold text-muted-foreground">Perfil de papel</label><AdminSelect value={profile} onValueChange={chooseProfile} options={[{value:"elgin",label:"Elgin L-42 · 32 × 23 mm"},{value:"a4",label:"A4"},{value:"custom",label:"Personalizado"},...(profileOptions.data||[]).map(p=>({value:p.id,label:p.name}))]}/></div>}
 <div className={quick?"grid grid-cols-2 gap-1.5 sm:grid-cols-3":"grid grid-cols-2 gap-2"}>{kinds.map(({kind,label,Icon})=><AdminButton key={kind} variant="secondary" className="!justify-between !px-2" size="sm" onClick={()=>add(kind)} disabled={busy||design.elements.length>=MAX_ELEMENTS}><span className="flex min-w-0 items-center gap-1.5"><Icon size={14} className="shrink-0"/><span className="truncate">{label}</span></span><Plus size={14} className="shrink-0"/></AdminButton>)}</div>
 {quick&&design.elements.length>0?<div className="flex items-center gap-2"><div className="min-w-0 flex-1"><AdminSelect ariaLabel="Elemento da etiqueta" value={selected} onValueChange={setSelected} options={[{value:"",label:"Selecionar elemento"},...design.elements.map((e,i)=>({value:e.id,label:(kinds.find(k=>k.kind===e.kind)?.label||"Elemento")+" "+(i+1)}))]}/></div><AdminIconButton ariaLabel="Excluir elemento selecionado" variant="quaternary" disabled={busy||!element} onClick={()=>remove(selected)}><Trash2 size={15}/></AdminIconButton></div>:design.elements.length>0&&<div className="flex flex-wrap items-center gap-2">{design.elements.map((e,i)=><div key={e.id} className="inline-flex min-w-0 items-center gap-1"><AdminButton variant="tertiary" className={"!rounded-sm "+(selected===e.id?"ring-1 ring-primary/60":"")} size="sm" aria-pressed={selected===e.id} onClick={()=>setSelected(e.id)}>{kinds.find(k=>k.kind===e.kind)?.label} {i+1}</AdminButton><button type="button" aria-label={"Excluir elemento "+(i+1)} title="Excluir elemento" className="inline-flex size-7 shrink-0 items-center justify-center bg-transparent text-destructive hover:text-red-700 dark:hover:text-red-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive/40 disabled:opacity-40" disabled={busy} onClick={()=>remove(e.id)}><Trash2 size={15}/></button></div>)}</div>}
 {element&&<div className={quick?"space-y-2 border-t border-border pt-2":"space-y-3 border-t border-border pt-3"}>
 {["text","qr","barcode"].includes(element.kind)&&<div>{element.kind==="text"&&<div className="mb-1 flex flex-wrap items-center justify-center gap-1" role="toolbar" aria-label="Formatação do conteúdo">
 {([{value:"left",label:"Alinhar à esquerda",Icon:AlignLeft},{value:"center",label:"Centralizar",Icon:AlignCenter},{value:"right",label:"Alinhar à direita",Icon:AlignRight}] as const).map(({value,label,Icon})=><AdminIconButton key={value} ariaLabel={label} aria-pressed={element.align===value} variant={element.align===value?"tertiary":"secondary"} disabled={busy} onClick={()=>update(element.id,{align:value})}><Icon size={15}/></AdminIconButton>)}
 <span className="mx-1 h-6 border-l border-border"/>
 {([{key:"bold",label:"Negrito",Icon:Bold},{key:"italic",label:"Itálico",Icon:Italic},{key:"underline",label:"Sublinhado",Icon:Underline}] as const).map(({key,label,Icon})=><AdminIconButton key={key} ariaLabel={label} aria-pressed={!!element[key]} variant={element[key]?"tertiary":"secondary"} disabled={busy} onClick={()=>update(element.id,{[key]:!element[key]})}><Icon size={15}/></AdminIconButton>)}
 </div>}<AdminFieldLabel label={element.kind==="barcode"?"Conteúdo (Code 39)":"Conteúdo"} htmlFor={"label-content-"+element.id}/><textarea id={"label-content-"+element.id} className={INPUT+(quick?" h-16 resize-none":" min-h-24")+" w-full"} value={element.value} maxLength={element.kind==="qr"?500:2000} onChange={e=>update(element.id,{value:e.target.value})}/></div>}
 {element.kind==="image"&&<div className="flex flex-wrap items-center gap-2"><input ref={imageInput} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{void upload(e.target.files?.[0]);e.target.value="";}}/><input ref={cameraInput} hidden type="file" accept="image/*" capture="environment" onChange={e=>{void upload(e.target.files?.[0]);e.target.value="";}}/><AdminButton variant="tertiary" size="sm" ariaLabel="Selecionar imagem" onClick={()=>imageInput.current?.click()}><Image size={15}/><span className="hidden sm:inline">Selecionar</span></AdminButton><AdminButton variant="tertiary" size="sm" className="sm:hidden" ariaLabel="Câmera" onClick={()=>cameraInput.current?.click()}><Camera size={15}/></AdminButton>{element.value&&<span className="text-xs text-muted-foreground">Imagem adicionada</span>}</div>}
 <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
 {inputNumber("X (mm)",element.x,n=>update(element.id,{x:n}),0,paper.width,.5)}
 {inputNumber("Y (mm)",element.y,n=>update(element.id,{y:n}),0,paper.height,.5)}
 {inputNumber("Largura",element.w,n=>update(element.id,{w:n}),.5,paper.width,.5)}
 {inputNumber("Altura",element.h,n=>update(element.id,{h:n}),.5,paper.height,.5)}
 {inputNumber("Rotação",element.rotation,n=>update(element.id,{rotation:n}),-180,180)}
 {element.kind==="text"&&inputNumber("Fonte (pt)",element.font,n=>update(element.id,{font:n}),4,72)}
 </div>

 </div>}
 {quick?vars.length>0&&<div className="grid grid-cols-2 gap-2">{vars.map(k=><FInput key={k} label={k} value={custom[k]||""} onChange={e=>setCustom(v=>({...v,[k]:e.target.value}))}/>)}</div>:<section className="space-y-3 border-t border-border pt-3" aria-label="Variáveis e lote">
 <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-bold">Variáveis e lote</h3>{(canCustomers||canOrders||canProducts)&&<AdminButton variant="secondary" size="sm" aria-expanded={sourceOpen} onClick={()=>setSourceOpen(v=>!v)}><Search size={14}/> Preencher pelo CRM</AdminButton>}</div>
 {sourceOpen&&(canCustomers||canOrders||canProducts)&&<div className="space-y-2 rounded-md border border-border p-3"><AdminSelect ariaLabel="Origem dos dados" value={sourceKind} disabled={sourceBusy} onValueChange={v=>{setSourceKind(v as typeof sourceKind);setSourceRows([]);setSourceTerm("");setSourceSearched(false);}} options={[...(canProducts?[{value:"product",label:"Produtos"}]:[]),...(canCustomers?[{value:"customer",label:"Clientes"}]:[]),...(canOrders?[{value:"order",label:"Ordens de serviço"}]:[])]}/><div className="flex min-w-0 items-end gap-2"><div className="min-w-0 flex-1"><FInput label={sourceKind==="order"?"Número da OS":sourceKind==="product"?"Nome ou código do produto":"Nome do cliente"} value={sourceTerm} onChange={e=>{setSourceTerm(e.target.value);setSourceRows([]);setSourceSearched(false);}} disabled={sourceBusy} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();void lookup();}}}/></div><AdminButton variant="secondary" size="sm" loading={sourceBusy} disabled={sourceBusy||sourceTerm.trim().length<2} onClick={()=>void lookup()}><Search size={14}/> Buscar</AdminButton></div>{sourceRows.length>0&&<div className="max-h-40 divide-y divide-border overflow-y-auto rounded-md border border-border">{sourceRows.map(row=><button key={row.id} type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-muted" onClick={()=>{setCustom(values=>({...values,...row.values}));setSourceName(row.title);setSourceRows([]);setSourceSearched(false);setSourceOpen(false);}}>{row.title}</button>)}</div>}{sourceSearched&&!sourceBusy&&sourceRows.length===0&&<p className="text-xs text-muted-foreground">Nenhum cadastro encontrado.</p>}</div>}
 {sourceName&&<p className="break-words text-xs text-muted-foreground">Dados do CRM: <span className="font-semibold text-foreground">{sourceName}</span></p>}
 {element&&["text","qr","barcode"].includes(element.kind)&&<div className="space-y-1"><label className="text-xs font-semibold text-muted-foreground">Inserir variável no conteúdo</label><AdminSelect ariaLabel="Inserir variável" value="" options={[{value:"",label:"Selecionar variável"},...Array.from(new Set(["empresa","data",...Object.keys(custom),...Object.keys(batch[0]||{})])).map(k=>({value:k,label:k==="empresa"?"Empresa":k==="data"?"Data":k}))]} onValueChange={k=>{if(k)update(element.id,{value:element.value+"{{"+k+"}}"});}}/></div>}
 {vars.some(k=>!batch.length||!batch.every(row=>Object.prototype.hasOwnProperty.call(row,k)))&&<div className="grid grid-cols-2 gap-2">{vars.filter(k=>!batch.length||!batch.every(row=>Object.prototype.hasOwnProperty.call(row,k))).map(k=><FInput key={k} label={k} value={custom[k]||""} onChange={e=>setCustom(v=>({...v,[k]:e.target.value}))}/>)}</div>}
 <div className="space-y-2"><div className="flex flex-wrap items-center justify-between gap-2"><label className="text-xs font-semibold text-muted-foreground">Lote de etiquetas</label><input ref={csvInput} hidden type="file" accept=".csv,text/csv" aria-label="Importar lote CSV" onChange={e=>{void importCsv(e.target.files?.[0]);e.target.value="";}}/><AdminButton variant="secondary" size="sm" ariaLabel="Selecionar CSV" onClick={()=>csvInput.current?.click()}><FileSpreadsheet size={15}/><span className="hidden sm:inline">Selecionar CSV</span></AdminButton></div>{batch.length>0?<div className="flex min-w-0 items-center gap-2 rounded-md border border-border px-3 py-2"><FileSpreadsheet size={17} className="shrink-0 text-muted-foreground"/><div className="min-w-0 flex-1"><p className="truncate text-xs font-semibold" title={batchName}>{batchName}</p><p className="text-xs text-muted-foreground">{batch.length} etiquetas · uma por registro</p></div><button type="button" aria-label="Remover lote" title="Remover lote" className="inline-flex size-7 items-center justify-center bg-transparent text-destructive" onClick={clearBatch}><Trash2 size={15}/></button></div>:<p className="text-xs text-muted-foreground">Importe um CSV para imprimir uma etiqueta por linha.</p>}</div>
 </section>}
 </section>
 <div className={quick?"min-w-0 space-y-2":"min-w-0 space-y-4"}>
 <AdminCard className={quick?"space-y-2 p-3":"space-y-4 p-4"}><div className="flex items-center justify-between gap-2"><h2 className="text-sm font-bold">Pré-visualização</h2><span className="text-xs text-muted-foreground">{paper.width} × {paper.height} mm</span></div>
 <div className={quick?"flex justify-center overflow-hidden rounded-lg bg-muted p-2":"flex justify-center overflow-hidden rounded-lg bg-muted p-4"}><div className={quick?"w-full max-w-[360px] overflow-hidden border border-border bg-white shadow-sm":"w-full max-w-[400px] overflow-hidden border border-border bg-white shadow-sm"} style={{aspectRatio:validPaper(paper)?paper.width+"/"+paper.height:"1",maxWidth:quick&&validPaper(paper)?`min(360px, ${Math.min(42,29*paper.width/paper.height)}dvh)`:undefined}}>{validPaper(paper)&&<LabelCanvas design={design} values={previewValues} selected={selected} onSelect={setSelected} onMove={(id,x,y)=>update(id,{x,y})}/>}</div></div>
 <div className={quick?"overflow-x-auto rounded-lg border border-border bg-muted/30 p-2":"overflow-x-auto rounded-lg border border-border bg-muted/30 p-3"}><div className="mx-auto flex bg-white" style={{width:"min(100%, "+Math.max(0,paperWidth(outputPaper))*3.78+"px)",maxWidth:quick&&validPaper(outputPaper)?`${Math.min(100,14*paperWidth(outputPaper)/outputPaper.height)}dvh`:undefined,gap:Math.max(0,outputPaper.gap)*3.78,paddingInline:Math.max(0,outputPaper.margin)*3.78}}>{validPaper(outputPaper)&&Array.from({length:outputPaper.columns},(_,i)=><div key={i} className="min-w-0 flex-1 border border-dashed border-slate-300 bg-white" style={{aspectRatio:outputPaper.width+"/"+outputPaper.height}}>{i>=start-1&&i-start+1<count&&<LabelCanvas design={safePrintDesign(outputDesign,{...baseValues,...(batch[i-start+1]||{})})} values={{...baseValues,...(batch[i-start+1]||{})}}/>}</div>)}</div></div>
 <div className="flex items-center justify-between gap-2"><p className="text-xs text-muted-foreground" role="status">{resolvingPrinter?"Identificando impressora...":isA4Paper(design.paper)?"Destino: documentos A4 desta estação":inheritedServer&&inherited?"Impressora da estação: "+inheritedServer.name+" · "+inherited[1]:servers.data?.some(s=>serverOnline(s)&&s.printers.length)?"Destino da impressão será confirmado ao imprimir.":"Nenhuma impressora de etiquetas disponível."}</p>{savedPrinter!=="none"&&!inheritedServer?.default_label_printer&&<AdminButton variant="tertiary" size="sm" disabled={busy} onClick={()=>rememberPrinter("none")}>Alterar impressora</AdminButton>}</div>
 <div className="grid grid-cols-2 gap-3">{inputNumber("Quantidade",count,n=>setQuantity(n),1,MAX_QUANTITY)}{inputNumber("Começar na posição",start,n=>setStart(n),1,Math.max(1,outputPaper.columns))}</div>
 {!validPaper(paper)&&<p role="alert" className="text-xs text-destructive">Medidas inválidas.</p>}
 {batch.length>0&&<p className="text-xs text-muted-foreground">Quantidade definida pelo lote.</p>}
 {!onClose&&!modelEditor&&<div className="flex flex-wrap justify-end gap-2">{printActions}</div>}
 </AdminCard>
 {!quick&&<AdminCard className="space-y-3 p-4"><h2 className="text-sm font-bold">Medidas do papel</h2><p className="text-xs text-muted-foreground">O deslocamento do modelo é usado quando a impressora não tem uma calibração própria. Para o servidor, ajuste em Configurações de impressão.</p>{paperFields}{!validPaper(paper)&&<p className="text-xs text-destructive">Confira os limites da bobina e as dimensões.</p>}</AdminCard>}
 </div></div>;
 const configItems=[{id:"servers",label:"Servidores e impressoras",Icon:Server},{id:"browser",label:"Papel padrão do editor",Icon:Monitor},{id:"order",label:"Etiquetas da OS",Icon:Tag},{id:"profiles",label:"Perfis de papel",Icon:LayoutTemplate},{id:"setup",label:"Configurar drivers",Icon:Wrench}] as const;
 const content=<div className="min-w-0 space-y-4">{!quick&&<OperationPageHeader title={<span className="inline-flex items-center gap-2">Central de impressão <DropdownMenu><DropdownMenuTrigger asChild><button type="button" aria-label="Configurações de impressão" title="Configurações de impressão" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"><Settings2 size={17}/></button></DropdownMenuTrigger><DropdownMenuContent align="start" className="min-w-52">{configItems.map(({id,label,Icon})=><DropdownMenuItem key={id} onSelect={()=>setSettings(id)}><Icon size={16} className="mr-2"/>{label}</DropdownMenuItem>)}</DropdownMenuContent></DropdownMenu></span>} subtitle="Etiquetas, modelos e impressoras da empresa." onBack={onBack}/>}
 {!quick&&<AdminSubsectionTabs<Tab> value={tab} onChange={setTab} ariaLabel="Central de impressão" items={[{id:"editor",label:"Etiquetas",Icon:Tag},{id:"templates",label:"Modelos",Icon:LayoutTemplate},{id:"history",label:"Histórico",Icon:History}]}/>}
 {tab==="editor"&&editPanel}
 {tab==="templates"&&<><div className="flex flex-wrap items-end justify-between gap-2"><div className="min-w-0 flex-1"><FInput label="Buscar modelo" value={modelSearch} onChange={e=>setModelSearch(e.target.value)}/></div>{canCreate&&<AdminButton onClick={()=>{load(initialDesign(design.paper),"",null,true);}}><Plus size={15}/> Novo modelo</AdminButton>}</div>
 <AdminProgressiveTable {...templates.progressive} fadeBottom pending={templates.isPending} pendingText="Consultando modelos..." countLabel="modelos">{templates.isError?<p className="p-4 text-destructive">Não foi possível consultar modelos.</p>:<div className="overflow-x-auto"><table className="w-full min-w-[520px]"><thead><tr><th className="text-left">Modelo</th><th className="text-left">Papel</th><th className="text-left">Tipo</th><th className="text-right">Ações</th></tr></thead><tbody>
 {starterModels.filter(m=>m.name.toLowerCase().includes(modelSearch.toLowerCase())).map(m=><tr key={m.name}><td><button type="button" className="text-left font-semibold" onClick={()=>load(builtIn(org,m.text),m.name)}>{m.name}</button></td><td className="text-xs">{fromCalibration(org).width} × {fromCalibration(org).height} mm</td><td className="text-xs text-muted-foreground">Padrão</td><td><div className="flex justify-end"><AdminIconButton ariaLabel="Usar modelo" onClick={()=>load(builtIn(org,m.text),m.name)}><Printer size={15}/></AdminIconButton></div></td></tr>)}
 {(templates.data?.rows||[]).filter(m=>m.name.toLowerCase().includes(modelSearch.toLowerCase())).map(m=><tr key={m.id}><td><button type="button" className="text-left font-semibold" onClick={()=>load(m.design,m.name,m.id)}>{m.name}</button></td><td className="text-xs">{m.design.paper.width} × {m.design.paper.height} mm</td><td className="text-xs text-muted-foreground">Personalizado</td><td><div className="flex justify-end gap-1"><AdminIconButton ariaLabel="Usar modelo" onClick={()=>load(m.design,m.name,m.id)}><Printer size={15}/></AdminIconButton>{canEdit&&<><AdminIconButton ariaLabel="Editar modelo" onClick={()=>load(m.design,m.name,m.id,true)}><Edit2 size={15}/></AdminIconButton><AdminIconButton ariaLabel="Excluir modelo" variant="quaternary" onClick={()=>void archive("union_label_templates",m.id)}><Trash2 size={15}/></AdminIconButton></>}</div></td></tr>)}
 </tbody></table></div>}</AdminProgressiveTable></>}
 {tab==="history"&&<AdminProgressiveTable {...history.progressive} fadeBottom pending={history.isPending} pendingText="Consultando impressões..." countLabel="solicitações"><div className="divide-y divide-border">{history.isError?<div className="space-y-3 p-4 text-center"><p className="text-sm text-muted-foreground">Não foi possível consultar o histórico de impressão.</p><AdminButton variant="secondary" size="sm" onClick={()=>void history.refetch()}>Tentar novamente</AdminButton></div>:(history.data?.rows||[]).map(j=><div key={j.id} className="flex flex-wrap items-center justify-between gap-3 p-3"><div className="min-w-0 flex-1"><p className="text-sm font-bold">{j.name}</p><p className="text-xs text-muted-foreground">{new Date(j.created_at).toLocaleString("pt-BR")} · {j.printer_name} · {j.quantity} {j.document_kind?"página(s)":"etiqueta(s)"}</p><p className="text-xs text-muted-foreground">Solicitação de impressão · {j.user_id===uid?"Você":j.user_id.slice(0,8)}</p>{j.dispatch_id&&<div className="mt-1 flex items-center gap-2"><span className="text-xs text-muted-foreground">{statuses[jobStatuses[j.id]]||"Status não consultado"}</span><AdminButton size="sm" variant="secondary" onClick={()=>void statusJob(j)}>Consultar situação</AdminButton></div>}</div>{j.design.documentKind?<span className="text-xs text-muted-foreground">Reimprima pelo módulo de origem</span>:<AdminButton variant="secondary" size="sm" disabled={busy||resolvingPrinter} onClick={()=>{if(j.dispatch_id&&!window.confirm("Confirme que o trabalho anterior não será duplicado. Reimprimir?"))return;void print(j);}}><Printer size={15}/> Reimprimir</AdminButton>}</div>)}{!history.isPending&&!history.isError&&!history.data?.rows.length&&<p className="p-5 text-center text-sm text-muted-foreground">Nenhuma impressão solicitada.</p>}</div></AdminProgressiveTable>}

 </div>;
 if(quick&&onClose)return <AdminSectionDialog rootTitle="Impressão rápida" fitContent={tab==="editor"} title={tab==="templates"?"Modelos":"Impressão rápida"} onBack={tab==="templates"?()=>setTab("editor"):undefined} onClose={onClose} busy={busy} detachable={!mobile} actions={tab==="editor"?<AdminButton variant="tertiary" size="sm" disabled={busy} onClick={()=>{setModelSearch("");setTab("templates");}}><LayoutTemplate size={15}/> Modelos</AdminButton>:undefined} footer={tab==="editor"?<><AdminButton variant="secondary" disabled={busy} onClick={onClose}>Cancelar</AdminButton>{printActions}</>:undefined} extra={destinationDialog.dialog}>{content}</AdminSectionDialog>;
 return <>{content}{destinationDialog.dialog}
 {settings&&<AdminSectionDialog rootTitle="Configurações de impressão" title={configItems.find(i=>i.id===settings)?.label||"Configurações"} onClose={()=>{setSavedPrinter(readPreferredPrinter(org,uid));setSettings(null);}} busy={busy} detachable={false} actions={settings==="servers"?<div ref={setStationSlot} className="min-w-0"/>:undefined}>
 {settings==="servers"&&<PrintServersPanel org={org} uid={uid} canEdit={canEdit} headerSlot={stationSlot}/>}
 {settings==="browser"&&<BrowserPaperSettings org={org} uid={uid} canEdit={canEdit}/>}
 {settings==="order"&&<OrderLabelPrintSettings key={org} org={org} canEdit={canEdit}/>}
 {settings==="setup"&&<PrinterSetupPanel/>}
 {settings==="profiles"&&<><section className="space-y-3 pb-4 border-b border-border">{paperFields}{canCreate&&<div className="flex flex-wrap items-end gap-2"><FInput label="Nome do perfil" value={profileName} onChange={e=>setProfileName(e.target.value)}/><AdminButton disabled={busy||!profileName.trim()||!validPaper(paper)} onClick={()=>void saveProfile()}><Save size={15}/> Salvar perfil</AdminButton></div>}</section><AdminProgressiveTable {...profiles.progressive} fadeBottom pending={profiles.isPending} countLabel="perfis"><div className="divide-y divide-border">{profiles.isError?<p className="p-4 text-destructive">Não foi possível consultar perfis.</p>:(profiles.data?.rows||[]).map(p=><div key={p.id} className="flex items-center justify-between gap-3 p-3"><button type="button" className="flex-1 text-left text-sm" onClick={()=>{if(validPaper(p.paper)){changePaper(p.paper);setProfile(p.id);setSettings(null);setTab("editor");}}}>{p.name} · {p.paper.width} × {p.paper.height} mm</button>{canEdit&&<AdminIconButton ariaLabel="Excluir perfil" onClick={()=>void archive("union_printer_profiles",p.id)}><Trash2 size={15}/></AdminIconButton>}</div>)}</div></AdminProgressiveTable></>}
 </AdminSectionDialog>}
 {modelEditor&&<AdminDialog open title={modelId?"Editar modelo":"Novo modelo"} onClose={()=>{if(!busy)setModelEditor(false);}} closable={!busy} className="!max-w-[1040px] h-[min(820px,calc(100dvh-1.5rem))]" footer={<div className="flex w-full justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={()=>setModelEditor(false)}>Cancelar</AdminButton><AdminButton loading={busy} disabled={busy||!name.trim()||!validTemplate(design)} onClick={()=>void saveModel().then(ok=>{if(ok)setModelEditor(false);})}>Salvar modelo</AdminButton></div>}>{editPanel}</AdminDialog>}
 </>;
}
export function QuickPrintDialog({onClose}:{onClose:()=>void}){
 return <PrintCenterPage quick onClose={onClose}/>;
}
