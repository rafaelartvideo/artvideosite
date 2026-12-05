import {createFiscontroleProvider} from "./fiscontrole-provider.mjs";
import {verifiedFiscalFile} from "./fiscal-api-contract.mjs";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fields=x=>x&&typeof x==="object"&&!Array.isArray(x)?Object.keys(x).filter(k=>/^[a-zA-Z_][a-zA-Z0-9_]{0,48}$/.test(k)&&!/(token|password|senha|secret|private|certif|credential)/i.test(k)).slice(0,60):[];
const state=x=>["authorized","cancelled","draft","validated","queued","processing","rejected","failed","uncertain","sending","pending","awaiting_confirmation"].includes(x)?x:"other";
const error=e=>({status:Number.isInteger(e?.status)?e.status:0,code:/^[A-Za-z][A-Za-z0-9_-]{1,39}$/.test(e?.providerCode??"")?e.providerCode:null});
const unwrap=x=>x?.document??x?.note??x?.data?.document??x?.data??x;
const events=x=>Array.isArray(x)?x.slice(0,12).map(e=>typeof e==="string"?{kind:["cancel","correct"].includes(e)?e:"other"}:{kind:["cancel","correct"].includes(e?.kind)?e.kind:"other",fields:fields(e),available:e?.available===true,allowed:e?.allowed===true,enabled:e?.enabled===true,explicitFalse:[e?.available,e?.allowed,e?.enabled].includes(false),reasonCodes:Array.isArray(e?.reason_codes)?e.reason_codes.slice(0,30).map(v=>({type:typeof v,fields:fields(v),code:/^\d{1,8}$/.test(String(v?.code??v))?String(v?.code??v):null})):null}):null;
export async function inspectEmission({admin,binding:b,account,token}){
 const issuer=await admin.from("fiscal_homologation_issuers").select("external_company_id,verified_at").eq("binding_id",b.id).eq("organization_id",b.organization_id).eq("account_id",b.account_id).eq("cnpj",b.cnpj).eq("session_revision",account.session_revision).maybeSingle();
 const company=Number(issuer.data?.external_company_id);
 if(issuer.error||!issuer.data?.verified_at||!Number.isSafeInteger(company)||company<=0||(b.external_company_id!=null&&Number(b.external_company_id)!==company))throw Error("FISCAL_SCOPE_UNAVAILABLE");
 const provider=createFiscontroleProvider({token,timeoutMs:9000});
 const call=(operation,payload={})=>provider.emission({operation,company,environment:1,payload});
 const scope=q=>q.eq("organization_id",b.organization_id).eq("binding_id",b.id).eq("account_id",b.account_id).eq("cnpj",b.cnpj).eq("session_revision",account.session_revision);
 const local=await scope(admin.from("fiscal_nfse_production_drafts").select("remote_id,official_number,state")).eq("external_company_id",company).in("state",["authorized","cancelled"]).limit(100);
 if(local.error)throw Error("FISCAL_PERSISTENCE_UNAVAILABLE");
 const goods=await scope(admin.from("fiscal_goods_production_operations").select("remote_id")).eq("external_company_id",company).eq("environment",1).limit(100);
 if(goods.error)throw Error("FISCAL_PERSISTENCE_UNAVAILABLE");
 const ids=new Set([...local.data,...goods.data].map(x=>x.remote_id));
 const report={list:null,details:[],externalPdf:null};
 let rows=[];
 try{
  const raw=await call("list");
  const arrays=[raw,raw?.documents,raw?.items,raw?.rows,raw?.notes,raw?.data,raw?.list].filter(Array.isArray);
  rows=arrays.length===1?arrays[0]:[];
  // The list omits company/environment. Treat candidates as unverified until detail confirms them.
  const scoped=rows.filter(r=>uuid.test(r?.id??"")&&(r.company_id==null&&r.company==null||Number(r.company_id??r.company)===company)&&(r.environment==null||Number(r.environment)===1));
  report.list={fields:fields(raw),recognized:arrays.length===1,count:rows.length,itemFields:fields(rows[0]),candidateCount:scoped.length,models:scoped.reduce((a,r)=>{const k=["55","65","NFSE"].includes(String(r.model))?String(r.model):"other";a[k]=(a[k]??0)+1;return a},{}),knownLocal:rows.filter(r=>ids.has(r?.id)).length,externalAuthorizedCandidates:scoped.filter(r=>!ids.has(r.id)&&r.state==="authorized").length,states:scoped.reduce((a,r)=>{const k=state(r.state);a[k]=(a[k]??0)+1;return a},{}),targets:local.data.filter(r=>rows.some(x=>x?.id===r.remote_id)).map(r=>({number:r.official_number,listed:true}))};
 }catch(e){report.list={error:error(e)};}
 for(const row of local.data.filter(r=>["2026000000057","2026000000058"].includes(r.official_number)).slice(0,2)){
  const item={number:row.official_number};
  for(const route of ["panel_detail","detail"]){
   try{const raw=await call(route,{id:row.remote_id}),d=unwrap(raw);item[route]={fields:fields(d),identity:d?.id===row.remote_id&&Number(d.company_id??d.company)===company&&Number(d.environment)===1,state:state(d?.state),availableEvents:events(d?.available_events),rootAvailableEvents:raw===d?null:events(raw?.available_events),reasonFields:fields(d).filter(k=>/reason|cancel/i.test(k)),eventCount:Array.isArray(d?.events)?d.events.length:null};}
   catch(e){item[route]={error:error(e)};}
  }
  report.details.push(item);
 }
 const external=rows.find(r=>uuid.test(r?.id??"")&&!ids.has(r.id)&&(r.company_id==null&&r.company==null||Number(r.company_id??r.company)===company)&&(r.environment==null||Number(r.environment)===1)&&r.state==="authorized"&&String(r.model)==="NFSE");
 report.externalCandidates=rows.filter(r=>uuid.test(r?.id??"")&&!ids.has(r.id)&&r.state==="authorized").reduce((a,r)=>{const model=["NFSE","55","65"].includes(String(r.model))?String(r.model):"other";a[model]=(a[model]??0)+1;return a},{});

 if(external){
  try{const d=unwrap(await call("detail",{id:external.id}));if(d?.id!==external.id||Number(d.company_id??d.company)!==company||Number(d.environment)!==1||String(d.model)!=="NFSE"||d.state!=="authorized")throw Error("identity");
   report.externalIdentity={verified:true,model:"NFSE",state:d.state,availableEvents:events(d.available_events)};
   const file=await call("panel_download",{id:external.id,kind:"pdf"});
   const checked=await verifiedFiscalFile(file,"pdf","diagnostic.pdf");
   report.externalPdf={verified:true,bytes:Math.floor(checked.contentBase64.length*3/4)};
  }catch(e){report.externalPdf={verified:false,error:error(e)};}
 }
 return report;
}
