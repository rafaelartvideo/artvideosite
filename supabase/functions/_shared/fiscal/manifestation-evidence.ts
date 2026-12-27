import { SaxesParser } from "npm:saxes@6.0.0";
import { validNfeKey } from "./recipient-manifestation.mjs";

const kinds=new Set([210200,210210,210220,210240]);
export type ManifestationEvidence={id:string;manifestation:number;state:"authorized"|"captured_unverified";protocol:string|null;created_at:string;updated_at:string;provider_http:null;source:"sefaz"};
// Only the exact request and linked authorization in a verified production event
// are evidence. Never infer recipient or authorization from the capture key alone.
export function parseManifestationEvent(xml:string,cnpj:string,key:string,kind:number){
 if(!validNfeKey(key)||!kinds.has(kind)||!/^\d{14}$/.test(cnpj)||/<!DOCTYPE|<!ENTITY/i.test(xml))return null;
 const values=new Map<string,string>(),stack:{name:string;text:string}[]=[];
 let invalid=false;
 const p=new SaxesParser({xmlns:true});
 p.on("error",()=>{invalid=true;});
 p.on("opentag",tag=>{if(stack.length>=80)throw Error("XML_DEPTH");stack.push({name:tag.local,text:""});});
 const append=(t:string)=>{if(stack.length){const n=stack[stack.length-1];if(n.text.length<512)n.text=(n.text+t).slice(0,512);}};
 p.on("text",append);p.on("cdata",append);
 p.on("closetag",()=>{const path=stack.map(n=>n.name).join("/"),n=stack.pop();if(n?.text.trim()){if(values.has(path))invalid=true;values.set(path,n.text.trim());}});
 try{p.write(xml).close();}catch{return null;}
 if(invalid)return null;
 const event="procEventoNFe/evento/infEvento/",ret="procEventoNFe/retEvento/infEvento/";
 const get=(path:string)=>{const matches=[...values].filter(([k])=>k===path||k.endsWith("/"+path));return matches.length===1?matches[0][1]:null;};
 if(get(event+"tpAmb")!=="1"||get(ret+"tpAmb")!=="1"||get(event+"CNPJ")!==cnpj||
  get(event+"chNFe")!==key||get(ret+"chNFe")!==key||get(event+"tpEvento")!==String(kind)||get(ret+"tpEvento")!==String(kind)||
  get(event+"nSeqEvento")!==get(ret+"nSeqEvento")||!get(event+"nSeqEvento")||get(ret+"cStat")!=="135")return null;
 const dest=get(ret+"CNPJDest");if(dest&&dest!==cnpj)return null;
 const protocol=get(ret+"nProt"),date=get(ret+"dhRegEvento");
 if(!protocol||!/^\d{15}$/.test(protocol)||!date||!Number.isFinite(Date.parse(date)))return null;
 return {protocol,date};
}
type Scope={id:string;organization_id:string;account_id:string;cnpj:string};
export async function readManifestationEvidence(admin:any,b:Scope,keys:string[]){
 const safe=[...new Set(keys.filter(validNfeKey))];
 const out:Record<string,ManifestationEvidence[]>={};
 for(const key of safe)out[key]=[];
 for(let offset=0;offset<safe.length;offset+=20){
  const batch=safe.slice(offset,offset+20);
  const result=await admin.from("fiscal_captured_documents")
   .select("id,fiscal_key,storage_key,sha256,captured_at")
   .eq("organization_id",b.organization_id).eq("binding_id",b.id).eq("account_id",b.account_id).eq("cnpj",b.cnpj).eq("document_type","eventonfe")
   .or(batch.map(key=>"fiscal_key.like.evento-"+key+"-2102*").join(","))
   .limit(101);
  if(result.error||result.data.length>100)throw Error("FISCAL_MANIFESTATION_EVIDENCE_UNAVAILABLE");
  const candidates=result.data.filter((row:any)=>{const parts=row.fiscal_key.split("-");return parts.length===4&&batch.includes(parts[1])&&kinds.has(Number(parts[2]));});
  for(let i=0;i<candidates.length;i+=4)await Promise.all(candidates.slice(i,i+4).map(async(row:any)=>{
   const [,key,code]=row.fiscal_key.split("-"),kind=Number(code);
   const entry:ManifestationEvidence={id:row.id,manifestation:kind,state:"captured_unverified",protocol:null,created_at:row.captured_at,updated_at:row.captured_at,provider_http:null,source:"sefaz"};
   try{
    const original=await admin.storage.from("fiscal-originals").download(row.storage_key);
    if(!original.error&&original.data&&original.data.size<=1024*1024){
     const xml=await original.data.text();
     const sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(xml))),b=>b.toString(16).padStart(2,"0")).join("");
     const verified=sha===row.sha256?parseManifestationEvent(xml,b.cnpj,key,kind):null;
     if(verified){entry.state="authorized";entry.protocol=verified.protocol;entry.created_at=verified.date;entry.updated_at=verified.date;}
    }
   }catch{/* Unknown evidence blocks another transmission rather than guessing. */}
   out[key].push(entry);
  }));
 }
 return out;
}
