export type SharedPrinterServer={id:string;name:string;enabled:boolean;last_seen_at:string|null;printers:string[]};
export const serverOnline=(s:SharedPrinterServer)=>s.enabled&&!!s.last_seen_at&&Date.now()-new Date(s.last_seen_at).getTime()<7*60*1000;
const key=(org:string,uid:string)=>"union-print-destination:"+org+":"+uid;
export function readPreferredPrinter(org:string,uid:string):string{
 try{const v=localStorage.getItem(key(org,uid));if(!v)return "none";const p=JSON.parse(v);return Array.isArray(p)&&p.length===2&&p.every(x=>typeof x==="string"&&x.length>0)?JSON.stringify(p):"none";}catch{return "none";}
}
export function savePreferredPrinter(org:string,uid:string,value:string){if(value==="none")localStorage.removeItem(key(org,uid));else localStorage.setItem(key(org,uid),value);}
export function printerOptions(servers:SharedPrinterServer[]){return servers.filter(s=>s.enabled).flatMap(s=>s.printers.map(p=>({value:JSON.stringify([s.id,p]),label:s.name+" · "+p,online:serverOnline(s)})));}
export function defaultSharedPrinter(servers:SharedPrinterServer[],saved:string):string{
 if(saved!=="none")return saved;
 const options=printerOptions(servers);
 return options.length===1?options[0].value:"none";
}

// A missing/disabled/offline preferred destination falls back to the OS print dialog,
// never silently to a different shared printer.
export function availableSharedPrinter(servers:SharedPrinterServer[],destination:string):boolean{
 return printerOptions(servers).some(p=>p.value===destination&&p.online);
}
export function resolveLabelDestination(servers:SharedPrinterServer[],saved:string):string{
 const destination=defaultSharedPrinter(servers,saved);
 return availableSharedPrinter(servers,destination)?destination:"browser";
}
export function isUnavailableQueueRejection(error:unknown):boolean{
 if(!error||typeof error!=="object")return false;
 const e=error as {code?:string;message?:string};
 // Only a definite PostgreSQL rejection before INSERT is safe for fallback.
 return e.code==="P0001"&&(e.message==="Printer unavailable"||e.message==="Print server offline");
}
