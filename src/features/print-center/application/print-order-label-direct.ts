import {readOrderLabelLayout,renderServiceOrderLabel,specialOrderLabelLines,type ServiceOrderLabelOrder} from "@/features/orders/domain/order-label-print";
import {createElement,DEFAULT_PAPER,type LabelDesign,type LabelPaper} from "../domain/label-design";
import {resolveStationDestination,readPreferredPrinter,isUnavailableQueueRejection,isMobilePrintClient,probeLocalPrintStation,localPrintProbeMessage,type LocalStationProbe,type SharedPrinterServer} from "../domain/printer-preference";
import {renderLabelPrint} from "../presentation/LabelCanvas";
import {printerPaper,readBrowserLabelPaper} from "../domain/adaptive-label";
import {dispatchSharedLabel,fetchSharedPrinters} from "./shared-label-dispatch";
export async function printOrderLabelDirect(org:string,uid:string,order:ServiceOrderLabelOrder,choose?:(servers:SharedPrinterServer[])=>Promise<string|null>,numberMode:"both"|"external-only"="both",stationProbe?:Promise<LocalStationProbe>,onDetectionIssue?:(message:string)=>void):Promise<boolean|"cancelled">{
 const [result,probe]=await Promise.all([fetchSharedPrinters(org).then(servers=>({servers,error:null as unknown})).catch(error=>({servers:[] as SharedPrinterServer[],error})),stationProbe??probeLocalPrintStation()]);
 if(result.error&&probe.station)throw result.error;
 const servers=result.servers,local=probe.station;
 if(!local&&servers.some(s=>s.enabled)&&["permission","timeout","unpaired","invalid"].includes(probe.reason))onDetectionIssue?.(localPrintProbeMessage(probe.reason));
 let destination=resolveStationDestination(servers,readPreferredPrinter(org,uid),local,isMobilePrintClient());
 if(destination==="choose"){const selected=choose?await choose(servers):null;if(!selected)return "cancelled";destination=selected;}
 if(destination==="browser")return false;
 const layout=readOrderLabelLayout(),basePaper={...DEFAULT_PAPER,width:layout.width,height:layout.height,gap:layout.gap,margin:layout.margin,offset:layout.verticalOffset};
 const [serverId,printer]=JSON.parse(destination);
 const paper=printerPaper(basePaper,servers.find(s=>s.id===serverId),printer);
 const design=buildOrderLabelDesign(order,{...paper,offset:layout.verticalOffset,horizontalOffset:0},numberMode);
 const number=String(order.os_number||"").trim();
 try{await dispatchSharedLabel({org,destination,servers,design,quantity:Math.min(layout.quantity,paper.columns),start:1,name:"Etiqueta OS "+number,values:{}});}
 catch(error){if(isUnavailableQueueRejection(error))return false;throw error;}
 return true;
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
 if(!paper){renderServiceOrderLabel(popup,order,undefined,numberMode);return;}
 renderLabelPrint(popup,buildOrderLabelDesign(order,paper,numberMode),Math.min(readOrderLabelLayout().quantity,paper.columns),1,[],{},true);
}
