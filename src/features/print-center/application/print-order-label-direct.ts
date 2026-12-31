import {readOrderLabelLayout,renderServiceOrderLabel,specialOrderLabelLines,type ServiceOrderLabelOrder} from "@/features/orders/domain/order-label-print";
import {createElement,DEFAULT_PAPER,type LabelDesign,type LabelPaper} from "../domain/label-design";
import {resolveStationDestination,stationScopedServers,readPreferredPrinter,savePreferredPrinter,availableLabelPrinter,isMobilePrintClient,probeLocalPrintStation,type LocalStationProbe,type SharedPrinterServer} from "../domain/printer-preference";
import {renderLabelPrint} from "../presentation/LabelCanvas";
import {printerPaper,readBrowserLabelPaper} from "../domain/adaptive-label";
import {dispatchSharedLabel,fetchSharedPrinters} from "./shared-label-dispatch";
export async function printOrderLabelDirect(org:string,uid:string,order:ServiceOrderLabelOrder,choose?:(servers:SharedPrinterServer[])=>Promise<string|null>,numberMode:"both"|"external-only"="both",stationProbe?:Promise<LocalStationProbe>):Promise<boolean|"cancelled">{
 const [result,probe]=await Promise.all([fetchSharedPrinters(org).then(servers=>({servers,error:null as unknown})).catch(error=>({servers:[] as SharedPrinterServer[],error})),stationProbe??probeLocalPrintStation()]);
 if(result.error)throw result.error;
 const servers=result.servers,local=probe.station;
 // First use requires an explicit label-printer choice; never fall back to Windows.
 const saved=readPreferredPrinter(org,uid),mobile=isMobilePrintClient();
 let destination=resolveStationDestination(servers,saved,local,mobile);
 if(destination==="choose"){const own=stationScopedServers(servers,saved,local,mobile);const selected=choose?await choose(own):null;if(!selected)return "cancelled";destination=selected;}
 if(!availableLabelPrinter(stationScopedServers(servers,saved,local,mobile),destination))throw Error("Selecione uma impressora de etiquetas online na Central de impressão.");
 const [serverId,printer]=JSON.parse(destination);
 const job=buildOrderLabelJob({org,server:servers.find(s=>s.id===serverId),printer,order,numberMode});
 const number=String(order.os_number||"").trim();
 await dispatchSharedLabel({org,destination,servers,design:job.design,quantity:job.quantity,start:1,name:"Etiqueta OS "+number,values:{}});
 try{savePreferredPrinter(org,uid,destination);}catch{/* the job has already been sent */}
 return true;
}

// Conteúdo demonstrativo do teste: tudo o mais vem do mesmo caminho da impressão pela OS.
export const DEMO_LABEL_ORDER:ServiceOrderLabelOrder={os_number:"000000",external_os_number:"TESTE"};
/**
 * Papel, calibração, quantidade e desenho da etiqueta de OS para uma impressora.
 * A impressão pela OS, o teste e a pré-visualização passam por aqui.
 */
export function buildOrderLabelJob({org,server,printer,order,numberMode="both"}:{org:string;server:SharedPrinterServer|undefined;printer:string;order:ServiceOrderLabelOrder;numberMode?:"both"|"external-only"}){
 const layout=readOrderLabelLayout(org),basePaper={...DEFAULT_PAPER,width:layout.width,height:layout.height,gap:layout.gap,margin:layout.margin,offset:layout.verticalOffset};
 const paper=printerPaper(basePaper,server,printer);
 const design=buildOrderLabelDesign(order,{...paper,offset:layout.verticalOffset,horizontalOffset:0},numberMode);
 return {design,paper,quantity:Math.min(layout.quantity,paper.columns)};
}

export function buildOrderLabelDesign(order:ServiceOrderLabelOrder,paper:LabelPaper,numberMode:"both"|"external-only"="both"):LabelDesign{
 const number=String(order.os_number||"").trim();
 if(!number)throw Error("Esta OS não possui número para impressão.");
 const external=String(order.external_os_number||"").trim();
 const externalOnly=Boolean(external&&numberMode==="external-only");
 const fontScale=Math.max(.65,Math.min(4,paper.width/32,paper.height/23));
 const elements:LabelDesign["elements"]=[];
 const add=(value:string,y:number,h:number,font:number)=>elements.push({...createElement("text",paper),value,x:1,y,w:paper.width-2,h,font:Math.max(4,Math.min(72,font*fontScale,(paper.width-2)*72/(25.4*.58*Math.max(1,value.length)))),bold:true});
 const specialLines=specialOrderLabelLines(order,paper.width,paper.height);
 if(specialLines.length)specialLines.forEach((line,i)=>elements.push({...createElement("text",paper),value:line.value,x:1,y:line.y,w:paper.width-2,h:line.h,font:line.font,bold:true}));
 else if(externalOnly)add(external,1,paper.height-2,17);
 else if(external){add("OS "+number,1,paper.height*.55,17);add(external,paper.height*.59,paper.height*.36,13);}
 else add("OS "+number,1,paper.height-2,17);
 return {paper,elements};
}
export function renderOrderLabelForBrowser(popup:Window,org:string,order:ServiceOrderLabelOrder,numberMode:"both"|"external-only"="both"){
 const paper=readBrowserLabelPaper(org);
 if(!paper){renderServiceOrderLabel(popup,order,undefined,numberMode,org);return;}
 renderLabelPrint(popup,buildOrderLabelDesign(order,paper,numberMode),Math.min(readOrderLabelLayout(org).quantity,paper.columns),1,[],{},true);
}
