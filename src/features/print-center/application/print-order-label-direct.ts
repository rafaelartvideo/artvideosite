import {readOrderLabelLayout} from "@/features/orders/domain/order-label-print";
import {createElement,DEFAULT_PAPER,type LabelDesign} from "../domain/label-design";
import {resolveLabelDestination,readPreferredPrinter,isUnavailableQueueRejection} from "../domain/printer-preference";
import {dispatchSharedLabel,fetchSharedPrinters} from "./shared-label-dispatch";
export async function printOrderLabelDirect(org:string,uid:string,order:{os_number?:string|number|null;external_os_number?:string|number|null}):Promise<boolean>{
 const servers=await fetchSharedPrinters(org);
 const destination=resolveLabelDestination(servers,readPreferredPrinter(org,uid));
 if(destination==="browser")return false;
 const layout=readOrderLabelLayout(),paper={...DEFAULT_PAPER,width:layout.width,height:layout.height,gap:layout.gap,margin:layout.margin,offset:layout.verticalOffset};
 const number=String(order.os_number||"").trim();
 if(!number)throw Error("Esta OS não possui número para impressão.");
 const external=String(order.external_os_number||"").trim();
 const externalOnly=external?window.confirm("Imprimir somente a OS externa?\nOK: somente externa. Cancelar: interna e externa."):false;
 const elements:LabelDesign["elements"]=[];
 const add=(value:string,y:number,h:number,font:number)=>elements.push({...createElement("text",paper),value,x:1,y,w:paper.width-2,h,font:Math.max(4,Math.min(font,(paper.width-2)*72/(25.4*.58*Math.max(1,value.length)))),bold:true});
 if(externalOnly)add(external,1,paper.height-2,17);
 else if(external){add("OS "+number,1,paper.height*.55,17);add(external,paper.height*.59,paper.height*.36,13);}
 else add("OS "+number,1,paper.height-2,17);
 try{await dispatchSharedLabel({org,destination,servers,design:{paper,elements},quantity:layout.quantity,start:1,name:"Etiqueta OS "+number,values:{}});}
 catch(error){if(isUnavailableQueueRejection(error))return false;throw error;}
 return true;
}
