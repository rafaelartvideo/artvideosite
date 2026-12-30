import { SaxesParser } from "npm:saxes@6.0.0";
import {createFiscontroleProvider} from "./fiscontrole-provider.mjs";
import {capturedMetadata} from "./captured-metadata.ts";
import {projectNfseIssueDetail,matchedNfseCancellationSequence} from "./nfe-admin-service.mjs";
import {portalUuid,resolvePortalIssuer,portalDetail,portalMatchesStored,portalStoredFile,normalizeNumber} from "./portal-issued-documents.mjs";
const scope=(q:any,b:any)=>q.eq("binding_id",b.id).eq("organization_id",b.organization_id).eq("account_id",b.account_id).eq("cnpj",b.cnpj);
function result(r:any){if(r.error)throw Error("FISCAL_PORTAL_PERSISTENCE_FAILED");return r.data;}
function issuedDate(xml:string){
 const stack:{name:string;value:string}[]=[];const dates=new Set<string>();let invalid=false;
 const parser=new SaxesParser({xmlns:true});
 parser.on("error",()=>{invalid=true;});
 parser.on("opentag",t=>{if(stack.length>=80)throw Error("XML_DEPTH");stack.push({name:t.local,value:""});});
 parser.on("text",t=>{if(stack.length&&stack[stack.length-1].value.length<80)stack[stack.length-1].value+=t.slice(0,80);});
 parser.on("closetag",()=>{const path=stack.map(t=>t.name).join("/"),v=stack.pop()?.value.trim()??"";
  if(/(?:^|\/)(?:InfNfse\/DataEmissao|infNFSe\/dhProc)$/.test(path)&&/^\d{4}-\d{2}-\d{2}(?:T| |$)/.test(v)&&Number.isFinite(Date.parse(v.slice(0,10)+"T00:00:00Z"))&&new Date(Date.parse(v.slice(0,10)+"T00:00:00Z")).toISOString().slice(0,10)===v.slice(0,10))dates.add(v.slice(0,10));
 });
 try{parser.write(xml).close();}catch{return null;}
 return !invalid&&dates.size===1?[...dates][0]:null;
}
export async function syncPortalIssued({admin,binding:b,account,token,limit=4,deadline=Date.now()+42000}:any){
 const company=await resolvePortalIssuer(admin,b,account);
 const provider=createFiscontroleProvider({token,timeoutMs:8000});
 const raw=await provider.emission({operation:"list",company,environment:1});
 if(!Array.isArray(raw?.notes)||raw.notes.length>200)throw Error("FISCAL_PORTAL_LIST_UNRECOGNIZED");
 const candidates=raw.notes.filter((r:any)=>portalUuid.test(r?.id??"")&&String(r.model).toUpperCase()==="NFSE"&&["authorized","cancelled"].includes(r.state)&&(r.company_id==null||Number(r.company_id)===company)&&(r.environment==null||Number(r.environment)===1));
 if(new Set(candidates.map((r:any)=>r.id)).size!==candidates.length)throw Error("FISCAL_PORTAL_LIST_UNRECOGNIZED");
 if(!candidates.length)return {listed:0,external:0,checked:0,saved:0,unverified:0};
 const ids=candidates.map((r:any)=>r.id);
 const [local,cache]=await Promise.all([
  scope(admin.from("fiscal_nfse_production_drafts").select("id,remote_id,state,remote_revision,official_number,access_key,protocol,payload,profile_id,profile_version,cancel_state,cancel_sequence,cancel_key,updated_at,session_revision,cnpj"),b).eq("external_company_id",company).in("remote_id",ids),
  scope(admin.from("fiscal_portal_issued_documents").select("*"),b).eq("external_company_id",company).eq("session_revision",account.session_revision).in("remote_id",ids)
 ]);
 const locals=result(local);
 const localIds=new Set(locals.map((r:any)=>r.remote_id)),byId=new Map(result(cache).map((r:any)=>[r.remote_id,r]));
 // Read-only remote observation: apply only a confirmed cancellation to the
 // existing local fiscal ledger. No provider writes or OS/financial changes.
 let crmCancelled=0;
 const cancelledIds=new Set(candidates.filter((r:any)=>r.state==="cancelled").map((r:any)=>r.id));
 for(const row of locals.filter((r:any)=>r.state==="authorized"&&r.session_revision===account.session_revision&&cancelledIds.has(r.remote_id)).slice(0,2)){
  if(Date.now()+12000>deadline)break;
  try{
   const raw=await provider.emission({operation:"detail",company,environment:1,payload:{id:row.remote_id}});
   const detail=projectNfseIssueDetail(raw,row,company);
   if(detail?.state!=="cancelled")continue;
   const doc=raw?.document??raw?.note??raw?.data?.document??raw?.data??raw;
   const sequence=matchedNfseCancellationSequence(doc.events,row);
   const updated=result(await scope(admin.from("fiscal_nfse_production_drafts").update({state:"cancelled",remote_revision:detail.revision,error_code:null,updated_at:new Date().toISOString(),...(sequence?{cancel_state:"authorized",cancel_sequence:sequence}:{})}),b).eq("external_company_id",company).eq("session_revision",account.session_revision).eq("id",row.id).eq("state","authorized").eq("updated_at",row.updated_at).select("id").maybeSingle());
   if(updated)crmCancelled++;
  }catch(e){console.warn(JSON.stringify({event:"fiscal_crm_cancellation_read_unverified",status:(e as any)?.status??0}));}
 }
 const external=candidates.filter((r:any)=>!localIds.has(r.id)).sort((x:any,y:any)=>String((byId.get(x.id) as any)?.checked_at??"").localeCompare(String((byId.get(y.id) as any)?.checked_at??"")));
 let checked=0,saved=0,unverified=0;
 for(const r of external.slice(0,Math.min(4,limit))){
  if(Date.now()+12000>deadline)break;
  checked++;
  try{
   const d=portalDetail(await provider.emission({operation:"detail",company,environment:1,payload:{id:r.id}}),r.id,company,b.cnpj);
   const existing:any=byId.get(r.id);
   if(existing&&(!portalMatchesStored(d,existing)||existing.state==="cancelled"&&d.state!=="cancelled"))throw Error("FISCAL_PORTAL_IDENTITY_UNVERIFIED");
   const now=new Date().toISOString();
   // Autorizada ainda sem participantes: segue para ler o XML uma vez e indexar a busca por cliente.
   if(existing&&d.revision===existing.remote_revision&&d.state===existing.state&&(d.state!=="authorized"||existing.party_tax_ids!=null)){
    result(await scope(admin.from("fiscal_portal_issued_documents").update({checked_at:now,...(!existing.recipient_name&&d.recipientName?{recipient_name:d.recipientName}:{})}),b).eq("id",existing.id).eq("session_revision",account.session_revision));saved++;continue;
   }
   // A previously verified identity can be marked cancelled only by a matching official detail.
   if(existing&&d.state==="cancelled"&&d.number){
    result(await scope(admin.from("fiscal_portal_issued_documents").update({state:d.state,remote_revision:d.revision,checked_at:now}),b).eq("id",existing.id).eq("session_revision",account.session_revision));saved++;continue;
   }
   const file=await portalStoredFile(provider,company,r.id,"authorized");
   if(existing&&existing.xml_sha256!==file.sha256)throw Error("FISCAL_PORTAL_XML_CHANGED");
   const bytes=Uint8Array.from(atob(file.contentBase64),c=>c.charCodeAt(0));
   const prefix=new TextDecoder().decode(bytes.slice(0,200));
   const xml=new TextDecoder(/encoding=["'](?:ISO-8859-1|windows-1252)["']/i.test(prefix)?"windows-1252":"utf-8",{fatal:true}).decode(bytes);
   const meta=capturedMetadata(xml,"nfse",b.cnpj,d.fiscalKey??"");
   if(!["issued","both"].includes(meta.fiscal_direction)||!meta.document_number||!/^\d{1,30}$/.test(meta.document_number)||/^0+$/.test(meta.document_number)||d.number&&normalizeNumber(d.number)!==normalizeNumber(meta.document_number))throw Error("FISCAL_PORTAL_XML_UNVERIFIED");
   const row={binding_id:b.id,organization_id:b.organization_id,account_id:b.account_id,cnpj:b.cnpj,external_company_id:company,session_revision:account.session_revision,remote_id:r.id,document_type:"nfse",official_number:d.number??meta.document_number,fiscal_key:d.fiscalKey,xml_sha256:file.sha256,state:d.state,remote_revision:d.revision,issuer_name:meta.issuer_name,recipient_name:meta.recipient_name??d.recipientName,document_total:meta.document_total,party_names:(meta as any).party_names??"",party_tax_ids:(meta as any).party_tax_ids??"",issued_date_key:issuedDate(xml),checked_at:now};
   result(await admin.from("fiscal_portal_issued_documents").upsert(row,{onConflict:"binding_id,remote_id,session_revision"}));
   saved++;
  }catch(e){unverified++;console.warn(JSON.stringify({event:"fiscal_portal_candidate_unverified",code:e instanceof Error&&/^FISCAL_PORTAL_[A-Z_]+$/.test(e.message)?e.message:"FISCAL_PROVIDER_READ_FAILED",status:(e as any)?.status??0}));}
 }
 return {listed:candidates.length,external:external.length,checked,saved,unverified,crmCancelled};
}
