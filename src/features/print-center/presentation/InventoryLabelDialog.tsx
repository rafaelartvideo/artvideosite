import {useState,useMemo,useRef} from "react";
import {useQuery} from "@tanstack/react-query";
import {Printer,RefreshCw,Settings2} from "lucide-react";
import {AdminDialog,AdminButton,AdminIconButton} from "@/shared/ui/admin/AdminLayout";
import {AdminSelect,FInput} from "@/shared/ui/admin/AdminFormControls";
import {LoadingState,notifyAdmin} from "@/shared/ui/admin/AdminFeedback";
import {systemErrorMessage} from "@/shared/domain/error-message";
import {useAuth} from "@/lib/auth";
import {listProductVariations} from "@/features/products/infrastructure/product-variations.repository";
import {readOrderLabelLayout} from "@/features/orders/domain/order-label-print";
import {openPrintWindow} from "@/features/documents/domain/order-print-document";
import {inventoryLabelSeed,inventoryLabelDesign} from "../domain/inventory-label";
import {printerPaper,safePrintDesign,readBrowserLabelPaper} from "../domain/adaptive-label";
import {DEFAULT_PAPER,validDesign} from "../domain/label-design";
import {resolveStationDestination,detectLocalPrintStation,isMobilePrintClient,printerOptions,readPreferredPrinter,savePreferredPrinter,availableSharedPrinter,isUnavailableQueueRejection,canRememberStationPrinter} from "../domain/printer-preference";
import {dispatchSharedLabel,recordBrowserLabel,fetchSharedPrinters} from "../application/shared-label-dispatch";
import {usePrintServers} from "./PrintServersPanel";
import {LabelCanvas,renderLabelPrint} from "./LabelCanvas";
import {PrintCenterPage} from "./PrintCenterPage";

