// Keep the customer-facing text snapshot readable by every existing RPC, PDF
// and client. Exact catalogue labels use one line per choice.
export const NOTE_PREFIX="Observação: ";
export const COMPONENT_SEPARATOR=" — ";
export function uniqueCatalogEntries(entries,kind,{includeInactive=false}={}){
 const map=new Map();
 const priority={generic:0,official:1,company:2};
 for(const entry of entries.filter(e=>e.kind===kind&&(includeInactive||e.is_active))){
  const key=entry.label.trim().toLocaleLowerCase("pt-BR");
  const prev=map.get(key);
  if(!prev||Number(entry.is_active)>Number(prev.is_active)||(entry.is_active===prev.is_active&&priority[entry.source]>priority[prev.source]))map.set(key,entry);
 }
 return [...map.values()].sort((a,b)=>a.label.localeCompare(b.label,"pt-BR"));
}
export function parseTechnicalCatalogText(value,entries,kind){
 const options=uniqueCatalogEntries(entries,kind,{includeInactive:true});
 const components=uniqueCatalogEntries(entries,"component",{includeInactive:true});
 const selected=[],notes=[];
 let inNote=false;
 for(const original of String(value||"").split("\n")){
  if(inNote){notes.push(original);continue;}
  if(original.startsWith(NOTE_PREFIX)){inNote=true;notes.push(original.slice(NOTE_PREFIX.length));continue;}
  const line=original.trim();if(!line)continue;
  const [label,component,...rest]=line.split(COMPONENT_SEPARATOR);
  const item=options.find(x=>x.label===label);
  const valid=kind==="diagnosis"?item&&!component:item&&!rest.length&&
   (component?components.some(x=>x.label===component):!item.requires_component);
  if(valid){if(!selected.includes(line))selected.push(line);}
  else notes.push(original);
 }
 return {selected,note:notes.join("\n")};
}
export function formatTechnicalCatalogText(selected,note){
 const clean=String(note||"");
 return [...new Set(selected),...(clean.trim()?[NOTE_PREFIX+clean]:[])].join("\n");
}
export function appendTechnicalNote(value,note,maxLength=Infinity){
 const lines=String(value||"").split("\n");
 const marker=lines.findIndex(x=>x.startsWith(NOTE_PREFIX));
 const prefix=(marker<0?lines:lines.slice(0,marker)).filter(Boolean).join("\n");
 const base=prefix?prefix+"\n"+NOTE_PREFIX:NOTE_PREFIX;
 if(!String(note||"").trim())return prefix;
 return base.length>=maxLength?String(value||""):base+String(note).slice(0,maxLength-base.length);
}
export function hasTechnicalContent(value){
 return String(value||"").split(NOTE_PREFIX)[0].trim().length>0;
}
