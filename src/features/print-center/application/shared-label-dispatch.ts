import {supabase} from "@/lib/supabase";
import {rasterizeLabelPages} from "../presentation/LabelCanvas";
import {type LabelDesign} from "../domain/label-design";
import {inventoryLabelDesign} from "../domain/inventory-label";
import {preparePrinterLabel} from "../domain/adaptive-label";
import {serverOnline,isDocumentPrinter,isReceiptPrinter,isVirtualPrinter,type SharedPrinterServer} from "../domain/printer-preference";
const db=supabase as any;
export async function fetchSharedPrinters(org:string):Promise<SharedPrinterServer[]>{
 const legacyFields="id,name,enabled,last_seen_at,printers,printer_offsets,printer_media";
 const fields=legacyFields+",workstation_id";
 let {data,error}=await db.from("union_print_servers").select(fields+",default_label_printer,default_document_printer,default_receipt_printer").eq("organization_id",org).eq("archived",false).order("name").limit(100);
 // Compatibility during the migration rollout, without masking unrelated failures.
 if(error?.code==="42703"||error?.code==="PGRST204"){({data,error}=await db.from("union_print_servers").select(fields+",default_label_printer").eq("organization_id",org).eq("archived",false).order("name").limit(100));}
 if(error?.code==="42703"||error?.code==="PGRST204"){({data,error}=await db.from("union_print_servers").select(fields).eq("organization_id",org).eq("archived",false).order("name").limit(100));}
 if(error?.code==="42703"||error?.code==="PGRST204"){({data,error}=await db.from("union_print_servers").select(legacyFields).eq("organization_id",org).eq("archived",false).order("name").limit(100));}
 if(error?.code==="42703"||error?.code==="PGRST204"){({data,error}=await db.from("union_print_servers").select(legacyFields).eq("organization_id",org).order("name").limit(100));}
 if(error)throw error;return (data||[]) as SharedPrinterServer[];
}
export async function dispatchSharedLabel({org,destination,design,quantity,start,name,values,batch=[],inventory=false,labelOnly=true}:{org:string;destination:string;servers:SharedPrinterServer[];design:LabelDesign;quantity:number;start:number;name:string;values:Record<string,string>;batch?:Record<string,string>[];inventory?:boolean;labelOnly?:boolean}){
 if(destination==="none")throw Error("Selecione uma impressora compartilhada.");
 const [id,printer]=JSON.parse(destination);
 const fresh=await fetchSharedPrinters(org);
 const server=fresh.find(s=>s.id===id&&serverOnline(s)&&s.printers.includes(printer));
 if(!server)throw Object.assign(new Error("Printer unavailable"),{code:"P0001"});
 if(isVirtualPrinter(printer))throw Error("Impressora virtual não aceita impressão direta.");
 if(labelOnly&&(isDocumentPrinter(server,printer)||isReceiptPrinter(server,printer)||server.default_document_printer===printer))throw Error("Esta impressora está configurada para documentos ou cupons. Selecione uma impressora de etiquetas.");
 const prepared=preparePrinterLabel(design,server,printer);
 const payload=await rasterizeLabelPages(inventory?inventoryLabelDesign(prepared.paper,values):prepared,quantity,start,batch,values);
 const dispatchId=crypto.randomUUID();
 const {error}=await db.from("union_print_jobs").insert({organization_id:org,name:name.slice(0,100),printer_name:(server.name+" · "+printer).slice(0,100),quantity,start_position:start,design,variables:values,batch,dispatch_id:dispatchId});
 if(error)throw error;
 const {error:queueError}=await db.rpc("queue_union_print_dispatch",{p_organization_id:org,p_server_id:id,p_printer:printer,p_width_mm:payload.width,p_height_mm:payload.height,p_pages:payload.pages,p_request_id:dispatchId});
 if(queueError)throw queueError;
 return dispatchId;
}

export async function recordBrowserLabel({org,design,quantity,start,name,values}:{org:string;design:LabelDesign;quantity:number;start:number;name:string;values:Record<string,string>}){
 const {error}=await db.from("union_print_jobs").insert({organization_id:org,name:name.slice(0,100),printer_name:"Navegador",quantity,start_position:start,design,variables:values,batch:[],dispatch_id:null});
 if(error)throw error;
}
