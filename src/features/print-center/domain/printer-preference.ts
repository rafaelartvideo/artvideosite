export type SharedPrinterServer={id:string;workstation_id?:string|null;name:string;enabled:boolean;last_seen_at:string|null;printers:string[];printer_offsets?:Record<string,number>;printer_media?:Record<string,import("./adaptive-label").PrinterMedia>};
export const serverOnline=(s:SharedPrinterServer)=>s.enabled&&!!s.last_seen_at&&Date.now()-new Date(s.last_seen_at).getTime()<7*60*1000;
const key=(org:string,uid:string)=>"union-print-destination:"+org+":"+uid;
export function readPreferredPrinter(org:string,uid:string):string{
 try{const v=localStorage.getItem(key(org,uid));if(!v)return "none";const p=JSON.parse(v);return Array.isArray(p)&&p.length===2&&p.every(x=>typeof x==="string"&&x.length>0)?JSON.stringify(p):"none";}catch{return "none";}
}
export function savePreferredPrinter(org:string,uid:string,value:string){if(value==="none")localStorage.removeItem(key(org,uid));else localStorage.setItem(key(org,uid),value);}
export function printerOptions(servers:SharedPrinterServer[]){return servers.filter(s=>s.enabled).flatMap(s=>s.printers.map(p=>({value:JSON.stringify([s.id,p]),label:s.name+" · "+p,online:serverOnline(s)})));}
export function defaultSharedPrinter(servers:SharedPrinterServer[],saved:string):string{
 // A company-wide singleton is not evidence that the printer is local.
 return saved!=="none"?saved:"none";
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

export type LocalPrintStation={serverId:string;printer:string|null};
export function isMobilePrintClient(){return typeof navigator!=="undefined"&&(/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1));}
export type LocalStationProbe={station:LocalPrintStation|null;reason:"connected"|"mobile"|"permission"|"unavailable"|"timeout"|"unpaired"|"invalid"};
export async function localPrintPermission():Promise<PermissionState|null>{
 if(typeof navigator==="undefined"||!navigator.permissions?.query)return null;
 for(const name of ["loopback-network","local-network-access"]){
  try{return (await navigator.permissions.query({name:name as PermissionName})).state;}catch{/* browsers without LNA */}
 }
 return null;
}
export async function probeLocalPrintStation(interactive=true):Promise<LocalStationProbe>{
 const absent=(reason:LocalStationProbe["reason"]):LocalStationProbe=>({station:null,reason});
 if(isMobilePrintClient())return absent("mobile");
 // Do not open a permission prompt during background rendering. The print click
 // and the explicit Central button can request permission and wait for the answer.
 const permission=await localPrintPermission();
 if(permission==="denied"||(!interactive&&permission==="prompt"))return absent("permission");
 const controller=new AbortController();
 const timeout=setTimeout(()=>controller.abort(),interactive&&permission!=="granted"?20000:4500);
 try{
  const options:RequestInit&{targetAddressSpace:"loopback"}={cache:"no-store",signal:controller.signal,targetAddressSpace:"loopback",credentials:"omit"};
  const response=await fetch("http://127.0.0.1:17631/station",options);
  if(!response.ok)return absent("unavailable");
  const data=await response.json();
  if(data===null)return absent("unpaired");
  if(!data||typeof data!=="object")return absent("invalid");
  const serverId=data.serverId??data.ServerId,printer=data.printer??data.Printer;
  if(typeof serverId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(serverId))return absent("invalid");
  return {station:{serverId:serverId.toLowerCase(),printer:typeof printer==="string"?printer:null},reason:"connected"};
 }catch{
  if(controller.signal.aborted)return absent("timeout");
  if(await localPrintPermission()==="denied")return absent("permission");
  return absent("unavailable");
 }finally{clearTimeout(timeout);}
}
export async function detectLocalPrintStation(interactive=true):Promise<LocalPrintStation|null>{
 return (await probeLocalPrintStation(interactive)).station;
}
export function localPrintProbeMessage(reason:LocalStationProbe["reason"]):string{
 switch(reason){
  case "permission":return "Permita o acesso à rede de loopback/local nas configurações deste site e tente identificar o agente novamente.";
  case "timeout":return "O agente local não respondeu a tempo. Confira a permissão de rede local e se o Union World Agent está aberto.";
  case "unpaired":return "Agente encontrado, mas a impressão ainda não está conectada. Confira o módulo de impressão no Union World Agent.";
  case "invalid":return "O agente local não informou uma estação válida. Verifique a versão e configuração.";
  case "unavailable":return "Agente local não identificado. Confira se o agente está aberto e atualizado.";
  default:return "";
 }
}
export function resolveStationDestination(servers:SharedPrinterServer[],saved:string,local:LocalPrintStation|null,mobile=false):string{
 const available=printerOptions(servers).filter(p=>p.online);
 // Mobile devices have no local agent; a saved mobile preference or explicit choice is intentional.
 if(mobile){
  if(saved!=="none")return available.some(p=>p.value===saved)?saved:"browser";
  return available.length?"choose":"browser";
 }
 // A desktop may auto-print ONLY to a positively identified local station.
 // Missing, disabled, foreign or offline agent: use the Windows/browser print dialog.
 if(!local)return "browser";
 const own=available.filter(p=>JSON.parse(p.value)[0]===local.serverId);
 if(!own.length)return "browser";
 if(own.some(p=>p.value===saved))return saved;
 const preferred=own.find(p=>JSON.parse(p.value)[1]===local.printer);
 if(preferred)return preferred.value;
 return own.length===1?own[0].value:"choose";
}

// A deliberately chosen browser/user/company default can use the HTTPS queue
// when loopback is blocked. Never infer a station from an online server alone.
export function resolveQuickPrintDestination(servers:SharedPrinterServer[],saved:string,local:LocalPrintStation|null,mobile=false):string{
 if(local||mobile)return resolveStationDestination(servers,saved,local,mobile);
 if(saved!=="none")return availableSharedPrinter(servers,saved)?saved:"browser";
 return printerOptions(servers).some(p=>p.online)?"choose":"browser";
}

// A configured physical-printer offset replaces the legacy/model offset, not adds to it.
// Keep the original design in history and templates; only calibrate the outgoing raster.
export function calibratedLabelDesign<T extends {paper:{offset:number}}>(design:T,server:SharedPrinterServer,printer:string):T{
 const offsets=server.printer_offsets;
 const value=offsets&&Object.prototype.hasOwnProperty.call(offsets,printer)?offsets[printer]:undefined;
 return typeof value==="number"&&Number.isFinite(value)&&value>=-5&&value<=5
  ? {...design,paper:{...design.paper,offset:value}} : design;
}

export function canRememberStationPrinter(destination:string,local:LocalPrintStation|null,mobile=false):boolean{
 if(destination==="none"||destination==="browser")return false;
 try{const pair=JSON.parse(destination);return Array.isArray(pair)&&pair.length===2&&typeof pair[0]==="string"&&typeof pair[1]==="string"&&(mobile||!!local&&pair[0]===local.serverId);}catch{return false;}
}

