import {projectGoodsProductionDetail,projectNfseIssueDetail} from "./nfe-admin-service.mjs";
import {createFiscontroleProvider} from "./fiscontrole-provider.mjs";
const states=["issuing","queued","processing","awaiting_confirmation","issue_uncertain"];
const tables=["fiscal_goods_production_operations","fiscal_nfse_production_drafts"];
const unwrap=r=>{if(r.error)throw Error("FISCAL_STATUS_SYNC_UNAVAILABLE");return r.data};
export function verifiedStatusPatch(raw,row,company,isService){
 if(!row||!states.includes(row.state)||!row.issue_requested_at||row.official_number||row.protocol||row.access_key)return null;
 const d=isService?projectNfseIssueDetail(raw,row,company):projectGoodsProductionDetail(raw,row,company);
 if(!d||d.state!=="authorized"||!d.number||(!d.protocol&&!d.accessKey))return null;
 return {state:"authorized",remote_revision:d.revision,official_number:d.number,protocol:d.protocol??null,access_key:d.accessKey??null,error_code:null,...(isService&&d.rpsNumber?{rps_number:d.rpsNumber}:{})};
}
// Never issue, process, reconcile or cancel. Limit calls across CRM sessions.
export async function syncPendingStatus({admin,binding:b,account,actorId,resolveToken}){
 const empty={checked:0,updated:0,deferred:false};
 if(!b.sync_enabled)return empty;
 const issuer=unwrap(await admin.from("fiscal_homologation_issuers").select("external_company_id,session_revision,cnpj").eq("binding_id",b.id).eq("account_id",account.id).eq("organization_id",b.organization_id).maybeSingle());
 const company=Number(issuer?.external_company_id);
 if(!issuer||issuer.session_revision!==account.session_revision||issuer.cnpj!==b.cnpj||!Number.isSafeInteger(company)||company<=0)return empty;
 const scope=q=>q.eq("organization_id",b.organization_id).eq("binding_id",b.id).eq("account_id",account.id).eq("cnpj",b.cnpj).eq("external_company_id",company).eq("session_revision",account.session_revision);
 const now=new Date(),cooldown=new Date(now.valueOf()-120000).toISOString(),recent=new Date(now.valueOf()-600000).toISOString();
 const candidates=(await Promise.all(tables.map(async(table,index)=>{
   const row=unwrap(await scope(admin.from(table).select("*")).in("state",states).not("remote_id","is",null).not("issue_requested_at","is",null).lt("updated_at",cooldown).or("status_checked_at.is.null,status_checked_at.lt."+recent).order("status_checked_at",{ascending:true,nullsFirst:true}).order("updated_at",{ascending:true}).limit(1).maybeSingle());
   return row?{row,table,isService:index===1}:null;
 }))).filter(Boolean).sort((a,b)=>(Date.parse(a.row.status_checked_at||"1970-01-01")-Date.parse(b.row.status_checked_at||"1970-01-01"))||Date.parse(a.row.updated_at)-Date.parse(b.row.updated_at));
 if(!candidates.length)return empty;
 if(unwrap(await admin.rpc("fiscal_claim_status_sync",{p_account:account.id,p_binding:b.id,p_revision:account.session_revision}))!==true)return {...empty,deferred:true};
 const {row,table,isService}=candidates[0];
 const claimed=unwrap(await scope(admin.from(table).update({status_checked_at:now.toISOString()})).eq("id",row.id).eq("state",row.state).eq("updated_at",row.updated_at).select("id").maybeSingle());
 if(!claimed)return {...empty,deferred:true};
 let raw;
 try{
   const provider=createFiscontroleProvider({token:await resolveToken(),timeoutMs:12000});
   raw=await provider.emission({operation:"detail",company,environment:1,payload:{id:row.remote_id}});
 }catch(e){
   console.warn(JSON.stringify({event:"fiscal_pending_status_read_failed",status:e?.status??0}));
   return {checked:1,updated:0,deferred:false,unavailable:true};
 }
 const patch=verifiedStatusPatch(raw,row,company,isService);
 if(!patch)return {checked:1,updated:0,deferred:false};
 const done=unwrap(await scope(admin.from(table).update({...patch,updated_at:new Date().toISOString(),...(actorId?{updated_by:actorId}:{})})).eq("id",row.id).eq("state",row.state).eq("updated_at",row.updated_at).eq("status_checked_at",now.toISOString()).select("id").maybeSingle());
 return {checked:1,updated:done?1:0,deferred:false};
}