export function InventoryLabelDialog({organizationId,product,products,onClose}:{organizationId:string;product:any;products:any[];onClose:()=>void}){
 const {activeOrganizationId,user,hasPermission,hasModule}=useAuth();
 const uid=user?.id||"";
 const allowed=!!uid&&activeOrganizationId===organizationId&&hasModule("documents")&&hasPermission("documents.print");
 const [selectedId,setSelectedId]=useState(String(product.id));
 const [quantity,setQuantity]=useState(1),[start,setStart]=useState(1),[advanced,setAdvanced]=useState(false),[busy,setBusy]=useState(false);
 const inFlight=useRef(false);
 const [saved,setSaved]=useState(()=>readPreferredPrinter(organizationId,uid));
 const [selection,setSelection]=useState<string|null>(null);
 const family=useQuery({queryKey:["products","print-variation-family",organizationId,product.id],queryFn:()=>listProductVariations(organizationId,String(product.id)),enabled:allowed,staleTime:0,retry:false,refetchOnWindowFocus:false});
 const servers=usePrintServers(organizationId,uid,allowed);
 const station=useQuery({queryKey:["print-local-station",organizationId,uid],queryFn:()=>detectLocalPrintStation(false),enabled:allowed,staleTime:0,retry:false,refetchOnWindowFocus:false});
 const members=family.data||[];
 const selected=members.find(v=>v.product_id===selectedId);
 const catalogProduct=products.find(p=>String(p.id)===selectedId);
 const record=selected?{...(catalogProduct||{}),name:selected.name,sku:selected.sku||catalogProduct?.inventory?.sku||"",barcode:selected.barcode||""}:selectedId===String(product.id)?product:null;
 const seed=useMemo(()=>record?inventoryLabelSeed(record,selected?.variation_label||""):null,[record?.name,record?.sku,record?.inventory?.sku,record?.barcode,record?.manufacturer_code,record?.brands?.name,selected?.variation_label]);
 const localPaper=useMemo(()=>{const p=readOrderLabelLayout();return readBrowserLabelPaper(organizationId)??{...DEFAULT_PAPER,width:p.width,height:p.height,gap:p.gap,margin:p.margin,offset:p.verticalOffset};},[organizationId]);
 const options=printerOptions(servers.data||[]);
 const automatic=resolveStationDestination(servers.data||[],saved,station.data||null,isMobilePrintClient());
 const requested=selection??(automatic==="choose"?"none":automatic);
 const destination=servers.isPending||servers.isError?requested:requested!=="browser"&&requested!=="none"&&!availableSharedPrinter(servers.data||[],requested)?"browser":requested;
 const chosen=options.find(x=>x.value===destination);
 const browser=destination==="browser";
 const paper=useMemo(()=>{if(!chosen)return localPaper;const [id,printer]=JSON.parse(chosen.value);return printerPaper(localPaper,servers.data?.find(s=>s.id===id),printer);},[chosen?.value,servers.data,localPaper]);
 const design=useMemo(()=>seed?inventoryLabelDesign(paper,seed.values):null,[paper,seed]);
 const valid=allowed&&!family.isPending&&!family.isError&&!!seed?.values.sku&&!!design&&validDesign(design,seed.values)&&Number.isInteger(quantity)&&quantity>=1&&quantity<=90&&Number.isInteger(start)&&start>=1&&start<=paper.columns;
 const canPrint=valid&&!busy&&!station.isPending&&!servers.isPending&&(browser||(!servers.isPending&&!servers.isError&&!!chosen?.online&&Math.ceil((quantity+start-1)/paper.columns)<=30));
 const print=async()=>{
  if(!canPrint||!seed||!design||inFlight.current)return;
  inFlight.current=true;setBusy(true);
  let popup:Window|null=null;
  try{
   // Re-check the local station at dispatch time; a cached detection must not redirect to another PC.
   const mobile=isMobilePrintClient();
   const localCheck=!selection&&!mobile?await Promise.all([fetchSharedPrinters(organizationId),detectLocalPrintStation()]):null;
   const actual=selection??(localCheck?resolveStationDestination(localCheck[0],saved,localCheck[1],false):destination);
   if(actual==="choose"||actual==="none"){notifyAdmin("Selecione a impressora deste computador.","error");return;}
   const useBrowser=actual==="browser";
   if(useBrowser){popup=openPrintWindow();if(!popup)throw Error("Permita pop-ups para imprimir.");const localDesign=inventoryLabelDesign(localPaper,seed.values),localStart=Math.min(start,localPaper.columns);await recordBrowserLabel({org:organizationId,design:localDesign,quantity,start:localStart,name:seed.name,values:seed.values});renderLabelPrint(popup,localDesign,quantity,localStart,[],seed.values);notifyAdmin("Prévia preparada.","success");}
   else{
    try{await dispatchSharedLabel({org:organizationId,destination:actual,servers:servers.data||[],design:inventoryLabelDesign(localPaper,seed.values),quantity,start,name:seed.name,values:seed.values,inventory:true});notifyAdmin("Etiqueta enviada ao servidor de impressão.","success");}
    catch(error){
     if(!isUnavailableQueueRejection(error))throw error;
     popup=openPrintWindow();if(!popup)throw Error("Permita pop-ups para imprimir.");
     const localDesign=inventoryLabelDesign(localPaper,seed.values),localStart=Math.min(start,localPaper.columns);
     await recordBrowserLabel({org:organizationId,design:localDesign,quantity,start:localStart,name:seed.name,values:seed.values});
     renderLabelPrint(popup,localDesign,quantity,localStart,[],seed.values);
    }
   }
   onClose();
  }catch(e){popup?.close();notifyAdmin(systemErrorMessage(e,"Não foi possível imprimir a etiqueta."),"error");}finally{inFlight.current=false;setBusy(false);}
 };
 const canRemember=canRememberStationPrinter(destination,station.data||null,isMobilePrintClient());
 const remember=()=>{if(!canRemember)return;try{savePreferredPrinter(organizationId,uid,destination);setSaved(destination);notifyAdmin("Impressora padrão salva neste navegador.","success");}catch{notifyAdmin("Não foi possível salvar a preferência.","error");}};
 const variantPicker=members.length>1&&<div><label className="mb-1 block text-xs font-semibold text-muted-foreground">Produto / variante</label><AdminSelect disabled={busy} value={selectedId} onValueChange={setSelectedId} options={members.map(v=>({value:v.product_id,label:(v.is_parent?"Principal":v.variation_label||v.name)+" · "+(v.sku||"Sem SKU")+(v.is_active?"":" · Inativo")}))}/></div>;
 return <AdminDialog open onClose={()=>{if(!busy)onClose();}} closable={!busy} minimizable={!busy} title={advanced?"Editar etiqueta":"Imprimir etiqueta"} description={product.name} className={advanced?"!max-w-[1040px]":"!max-w-[540px]"} bodyClassName="space-y-4" headerActions={seed&&<AdminIconButton ariaLabel={advanced?"Voltar à impressão rápida":"Editar modelo da etiqueta"} disabled={busy} onClick={()=>setAdvanced(v=>!v)}><Settings2 size={16}/></AdminIconButton>} footer={advanced?undefined:<div className="flex w-full items-center justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={onClose}>Cancelar</AdminButton><AdminButton disabled={!canPrint} onClick={()=>void print()}><Printer size={15}/>{busy?"Enviando...":"Imprimir"}</AdminButton></div>}>
 {!allowed?<p className="p-4 text-center text-sm text-muted-foreground">Sem permissão de impressão nesta empresa.</p>:family.isPending?<LoadingState text="Consultando variações do produto..."/>:family.isError?<div className="space-y-3 text-center"><p className="text-sm text-destructive">Não foi possível consultar as variantes.</p><AdminButton variant="secondary" onClick={()=>void family.refetch()}>Tentar novamente</AdminButton></div>:<>
 {variantPicker}
 {!seed?.values.sku||!design?<p className="text-sm text-muted-foreground">Este item não possui SKU. Complete o cadastro antes de imprimir.</p>:advanced?<PrintCenterPage key={organizationId+":"+selectedId} quick initialLabel={seed}/>:<>
 <div className="rounded-lg border border-border bg-muted/30 p-4"><div className="mx-auto w-full max-w-[210px] overflow-hidden rounded-sm border border-border bg-white" style={{aspectRatio:paper.width+"/"+paper.height}}><LabelCanvas design={safePrintDesign(design,seed.values)} values={seed.values}/></div><p className="mt-2 text-center text-xs text-muted-foreground">{paper.width} × {paper.height} mm · SKU {seed.values.sku}</p></div>
 <div className="grid grid-cols-2 gap-3"><FInput label="Quantidade" type="number" min={1} max={90} value={quantity} disabled={busy} onChange={e=>setQuantity(Number(e.target.value))}/><FInput label="Posição inicial" type="number" min={1} max={paper.columns} value={start} disabled={busy} onChange={e=>setStart(Number(e.target.value))}/></div>
 <div className="space-y-2"><div className="flex items-center justify-between"><label className="text-xs font-semibold text-muted-foreground">Impressora</label><AdminIconButton ariaLabel="Atualizar impressoras" disabled={busy||servers.isFetching} onClick={()=>{void servers.refetch();void station.refetch();}}><RefreshCw size={14}/></AdminIconButton></div>
 <AdminSelect disabled={busy||servers.isPending||station.isPending} value={destination} onValueChange={v=>{setSelection(v);setStart(1);}} options={[{value:"none",label:servers.isPending||station.isPending?"Consultando impressoras...":"Selecionar impressora"},{value:"browser",label:"Imprimir pelo navegador"},...options.filter(o=>o.online).map(o=>({value:o.value,label:o.label})),...(destination!=="none"&&!browser&&!chosen?[{value:destination,label:"Impressora padrão indisponível"}]:[])]}/>
 {chosen?.online?<div className="flex items-center justify-between gap-2 text-xs"><span className="text-emerald-600 font-semibold">{station.data?.serverId===JSON.parse(chosen.value)[0]?"Impressora deste computador":"Servidor conectado"}</span>{canRemember&&saved!==destination&&<button type="button" disabled={busy} onClick={remember} className="font-semibold text-primary">Usar como padrão</button>}</div>:!browser&&!servers.isPending&&<p className="text-xs text-muted-foreground">{servers.isError?"Falha ao consultar impressoras. Atualize a lista.":destination==="none"?"Selecione o destino da impressão.":"Servidor indisponível. Confira o agente."}</p>}
 </div>
 </>}
 </>}
 </AdminDialog>;
}
