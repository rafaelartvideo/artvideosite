import { useMemo, useState, type ChangeEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Barcode, Box, History, Image, LayoutTemplate, Minus, Plus, Printer, QrCode, Save, Tag, Type, X } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { AdminButton, AdminCard, AdminDialog, AdminIconButton, OperationPageHeader } from "@/shared/ui/admin/AdminLayout";
import { AdminSubsectionTabs } from "@/shared/ui/admin/AdminSubsectionTabs";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { AdminSelect, FInput, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { useProgressivePageQuery } from "@/shared/application/useProgressivePageQuery";
import { PrinterSetupPanel } from "@/features/documents/presentation/PrinterSetupPanel";
import { openPrintWindow } from "@/features/documents/domain/order-print-document";
import { readOrderLabelLayout } from "@/features/orders/domain/order-label-print";
import { listServiceOrdersPage } from "@/features/orders/infrastructure/orders-list.repository";
import { listExactCustomersPage } from "@/features/customers/infrastructure/customers-filtered-page.repository";
import { searchInventoryProductRelations } from "@/features/products/infrastructure/products.repository";
import { LabelCanvas, renderLabelPrint, agentStatus, printWithAgent, rasterizeLabelPages } from "./LabelCanvas";
import { inventoryLabelDesign, type InventoryLabelSeed } from "../domain/inventory-label";
import { PrintServersPanel, BrowserPaperSettings, ServerPrinterPicker, usePrintServers, serverOnline } from "./PrintServersPanel";
import { fetchSharedPrinters } from "../application/shared-label-dispatch";
import { preparePrinterLabel,adaptDesignToPaper,safePrintDesign,readBrowserLabelPaper } from "../domain/adaptive-label";
import { resolveStationDestination, detectLocalPrintStation, isMobilePrintClient, canRememberStationPrinter, readPreferredPrinter, isUnavailableQueueRejection } from "../domain/printer-preference";
import { OrderLabelPrintSettings } from "./OrderLabelPrintSettings";
import { createElement, initialDesign, fitElement, validDesign, validTemplate, validPaper, paperWidth, parseBatch, DEFAULT_PAPER, PAPER_A4, MAX_ELEMENTS, MAX_QUANTITY, type LabelDesign, type LabelPaper, type LabelElement, type ElementKind } from "../domain/label-design";

type Tab="editor"|"templates"|"history"|"printers";
type Model={id:string;name:string;design:LabelDesign;archived:boolean};
type Profile={id:string;name:string;paper:LabelPaper;archived:boolean};
type Job={id:string;dispatch_id?:string|null;name:string;printer_name:string;quantity:number;start_position:number;created_at:string;user_id:string;design:LabelDesign;variables:Record<string,string>;batch:Record<string,string>[]};
const db=supabase as any;
const PAGE=25;
const kinds=[{kind:"text",label:"Texto",Icon:Type},{kind:"qr",label:"QR Code",Icon:QrCode},{kind:"barcode",label:"Código de barras",Icon:Barcode},{kind:"image",label:"Imagem",Icon:Image},{kind:"line",label:"Linha",Icon:Minus},{kind:"box",label:"Forma",Icon:Box}] as const;
const num=(e:ChangeEvent<HTMLInputElement>)=>Number(e.target.value);
const fromCalibration=():LabelPaper=>{const p=readOrderLabelLayout();return {...DEFAULT_PAPER,width:p.width,height:p.height,gap:p.gap,margin:p.margin,offset:p.verticalOffset};};
const makeDefault=()=>initialDesign(fromCalibration());
function builtIn(_name:string,text:string):LabelDesign {const d=makeDefault();d.elements[0].value=text;return d;}
const starterModels=[{name:"Identificação de peça",text:"PLACA PRINCIPAL\nTESTADA - OK"},{name:"Preço",text:"{{produto}}\nR$ {{preco}}"},{name:"Garantia",text:"GARANTIA\n{{data}}\n{{empresa}}"},{name:"Local de estoque",text:"ESTOQUE\n{{local}}"}];

function useRows<T extends {id:string}>(table:string,org:string,user:string,enabled:boolean,history=false) {
 return useProgressivePageQuery<{rows:T[];total:number},T>({
  queryKey:["print-center",org,user,table,{page:1}],
  queryFn:async(page)=>{
   let q=db.from(table).select(history?"id,name,printer_name,quantity,start_position,created_at,user_id,dispatch_id":"*",{count:"exact"}).eq("organization_id",org);
   if(!history)q=q.eq("archived",false);
   const {data,error,count}=await q.order(history?"created_at":"name",{ascending:!history}).order("id").range((page-1)*PAGE,page*PAGE-1);
   if(error)throw error;return {rows:(data||[]) as T[],total:count||0};
  },pageSize:PAGE,enabled,staleTime:30000,
 },{rows:d=>d.rows,total:d=>d.total,rowKey:e=>e.id,merge:(first,rows)=>({...first,rows})});
}

export function PrintCenterPage({quick=false,onBack,initialLabel}:{quick?:boolean;onBack?:()=>void;initialLabel?:InventoryLabelSeed}){
 const {activeOrganizationId,activeOrganization,user,hasPermission,hasModule}=useAuth();
 const org=activeOrganizationId||"",uid=user?.id||"";
 const allowed=!!org&&!!uid&&hasModule("documents")&&hasPermission(quick?(initialLabel?"documents.print":"documents.quick_print.use"):"documents.print_center.manage");
 const canCreate=allowed&&!quick,canEdit=allowed&&!quick;
 const qc=useQueryClient();
 const [tab,setTab]=useState<Tab>("editor");
 const [design,setDesign]=useState(()=>{const paper=readBrowserLabelPaper(org)??fromCalibration();return initialLabel?inventoryLabelDesign(paper,initialLabel.values):initialDesign(paper);});
 const [selected,setSelected]=useState(()=>design.elements[0].id);
 const [name,setName]=useState(initialLabel?.name||"Etiqueta avulsa");
 const [modelId,setModelId]=useState<string|null>(null);
 const [quantity,setQuantity]=useState(initialLabel?1:3),[start,setStart]=useState(1);
 const [profile,setProfile]=useState(()=>readBrowserLabelPaper(org)?"custom":"elgin"),[profileName,setProfileName]=useState(""),[busy,setBusy]=useState(false);
 const agentStorageKey="union-print-agent-session:"+org+":"+uid;
 const [agentKey,setAgentKey]=useState(()=>{try{return sessionStorage.getItem(agentStorageKey)||"";}catch{return "";}});
 const [direct,setDirect]=useState(false);
 const [localMode,setLocalMode]=useState(false);
 const printerPreferenceKey="union-print-destination:"+org+":"+uid;
 const savedPrinter=readPreferredPrinter(org,uid);
 const [centralChoice,setCentral]=useState<boolean|null>(null),[remoteChoice,setRemotePrinter]=useState<string|null>(null);
 const servers=usePrintServers(org,uid,allowed);
 const station=useQuery({queryKey:["print-local-station",org,uid],queryFn:()=>detectLocalPrintStation(false),enabled:allowed,staleTime:0,retry:false,refetchOnWindowFocus:false});
 const mobile=isMobilePrintClient();
 const automatic=resolveStationDestination(servers.isError?[]:servers.data||[],savedPrinter,station.data||null,mobile);
 const central=centralChoice??(automatic!=="browser");
 const remotePrinter=remoteChoice??(automatic==="browser"||automatic==="choose"?"none":automatic);
 const resolvingPrinter=station.isPending||servers.isPending;
 const canRemember=canRememberStationPrinter(remotePrinter,station.data||null,mobile);
 const rememberPrinter=()=>{try{if(central&&canRemember){localStorage.setItem(printerPreferenceKey,remotePrinter);notifyAdmin("Impressora preferencial salva neste navegador.","success");}}catch{notifyAdmin("Não foi possível salvar a preferência neste navegador.","error");}};
 const [jobStatuses,setJobStatuses]=useState<Record<string,string>>({});
 const statusJob=async(job:Job)=>{if(!job.dispatch_id)return;try{const {data,error}=await db.rpc("get_union_print_dispatch_status",{p_organization_id:org,p_job_id:job.dispatch_id});if(error)throw error;setJobStatuses(old=>({...old,[job.id]:data||"not_sent"}));}catch(e){notifyAdmin(systemErrorMessage(e),"error");}};
 const statuses:Record<string,string>={pending:"Na fila",processing:"Enviando",submitted:"Enviado ao spooler",error:"Erro",uncertain:"Conferência necessária",expired:"Expirado",not_sent:"Não enviado"};
 const [agentPrinter,setAgentPrinter]=useState("");
 const [agentBusy,setAgentBusy]=useState(false);
 const connectAgent=async()=>{setAgentBusy(true);try{const state=await agentStatus(agentKey.trim());if(!state.ready)throw Error("Autorize a impressão e selecione uma impressora no agente.");setAgentPrinter(state.printer||"");setCentral(false);setDirect(true);try{sessionStorage.setItem(agentStorageKey,agentKey.trim());}catch{}notifyAdmin("Agente conectado nesta sessão.","success");}catch(e){setDirect(false);setAgentPrinter("");notifyAdmin(systemErrorMessage(e,"Não foi possível conectar ao agente."),"error");}finally{setAgentBusy(false);}};
 const [batch,setBatch]=useState<Record<string,string>[]>([]);
 const [custom,setCustom]=useState<Record<string,string>>(()=>initialLabel?{...initialLabel.values}:{});
 type SourceRow={id:string;title:string;values:Record<string,string>};
 const canCustomers=hasModule("customers")&&hasPermission("customers.view"),canOrders=hasModule("orders")&&hasPermission("orders.view"),canProducts=(hasModule("inventory")&&hasPermission("inventory.view"))||(hasModule("products")&&hasPermission("products.view"));
 const [sourceKind,setSourceKind]=useState<"customer"|"order"|"product">(canProducts?"product":canCustomers?"customer":"order");
 const [sourceTerm,setSourceTerm]=useState("");
 const [sourceRows,setSourceRows]=useState<SourceRow[]>([]);
 const [sourceBusy,setSourceBusy]=useState(false);
 const lookup=async()=>{
  if(sourceBusy||sourceTerm.trim().length<2||!allowed)return;
  setSourceBusy(true);setSourceRows([]);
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
 const profiles=useRows<Profile>("union_printer_profiles",org,uid,allowed&&tab==="printers");
 const profileOptions=useQuery({queryKey:["print-center",org,uid,"profile-options"],enabled:allowed&&tab==="editor",queryFn:async()=>{
  const {data,error}=await db.from("union_printer_profiles").select("id,name,paper").eq("organization_id",org).eq("archived",false).order("name").limit(100);
  if(error)throw error;return (data||[]) as Profile[];
 },staleTime:30000});
 const printerName=profile==="elgin"?"Elgin L-42":profile==="a4"?"A4":profile==="custom"?"Personalizada":profileOptions.data?.find(x=>x.id===profile)?.name||"Personalizada";
 const refresh=()=>qc.invalidateQueries({queryKey:["print-center",org,uid]});
 const fail=(error:unknown)=>notifyAdmin(systemErrorMessage(error,"Não foi possível concluir a operação."),"error");
 const update=(id:string,patch:Partial<LabelElement>)=>setDesign(d=>({...d,elements:d.elements.map(e=>e.id===id?fitElement({...e,...patch},d.paper):e)}));
 const changePaper=(paper:LabelPaper)=>{setDesign(d=>({...d,paper,elements:validPaper(paper)&&validPaper(d.paper)?adaptDesignToPaper(d,paper).elements:d.elements}));setStart(1);};
 const chooseProfile=(id:string)=>{setProfile(id);if(id==="elgin")changePaper(fromCalibration());else if(id==="a4"){changePaper({...PAPER_A4});setQuantity(1);}else if(id!=="custom"){const p=profileOptions.data?.find(x=>x.id===id);if(p&&validPaper(p.paper))changePaper(p.paper);}};
 const load=(d:LabelDesign,label:string,id:string|null=null)=>{if(!validTemplate(d)){notifyAdmin("Modelo inválido.","error");return;}setDesign(d);setSelected(d.elements[0]?.id||"");setName(label);setModelId(id);setProfile("custom");setBatch([]);setCustom({});setStart(1);setTab("editor");};
 const newDesign=()=>load(initialDesign(readBrowserLabelPaper(org)??fromCalibration()),"Etiqueta avulsa");
 const add=(kind:ElementKind)=>{if(design.elements.length>=MAX_ELEMENTS)return;const e=createElement(kind,design.paper);setDesign(d=>({...d,elements:[...d.elements,e]}));setSelected(e.id);};
 const remove=()=>{setDesign(d=>({...d,elements:d.elements.filter(e=>e.id!==selected)}));setSelected("");};
 const upload=async(file:File|undefined)=>{if(!file||!element)return;if(!["image/png","image/jpeg","image/webp"].includes(file.type)||file.size>240000){notifyAdmin("Escolha PNG, JPG ou WebP de até 240 KB.","error");return;}const reader=new FileReader();const target=element.id;reader.onload=()=>update(target,{value:String(reader.result)});reader.readAsDataURL(file);};
 const saveModel=async(asNew=false)=>{if(!canCreate||busy||!name.trim()||!validTemplate(design))return;setBusy(true);try{
  const payload={name:name.trim().slice(0,100),design,updated_at:new Date().toISOString()};
  const {data,error}=modelId&&!asNew?await db.from("union_label_templates").update(payload).eq("organization_id",org).eq("id",modelId).select("id").single():await db.from("union_label_templates").insert({...payload,organization_id:org}).select("id").single();
  if(error)throw error;setModelId(data.id);await refresh();notifyAdmin("Modelo salvo.","success");
 }catch(e){fail(e);}finally{setBusy(false);}};
 const saveProfile=async()=>{if(!canCreate||!profileName.trim()||!validPaper(design.paper)||busy)return;setBusy(true);try{const {error}=await db.from("union_printer_profiles").insert({organization_id:org,name:profileName.trim().slice(0,100),paper:design.paper});if(error)throw error;setProfileName("");await refresh();notifyAdmin("Perfil salvo.","success");}catch(e){fail(e);}finally{setBusy(false);}};
 const archive=async(table:string,id:string)=>{if(!canEdit||busy)return;setBusy(true);try{const {error}=await db.from(table).update({archived:true}).eq("organization_id",org).eq("id",id).select("id").single();if(error)throw error;await refresh();notifyAdmin("Registro arquivado.","success");}catch(e){fail(e);}finally{setBusy(false);}};
 const outputDesign=(()=>{if(!central||remotePrinter==="none"){const localPaper=readBrowserLabelPaper(org);return localPaper&&!direct&&validPaper(design.paper)?adaptDesignToPaper(design,localPaper):design;}const [id,printer]=JSON.parse(remotePrinter);const server=servers.data?.find(s=>s.id===id);return server&&validPaper(design.paper)?preparePrinterLabel(design,server,printer):design;})();
 const outputPaper=outputDesign.paper;
 const count=batch.length||quantity;
 const valid=validPaper(design.paper)&&Number.isInteger(count)&&count>=1&&count<=MAX_QUANTITY&&Number.isInteger(start)&&start>=1&&start<=outputPaper.columns&&(batch.length?batch:[{}]).every(row=>{const values={...baseValues,...row};return validDesign(design,values)&&vars.every(k=>Object.prototype.hasOwnProperty.call(values,k));});
 const print=async(job?:Job)=>{
  if(!allowed||busy||resolvingPrinter||(!job&&!valid))return;
  let useCentral=central;
  const automaticDesktop=!direct&&!mobile&&centralChoice===null&&remoteChoice===null;
  const localCheck=automaticDesktop?Promise.all([fetchSharedPrinters(org),detectLocalPrintStation()]):null;
  let popup:Window|null=null;setBusy(true);
  try {
   let source=job;
   if(job){const {data,error}=await db.from("union_print_jobs").select("*").eq("organization_id",org).eq("id",job.id).single();if(error)throw error;source=data as Job;}
   const d=source?.design||design, q=source?.quantity||count, s=source?.start_position||start;
   const browserPaper=readBrowserLabelPaper(org);
   const browserDesign=browserPaper?adaptDesignToPaper(d,browserPaper):d;
   const browserStart=Math.min(s,browserDesign.paper.columns);
   const referenced=new Set(d.elements.flatMap(e=>Array.from(e.value.matchAll(/\{\{([\w.-]+)\}\}/g),m=>m[1])));
   const onlyUsed=(values:Record<string,string>)=>Object.fromEntries(Object.entries(values).filter(([k])=>referenced.has(k)));
   const b=(source?.batch||batch).map(onlyUsed),v=onlyUsed(source?.variables||baseValues);
   if(direct){const status=await agentStatus(agentKey.trim());if(!status.ready||status.printer!==agentPrinter)throw Error("A impressora mudou ou está indisponível. Reconecte o agente antes de imprimir.");}
   let dispatchId:string|null=null,remoteName="",remotePayload:{width:number;height:number;pages:string[]}|null=null,serverId="",printer="";
   let actualPrinter=remotePrinter;
   if(localCheck){
    const [fresh,local]=await localCheck;
    actualPrinter=resolveStationDestination(fresh,savedPrinter,local,false);
    if(actualPrinter==="choose")throw Error("Selecione a impressora deste computador.");
    useCentral=actualPrinter!=="browser";
    if(useCentral&&popup){popup.close();popup=null;}
   }
   if(useCentral){
    if(actualPrinter==="none")throw Error("Selecione a impressora compartilhada.");
    const fresh=await fetchSharedPrinters(org);
    // Explicit choices are preserved; automatic choices require local proof.
    if(centralChoice!==null&&remoteChoice===null&&!mobile&&resolveStationDestination(fresh,savedPrinter,await detectLocalPrintStation(),false)!==actualPrinter)useCentral=false;
    [serverId,printer]=JSON.parse(actualPrinter);
    const server=fresh.find(x=>x.id===serverId&&serverOnline(x)&&x.printers.includes(printer));
    if(!server)useCentral=false;
    if(useCentral&&server){remoteName=server.name+" · "+printer;const prepared=preparePrinterLabel(d,server,printer);remotePayload=await rasterizeLabelPages(prepared,q,s,b,v);dispatchId=crypto.randomUUID();}
    else{popup=openPrintWindow();if(!popup)throw Error("Permita pop-ups para imprimir pelo navegador.");}
   }
   if(!useCentral&&!direct&&!popup){popup=openPrintWindow();if(!popup)throw Error("Permita pop-ups para imprimir pelo navegador.");}
   const {error}=await db.from("union_print_jobs").insert({organization_id:org,name:source?.name||name.trim().slice(0,100)||"Etiqueta avulsa",printer_name:useCentral?remoteName.slice(0,100):direct?agentPrinter.slice(0,100):"Navegador",quantity:q,start_position:s,design:d,variables:v,batch:b,dispatch_id:dispatchId});
   if(error){popup?.close();throw error;}
   if(useCentral&&remotePayload&&dispatchId){const {error:queueError}=await db.rpc("queue_union_print_dispatch",{p_organization_id:org,p_server_id:serverId,p_printer:printer,p_width_mm:remotePayload.width,p_height_mm:remotePayload.height,p_pages:remotePayload.pages,p_request_id:dispatchId});if(queueError){void refresh();if(!isUnavailableQueueRejection(queueError))throw queueError;popup=openPrintWindow();if(!popup)throw Error("Permita pop-ups para imprimir pelo navegador.");renderLabelPrint(popup,browserDesign,q,browserStart,b,v);notifyAdmin("Servidor indisponível. Impressão pelo navegador.","success");}else notifyAdmin("Trabalho solicitado ao servidor. Consulte o histórico para acompanhar.","success");}
   else if(direct){const result=await printWithAgent(agentKey.trim(),d,q,s,b,v);notifyAdmin("Enviado ao spooler: "+result.printer+". A saída física depende da impressora.","success");}
   else if(popup){renderLabelPrint(popup,browserDesign,q,browserStart,b,v);notifyAdmin("Prévia preparada. Confirme a impressão na janela.","success");}
   void refresh();
  }catch(e){popup?.close();fail(e);}finally{setBusy(false);}
 };
 if(!allowed)return <p className="py-8 text-center text-sm text-muted-foreground">{quick?"Sem permissão para impressão rápida.":"Sem permissão para acessar a Central de impressão."}</p>;
 const inputNumber=(label:string,value:number,change:(n:number)=>void,min:number,max:number,step=1)=><FInput label={label} type="number" min={min} max={max} step={step} value={value} onChange={e=>change(num(e))}/>;
 const paper=design.paper;
 const agentPanel=<div className="space-y-3"><div className="flex items-center justify-between"><h3 className="text-sm font-bold">Método de impressão</h3><span className="text-xs text-muted-foreground">{resolvingPrinter?"Identificando impressora...":central?"Servidor da empresa":direct?"Agente conectado":"Navegador"}</span></div>
 <AdminSelect value={central?"central":localMode?"agent":"browser"} onValueChange={v=>{setLocalMode(v==="agent");setDirect(false);setCentral(v==="central");}} options={[{value:"browser",label:"Navegador (janela de impressão)"},{value:"central",label:"Servidor de impressão da empresa"},{value:"agent",label:"Union Print Agent (local)"}]}/>
 {central&&<div className="space-y-2"><ServerPrinterPicker servers={servers.data||[]} value={remotePrinter} onChange={v=>{setRemotePrinter(v);setStart(1);}}/><div className="flex flex-wrap gap-2"><AdminButton variant="secondary" size="sm" disabled={!canRemember||resolvingPrinter||servers.isError} onClick={rememberPrinter}>Usar como padrão neste computador</AdminButton><AdminButton variant="secondary" size="sm" onClick={()=>{setRemotePrinter(null);setCentral(false);try{localStorage.removeItem(printerPreferenceKey);}catch{}}}>Remover padrão</AdminButton></div><div className="flex items-center justify-between gap-2"><p className="text-xs text-muted-foreground">{servers.isError?"Falha na consulta.":servers.isPending?"Consultando servidores...":"Até 30 fileiras. Impressora de outra estação exige seleção explícita."}</p><AdminButton size="sm" variant="secondary" onClick={()=>void servers.refetch()}>Atualizar</AdminButton></div></div>}
 {localMode&& !central&&<details open className="rounded-lg border border-border p-3"><summary className="cursor-pointer text-xs font-semibold">Conexão local (opcional)</summary><div className="mt-3 space-y-3"><p className="text-xs text-muted-foreground">Abra o Union Print Agent no Windows, selecione a impressora, autorize a sessão e cole a chave. Não compartilhe essa chave.</p><FInput label="Chave temporária" type="password" value={agentKey} onChange={e=>{setAgentKey(e.target.value);setDirect(false);setAgentPrinter("");}}/><div className="flex gap-2"><AdminButton variant="secondary" size="sm" disabled={agentBusy||!agentKey.trim()} onClick={()=>void connectAgent()}>Conectar e testar</AdminButton><AdminButton variant="secondary" size="sm" onClick={()=>{setDirect(false);setAgentKey("");setAgentPrinter("");try{sessionStorage.removeItem(agentStorageKey);}catch{}}}>Desconectar</AdminButton></div>{agentPrinter&&<p className="text-xs font-semibold">{agentPrinter}</p>}</div></details>}</div>;
 const paperFields=<div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
 {inputNumber("Largura (mm)",paper.width,n=>{setProfile("custom");changePaper({...paper,width:n});},10,200,.5)}
 {inputNumber("Altura (mm)",paper.height,n=>{setProfile("custom");changePaper({...paper,height:n});},10,297,.5)}
 {inputNumber("Colunas",paper.columns,n=>{setProfile("custom");changePaper({...paper,columns:n});},1,6)}
 {inputNumber("Intervalo (mm)",paper.gap,n=>{setProfile("custom");changePaper({...paper,gap:n});},0,15,.5)}
 {inputNumber("Margem (mm)",paper.margin,n=>{setProfile("custom");changePaper({...paper,margin:n});},0,20,.5)}
 {inputNumber("Deslocamento vertical (mm)",paper.offset,n=>{setProfile("custom");changePaper({...paper,offset:n});},-5,5,.5)}
 {inputNumber("Largura máxima (mm)",paper.maxWidth,n=>{setProfile("custom");changePaper({...paper,maxWidth:n});},20,210,.5)}
 </div>;
 const editPanel=<div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(280px,1fr)_minmax(0,1.1fr)]">
 <AdminCard className="min-w-0 space-y-4 p-4">
 <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-bold">Editor</h2><AdminButton variant="secondary" size="sm" onClick={newDesign}><Plus size={14}/> Nova</AdminButton></div>
 <FInput label="Nome da impressão" value={name} maxLength={100} onChange={e=>setName(e.target.value)}/>
 <div><label className="mb-1 block text-xs font-semibold text-muted-foreground">Perfil de papel</label><AdminSelect value={profile} onValueChange={chooseProfile} options={[{value:"elgin",label:"Elgin L-42 · 32 × 23 mm"},{value:"a4",label:"A4"},{value:"custom",label:"Personalizado"},...(profileOptions.data||[]).map(p=>({value:p.id,label:p.name}))]}/></div>
 <div className="flex flex-wrap gap-2">{kinds.map(({kind,label,Icon})=><AdminButton key={kind} variant="secondary" size="sm" onClick={()=>add(kind)} disabled={design.elements.length>=MAX_ELEMENTS}><Icon size={14}/> {label}</AdminButton>)}</div>
 <div className="flex flex-wrap gap-2">{design.elements.map((e,i)=><button type="button" key={e.id} className={"rounded-md border px-2 py-1 text-xs "+(selected===e.id?"border-primary text-primary":"border-border text-muted-foreground")} onClick={()=>setSelected(e.id)}>{kinds.find(k=>k.kind===e.kind)?.label} {i+1}</button>)}</div>
 {element&&<div className="space-y-3 border-t border-border pt-3">
 <div className="flex justify-between items-center"><h3 className="text-sm font-bold">Elemento selecionado</h3><AdminIconButton ariaLabel="Remover elemento" onClick={remove}><X size={15}/></AdminIconButton></div>
 {["text","qr","barcode"].includes(element.kind)&&<div><label className="mb-1 block text-xs font-semibold text-muted-foreground">Conteúdo {element.kind==="barcode"?"(Code 39)":""}</label><textarea className={INPUT+" min-h-24 w-full"} value={element.value} maxLength={element.kind==="qr"?500:2000} onChange={e=>update(element.id,{value:e.target.value})}/></div>}
 {element.kind==="image"&&<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>void upload(e.target.files?.[0])}/>}
 <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
 {inputNumber("X (mm)",element.x,n=>update(element.id,{x:n}),0,paper.width,.5)}
 {inputNumber("Y (mm)",element.y,n=>update(element.id,{y:n}),0,paper.height,.5)}
 {inputNumber("Largura",element.w,n=>update(element.id,{w:n}),.5,paper.width,.5)}
 {inputNumber("Altura",element.h,n=>update(element.id,{h:n}),.5,paper.height,.5)}
 {inputNumber("Rotação",element.rotation,n=>update(element.id,{rotation:n}),-180,180)}
 {element.kind==="text"&&inputNumber("Fonte (pt)",element.font,n=>update(element.id,{font:n}),4,72)}
 </div>
 {element.kind==="text"&&<div className="flex flex-wrap items-center gap-3"><AdminSelect value={element.align} onValueChange={v=>update(element.id,{align:v as LabelElement["align"]})} options={[{value:"left",label:"Esquerda"},{value:"center",label:"Centralizado"},{value:"right",label:"Direita"}]}/><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={element.bold} onChange={e=>update(element.id,{bold:e.target.checked})}/> Negrito</label></div>}
 </div>}
 <div className="space-y-2 border-t border-border pt-3"><h3 className="text-sm font-bold">Variáveis e lote</h3><p className="text-xs text-muted-foreground">Use {"{{empresa}}"}, {"{{data}}"} ou nomes de colunas do CSV, como {"{{produto}}"}.</p>
 {(canCustomers||canOrders||canProducts)&&<details className="rounded-lg border border-border p-3"><summary className="cursor-pointer text-xs font-semibold">Preencher a partir de um cadastro do CRM</summary><div className="mt-3 space-y-2"><AdminSelect value={sourceKind} disabled={sourceBusy} onValueChange={v=>{setSourceKind(v as typeof sourceKind);setSourceRows([]);}} options={[...(canProducts?[{value:"product",label:"Produtos"}]:[]),...(canCustomers?[{value:"customer",label:"Clientes"}]:[]),...(canOrders?[{value:"order",label:"Ordens de serviço"}]:[])]}/><FInput label="Buscar por nome ou número da OS" value={sourceTerm} onChange={e=>setSourceTerm(e.target.value)}/><AdminButton variant="secondary" size="sm" disabled={sourceBusy||sourceTerm.trim().length<2} onClick={()=>void lookup()}>Buscar</AdminButton>{sourceRows.map(row=><button key={row.id} type="button" className="block w-full rounded-md border border-border p-2 text-left text-xs hover:bg-muted" onClick={()=>{setCustom(values=>({...values,...row.values}));setSourceRows([]);notifyAdmin("Variáveis preenchidas: "+Object.keys(row.values).map(k=>"{{"+k+"}}").join(", "),"success");}}>{row.title}</button>)}</div></details>}
 {vars.map(k=><FInput key={k} label={k} value={custom[k]||""} onChange={e=>setCustom(v=>({...v,[k]:e.target.value}))}/>)}
 <input type="file" accept=".csv,text/csv" aria-label="Importar lote CSV" onChange={async e=>{const f=e.target.files?.[0];if(!f)return;try{setBatch(parseBatch(await f.text()));}catch(error){fail(error);}e.target.value="";}}/>
 {batch.length>0&&<div className="flex items-center justify-between text-xs"><span>{batch.length} registros importados</span><AdminButton variant="secondary" size="sm" onClick={()=>setBatch([])}>Limpar lote</AdminButton></div>}</div>
 </AdminCard>
 <div className="min-w-0 space-y-4">
 <AdminCard className="space-y-4 p-4"><div className="flex items-center justify-between gap-2"><h2 className="text-sm font-bold">Pré-visualização</h2><span className="text-xs text-muted-foreground">{paper.width} × {paper.height} mm</span></div>
 <div className="flex justify-center overflow-hidden rounded-lg bg-muted p-4"><div className="w-full max-w-[400px] overflow-hidden border border-border bg-white shadow-sm" style={{aspectRatio:validPaper(paper)?paper.width+"/"+paper.height:"1"}}>{validPaper(paper)&&<LabelCanvas design={design} values={previewValues} selected={selected} onSelect={setSelected} onMove={(id,x,y)=>update(id,{x,y})}/>}</div></div>
 <div className="overflow-x-auto rounded-lg border border-border bg-muted/30 p-3"><div className="mx-auto flex bg-white" style={{width:"min(100%, "+Math.max(0,paperWidth(outputPaper))*3.78+"px)",gap:Math.max(0,outputPaper.gap)*3.78,paddingInline:Math.max(0,outputPaper.margin)*3.78}}>{validPaper(outputPaper)&&Array.from({length:outputPaper.columns},(_,i)=><div key={i} className="min-w-0 flex-1 border border-dashed border-slate-300 bg-white" style={{aspectRatio:outputPaper.width+"/"+outputPaper.height}}>{i>=start-1&&i-start+1<count&&<LabelCanvas design={safePrintDesign(outputDesign,{...baseValues,...(batch[i-start+1]||{})})} values={{...baseValues,...(batch[i-start+1]||{})}}/>}</div>)}</div></div>
 <div className="grid grid-cols-2 gap-3">{inputNumber("Quantidade",count,n=>setQuantity(n),1,MAX_QUANTITY)}{inputNumber("Começar na posição",start,n=>setStart(n),1,Math.max(1,outputPaper.columns))}</div>
 <p className="text-xs text-muted-foreground">{validPaper(paper)?Math.ceil((count+start-1)/outputPaper.columns)+" fileira(s) · papel "+paperWidth(outputPaper)+" mm":"Medidas inválidas."} {batch.length>0&&"Quantidade definida pelo lote."}</p>
 {agentPanel}
 <div className="flex flex-wrap justify-end gap-2">{(modelId?canEdit:canCreate)&&<AdminButton variant="secondary" disabled={busy||!name.trim()||!validDesign(design,previewValues)} onClick={()=>void saveModel()}><Save size={15}/> Salvar modelo</AdminButton>}{modelId&&canCreate&&<AdminButton variant="secondary" disabled={busy} onClick={()=>void saveModel(true)}>Salvar cópia</AdminButton>}<AdminButton disabled={!valid||busy||resolvingPrinter||(localMode&&!direct)||(central&&(remotePrinter==="none"||servers.isPending||servers.isError))} onClick={()=>void print()}><Printer size={15}/> Imprimir</AdminButton></div>
 </AdminCard>
 <AdminCard className="space-y-3 p-4"><h2 className="text-sm font-bold">Medidas do papel</h2><p className="text-xs text-muted-foreground">O deslocamento do modelo é usado quando a impressora não tem uma calibração própria. Para o servidor, ajuste em Impressoras.</p>{paperFields}{!validPaper(paper)&&<p className="text-xs text-destructive">Confira os limites da bobina e as dimensões.</p>}</AdminCard>
 </div></div>;
 return <div className="min-w-0 space-y-4">{!quick&&<OperationPageHeader title="Central de impressão" subtitle="Etiquetas, modelos e impressoras da empresa." onBack={onBack}/>}
 {!quick&&<AdminSubsectionTabs<Tab> value={tab} onChange={setTab} ariaLabel="Central de impressão" items={[{id:"editor",label:"Etiquetas",Icon:Tag},{id:"templates",label:"Modelos",Icon:LayoutTemplate},{id:"history",label:"Histórico",Icon:History},{id:"printers",label:"Impressoras",Icon:Printer}]}/>}
 {tab==="editor"&&editPanel}
 {tab==="templates"&&<><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{starterModels.map(m=><AdminCard key={m.name} className="p-3 space-y-2"><div className="mx-auto w-full max-w-40" style={{aspectRatio:"32/23"}}><LabelCanvas design={builtIn(m.name,m.text)} values={baseValues}/></div><AdminButton variant="secondary" className="w-full" onClick={()=>load(builtIn(m.name,m.text),m.name)}>{m.name}</AdminButton></AdminCard>)}</div><AdminProgressiveTable {...templates.progressive} fadeBottom pending={templates.isPending} pendingText="Consultando modelos..." countLabel="modelos">{templates.isError?<p className="p-4 text-destructive">Não foi possível consultar modelos.</p>:<div className="divide-y divide-border">{(templates.data?.rows||[]).map(m=><div key={m.id} className="flex items-center justify-between gap-3 p-3"><button type="button" className="min-w-0 flex-1 text-left text-sm font-semibold" onClick={()=>load(m.design,m.name,m.id)}>{m.name}</button>{canEdit&&<AdminIconButton ariaLabel="Arquivar modelo" onClick={()=>void archive("union_label_templates",m.id)}><Archive size={15}/></AdminIconButton>}</div>)}{!templates.data?.rows.length&&<p className="p-5 text-center text-sm text-muted-foreground">Nenhum modelo salvo.</p>}</div>}</AdminProgressiveTable></>}
 {tab==="history"&&<AdminProgressiveTable {...history.progressive} fadeBottom pending={history.isPending} pendingText="Consultando impressões..." countLabel="solicitações"><div className="divide-y divide-border">{history.isError?<div className="space-y-3 p-4 text-center"><p className="text-sm text-muted-foreground">Não foi possível consultar o histórico de impressão.</p><AdminButton variant="secondary" size="sm" onClick={()=>void history.refetch()}>Tentar novamente</AdminButton></div>:(history.data?.rows||[]).map(j=><div key={j.id} className="flex flex-wrap items-center justify-between gap-3 p-3"><div className="min-w-0 flex-1"><p className="text-sm font-bold">{j.name}</p><p className="text-xs text-muted-foreground">{new Date(j.created_at).toLocaleString("pt-BR")} · {j.printer_name} · {j.quantity} etiqueta(s)</p><p className="text-xs text-muted-foreground">Solicitação de impressão · {j.user_id===uid?"Você":j.user_id.slice(0,8)}</p>{j.dispatch_id&&<div className="mt-1 flex items-center gap-2"><span className="text-xs text-muted-foreground">{statuses[jobStatuses[j.id]]||"Status não consultado"}</span><AdminButton size="sm" variant="secondary" onClick={()=>void statusJob(j)}>Consultar situação</AdminButton></div>}</div><AdminButton variant="secondary" size="sm" disabled={busy||resolvingPrinter} onClick={()=>{if(j.dispatch_id&&!window.confirm("Confirme que o trabalho anterior não será duplicado. Reimprimir?"))return;void print(j);}}><Printer size={15}/> Reimprimir</AdminButton></div>)}{!history.isPending&&!history.isError&&!history.data?.rows.length&&<p className="p-5 text-center text-sm text-muted-foreground">Nenhuma impressão solicitada.</p>}</div></AdminProgressiveTable>}
 {tab==="printers"&&<><PrintServersPanel org={org} uid={uid} canCreate={canCreate} canEdit={canEdit}/><AdminCard className="p-4">{agentPanel}</AdminCard><BrowserPaperSettings org={org} uid={uid} canEdit={canEdit}/><OrderLabelPrintSettings canEdit={canEdit}/><PrinterSetupPanel/><AdminCard className="space-y-3 p-4"><h2 className="text-sm font-bold">Perfis de papel da empresa</h2>{paperFields}{canCreate&&<div className="flex flex-wrap items-end gap-2"><FInput label="Nome do perfil" value={profileName} onChange={e=>setProfileName(e.target.value)}/><AdminButton disabled={busy||!profileName.trim()||!validPaper(paper)} onClick={()=>void saveProfile()}><Save size={15}/> Salvar perfil</AdminButton></div>}</AdminCard><AdminProgressiveTable {...profiles.progressive} fadeBottom pending={profiles.isPending} countLabel="perfis"><div className="divide-y divide-border">{profiles.isError?<p className="p-4 text-destructive">Não foi possível consultar perfis.</p>:(profiles.data?.rows||[]).map(p=><div key={p.id} className="flex items-center justify-between gap-3 p-3"><button type="button" className="flex-1 text-left text-sm" onClick={()=>{if(validPaper(p.paper)){changePaper(p.paper);setProfile(p.id);setTab("editor");}}}>{p.name} · {p.paper.width} × {p.paper.height} mm</button>{canEdit&&<AdminIconButton ariaLabel="Arquivar perfil" onClick={()=>void archive("union_printer_profiles",p.id)}><Archive size={15}/></AdminIconButton>}</div>)}</div></AdminProgressiveTable></>}
 </div>;
}
export function QuickPrintDialog({onClose}:{onClose:()=>void}){
 return <AdminDialog open onClose={onClose} title="Impressão rápida" className="!max-w-[1040px]" bodyClassName="max-h-[75dvh] overflow-y-auto"><PrintCenterPage quick/></AdminDialog>;
}
