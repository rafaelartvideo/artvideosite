import {createFiscontroleProvider} from "./fiscontrole-provider.mjs";
import {handleNfeAdmin} from "./nfe-admin-service.mjs";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=code=>{throw Error(code)};
const result=r=>{if(r.error)fail("FISCAL_WORKSPACE_PERSISTENCE_FAILED");return r.data};
const models=["55","NFSE"];
const configuration=["goods_preparation","nfse_preparation","fiscal_profile_catalog","catalog_search","catalog_links","catalog_link_save","catalog_link_remove"];
const draftActions=["draft_list","draft_save","draft_discard"];
const emission=["nfe_status","nfe_prepare","nfe_create","nfe_validate","nfe_issue","nfe_process","nfe_detail","nfe_download","nfe_recovery_list","nfe_recovery_link","nfe_recovery_retry"];
export const tenantFiscalActions=["workspace_summary",...configuration,...draftActions,...emission];
export function tenantPermission(action,permitted){
 if(!permitted("fiscal.documents.view"))return false;
 if(action==="workspace_summary")return true;
 if(configuration.includes(action))return permitted("fiscal.settings.manage");
 if(draftActions.includes(action))return permitted("fiscal.drafts.manage")&&(action!=="draft_save"||["orders.view","orders.details.view","orders.section.financial","orders.section.customer","orders.section.address"].every(permitted));
 if(emission.includes(action))return permitted("fiscal.homologation.issue")&&(action!=="nfe_download"||permitted("fiscal.documents.download"));
 return false;
}
const cents=v=>{
 if(v===null||v===undefined||!(/^\d{1,11}(?:\.\d{1,2})?$/.test(String(v))))return null;
 const [w,d=""]=String(v).split(".");
 const n=Number(w)*100+Number(d.padEnd(2,"0"));
 return Number.isSafeInteger(n)?n:null;
};
export function orderDraftSummary(order,model){
 if(!models.includes(model)||!order?.completed_at||order.return_root_id||order.service_type?.charge_customer!==true||order.service_type?.is_disposal===true||["returned_unrepaired","rejected_quote_return"].includes(order.closure_outcome))fail("FISCAL_ORDER_REVIEW_REQUIRED");
 const service=cents(order.service_price),products=cents(order.parts_total),subtotal=cents(order.subtotal),discount=cents(order.discount_amount),final=cents(order.final_total);
 if([service,products,subtotal,discount,final].some(v=>v===null)||service+products!==subtotal||subtotal-discount!==final||final<=0||(model==="55"?products:service)<=0)fail("FISCAL_ORDER_TOTALS_UNVERIFIED");
 return {service,products,subtotal,discount,final,modelSubtotal:model==="55"?products:service,mixed:service>0&&products>0,discountReview:service>0&&products>0&&discount>0};
}
export async function handleTenantFiscal({admin,acting,account,binding:b,body,actorId,permitted,allowWrites,resolveToken}){
 const action=body.action,org=b.organization_id;
 if(!tenantPermission(action,permitted)||body.organizationId!==org)fail("FISCAL_ACCESS_DENIED");
 const scope=q=>q.eq("organization_id",org).eq("binding_id",b.id);
 const draftFields="id,service_order_id,os_number,model,state,summary,source_updated_at,created_at,updated_at";
 const linkFields="id,model,target_id,profile_id,profile_version,catalog_code,profile_label,session_revision,updated_at";
 const now=()=>new Date().toISOString();
 const targetTable=model=>model==="55"?"inventory_items":"general_services";
 const validateModel=()=>{if(!models.includes(body.model))fail("INVALID_MODEL")};
 async function providerCall(command,extra={},write=false){
   const token=await resolveToken();
   const provider=createFiscontroleProvider({token,timeoutMs:45000,allowHomologationWrites:write&&allowWrites});
   const inventory=await provider.listCompanies();
   if(!Array.isArray(inventory.empresas))fail("FISCAL_PROVIDER_INVENTORY_UNAVAILABLE");
   const companies=inventory.empresas.map(c=>({cnpj:typeof c.cnpj==="string"?c.cnpj.replace(/\D/g,""):""}));
   return handleNfeAdmin({admin,provider,account,companies,body:{...extra,action:command,organizationId:org},actorId});
 }
 if(action==="workspace_summary"){
   const captured=admin.from("fiscal_captured_documents").select("id",{count:"exact",head:true}).eq("organization_id",org).eq("binding_id",b.id).eq("account_id",b.account_id).eq("cnpj",b.cnpj);
   const [docs,tests,drafts,links]=await Promise.all([
     captured,
     scope(admin.from("fiscal_homologation_operations").select("id",{count:"exact",head:true})).eq("account_id",b.account_id).eq("cnpj",b.cnpj).eq("environment",2).eq("state","authorized"),
     scope(admin.from("fiscal_order_drafts").select("id",{count:"exact",head:true})).eq("state","review"),
     scope(admin.from("fiscal_catalog_links").select("id",{count:"exact",head:true})).eq("session_revision",account.session_revision)
   ]);
   if([docs,tests,drafts,links].some(r=>r.error))fail("FISCAL_WORKSPACE_PERSISTENCE_FAILED");
   return {captured:docs.count??0,authorizedTests:tests.count??0,drafts:permitted("fiscal.drafts.manage")?drafts.count??0:null,links:permitted("fiscal.settings.manage")?links.count??0:null};
 }
 if(action==="draft_list")return result(await scope(admin.from("fiscal_order_drafts").select(draftFields)).order("updated_at",{ascending:false}).limit(100));
 if(action==="draft_save"){
   validateModel();
   if(!uuid.test(body.orderId||""))fail("INVALID_ORDER_ID");
   const order=result(await acting.from("service_orders").select("id,organization_id,os_number,completed_at,closure_outcome,return_root_id,service_price,parts_total,subtotal,discount_amount,final_total,updated_at,service_type:service_types(charge_customer,is_disposal)").eq("organization_id",org).eq("id",body.orderId).maybeSingle());
   if(!order||order.organization_id!==org)fail("FISCAL_ACCESS_DENIED");
   const summary=orderDraftSummary(order,body.model);
   const existing=result(await scope(admin.from("fiscal_order_drafts").select(draftFields)).eq("service_order_id",order.id).eq("model",body.model).eq("state","review").maybeSingle());
   if(existing){
      if(existing.source_updated_at!==order.updated_at)fail("FISCAL_DRAFT_SOURCE_CHANGED");
      return existing;
   }
   const inserted=await admin.from("fiscal_order_drafts").insert({organization_id:org,binding_id:b.id,service_order_id:order.id,os_number:order.os_number,model:body.model,summary,source_updated_at:order.updated_at,created_by:actorId,updated_by:actorId}).select(draftFields).single();
   if(inserted.error?.code==="23505")fail("FISCAL_DRAFT_EXISTS");
   return result(inserted);
 }
 if(action==="draft_discard"){
   if(body.confirm!==true||!uuid.test(body.draftId||""))fail("CONFIRMATION_REQUIRED");
   const row=result(await scope(admin.from("fiscal_order_drafts").update({state:"discarded",updated_at:now(),updated_by:actorId})).eq("id",body.draftId).eq("state","review").select(draftFields).maybeSingle());
   if(!row)fail("FISCAL_DRAFT_NOT_FOUND");
   return row;
 }
 if(action==="catalog_search"){
   validateModel();
   const s=typeof body.search==="string"?body.search.trim().replace(/[%_\\]/g,"").slice(0,80):"";
   if(s.length<2)return [];
   return result(await admin.from(targetTable(body.model)).select("id,name").eq("organization_id",org).eq("is_active",true).ilike("name","%"+s+"%").order("name").limit(30));
 }
 if(action==="catalog_links"){
   validateModel();
   const rows=result(await scope(admin.from("fiscal_catalog_links").select(linkFields)).eq("model",body.model).order("updated_at",{ascending:false}).limit(100));
   const ids=[...new Set(rows.map(r=>r.target_id))];
   const targets=ids.length?result(await admin.from(targetTable(body.model)).select("id,name").eq("organization_id",org).in("id",ids)):[];
   return rows.map(row=>({...row,targetName:targets.find(t=>t.id===row.target_id)?.name??"Cadastro indisponível",sessionCurrent:row.session_revision===account.session_revision}));
 }
 if(action==="catalog_link_save"){
   validateModel();
   if(body.confirm!==true||!uuid.test(body.targetId||""))fail("CONFIRMATION_REQUIRED");
   const target=result(await admin.from(targetTable(body.model)).select("id,name").eq("organization_id",org).eq("id",body.targetId).eq("is_active",true).maybeSingle());
   if(!target)fail("FISCAL_ACCESS_DENIED");
   const {profiles}=await providerCall("fiscal_profile_catalog");
   const matches=profiles.filter(p=>p.model===body.model&&p.id===body.profileId&&p.version===body.profileVersion&&(body.model==="NFSE"||p.catalogCode===body.catalogCode));
   if(matches.length!==1)fail("PROFILE_OR_SERIES_UNVERIFIED");
   const p=matches[0];
   return result(await admin.from("fiscal_catalog_links").upsert({organization_id:org,binding_id:b.id,model:body.model,target_id:target.id,profile_id:p.id,profile_version:p.version,catalog_code:p.catalogCode,profile_label:p.label||"",session_revision:account.session_revision,updated_by:actorId,updated_at:now()},{onConflict:"binding_id,environment,model,target_id"}).select(linkFields).single());
 }
 if(action==="catalog_link_remove"){
   validateModel();
   if(body.confirm!==true||!uuid.test(body.targetId||""))fail("CONFIRMATION_REQUIRED");
   return result(await scope(admin.from("fiscal_catalog_links").delete()).eq("model",body.model).eq("target_id",body.targetId).select("id"));
 }
 if(action==="fiscal_profile_catalog"||action==="goods_preparation"||action==="nfse_preparation")return providerCall(action,{fiscalModel:body.fiscalModel});
 if(emission.includes(action)){
   if(!allowWrites)fail("NFE_HOMOLOGATION_DISABLED");
   // No tenant access to issuer binding, configuration writes or any other model.
   const {requestKey,profileId,profileVersion,catalogCode,series,commercial,operationId,kind,remoteId,confirm}=body;
   return providerCall(action,{requestKey,profileId,profileVersion,catalogCode,series,commercial,operationId,kind,remoteId,confirm},true);
 }
 fail("INVALID_ACTION");
}
