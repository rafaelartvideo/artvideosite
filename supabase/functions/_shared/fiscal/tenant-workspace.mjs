import {partitionNfseBatch} from "./nfse-batch.mjs";
import {withCustomerContacts,registryContacts} from "./customer-contacts.mjs";
import {remoteDraftActions,handleRemoteDraft} from "./remote-draft-actions.mjs";
import {syncPendingStatus} from "./pending-status-sync.mjs";
import {withAdditionalInformation,normalizeAdditionalInformation} from "./additional-information.mjs";
import {fiscalActionAllowed,fiscalEventPermission} from "./granular-permissions.mjs";
import {partnerActions,handlePartnerManagement} from "./partner-management.mjs";
import {directActions,directSettingsActions,handleDirectEmission} from "./direct-emission.mjs";
import {activeSaleNfce} from "./direct-sources.mjs";
import {normalizeGtin,lookupGtin} from "./gtin-lookup.mjs";
import {normalizeFiscalPayments,validFiscalMunicipality} from "./nfe-homologation.mjs";
import {createFiscontroleProvider} from "./fiscontrole-provider.mjs";
import {resolvePortalIssuer,portalDetail,portalMatchesStored,portalStoredFile} from "./portal-issued-documents.mjs";
import {downloadFiscalBatch} from "./fiscal-batch-download.mjs";
import {groupActions,handleTaxGroups} from "./fiscal-tax-groups.mjs";
import {verifiedPreference,validatePreference} from "./fiscal-emission-preferences.mjs";
import {projectCatalogReadiness,taxGroupLinkCurrent} from "./fiscal-catalog-readiness.mjs";
import {handleNfeAdmin} from "./nfe-admin-service.mjs";
import {planOrderDocuments,planPdvDocuments,assessOrderFiscalOperation} from "./source-fiscal-plan.mjs";
import {manifestationActions,handleManifestation} from "./recipient-manifestation.mjs";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=code=>{throw Error(code)};
const result=r=>{if(r.error)fail("FISCAL_WORKSPACE_PERSISTENCE_FAILED");return r.data};
const models=["55","NFSE"];
export function fiscalAddressDefaults(customer){
 const addresses=Array.isArray(customer?.addresses)?customer.addresses:[];
 const defaults=addresses.filter(a=>a.is_default===true);
 const address=defaults.length===1?defaults[0]:defaults.length===0&&addresses.length===1?addresses[0]:null;
 return {city:address?.city??null,uf:address?.state??null};
}
const configuration=["product_gtin","emission_preferences_get","emission_preferences_save","additional_info_default_save",...partnerActions,...groupActions,"catalog_readiness","fiscal_api_status","fiscal_catalog_details","catalog_item_status","catalog_link_bulk_save","goods_preparation","goods_production_status","goods_production_prepare","nfse_preparation","nfse_production_status","nfse_production_prepare","fiscal_profile_catalog","catalog_search","catalog_links","catalog_link_save","catalog_link_remove"];
// Customer search uses the commercial source, not the fiscal queue page.
export function pendingCustomerFilter(value,names,documents){
 if(value===undefined||value==="")return null;
 if(typeof value!=="string"||value.length>120)fail("INVALID_FILTER");
 const term=value.trim();
 if(!term)return null;
 if(/^\d[\d.\/\s-]*$/.test(term)){
   const digits=term.replace(/\D/g,"");
   if(!digits||digits.length>14)fail("INVALID_FILTER");
   // Full documents match exactly in both canonical and common masked forms.
   const formatted=digits.length===11?digits.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/,"$1.$2.$3-$4"):digits.length===14?digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,"$1.$2.$3/$4-$5"):null;
   const variants=[...new Set([digits,formatted??term.replace(/\s/g,"")])];
   return documents.flatMap(field=>variants.map(v=>formatted?field+'.eq."'+v+'"':field+'.ilike."%'+v+'%"')).join(",");
 }
 // PostgREST OR filters are raw syntax; reject control characters and quote
 // names, escaping characters which have pattern or grammar semantics.
 if(/[\u0000-\u001f\u007f]/.test(term))fail("INVALID_FILTER");
 const pattern=("%"+term.replace(/[\\%_*]/g,ch=>"\\"+ch)+"%").replace(/\\/g,"\\\\").replace(/"/g,'\\"');
 return names.map(field=>field+'.ilike."'+pattern+'"').join(",");
}
const draftActions=["fiscal_pending_queue","fiscal_pending_orders","fiscal_order_plan","fiscal_pdv_plan","draft_list","draft_save","draft_discard","draft_prepare_nfe"];
const nfseDraftActions=["nfse_draft_defaults","nfse_draft_preview","nfse_draft_create","nfse_draft_edit_preview","nfse_draft_save","nfse_draft_validate","nfse_draft_check","nfse_draft_issue","nfse_draft_process","nfse_draft_download","nfse_cancel_status","nfse_cancel_send","nfse_cancel_process","nfse_cancel_download","nfse_recovery_list","nfse_recovery_link","nfse_draft_reconcile","nfse_draft_retry_unsent"];
const goodsEventActions=["goods_event_status","goods_event_prepare","goods_event_send","goods_event_process","goods_event_check","goods_event_discard","goods_event_download"];
const goodsDraftActions=["goods_draft_defaults","goods_draft_status","goods_draft_preview","goods_draft_create","goods_draft_edit_preview","goods_draft_save","goods_draft_validate","goods_draft_issue","goods_draft_process","goods_draft_check","goods_draft_download","goods_recovery_list","goods_recovery_link"];
const standaloneActions=["avulsa_options","avulsa_list","avulsa_create","avulsa_batch_create","avulsa_get","avulsa_preview","avulsa_prepare","avulsa_validate","avulsa_issue","avulsa_check","avulsa_process","avulsa_download","avulsa_recovery_list","avulsa_recovery_link","avulsa_event_status","avulsa_event_prepare","avulsa_event_send","avulsa_event_process","avulsa_event_check","avulsa_event_discard","avulsa_event_download","avulsa_cancel_status","avulsa_cancel_send","avulsa_cancel_process","avulsa_cancel_download","avulsa_edit_preview","avulsa_edit_save","avulsa_delete","avulsa_reconcile","avulsa_local_edit","avulsa_local_discard","avulsa_retry_unsent"];
const emission=["nfe_status","nfe_prepare","nfe_create","nfe_validate","nfe_issue","nfe_process","nfe_detail","nfe_download","nfe_recovery_list","nfe_recovery_link","nfe_recovery_retry"];
const eventActions=["nfe_event_status","nfe_event_prepare","nfe_event_send","nfe_event_process","nfe_event_check","nfe_event_discard","nfe_event_download"];
const documentEventActions=["document_event_list","document_event_context","document_event_status","document_event_prepare","document_event_send","document_event_process","document_event_check","document_event_discard","document_event_download","document_cancel_status","document_cancel_send","document_cancel_process","document_cancel_download"];
export const orderFiscalActions=["order_fiscal_print","order_fiscal_send"];
export const tenantFiscalActions=["portal_issued_download","issued_crm_download",...orderFiscalActions,...remoteDraftActions,"fiscal_pending_status_sync","additional_info_default_get",...documentEventActions,"workspace_summary","fiscal_nfe_period","fiscal_session_status","fiscal_batch_download",...configuration,...draftActions,...nfseDraftActions,...goodsDraftActions,...goodsEventActions,...emission,...eventActions,...manifestationActions,...standaloneActions,...directActions];
export function tenantPermission(action,permitted,sourceType="os"){
 const sourcePermissions=sourceType==="sale"?["sales.view","customers.view","customers.addresses.view"]:["orders.view","orders.details.view","orders.section.financial","orders.section.customer","orders.section.address"];
 if(orderFiscalActions.includes(action))return ["orders.view","orders.details.view",action==="order_fiscal_print"?"fiscal.order_documents.print":"fiscal.order_documents.send"].every(permitted)
   &&(action!=="order_fiscal_send"||["whatsapp.inbox.view","whatsapp.inbox.send"].every(permitted));
 if(!permitted("fiscal.documents.view"))return false;
 if(["issued_crm_download","portal_issued_download"].includes(action))return permitted("fiscal.documents.download");
 // NFC-e e CT-e: a permissão de cada modelo e de cada evento é conferida no fluxo.
 if(directActions.includes(action)){
   if(directSettingsActions.includes(action))return permitted("fiscal.settings.manage");
   if(action==="direct_list"||action==="direct_readiness")return true;
   if(action==="direct_download")return permitted("fiscal.documents.download");
   if(!permitted("fiscal.drafts.manage"))return false;
   if(["direct_issue","direct_process","direct_reconcile"].includes(action))return permitted("fiscal.homologation.issue");
   if(["direct_event_send","direct_event_process"].includes(action))return permitted("fiscal.homologation.events");
   return true;
 }
 if(["document_cancel_send","document_cancel_process","nfse_cancel_send","nfse_cancel_process","avulsa_cancel_send","avulsa_cancel_process"].includes(action)&&!permitted("fiscal.events.cancel"))return false;
 if(documentEventActions.includes(action))return permitted("fiscal.drafts.manage")&&permitted("fiscal.homologation.issue")&&permitted("fiscal.homologation.events")&&(!action.endsWith("_download")||permitted("fiscal.documents.download"));
 if(standaloneActions.includes(action))return (action!=="avulsa_retry_unsent"||permitted("fiscal.recovery.manage")&&permitted("fiscal.issue.service"))&&(action!=="avulsa_reconcile"||permitted("fiscal.recovery.manage")&&permitted("fiscal.issue.service"))&&permitted("fiscal.drafts.manage")&&permitted("fiscal.homologation.issue")&&(!["avulsa_download","avulsa_event_download","avulsa_cancel_download"].includes(action)||permitted("fiscal.documents.download"))&&(!/^avulsa_(event|cancel)_/.test(action)||permitted("fiscal.homologation.events"));
 if(action==="additional_info_default_get")return permitted("fiscal.settings.manage")||permitted("fiscal.drafts.manage");
 if(action==="workspace_summary"||action==="fiscal_nfe_period")return true;
 if(action==="fiscal_session_status")return permitted("fiscal.settings.manage");
 if(remoteDraftActions.includes(action))return permitted("fiscal.drafts.manage")&&permitted(action==="remote_draft_delete"?"fiscal.drafts.discard":"fiscal.drafts.edit");
 if(action==="fiscal_pending_status_sync")return permitted("fiscal.sync.manage");
 if(action==="fiscal_batch_download")return permitted("fiscal.sync.manage")&&permitted("fiscal.documents.download");
 if(manifestationActions.includes(action))return permitted("fiscal.homologation.events")&&permitted("fiscal.settings.manage");
 if(configuration.includes(action))return permitted("fiscal.settings.manage");
 if(action==="fiscal_pending_queue")return tenantPermission("fiscal_pending_orders",permitted,"os")||tenantPermission("fiscal_pending_orders",permitted,"sale")||tenantPermission("avulsa_get",permitted);
 if(action==="fiscal_pending_orders")return permitted("fiscal.drafts.manage")&&sourcePermissions.every(permitted)&&(sourceType!=="sale"||permitted("fiscal.homologation.issue"));
 if(action==="fiscal_order_plan")return permitted("fiscal.drafts.manage")&&["orders.view","orders.details.view","orders.section.financial"].every(permitted);
 if(action==="fiscal_pdv_plan")return permitted("fiscal.drafts.manage")&&permitted("pdv.view");
 if(draftActions.includes(action))return permitted("fiscal.drafts.manage")&&(!["draft_save","draft_prepare_nfe"].includes(action)||["orders.view","orders.details.view","orders.section.financial","orders.section.customer","orders.section.address"].every(permitted))&&(action!=="draft_prepare_nfe"||permitted("fiscal.homologation.issue"));
 if(nfseDraftActions.includes(action))return (action!=="nfse_draft_retry_unsent"||permitted("fiscal.recovery.manage")&&permitted("fiscal.issue.service")&&permitted("fiscal.homologation.issue"))&&(action!=="nfse_draft_reconcile"||permitted("fiscal.recovery.manage")&&permitted("fiscal.issue.service")&&permitted("fiscal.homologation.issue"))&&(!["nfse_cancel_status","nfse_cancel_send","nfse_cancel_process","nfse_cancel_download"].includes(action)||permitted("fiscal.homologation.events")&&permitted("fiscal.homologation.issue"))&&(!["nfse_draft_issue","nfse_draft_process"].includes(action)||permitted("fiscal.homologation.issue"))&&(!["nfse_draft_download","nfse_cancel_download"].includes(action)||permitted("fiscal.documents.download"))&&permitted("fiscal.drafts.manage")&&permitted("fiscal.settings.manage")&&["orders.view","orders.details.view","orders.section.financial","orders.section.customer","orders.section.address"].every(permitted);
 if(goodsEventActions.includes(action))return (action!=="goods_event_download"||permitted("fiscal.documents.download"))&&permitted("fiscal.homologation.events")&&permitted("fiscal.homologation.issue")&&permitted("fiscal.drafts.manage")&&sourcePermissions.every(permitted);
 if(goodsDraftActions.includes(action))return permitted("fiscal.drafts.manage")&&permitted("fiscal.homologation.issue")&&(action!=="goods_draft_download"||permitted("fiscal.documents.download"))&&sourcePermissions.every(permitted);
 if(eventActions.includes(action))return (action!=="nfe_event_download"||permitted("fiscal.documents.download"))&&permitted("fiscal.homologation.issue")&&permitted("fiscal.homologation.events");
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
 const operation=assessOrderFiscalOperation(order);
 if(!models.includes(model)||!operation.eligible&&!["commercial_values","no_charge"].includes(operation.code))fail("FISCAL_ORDER_REVIEW_REQUIRED");
 const service=cents(order.service_price),products=cents(order.parts_total),subtotal=cents(order.subtotal),discount=cents(order.discount_amount),final=cents(order.final_total);
 if([service,products,subtotal,discount,final].some(v=>v===null)||service+products!==subtotal||subtotal-discount!==final||final<=0||(model==="55"?products:service)<=0)fail("FISCAL_ORDER_TOTALS_UNVERIFIED");
 return {service,products,subtotal,discount,final,modelSubtotal:model==="55"?products:service,mixed:service>0&&products>0,discountReview:service>0&&products>0&&discount>0};
}
const decimal=n=>(n/100).toFixed(2);
export function selectServiceLink(items,links){
 if(!Array.isArray(items)||!items.length||!Array.isArray(links))fail("FISCAL_PROFILE_LINK_REQUIRED");
 const matched=items.map(i=>{
  if(i.item_type!=="service"||!uuid.test(i.general_service_id||""))fail("FISCAL_PROFILE_LINK_REQUIRED");
  const found=links.filter(l=>l.model==="NFSE"&&l.target_id===i.general_service_id&&l.profile_id!=null&&l.profile_version!=null);
  if(found.length!==1)fail("FISCAL_PROFILE_LINK_REQUIRED");
  return found[0];
 });
 const first=matched[0];
 if(matched.some(l=>l.profile_id!==first.profile_id||l.profile_version!==first.profile_version))fail("FISCAL_GOODS_PROFILE_CONFLICT");
 return {id:first.profile_id,version:first.profile_version};
}
// Plan the service portion of an OS using its already allocated cent-level
// discounts. A plan is read-only until multi-document source identity exists.
export function planLinkedNfseGroups(serviceItems,commercialItems,links){
 if(!Array.isArray(serviceItems)||!Array.isArray(commercialItems)||!Array.isArray(links)||serviceItems.length!==commercialItems.length||!serviceItems.length)fail("FISCAL_NFSE_SERVICE_TOTALS");
 const groups=new Map();
 for(let index=0;index<serviceItems.length;index++){
   const source=serviceItems[index],item=commercialItems[index];
   const profile=selectServiceLink([source],links);
   const key=JSON.stringify([String(profile.id),String(profile.version)]);
   const unit=cents(item.unit_price),discount=cents(item.discount),quantity=Number(item.quantity);
   if(unit===null||discount===null||!Number.isSafeInteger(quantity)||quantity<1||!Number.isSafeInteger(unit*quantity)||unit*quantity<=discount)fail("FISCAL_NFSE_SERVICE_TOTALS");
   const group=groups.get(key)??{profile,gross:0,discount:0,net:0,items:[]};
   group.gross+=unit*quantity;group.discount+=discount;group.net+=unit*quantity-discount;
   group.items.push({id:source.id,description:item.description,gross:unit*quantity,discount,net:unit*quantity-discount});
   if(![group.gross,group.discount,group.net].every(Number.isSafeInteger))fail("FISCAL_NFSE_SERVICE_TOTALS");
   groups.set(key,group);
 }
 return [...groups.values()];
}
export function splitMixedOrderItems(order,items,model){
 const plan=planOrderDocuments(order);
 if(!plan.mixed||!["55","NFSE"].includes(model)||!Array.isArray(items)||!items.length||items.length>100)fail("FISCAL_ORDER_TOTALS_UNVERIFIED");
 const goods=items.filter(i=>i.item_type==="product"),services=items.filter(i=>["service","custom_service"].includes(i.item_type));
 if(goods.length+services.length!==items.length||!goods.length||!services.length)fail("FISCAL_ORDER_TOTALS_UNVERIFIED");
 const sum=list=>list.reduce((n,i)=>{const v=cents(i.subtotal);if(v===null||v<=0||cents(i.additional_cost??0)!==0)fail("FISCAL_ORDER_TOTALS_UNVERIFIED");return n+BigInt(v);},0n);
 for(const [m,list] of [["55",goods],["NFSE",services]]){const doc=plan.documents.find(d=>d.model===m);if(!doc||doc.net<=0||sum(list)!==BigInt(doc.gross))fail("FISCAL_ORDER_TOTALS_UNVERIFIED");}
 const doc=plan.documents.find(d=>d.model===model);
 return {items:model==="55"?goods:services,discount:doc.discount,net:doc.net,gross:doc.gross};
}
export function buildNfseServiceItems(items,totals){
 if(!Array.isArray(items)||!items.length||items.length>100||totals.products!==0||totals.discount<0||totals.discount>=totals.service)fail("FISCAL_NFSE_SERVICE_TOTALS");
 const normalized=items.map(i=>{
   const q=Number(i.quantity),unit=cents(i.unit_price),subtotal=cents(i.subtotal),description=String(i.title_snapshot??"").trim();
   if(!["service","custom_service"].includes(i.item_type)||!Number.isSafeInteger(q)||q<1||q>10000||unit===null||unit<=0||subtotal===null||!Number.isSafeInteger(unit*q)||unit*q!==subtotal||cents(i.additional_cost??0)!==0||!description||description.length>500)fail("FISCAL_NFSE_SERVICE_TOTALS");
   return {q,unit,subtotal,description};
 });
 if(normalized.reduce((sum,i)=>sum+i.subtotal,0)!==totals.service)fail("FISCAL_NFSE_SERVICE_TOTALS");
 // Allocate discount in cents, with largest remainder and a deterministic tie-break.
 const total=BigInt(totals.service),discount=BigInt(totals.discount);
 const portions=normalized.map((i,index)=>{const n=BigInt(i.subtotal)*discount;return {index,cents:Number(n/total),remainder:n%total};});
 const remain=totals.discount-portions.reduce((sum,i)=>sum+i.cents,0);
 const sorted=[...portions].sort((a,b)=>a.remainder===b.remainder?a.index-b.index:a.remainder>b.remainder?-1:1);
 for(let j=0;j<remain;j++)sorted[j].cents++;
 return normalized.map((i,index)=>({discount:decimal(portions[index].cents),quantity:String(i.q),unit_price:decimal(i.unit),description:i.description}));
}
// A single /validate selects one profile and version for the whole document.
// All catalog codes must belong to that profile. Monetary amounts are cents.
export function buildProductionGoodsItems(items,links,{subtotal,discount},source){
 if(!["os","sale"].includes(source)||!Array.isArray(items)||items.length<1||items.length>100||!Array.isArray(links)||!Number.isSafeInteger(subtotal)||!Number.isSafeInteger(discount)||subtotal<=0||discount<0||discount>=subtotal)fail("FISCAL_ORDER_TOTALS_UNVERIFIED");
 const normalized=items.map(item=>{
   const q=Number(item.quantity),unit=cents(item.unit_price),line=cents(source==="os"?item.subtotal:item.line_total);
   if(!item.inventory_item_id||!Number.isSafeInteger(q)||q<1||q>10000||unit===null||unit<=0||line===null||!Number.isSafeInteger(unit*q)||unit*q!==line||source==="os"&&(item.item_type!=="product"||cents(item.additional_cost??0)!==0)||source==="sale"&&(Number(item.base_quantity)!==q||Number(item.conversion_factor_snapshot)!==1))fail("FISCAL_ORDER_OUTSIDE_PILOT");
   const matches=links.filter(l=>l.model==="55"&&l.target_id===item.inventory_item_id&&typeof l.catalog_code==="string"&&l.catalog_code&&l.profile_id!=null&&l.profile_version!=null);
   if(matches.length!==1)fail("FISCAL_PROFILE_LINK_REQUIRED");
   const link=matches[0],description=source==="os"?item.title_snapshot:item.product_name_snapshot;
   if(typeof description!=="string"||!description.trim()||description.trim().length>120)fail("INVALID_FIELD");
   return {q,unit,line,link,description:description.trim()};
 });
 const first=normalized[0].link;
 const byCode=new Map();
 for(const x of normalized){const ref={id:x.link.profile_id,version:x.link.profile_version};const old=byCode.get(x.link.catalog_code);if(old&&(old.id!==ref.id||old.version!==ref.version))fail("FISCAL_GOODS_PROFILE_CONFLICT");byCode.set(x.link.catalog_code,ref);}
 const itemProfiles=Object.fromEntries([...byCode].filter(([,v])=>v.id!==first.profile_id||v.version!==first.profile_version));
 if(Object.keys(itemProfiles).length>10)fail("FISCAL_GOODS_PROFILE_CONFLICT");
 if(normalized.reduce((sum,x)=>sum+BigInt(x.line),0n)!==BigInt(subtotal))fail("FISCAL_ORDER_TOTALS_UNVERIFIED");
 const amounts=normalized.map((x,index)=>{const raw=BigInt(x.line)*BigInt(discount);return {index,value:Number(raw/BigInt(subtotal)),rest:raw%BigInt(subtotal)};});
 const remaining=discount-amounts.reduce((sum,x)=>sum+x.value,0);
 const ranked=[...amounts].sort((a,b)=>a.rest===b.rest?a.index-b.index:a.rest>b.rest?-1:1);
 for(let i=0;i<remaining;i++)ranked[i].value++;
 if(normalized.some((x,i)=>amounts[i].value>=x.line))fail("FISCAL_ORDER_TOTALS_UNVERIFIED");
 return {profileId:first.profile_id,profileVersion:first.profile_version,catalogCode:first.catalog_code,...(Object.keys(itemProfiles).length?{itemProfiles}:{}),items:normalized.map((x,i)=>({catalog_code:x.link.catalog_code,description:x.description,quantity:String(x.q),unit_price:decimal(x.unit),discount:decimal(amounts[i].value)}))};
}
// A used product is evidence of execution, not a second billable line.
// Only allow production when used quantities reconcile to the commercial items.
export function verifyUsedCommercialProducts(items,usedItems){
 if(!Array.isArray(items)||!Array.isArray(usedItems)||usedItems.length>100)fail("FISCAL_ORDER_OUTSIDE_PILOT");
 const billed=new Map();
 for(const i of items.filter(i=>i.item_type==="product")){
   const q=Number(i.quantity);
   if(!i.inventory_item_id||!Number.isSafeInteger(q)||q<=0)fail("FISCAL_ORDER_TOTALS_UNVERIFIED");
   // Fiscal unit conversion is not yet proven for boxes: require review rather than guessing.
   if(String(i.unit_snapshot??"").toLowerCase()==="cx")fail("FISCAL_ORDER_OUTSIDE_PILOT");
   billed.set(i.inventory_item_id,(billed.get(i.inventory_item_id)??0)+q);
 }
 const used=new Map();
 for(const i of usedItems){
   const q=Number(i.quantity);
   if(!i.inventory_item_id||!Number.isSafeInteger(q)||q<=0)fail("FISCAL_ORDER_OUTSIDE_PILOT");
   used.set(i.inventory_item_id,(used.get(i.inventory_item_id)??0)+q);
 }
 for(const [id,q] of used)if(billed.get(id)!==q)fail("FISCAL_USED_PRODUCTS_REVIEW_REQUIRED");
}
// Recover fiscal payment methods exclusively from the persisted commercial plan.
const fiscalMethodCodes={cash:"01",credit_card:"03",debit_card:"04",boleto:"15",pix:"17"};
export function linkedFiscalPayments({entry,installments,methods,plan,total,documentTotal=total}){
 if(!entry||entry.entry_type!=="receivable"||entry.approval_status!=="approved"||entry.cancelled_at||entry.reversed_at||cents(entry.original_amount)!==total||!Array.isArray(installments)||!installments.length||installments.length>100||installments.some(i=>cents(i.original_amount)===null||cents(i.original_amount)<=0)||installments.reduce((sum,i)=>sum+cents(i.original_amount),0)!==total||!Array.isArray(plan)||!plan.length||plan.length>100||!Array.isArray(methods)||!Number.isSafeInteger(documentTotal)||documentTotal<=0||documentTotal>total)fail("FISCAL_PAYMENT_REVIEW_REQUIRED");
 const grouped=new Map();
 for(const line of plan){
   const amount=cents(line?.amount),method=methods.find(m=>m.id===line?.payment_method_id);
   const type=method&&Object.hasOwn(fiscalMethodCodes,method.method_type)?fiscalMethodCodes[method.method_type]:null;
   if(!type||amount===null||amount<=0)fail("FISCAL_PAYMENT_REVIEW_REQUIRED");
   grouped.set(type,(grouped.get(type)||0)+amount);
 }
 if([...grouped.values()].reduce((a,b)=>a+b,0)!==total||grouped.size>10)fail("FISCAL_PAYMENT_REVIEW_REQUIRED");
 // Split mixed OS proportionally in cents, with deterministic largest remainders.
 const parts=[...grouped].sort(([a],[b])=>a.localeCompare(b)).map(([type,amount])=>{const v=BigInt(amount)*BigInt(documentTotal);return {type,amount:Number(v/BigInt(total)),rest:v%BigInt(total)}});
 const residual=documentTotal-parts.reduce((n,p)=>n+p.amount,0);
 const ranked=[...parts].sort((a,b)=>a.rest===b.rest?a.type.localeCompare(b.type):a.rest>b.rest?-1:1);
 for(let i=0;i<residual;i++)ranked[i].amount++;
 return parts.filter(p=>p.amount>0).map(p=>({type:p.type,amount:decimal(p.amount)}));
}
export function buildLinkedOrderNfe({order,items,usedCount,usedItems,entry,installments,method,methods,link,links,draft,series,municipality,confirm}){
 if(confirm!==true||typeof series!=="string"||!/^\d{1,3}$/.test(series)||typeof municipality!=="string"||!/^\d{7}$/.test(municipality)||links===undefined&&!/^28\d{5}$/.test(municipality))fail("CONFIRMATION_REQUIRED");
 const totals=orderDraftSummary(order,"55");
 if(draft.model!=="55"||draft.state!=="review"||order.updated_at!==draft.source_updated_at||Object.entries(totals).some(([k,v])=>draft.summary?.[k]!==v))fail("FISCAL_DRAFT_SOURCE_CHANGED");
 // Homologation keeps the proven pilot; production reconciles recorded custody to the billed products.
 if(!Array.isArray(items)||!items.length||totals.mixed&&links===undefined)fail("FISCAL_ORDER_OUTSIDE_PILOT");
 if(links===undefined){if(usedCount!==0)fail("FISCAL_ORDER_OUTSIDE_PILOT");}
 else {
   if(!Array.isArray(usedItems)||usedItems.length!==usedCount)fail("FISCAL_ORDER_OUTSIDE_PILOT");
   verifyUsedCommercialProducts(items,usedItems);
 }
 const split=totals.mixed?splitMixedOrderItems(order,items,"55"):null;
 const expanded=links!==undefined?buildProductionGoodsItems(split?split.items:items,links,{subtotal:totals.products,discount:split?split.discount:totals.discount},"os"):null;
 const item=items[0];
 if(!expanded&&(items.length!==1||item.item_type!=="product"||Number(item.quantity)!==1||!item.inventory_item_id||cents(item.additional_cost)!==0||cents(item.unit_price)!==totals.products||cents(item.subtotal)!==totals.products))fail("FISCAL_ORDER_OUTSIDE_PILOT");
 if(!expanded&&(!link||link.model!=="55"||link.target_id!==item.inventory_item_id||!link.catalog_code))fail("FISCAL_PROFILE_LINK_REQUIRED");
 const plan=entry?.source_details?.payment_plan;
 const payments=expanded?linkedFiscalPayments({entry,installments,methods:methods??[method].filter(Boolean),plan,total:totals.final,documentTotal:split?split.net:totals.final}):null;
 if(!expanded){if(!entry||entry.entry_type!=="receivable"||entry.approval_status!=="approved"||entry.cancelled_at||entry.reversed_at||cents(entry.original_amount)!==totals.final||!Array.isArray(plan)||plan.length!==1||cents(plan[0]?.amount)!==totals.final||method?.id!==plan[0]?.payment_method_id||method?.method_type!=="cash"||!Array.isArray(installments)||installments.length!==1||installments[0].total_installments!==1||cents(installments[0].original_amount)!==totals.final||installments[0].due_date!==entry.issue_date)fail("FISCAL_PAYMENT_OUTSIDE_PILOT");}

 const customer=order.customer;
 const addresses=Array.isArray(customer?.addresses)?customer.addresses:[];
 const defaults=addresses.filter(a=>a.is_default===true);
 const address=defaults.length===1?defaults[0]:defaults.length===0&&addresses.length===1?addresses[0]:null;
 const uf=String(address?.state??"").toUpperCase(),tax=String(customer?.customer_type==="PJ"?customer.cnpj??"":customer?.document??"").replace(/\D/g,""),name=customer?.customer_type==="PJ"?customer.legal_name:customer?.full_name;
 if(!["PF","PJ"].includes(customer?.customer_type)||!new RegExp(customer.customer_type==="PJ"?"^\\d{14}$":"^\\d{11}$").test(tax)||!name||customer.state_registration||!address||!validFiscalMunicipality(uf,municipality)||!expanded&&(uf!=="SE"||customer.customer_type!=="PF")||!["street","number","neighborhood","city","zip_code"].every(k=>String(address[k]??"").trim()))fail("FISCAL_CUSTOMER_OUTSIDE_PILOT");
 return {requestKey:draft.id,profileId:expanded?expanded.profileId:link.profile_id,profileVersion:expanded?expanded.profileVersion:link.profile_version,catalogCode:expanded?expanded.catalogCode:link.catalog_code,series,commercial:{...(expanded?{items:expanded.items,payments,...(expanded.itemProfiles?{item_profiles:expanded.itemProfiles}:{})}:{description:item.title_snapshot,unitPrice:decimal(totals.products),discount:decimal(totals.discount)}),customer:{tax_id:tax,name,address:{street:address.street,number:address.number,district:address.neighborhood,city:address.city,uf,municipality,postal_code:String(address.zip_code).replace(/\D/g,"")}}}};
}
export function buildSaleNfe({sale,items,entry,method,methods,settlements,installments,returns,link,links,series,municipality}){
 if(sale?.status!=="confirmed"||sale.cancelled_at||sale.payment_status!=="paid"||sale.fulfillment_status!=="delivered"||!sale.fulfilled_at||!Array.isArray(returns)||returns.length)fail("FISCAL_SALE_REVIEW_REQUIRED");
 if(!/^\d{1,3}$/.test(series||"")||!/^\d{7}$/.test(municipality||"")||links===undefined&&!/^28\d{5}$/.test(municipality||""))fail("INVALID_FIELD");
 const subtotal=cents(sale.subtotal),discount=cents(sale.discount_amount),total=cents(sale.total_amount);
 if([subtotal,discount,total].some(v=>v===null)||subtotal-discount!==total||total<=0||!Array.isArray(items)||!items.length)fail("FISCAL_ORDER_TOTALS_UNVERIFIED");
 const expanded=links!==undefined?buildProductionGoodsItems(items,links,{subtotal,discount},"sale"):null;
 const item=items[0];
 if(!expanded&&(items.length!==1||!item.inventory_item_id||Number(item.quantity)!==1||Number(item.base_quantity)!==1||Number(item.conversion_factor_snapshot)!==1||cents(item.unit_price)!==subtotal||cents(item.line_total)!==subtotal))fail("FISCAL_ORDER_OUTSIDE_PILOT");
 if(!expanded&&(!link||link.model!=="55"||link.target_id!==item.inventory_item_id||!link.catalog_code))fail("FISCAL_PROFILE_LINK_REQUIRED");
 if(!entry||entry.id!==sale.financial_entry_id||entry.origin_type!=="sales_order"||entry.origin_reference!==sale.id)fail("FISCAL_PAYMENT_REVIEW_REQUIRED");
 const payments=expanded&&settlements!==undefined?linkedFiscalPayments({entry,installments,methods,plan:settlements.map(r=>({payment_method_id:r.payment_method_id,amount:r.principal_amount})),total}):null;
 if(!payments){if(!entry||entry.id!==sale.financial_entry_id||entry.origin_type!=="sales_order"||entry.origin_reference!==sale.id||entry.approval_status!=="approved"||entry.entry_type!=="receivable"||entry.cancelled_at||entry.reversed_at||cents(entry.original_amount)!==total||method?.id!==sale.payment_method_id||method.method_type!=="cash"||!Array.isArray(installments)||installments.length!==1||installments[0].total_installments!==1||cents(installments[0].original_amount)!==total||installments[0].due_date!==entry.issue_date)fail("FISCAL_PAYMENT_OUTSIDE_PILOT");}

 const customer=sale.customer,addresses=Array.isArray(customer?.addresses)?customer.addresses:[],defaults=addresses.filter(a=>a.is_default===true),address=defaults.length===1?defaults[0]:defaults.length===0&&addresses.length===1?addresses[0]:null;
 const uf=String(address?.state??"").toUpperCase(),tax=String(customer?.customer_type==="PJ"?customer.cnpj??"":customer?.document??"").replace(/\D/g,""),name=customer?.customer_type==="PJ"?customer.legal_name:customer?.full_name;
 if(!["PF","PJ"].includes(customer?.customer_type)||!new RegExp(customer.customer_type==="PJ"?"^\\d{14}$":"^\\d{11}$").test(tax)||tax!==String(sale.customer_document_snapshot??"").replace(/\D/g,"")||!name||customer.state_registration||!address||!validFiscalMunicipality(uf,municipality)||!expanded&&(uf!=="SE"||customer.customer_type!=="PF")||!["street","number","neighborhood","city","zip_code"].every(k=>String(address[k]??"").trim()))fail("FISCAL_CUSTOMER_OUTSIDE_PILOT");
 return {profileId:expanded?expanded.profileId:link.profile_id,profileVersion:expanded?expanded.profileVersion:link.profile_version,catalogCode:expanded?expanded.catalogCode:link.catalog_code,series,commercial:{...(expanded?{items:expanded.items,...(payments?{payments}:{}),...(expanded.itemProfiles?{item_profiles:expanded.itemProfiles}:{})}:{description:item.product_name_snapshot,unitPrice:decimal(subtotal),discount:decimal(discount)}),customer:{tax_id:tax,name,address:{street:address.street,number:address.number,district:address.neighborhood,city:address.city,uf,municipality,postal_code:String(address.zip_code).replace(/\D/g,"")}}}};
}
export async function handleTenantFiscal({admin,acting,account,binding:b,body,actorId,permitted,allowWrites,resolveToken,resolveManifestationCredentials,resolveManifestationEvidence,resolvePartnerToken,allowDirectProduction=false}){
 const action=body.action,org=b.organization_id;
 if(!fiscalActionAllowed(action,permitted))fail("FISCAL_ACCESS_DENIED");
 if(![undefined,"os","sale"].includes(body.sourceType)||!tenantPermission(action,permitted,body.sourceType)||body.organizationId!==org)fail("FISCAL_ACCESS_DENIED");
 const scope=q=>q.eq("organization_id",org).eq("binding_id",b.id);
 const draftFields="id,service_order_id,os_number,model,state,summary,source_updated_at,created_at,updated_at";
 const linkFields="id,model,target_id,profile_id,profile_version,catalog_code,profile_label,session_revision,updated_at,tax_group_id";
 // Query once per batch and only when a group is present.
 const loadLinkGroups=async(links,model,environment)=>{
   const ids=[...new Set(links.map(l=>l.tax_group_id).filter(Boolean))];
   return ids.length?result(await scope(admin.from("fiscal_tax_groups").select("id,model,profile_id,profile_version,session_revision,archived")).eq("account_id",b.account_id).eq("cnpj",b.cnpj).eq("model",model).eq("environment",environment).in("id",ids)):[];
 };
 const checkedGroupLinks=async(links,model,environment,{preview=false}={})=>{
   const groups=await loadLinkGroups(links,model,environment);
   const valid=links.filter(l=>taxGroupLinkCurrent(l,groups,account.session_revision));
   if(!preview&&valid.length!==links.length)fail("FISCAL_PROFILE_LINK_REQUIRED");
   return valid;
 };
 const now=()=>new Date().toISOString();
 const targetTable=model=>model==="NFSE"?"general_services":"inventory_items";
 const catalogEnvironment=body.environment===1?1:2;
 const validateCatalogModel=()=>{if(!["55","65","NFSE"].includes(body.model)||body.environment!==undefined&&![1,2].includes(body.environment))fail("INVALID_MODEL")};
 const validateModel=()=>{if(!models.includes(body.model))fail("INVALID_MODEL")};
 async function providerCall(command,extra={},write=false,linkedDraftId=null,nfseContext=null){
   if(!fiscalActionAllowed(command,permitted))fail("FISCAL_ACCESS_DENIED");
   const token=await resolveToken();
   const provider=createFiscontroleProvider({token,timeoutMs:45000,allowHomologationWrites:write&&allowWrites,allowNfseProductionDrafts:!!nfseContext&&["nfse_draft_create","nfse_draft_validate"].includes(command),allowNfseReconciliation:!!nfseContext&&command==="nfse_draft_reconcile"&&permitted("fiscal.recovery.manage")&&permitted("fiscal.issue.service")&&permitted("fiscal.homologation.issue"),allowNfseProductionIssue:!!nfseContext&&(["nfse_draft_issue","nfse_draft_process"].includes(command)||command==="nfse_draft_retry_unsent"&&permitted("fiscal.recovery.manage")&&permitted("fiscal.issue.service")&&permitted("fiscal.homologation.issue")),allowNfseProductionPreparation:command==="nfse_production_prepare"&&permitted("fiscal.settings.manage"),allowNfseProductionCancel:!!nfseContext&&["nfse_cancel_send","nfse_cancel_process"].includes(command),allowGoodsProductionPreparation:command==="goods_production_prepare"&&permitted("fiscal.settings.manage"),allowGoodsProductionDrafts:!!nfseContext&&["goods_draft_create","goods_draft_validate"].includes(command),allowGoodsProductionIssue:!!nfseContext&&["goods_draft_issue","goods_draft_process"].includes(command),allowGoodsProductionEvents:!!nfseContext&&["goods_event_send","goods_event_process"].includes(command),allowProductionDraftSave:!!nfseContext&&["goods_draft_save","nfse_draft_save"].includes(command),allowPartnerDraftDelete:command==="avulsa_delete"&&nfseContext?.sourceType==="standalone"});
   const inventory=await provider.listCompanies();
   if(!Array.isArray(inventory.empresas))fail("FISCAL_PROVIDER_INVENTORY_UNAVAILABLE");
   const companies=inventory.empresas.map(c=>({cnpj:typeof c.cnpj==="string"?c.cnpj.replace(/\D/g,""):""}));
   return handleNfeAdmin({admin,provider,account,companies,body:{...extra,action:command,organizationId:org},actorId,linkedDraftId,nfseContext,eventPermitted:kind=>{const key=fiscalEventPermission(kind);return !!key&&permitted(key);}});
 }
 const preferenceTable=()=>admin.from("fiscal_emission_preferences");
 const preferenceScope=(q,model,environment)=>scope(q).eq("account_id",b.account_id).eq("cnpj",b.cnpj).eq("model",model).eq("environment",environment);
 const readPreference=async(model,environment)=>result(await preferenceScope(preferenceTable().select("profile_id,profile_version,series,session_revision"),model,environment).maybeSingle());
 // A failed optional preference read must not prevent normal manual issuance.
 const suggestedPreference=async(model,options)=>{try{return verifiedPreference(await readPreference(model,1),options,model,account.session_revision);}catch{return {profile:null,series:null,reviewRequired:true};}};
 if(["emission_preferences_get","emission_preferences_save"].includes(action)){
   validateCatalogModel();
   if(![1,2].includes(body.environment))fail("INVALID_FIELD");
   const options=await providerCall("emission_preference_options",{environment:body.environment,fiscalModel:body.model});
   if(action==="emission_preferences_save"){
     const patch=validatePreference(body,options);
     result(await preferenceTable().upsert({...patch,binding_id:b.id,organization_id:org,account_id:b.account_id,cnpj:b.cnpj,model:body.model,environment:body.environment,session_revision:account.session_revision,updated_by:actorId,updated_at:now()},{onConflict:"binding_id,environment,model"}));
   }
   const stored=await readPreference(body.model,body.environment);
   return {...options,stored,preference:verifiedPreference(stored,options,body.model,account.session_revision)};
 }
 if(action==="portal_issued_download"){
   if(!uuid.test(body.portalId||"")||!["authorized","pdf"].includes(body.kind)||!Object.keys(body).every(k=>["organizationId","action","portalId","kind"].includes(k)))fail("FISCAL_ACCESS_DENIED");
   const company=await resolvePortalIssuer(admin,b,account);
   const row=result(await scope(admin.from("fiscal_portal_issued_documents").select("*")).eq("account_id",b.account_id).eq("cnpj",b.cnpj).eq("external_company_id",company).eq("session_revision",account.session_revision).eq("id",body.portalId).eq("state","authorized").maybeSingle());
   if(!row)fail("OPERATION_NOT_AVAILABLE");
   const provider=createFiscontroleProvider({token:await resolveToken(),timeoutMs:15000});
   const d=portalDetail(await provider.emission({operation:"detail",company,environment:1,payload:{id:row.remote_id}}),row.remote_id,company,b.cnpj);
   if(d.state!=="authorized"||!portalMatchesStored(d,row))fail("FISCAL_PORTAL_IDENTITY_UNVERIFIED");
   let file;
   if(body.kind==="authorized"||!row.fiscal_key||!d.number){
    const original=await portalStoredFile(provider,company,row.remote_id,"authorized");
    if(original.sha256!==row.xml_sha256)fail("FISCAL_PORTAL_XML_CHANGED");
    if(body.kind==="authorized")file=original;
   }
   if(!file)file=await portalStoredFile(provider,company,row.remote_id,"pdf");
   return {contentBase64:file.contentBase64,mime:file.mime,filename:"nfse-"+row.official_number+(body.kind==="pdf"?".pdf":".xml")};
 }
 if(action==="issued_crm_download"){
   if(!uuid.test(body.operationId||"")||!["authorized","pdf"].includes(body.kind)||!Object.keys(body).every(k=>["organizationId","action","operationId","kind"].includes(k)))fail("FISCAL_ACCESS_DENIED");
   const ledger=async(nfse)=>result(await scope(admin.from(nfse?"fiscal_nfse_production_drafts":"fiscal_goods_production_operations").select("id,service_order_id,standalone_id,order_draft_id,source_updated_at,official_number,remote_id"+(nfse?"":",sales_order_id"))).eq("account_id",b.account_id).eq("cnpj",b.cnpj).eq("session_revision",account.session_revision).eq("state","authorized").eq("id",body.operationId).maybeSingle());
   const [service,goods]=await Promise.all([ledger(true),ledger(false)]);
   if(Boolean(service)===Boolean(goods))fail("OPERATION_NOT_AVAILABLE");
   const row=service||goods;
   const sourceType=row.standalone_id?"standalone":row.sales_order_id?"sale":"os";
   const orderId=row.standalone_id||row.sales_order_id||row.service_order_id;
   if(!uuid.test(orderId||"")||!uuid.test(row.remote_id||"")||!row.official_number)fail("OPERATION_NOT_AVAILABLE");
   return providerCall(service?"nfse_draft_download":"goods_draft_download",{kind:body.kind},false,sourceType==="os"?row.order_draft_id:null,{sourceType,orderId,sourceUpdatedAt:row.source_updated_at});
 }
 if(orderFiscalActions.includes(action)){
   // Narrow read-only OS access; never expose a general fiscal listing, XML,
   // fiscal settings, draft mutations, issuance or cancellation here.
   if(!Object.keys(body).every(k=>["organizationId","action","orderId","draftId"].includes(k))||!uuid.test(body.orderId||"")||body.draftId!==undefined&&!uuid.test(body.draftId||""))fail("FISCAL_ACCESS_DENIED");
   const order=result(await acting.from("service_orders").select("id").eq("organization_id",org).eq("id",body.orderId).maybeSingle());
   if(!order)fail("FISCAL_ACCESS_DENIED");
   const drafts=result(await scope(admin.from("fiscal_order_drafts").select("id,model,source_updated_at")).eq("service_order_id",order.id).eq("state","review"));
   const ids=drafts.map(d=>d.id);
   const ledger=async(table)=>ids.length?result(await scope(admin.from(table).select("order_draft_id,official_number")).eq("account_id",b.account_id).eq("cnpj",b.cnpj).eq("service_order_id",order.id).eq("session_revision",account.session_revision).eq("state","authorized").in("order_draft_id",ids)):[];
   const [services,goods]=await Promise.all([ledger("fiscal_nfse_production_drafts"),ledger("fiscal_goods_production_operations")]);
   const authorized=drafts.flatMap(d=>{
     const rows=d.model==="NFSE"?services:d.model==="55"?goods:[];
     const matches=rows.filter(r=>r.order_draft_id===d.id&&r.official_number);
     return matches.length===1?[{id:d.id,model:d.model,number:String(matches[0].official_number)}]:[];
   });
   if(body.draftId===undefined)return authorized;
   const selected=authorized.find(d=>d.id===body.draftId);
   if(!selected)fail("FISCAL_ACCESS_DENIED");
   const draft=drafts.find(d=>d.id===selected.id);
   return providerCall(selected.model==="NFSE"?"nfse_draft_download":"goods_draft_download",{kind:"pdf"},false,draft.id,{orderId:order.id,sourceUpdatedAt:draft.source_updated_at});
 }
 if(remoteDraftActions.includes(action))return handleRemoteDraft({admin,acting,account,binding:b,body,actorId,permitted,tenantPermission,resolvePartnerToken});
 if(action==="fiscal_pending_status_sync")return syncPendingStatus({admin,binding:b,account,actorId,resolveToken});
 if(["additional_info_default_get","additional_info_default_save"].includes(action)){
   if(![1,2].includes(body.environment)||!["55","65","NFSE"].includes(body.model))fail("INVALID_FIELD");
   const profile=body.profileId===undefined||body.profileId===null||body.profileId===""?"":String(body.profileId);
   if(profile&&!/^[A-Za-z0-9_.-]{1,80}$/.test(profile))fail("INVALID_FIELD");
   const table=()=>admin.from("fiscal_additional_information_defaults");
   const scoped=q=>scope(q).eq("environment",body.environment).eq("model",body.model);
   if(action==="additional_info_default_save"){
     if(body.confirm!==true||typeof body.additionalInformation!=="string")fail("CONFIRMATION_REQUIRED");
     const content=normalizeAdditionalInformation(body.additionalInformation,body.model);
     // Empty means remove the override; subsequent lookups fall back to the company text.
     if(!content)result(await scoped(table().delete()).eq("profile_key",profile));
     else result(await table().upsert({organization_id:org,binding_id:b.id,environment:body.environment,model:body.model,profile_key:profile,content,updated_at:now(),updated_by:actorId},{onConflict:"binding_id,environment,model,profile_key"}));
     return {saved:true};
   }
   const rows=result(await scoped(table().select("profile_key,content,updated_at")).in("profile_key",profile?["",profile]:[""]).limit(2));
   const exact=rows.find(r=>r.profile_key===profile),fallback=rows.find(r=>r.profile_key==="");
   return {text:exact?.content??fallback?.content??"",exactText:exact?.content??"",source:exact?(profile?"profile":"company"):fallback?"company":null};
 }
 if(action==="product_gtin"){
   const gtin=normalizeGtin(body.gtin);
   if(!gtin)fail("INVALID_GTIN");
   const issuer=result(await scope(admin.from("fiscal_homologation_issuers").select("external_company_id,session_revision")).eq("account_id",b.account_id).eq("cnpj",b.cnpj).maybeSingle());
   const company=Number(issuer?.external_company_id);
   if(!issuer||issuer.session_revision!==account.session_revision||!Number.isSafeInteger(company)||company<1)fail("EMITTER_BINDING_REQUIRED");
   const token=await resolvePartnerToken?.({bindingId:b.id,environment:1,sessionRevision:account.session_revision});
   if(!token)fail("FISCAL_PARTNER_CREDENTIAL_REQUIRED");
   return lookupGtin({provider:createFiscontroleProvider({token,timeoutMs:20000}),company,gtin});
 }
 if(directActions.includes(action)){
   const partnerEnvironment=body.environment===1?1:2;
   const session=async(flags={})=>createFiscontroleProvider({token:await resolveToken(),timeoutMs:45000,allowDirectEmission:flags.write===true});
   const partner=async(flags={})=>{
     const token=await resolvePartnerToken?.({bindingId:b.id,environment:partnerEnvironment,sessionRevision:account.session_revision});
     return token?createFiscontroleProvider({token,timeoutMs:30000,allowDirectEmission:flags.write===true}):null;
   };
   const resolveLinks=async(ids,environment)=>checkedGroupLinks(result(await scope(admin.from("fiscal_catalog_links").select(linkFields)).eq("model","65").eq("environment",environment).eq("session_revision",account.session_revision).in("target_id",ids)),"65",environment,{preview:true});
   return handleDirectEmission({admin,acting,account,binding:b,body,actorId,permitted,allowWrites,allowProduction:allowDirectProduction,session,partner,resolveLinks});
 }
 if(partnerActions.includes(action)){
   if(![1,2].includes(body.environment))fail("INVALID_FIELD");
   const issuer=result(await scope(admin.from("fiscal_homologation_issuers").select("external_company_id,session_revision")).eq("account_id",b.account_id).eq("cnpj",b.cnpj).maybeSingle());
   const company=Number(issuer?.external_company_id);
   if(!issuer||issuer.session_revision!==account.session_revision||!Number.isSafeInteger(company)||company<1)fail("EMITTER_BINDING_REQUIRED");
   const token=await resolvePartnerToken?.({bindingId:b.id,environment:body.environment,sessionRevision:account.session_revision});
   return handlePartnerManagement({action,body,company,environment:body.environment,cnpj:b.cnpj,provider:token?createFiscontroleProvider({token,timeoutMs:20000,allowPartnerProfileWrite:action==="partner_profile_save",allowPartnerCatalogWrite:["partner_product_create","partner_product_update","partner_product_archive","partner_catalog_archive"].includes(action)}):null});
 }
 if(documentEventActions.includes(action)){
   const scoped=q=>scope(q).eq("account_id",b.account_id).eq("cnpj",b.cnpj);
   const fields="id,service_order_id,standalone_id,order_draft_id,source_updated_at,session_revision,state,official_number,access_key,protocol,remote_id,updated_at";
   const ledger=(nfse)=>scoped(admin.from(nfse?"fiscal_nfse_production_drafts":"fiscal_goods_production_operations").select(fields+(nfse?",cancel_state":",sales_order_id"))).in("state",["authorized","cancelled"]).eq("session_revision",account.session_revision);
   const sourceOf=r=>r.standalone_id?"standalone":r.sales_order_id?"sale":"os";
   const allowed=(r,nfse)=>{const source=sourceOf(r);return nfse?(source==="standalone"?tenantPermission("avulsa_cancel_status",permitted):tenantPermission("nfse_cancel_status",permitted,"os")):(source==="standalone"?tenantPermission("avulsa_event_status",permitted):tenantPermission("goods_event_status",permitted,source));};
   const valid=(r,nfse)=>!!r.official_number&&(!!r.protocol||nfse&&/^\d{50}$/.test(r.access_key||"")&&r.access_key.slice(9,23)===b.cnpj&&r.access_key.slice(23,36)===r.official_number)&&uuid.test(r.remote_id||"")&&r.session_revision===account.session_revision;
   const project=(r,nfse)=>({operationId:r.id,model:nfse?"NFSE":"55",state:r.state,number:r.official_number,cancelState:r.cancel_state??null,sourceType:sourceOf(r),updatedAt:r.updated_at});
   if(action==="document_event_list"){
     const page=body.page??1,limit=body.limit??20;if(!Number.isSafeInteger(page)||page<1||page>100||!Number.isSafeInteger(limit)||limit<1||limit>50)fail("INVALID_FILTER");
     // Each ledger is bounded; request the next page if more authorized rows exist.
     const [g,n]=await Promise.all([false,true].map(nfse=>ledger(nfse).order("updated_at",{ascending:false}).order("id",{ascending:false}).range(0,page*limit)));
     const all=[...result(g).filter(r=>valid(r,false)&&allowed(r,false)).map(r=>project(r,false)),...result(n).filter(r=>valid(r,true)&&allowed(r,true)).map(r=>project(r,true))].sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)||a.operationId.localeCompare(b.operationId));
     return {rows:all.slice((page-1)*limit,page*limit),hasMore:all.length>page*limit};
   }
   let candidates=[];
   if(body.documentId!==undefined){
     if(!uuid.test(body.documentId)||body.operationId!==undefined)fail("INVALID_DOCUMENT");
     const doc=result(await scoped(admin.from("fiscal_captured_documents").select("document_type,fiscal_key")).eq("id",body.documentId).maybeSingle());
     if(!doc||!["nfe","nfse"].includes(doc.document_type)||typeof doc.fiscal_key!=="string"||!doc.fiscal_key)fail("OPERATION_NOT_AVAILABLE");
     const nfse=doc.document_type==="nfse";
     candidates=result(await ledger(nfse).eq("access_key",doc.fiscal_key).limit(2)).map(row=>({row,nfse}));
   }else{
     if(!uuid.test(body.operationId||""))fail("INVALID_OPERATION_ID");
     const [g,n]=await Promise.all([false,true].map(nfse=>ledger(nfse).eq("id",body.operationId).limit(2)));
     candidates=[...result(g).map(row=>({row,nfse:false})),...result(n).map(row=>({row,nfse:true}))];
   }
   if(candidates.length!==1||!valid(candidates[0].row,candidates[0].nfse))fail("OPERATION_NOT_AVAILABLE");
   const {row,nfse}=candidates[0],sourceType=sourceOf(row);
   const orderId=row.standalone_id||row.sales_order_id||row.service_order_id;
   if(!uuid.test(orderId||"")||!allowed(row,nfse))fail("FISCAL_ACCESS_DENIED");
   if(action==="document_event_context")return project(row,nfse);
   if(nfse!==action.startsWith("document_cancel_"))fail("INVALID_OPERATION");
   const command=action.replace(/^document_/,nfse?"nfse_":"goods_");
   return providerCall(command,{confirm:body.confirm,kind:body.kind,eventId:body.eventId,eventText:body.eventText,attest:body.attest,municipalRequirementsConfirmed:body.municipalRequirementsConfirmed,operationNotCompleted:body.operationNotCompleted,reasonCode:body.reasonCode},false,sourceType==="os"?row.order_draft_id:null,{sourceType,orderId,sourceUpdatedAt:row.source_updated_at});
 }
 if(standaloneActions.includes(action)){
   const table=()=>admin.from("fiscal_standalone_drafts");
   const scoped=q=>scope(q).eq("account_id",b.account_id).eq("cnpj",b.cnpj);
   const fields="id,model,commercial,profile_id,profile_version,series,total_cents,created_at,session_revision,local_revision,local_updated_at,discarded_at";
   const opFields="id,standalone_id,state,official_number,protocol,access_key,error_code,remote_revision,updated_at,payload";
   const ledger=model=>admin.from(model==="55"?"fiscal_goods_production_operations":"fiscal_nfse_production_drafts");
   const operation=async row=>result(await scoped(ledger(row.model).select(opFields+(row.model==="NFSE"?",issue_enabled":""))).eq("standalone_id",row.id).maybeSingle());
   const present=(row,op)=>{
     const {payload,...operation}=op??{};
     // The original source is immutable for audit. Present the confirmed
     // remote commercial snapshot, not an unconfirmed pending_save_payload.
     const address=payload?.commercial?.customer?.address;
     const customer=payload?.commercial?.customer?withCustomerContacts({...row.commercial.customer,name:payload.commercial.customer.name,tax_id:payload.commercial.customer.tax_id,address:row.model==="NFSE"&&address?{...address,city:address.city??row.commercial.customer.address.city,complement:address.complement??""}:{...row.commercial.customer.address,...address}},payload.commercial.customer,row.model):row.commercial.customer;
     if(op&&row.model==="NFSE"){
       operation.canConsolidateServices=["draft","validation_rejected"].includes(op.state)&&payload?.commercial?.items?.length>1;
       operation.fiscalDescription=payload?.commercial?.items?.length===1?payload.commercial.items[0].description:null;
       operation.fiscalAdditionalInformation=payload?.commercial?.additional_information??"";
     }
     return {id:row.id,model:row.model,commercial:withAdditionalInformation({...row.commercial,customer},payload?.commercial?payload.commercial.additional_information:row.commercial.additional_information,row.model),profileId:row.profile_id,profileVersion:row.profile_version,series:row.series,total:Number(row.total_cents),createdAt:row.created_at,localRevision:row.local_revision,discardedAt:row.discarded_at,operation:op?operation:null};
   };
   if(action==="avulsa_options"){
     const options=await providerCall("avulsa_options");
     const preferences=Object.fromEntries(await Promise.all(["55","NFSE"].map(async model=>[model,await suggestedPreference(model,{...options.models[model],profiles:options.profiles})])));
     return {...options,preferences};
   }
   if(action==="avulsa_list"){
     const rows=result(await scoped(table().select(fields)).order("created_at",{ascending:false}).limit(100));
     const ids=rows.map(r=>r.id);
     if(!ids.length)return [];
     const [g,n]=await Promise.all([scoped(ledger("55").select(opFields)).in("standalone_id",ids),scoped(ledger("NFSE").select(opFields+",issue_enabled")).in("standalone_id",ids)]);
     const ops=[...result(g),...result(n)];return rows.map(row=>present(row,ops.find(o=>o.standalone_id===row.id)??null));
   }
   if(["avulsa_create","avulsa_local_edit","avulsa_batch_create"].includes(action)){
     if(body.confirm!==true||!uuid.test(body.draftId||"")||!models.includes(body.model)||typeof body.series!=="string"||!/^\d{1,3}$/.test(body.series))fail("INVALID_FIELD");
     const ident=x=>typeof x==="string"&&/^[A-Za-z0-9_.-]{1,80}$/.test(x)||Number.isSafeInteger(x)&&x>0;
     if(!ident(body.profileId)||!ident(body.profileVersion))fail("INVALID_PROFILE");
     const input=body.commercial;
     const txt=(v,max)=>{if(typeof v!=="string"||!v.trim()||v.trim().length>max)fail("INVALID_FIELD");return v.trim();};
     const digits=(v,re)=>{const val=txt(v,40).replace(/\D/g,"");if(!re.test(val))fail("INVALID_FIELD");return val;};
     const address=input?.customer?.address;
     const uf=txt(address?.uf,2).toUpperCase();if(!validFiscalMunicipality(uf,String(address?.municipality??"")))fail("INVALID_FIELD");
     const customer=withCustomerContacts({name:txt(input?.customer?.name,120),tax_id:digits(input?.customer?.tax_id,/^(?:\d{11}|\d{14})$/),address:{street:txt(address?.street,120),number:txt(address?.number,30),district:txt(address?.district,80),city:txt(address?.city,80),uf,municipality:digits(address?.municipality,/^\d{7}$/),postal_code:digits(address?.postal_code,/^\d{8}$/)}},input?.customer,body.model);
     if(!Array.isArray(input?.items)||!input.items.length||input.items.length>10)fail("INVALID_FIELD");
     let total=0;
     const items=input.items.map(i=>{
       const q=String(i.quantity),unit=cents(i.unit_price),discount=cents(i.discount);
       if(!/^[1-9]\d{0,3}$/.test(q)||unit===null||unit<=0||discount===null||discount>=unit*Number(q)||!Number.isSafeInteger(unit*Number(q)))fail("INVALID_AMOUNT");
       total+=unit*Number(q)-discount;
       return {description:txt(i.description,body.model==="55"?120:500),quantity:q,unit_price:decimal(unit),discount:decimal(discount),...(body.model==="55"?{catalog_code:txt(i.catalog_code,80)}:{})};
     });
     if(!Number.isSafeInteger(total)||total<=0||total>99999999999)fail("INVALID_AMOUNT");
     let commercial=withAdditionalInformation({customer,items},input.additional_information,body.model);
     if(body.model==="55"){
       if(input.payment!==undefined)fail("FISCAL_PAYMENT_REVIEW_REQUIRED");
       if(input.payments!==undefined)commercial.payments=normalizeFiscalPayments(input.payments,BigInt(total));
       if(input.item_profiles!==undefined){
         if(!input.item_profiles||typeof input.item_profiles!=="object"||Array.isArray(input.item_profiles)||Object.keys(input.item_profiles).length>10)fail("INVALID_PROFILE");
         const entries=Object.entries(input.item_profiles);
         if(entries.some(([k,v])=>!/^[A-Za-z0-9_.-]{1,80}$/.test(k)||!items.some(i=>i.catalog_code===k)||!v||!ident(v.id)||!ident(v.version)))fail("INVALID_PROFILE");
         commercial.item_profiles=Object.fromEntries(entries.map(([k,v])=>[k,{id:v.id,version:v.version}]));
       }
     }else if(input.payments!==undefined||input.item_profiles!==undefined||input.payment!==undefined)fail("INVALID_FIELD");
     if(body.model==="NFSE"){
       const date=String(input.competence??"");
       if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date+"T00:00:00Z"))||new Date(date+"T00:00:00Z").toISOString().slice(0,10)!==date||date>new Date().toLocaleDateString("en-CA",{timeZone:"America/Maceio"}))fail("INVALID_FIELD");
       commercial={...commercial,competence:date};
     }
     const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
     if(action==="avulsa_batch_create"){
       if(body.model!=="NFSE"||!permitted("fiscal.drafts.create")||!permitted("fiscal.issue.service"))fail("FISCAL_ACCESS_DENIED");
       const groups=partitionNfseBatch(commercial,body.groups);
       if(groups.reduce((sum,g)=>sum+g.total,0)!==total)fail("FISCAL_NFSE_BATCH_INVALID");
       const ids=groups.map(g=>g.id);
       if(ids[0]!==body.draftId)fail("FISCAL_NFSE_BATCH_INVALID");
       const same=(r,g)=>!r.discarded_at&&r.session_revision===account.session_revision&&r.model==="NFSE"&&r.series===body.series&&String(r.profile_id)===String(g.profileId)&&String(r.profile_version)===String(g.profileVersion)&&Number(r.total_cents)===g.total&&JSON.stringify(canonical(r.commercial))===JSON.stringify(canonical(g.commercial));
       const load=async()=>result(await scoped(table().select(fields)).in("id",ids));
       const presentBatch=async rows=>{
         if(rows.length!==groups.length||groups.some(g=>!rows.some(r=>r.id===g.id&&same(r,g))))fail("OPERATION_CONFLICT");
         return Promise.all(groups.map(async g=>{const r=rows.find(x=>x.id===g.id);return present(r,await operation(r));}));
       };
       const existingRows=await load();
       if(existingRows.length)return presentBatch(existingRows);
       const opts=await providerCall("avulsa_options");
       if(!opts.models?.NFSE?.ready||!opts.models.NFSE.series.includes(body.series)||groups.some(g=>!opts.profiles.some(p=>p.model==="NFSE"&&String(p.id)===String(g.profileId)&&String(p.version)===String(g.profileVersion))))fail("PROFILE_OR_SERIES_UNVERIFIED");
       // Single INSERT: all local drafts or none. No provider write occurs.
       const inserted=await table().insert(groups.map(g=>({id:g.id,organization_id:org,binding_id:b.id,account_id:b.account_id,cnpj:b.cnpj,model:"NFSE",commercial:g.commercial,profile_id:g.profileId,profile_version:g.profileVersion,series:body.series,total_cents:g.total,session_revision:account.session_revision,created_by:actorId}))).select(fields);
       if(inserted.error?.code==="23505")return presentBatch(await load());
       return presentBatch(result(inserted));
     }
     const existing=result(await scoped(table().select(fields)).eq("id",body.draftId).maybeSingle());
     if(action==="avulsa_local_edit"){
       if(!existing||existing.discarded_at||existing.session_revision!==account.session_revision||!Number.isSafeInteger(body.expectedVersion)||existing.local_revision!==body.expectedVersion||await operation(existing))fail("OPERATION_CONFLICT");
       const updated=await scoped(table().update({model:body.model,commercial,profile_id:body.profileId,profile_version:body.profileVersion,series:body.series,total_cents:total,local_revision:existing.local_revision+1,local_updated_at:now(),local_updated_by:actorId})).eq("id",existing.id).eq("local_revision",existing.local_revision).is("discarded_at",null).select(fields).maybeSingle();
       if(updated.error||!updated.data)fail("OPERATION_CONFLICT");return present(updated.data,null);
     }
     if(existing){if(existing.discarded_at||existing.session_revision!==account.session_revision||existing.model!==body.model||existing.series!==body.series||String(existing.profile_id)!==String(body.profileId)||String(existing.profile_version)!==String(body.profileVersion)||JSON.stringify(canonical(existing.commercial))!==JSON.stringify(canonical(commercial)))fail("OPERATION_CONFLICT");return present(existing,await operation(existing));}
     const inserted=await table().insert({id:body.draftId,organization_id:org,binding_id:b.id,account_id:b.account_id,cnpj:b.cnpj,model:body.model,commercial,profile_id:body.profileId,profile_version:body.profileVersion,series:body.series,total_cents:total,session_revision:account.session_revision,created_by:actorId}).select(fields).single();
     if(inserted.error?.code==="23505")fail("OPERATION_CONFLICT");
     return present(result(inserted),null);
   }
   if(!uuid.test(body.draftId||""))fail("INVALID_OPERATION_ID");
   const row=result(await scoped(table().select(fields)).eq("id",body.draftId).maybeSingle());
   if(!row)fail("OPERATION_NOT_AVAILABLE");
   const op=await operation(row);
   if(action==="avulsa_get")return present(row,op);
   if(row.session_revision!==account.session_revision||row.discarded_at)fail("OPERATION_CONFLICT");
   if(action==="avulsa_local_discard"){
     if(op||body.confirm!==true||!Number.isSafeInteger(body.expectedVersion)||row.local_revision!==body.expectedVersion)fail("OPERATION_CONFLICT");
     const discarded=await scoped(table().update({discarded_at:now(),discarded_by:actorId,local_updated_by:actorId,local_updated_at:now(),local_revision:row.local_revision+1})).eq("id",row.id).eq("local_revision",row.local_revision).is("discarded_at",null).select(fields).maybeSingle();
     if(discarded.error||!discarded.data)fail("OPERATION_CONFLICT");return present(discarded.data,null);
   }
   const nfse=row.model==="NFSE";
   const {city:customerCity,...serviceAddress}=row.commercial.customer.address;
   const providerCommercial=nfse?{...row.commercial,customer:{...row.commercial.customer,address:{...serviceAddress,complement:""}}}:row.commercial;
   const ctx={sourceType:"standalone",model:row.model,orderId:row.id,sourceUpdatedAt:row.local_updated_at,commercial:providerCommercial,issuePermitted:permitted("fiscal.homologation.issue"),selectedServiceProfile:{id:row.profile_id,version:row.profile_version}};
   const extra={series:row.series,commercial:row.commercial,profileId:row.profile_id,profileVersion:row.profile_version,catalogCode:row.commercial.items[0].catalog_code,confirm:body.confirm,requestKey:body.requestKey,kind:body.kind,remoteId:body.remoteId,eventId:body.eventId,eventText:body.eventText,reasonCode:body.reasonCode,attest:body.attest,municipalRequirementsConfirmed:body.municipalRequirementsConfirmed,operationNotCompleted:body.operationNotCompleted};
   const prefix=nfse?"nfse":"goods";
   if(["deleting","delete_uncertain","deleted"].includes(op?.state))fail("FISCAL_DELETE_UNCERTAIN");
   if(action==="avulsa_delete"){
     if(!op||op.state!=="draft"||body.confirm!==true||body.expectedVersion!==op.remote_revision)fail("FISCAL_DRAFT_EDIT_UNAVAILABLE");
     return providerCall("avulsa_delete",{confirm:true,expectedVersion:body.expectedVersion},false,null,ctx);
   }
   if(["avulsa_edit_preview","avulsa_edit_save"].includes(action)){
     if(body.repairDescription===true){
       if(!nfse||body.consolidateServices===true||!["draft","validation_rejected"].includes(op?.state)||!permitted("fiscal.drafts.edit")||op?.payload?.commercial?.items?.length!==1)fail("FISCAL_DRAFT_EDIT_UNAVAILABLE");
       const command=action==="avulsa_edit_preview"?"nfse_draft_edit_preview":"nfse_draft_save";
       return providerCall(command,{...extra,repairDescription:true,commercial:{description:body.commercial?.description,additional_information:body.commercial?.additional_information},expectedVersion:body.expectedVersion},false,null,{...ctx,commercial:op.payload.commercial});
     }
     if(body.consolidateServices===true){
       if(!nfse||!["draft","validation_rejected"].includes(op?.state)||!permitted("fiscal.drafts.edit")||!(op?.payload?.commercial?.items?.length>1))fail("FISCAL_DRAFT_EDIT_UNAVAILABLE");
       // Use the persisted rejected payload, not editable browser fields.
       const command=action==="avulsa_edit_preview"?"nfse_draft_edit_preview":"nfse_draft_save";
       return providerCall(command,{...extra,consolidateServices:true,expectedVersion:body.expectedVersion},false,null,{...ctx,commercial:op.payload.commercial});
     }
     if(!op||op.state!=="draft")fail("FISCAL_DRAFT_EDIT_UNAVAILABLE");
     const input=body.commercial?.customer,address=input?.address;
     const txt=(v,max)=>{if(typeof v!=="string"||!v.trim()||v.trim().length>max)fail("INVALID_FIELD");return v.trim();};
     const digits=(v,re)=>{const val=txt(v,40).replace(/\D/g,"");if(!re.test(val))fail("INVALID_FIELD");return val;};
     const uf=txt(address?.uf,2).toUpperCase();if(!validFiscalMunicipality(uf,String(address?.municipality??"")))fail("INVALID_FIELD");
     const baseAddress={street:txt(address?.street,120),number:txt(address?.number,30),district:txt(address?.district,80),uf,municipality:digits(address?.municipality,/^\d{7}$/),postal_code:digits(address?.postal_code,/^\d{8}$/)};
     const city=txt(address?.city,80);
     const customer=withCustomerContacts({name:txt(input?.name,120),tax_id:digits(input?.tax_id,/^(?:\d{11}|\d{14})$/),address:nfse?{...baseAddress,complement:""}:{...baseAddress,city}},input,row.model);
     // Only recipient corrections are permitted by the existing safe save
     // contract. Monetary items, payments, profile, series stay identical.
     const currentInformation=op?.payload?.commercial?.additional_information??(op?.payload?.commercial?undefined:row.commercial.additional_information);
     const info=Object.hasOwn(body.commercial??{},"additional_information")?body.commercial.additional_information:currentInformation;
     const nextCommercial=withAdditionalInformation({...row.commercial,customer},info,row.model);
     const editedContext={...ctx,commercial:withAdditionalInformation({...providerCommercial,customer},info,row.model)};
     const command=action==="avulsa_edit_preview"?prefix+"_draft_edit_preview":prefix+"_draft_save";
     return providerCall(command,{...extra,commercial:nextCommercial,expectedVersion:body.expectedVersion},false,null,editedContext);
   }
   if(/^avulsa_(event|cancel)_/.test(action)){
     if(!op||!["authorized","cancelled"].includes(op.state)||!permitted("fiscal.homologation.events")||nfse!==action.startsWith("avulsa_cancel_"))fail("FISCAL_ACCESS_DENIED");
     return providerCall(action.replace(/^avulsa_/,prefix+"_"),extra,false,null,ctx);
   }
   if(action==="avulsa_preview")return providerCall(prefix+"_draft_preview",extra,false,null,ctx);
   if(action==="avulsa_prepare"){
     if(body.confirm!==true||typeof body.requestKey!=="string"||!/^[a-f0-9]{64}$/.test(body.requestKey)||op)fail("CONFIRMATION_REQUIRED");
     const prepared=await providerCall(prefix+"_draft_create",extra,false,null,ctx);
     // Keep the remote create and validation independently persisted.
     if(prepared.state!=="draft")return prepared;
     return providerCall(prefix+"_draft_validate",{confirm:true},false,null,ctx);
   }
   if(action==="avulsa_reconcile"){if(!nfse||!op)fail("FISCAL_RECONCILIATION_NOT_AVAILABLE");return providerCall("nfse_draft_reconcile",extra,false,null,ctx);}
   if(action==="avulsa_retry_unsent"){if(!nfse||!op||!permitted("fiscal.recovery.manage")||!permitted("fiscal.issue.service"))fail("FISCAL_ACCESS_DENIED");return providerCall("nfse_draft_retry_unsent",extra,false,null,ctx);}
   const commands={avulsa_validate:prefix+"_draft_validate",avulsa_issue:prefix+"_draft_issue",avulsa_check:prefix+"_draft_check",avulsa_process:prefix+"_draft_process",avulsa_download:prefix+"_draft_download",avulsa_recovery_list:prefix+"_recovery_list",avulsa_recovery_link:prefix+"_recovery_link"};
   if(!commands[action]||!op)fail("OPERATION_NOT_AVAILABLE");
   return providerCall(commands[action],extra,false,null,ctx);
 }
 if(["fiscal_nfe_period","fiscal_session_status","fiscal_batch_download"].includes(action)){
   const token=await resolveToken();
   const provider=createFiscontroleProvider({token,timeoutMs:15000});
   const inventory=await provider.listCompanies();
   if(!Array.isArray(inventory.empresas)||inventory.empresas.filter(c=>String(c.cnpj??"").replace(/\D/g,"")===b.cnpj).length!==1)fail("FISCAL_ACCESS_DENIED");
   if(action==="fiscal_session_status")return {authenticated:true,companyVerified:true,sessionRevision:account.session_revision};
   if(action==="fiscal_batch_download"){
     if(b.sync_enabled!==true)fail("FISCAL_SYNC_DISABLED");
     return downloadFiscalBatch({token,type:body.type,cnpj:b.cnpj,cursor:body.cursor??0});
   }
   return provider.listNfePeriod({cnpj:b.cnpj,filters:body.filters,page:body.page??1,limit:body.limit??50});
 }
 if(manifestationActions.includes(action)){
   if(action==="manifestation_status")return handleManifestation({admin,binding:b,account,body,actorId,resolveManifestationCredentials,resolveManifestationEvidence});
   const token=await resolveToken();
   const provider=createFiscontroleProvider({token,timeoutMs:15000});
   const inventory=await provider.listCompanies();
   if(!Array.isArray(inventory.empresas)||inventory.empresas.filter(c=>String(c.cnpj??"").replace(/\D/g,"")===b.cnpj).length!==1)fail("FISCAL_ACCESS_DENIED");
   return handleManifestation({admin,provider,binding:b,account,body,actorId,resolveManifestationCredentials,resolveManifestationEvidence});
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
 if(action==="fiscal_pending_queue"){
   const page=body.page??1,limit=body.limit??25;
   if(!Number.isSafeInteger(page)||page<1||page>4000||!Number.isSafeInteger(limit)||limit<1||limit>100)fail("INVALID_FILTER");
   const filters=body.filters??{};
   if(!filters||typeof filters!=="object"||Array.isArray(filters)||Object.keys(filters).some(k=>!["source","status","customer"].includes(k)))fail("INVALID_FILTER");
   const source=filters.source??"all",status=filters.status??"open";
   pendingCustomerFilter(filters.customer,["name"],["document"]);
   if(!["all","os","sale","standalone"].includes(source)||!["open","all","pending","draft","validated","processing","review","authorized","cancelled","deleted"].includes(status))fail("INVALID_FILTER");
   const sources=["os","sale"].filter(t=>(source==="all"||source===t)&&tenantPermission("fiscal_pending_orders",permitted,t));
   const includeStandalone=(source==="all"||source==="standalone")&&tenantPermission("avulsa_get",permitted);
   if(!sources.length&&!includeStandalone)fail("FISCAL_ACCESS_DENIED");
   const validDate=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+"T00:00:00Z"))&&new Date(v+"T00:00:00Z").toISOString().slice(0,10)===v;
   if((body.dateFrom!==undefined&&!validDate(body.dateFrom))||(body.dateTo!==undefined&&!validDate(body.dateTo))||(body.dateFrom&&body.dateTo&&body.dateFrom>body.dateTo)||body.search!==undefined&&(typeof body.search!=="string"||!/^\d{1,12}$/.test(body.search)))fail("INVALID_FILTER");
   const rows=[];
   const groupOf=state=>state==="authorized"?"authorized":state==="cancelled"?"cancelled":state==="deleted"||state==="discarded"?"deleted":state==="pending"?"pending":state==="validated"?"validated":["local_draft","draft","prepared"].includes(state)?"draft":["queued","processing","issuing","validating","creating","checking","awaiting_confirmation","editing","deleting"].includes(state)?"processing":"review";
   const matches=group=>status==="open"?!["authorized","cancelled","deleted"].includes(group):status==="all"||status===group;
   if(includeStandalone&&!body.search){
     // No commercial OS/sale number exists for an avulsa. Never match it
     // against a numeric source filter. Read only the scoped queue projection.
     const scoped=q=>scope(q).eq("account_id",b.account_id).eq("cnpj",b.cnpj);
     for(let p=0;p<20;p++){
       let q=scoped(admin.from("fiscal_standalone_drafts").select("id,model,total_cents,created_at,local_updated_at,discarded_at,name:commercial->customer->>name",{count:"exact"}));
       const customerFilter=pendingCustomerFilter(filters.customer,["commercial->customer->>name"],["commercial->customer->>tax_id"]);
       if(customerFilter)q=q.or(customerFilter);
       if(body.dateFrom)q=q.gte("created_at",body.dateFrom+"T00:00:00-03:00");
       if(body.dateTo){const end=new Date(body.dateTo+"T00:00:00Z");end.setUTCDate(end.getUTCDate()+1);q=q.lt("created_at",end.toISOString().slice(0,10)+"T00:00:00-03:00");}
       const fetched=await q.order("created_at",{ascending:false}).order("id",{ascending:false}).range(p*100,p*100+99);
       const drafts=result(fetched);
       const ids=drafts.map(d=>d.id);
       if(!ids.length)break;
       const [g,n]=await Promise.all(["fiscal_goods_production_operations","fiscal_nfse_production_drafts"].map(table=>scoped(admin.from(table).select("id,standalone_id,state,official_number,updated_at,session_revision,remote_revision,issue_requested_at")).in("standalone_id",ids)));
       const ops=[...result(g),...result(n)];
       for(const draft of drafts){
         const op=ops.find(o=>o.standalone_id===draft.id);
         const state=draft.discarded_at?"discarded":op?.state==="authorized"&&!op.official_number?"review":op?.state??"local_draft";
         const group=groupOf(state);
         if(!matches(group))continue;
         rows.push({id:draft.id,osNumber:"—",sourceType:"standalone",customerName:draft.name??null,completedAt:draft.created_at,updatedAt:op?.updated_at??draft.local_updated_at??draft.created_at,total:Number(draft.total_cents),document:{model:draft.model,net:Number(draft.total_cents),state,needsReview:group==="review",operationId:op?.session_revision===account.session_revision?op.id:null,remoteRevision:op?.remote_revision??null,canChangeRemote:op?.session_revision===account.session_revision&&op.state==="draft"&&!op.issue_requested_at},group,reviewRequired:group==="review"});
       }
       if(p*100+drafts.length>=(fetched.count??0))break;
       if(p===19)fail("FISCAL_QUEUE_FILTER_REQUIRED");
     }
   }
   const collect=async type=>{
     const found=[];
     for(let p=1;p<=20;p++){
       const batch=await handleTenantFiscal({admin,acting,account,binding:b,body:{organizationId:org,action:"fiscal_pending_orders",sourceType:type,page:p,search:body.search,dateFrom:body.dateFrom,dateTo:body.dateTo,filters:{includeAuthorized:["authorized","all","cancelled"].includes(status),customer:filters.customer}},actorId,permitted,allowWrites,resolveToken,resolveManifestationCredentials});
       for(const order of batch.rows){
         const documents=order.documents.length?order.documents:[{model:null,net:null,state:"review",needsReview:true}];
         for(const document of documents){
           const state=document.state;
           const group=groupOf(state);
           if(!matches(group))continue;
           found.push({...order,sourceType:type,document,group,reviewRequired:document.needsReview||group==="review"});
         }
       }
       if(!batch.hasMore)return found;
     }
     fail("FISCAL_QUEUE_FILTER_REQUIRED");
   };
   for(const batch of await Promise.all(sources.map(collect)))rows.push(...batch);
   rows.sort((a,b)=>String(b.completedAt).localeCompare(String(a.completedAt))||a.sourceType.localeCompare(b.sourceType)||a.id.localeCompare(b.id)||String(a.document.model).localeCompare(String(b.document.model)));
   return {rows:rows.slice((page-1)*limit,page*limit),total:rows.length,page,limit};
 }
 if(action==="fiscal_pending_orders"){
   // A read-only queue derived from the current commercial source, never an
   // automatic draft or transmission. The acting client preserves order RLS.
   const page=body.page??1;
   if(!Number.isSafeInteger(page)||page<1||page>4000)fail("INVALID_FILTER");
   const size=100,start=(page-1)*size;
   const includeAuthorized=body.filters?.includeAuthorized===true;
   const validDate=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+"T00:00:00Z"))&&new Date(v+"T00:00:00Z").toISOString().slice(0,10)===v;
   if((body.dateFrom!==undefined&&!validDate(body.dateFrom))||(body.dateTo!==undefined&&!validDate(body.dateTo))||(body.dateFrom&&body.dateTo&&body.dateFrom>body.dateTo))fail("INVALID_FILTER");
   const dateRange=(q,column)=>{
     if(body.dateFrom)q=q.gte(column,body.dateFrom+"T00:00:00-03:00");
     if(body.dateTo){const end=new Date(body.dateTo+"T00:00:00Z");end.setUTCDate(end.getUTCDate()+1);q=q.lt(column,end.toISOString().slice(0,10)+"T00:00:00-03:00");}
     return q;
   };
   const customerName=c=>c?.legal_name||c?.full_name||null;
   const customerTerm=body.filters?.customer;
   if(body.sourceType==="sale"){
     let q=acting.from("sales_orders").select("id,order_number,subtotal,discount_amount,total_amount,fulfilled_at,updated_at,customer_name_snapshot",{count:"exact"})
       .eq("organization_id",org).eq("status","confirmed").eq("payment_status","paid").eq("fulfillment_status","delivered")
       .is("cancelled_at",null).not("fulfilled_at","is",null).gt("total_amount",0);
     if(body.search!==undefined){
       if(typeof body.search!=="string"||!/^\d{1,12}$/.test(body.search))fail("INVALID_FILTER");
       q=q.eq("order_number",body.search);
     }
     const customerFilter=pendingCustomerFilter(customerTerm,["customer_name_snapshot"],["customer_document_snapshot"]);
     if(customerFilter)q=q.or(customerFilter);
     q=dateRange(q,"fulfilled_at");
     const fetched=await q.order("fulfilled_at",{ascending:false}).order("id",{ascending:false}).range(start,start+size-1);
     const sales=result(fetched);
     if(!sales.length)return {rows:[],page,hasMore:false,candidates:fetched.count??0};
     const ids=sales.map(o=>o.id);
     const [ops,ret]=await Promise.all([
       admin.from("fiscal_goods_production_operations").select("id,sales_order_id,state,official_number,binding_id,account_id,issue_requested_at,session_revision,remote_revision").eq("organization_id",org).in("sales_order_id",ids),
       admin.from("sales_order_returns").select("order_id").eq("organization_id",org).in("order_id",ids)
     ]);
     const operations=result(ops),returns=result(ret),rows=[];
     const consumer=await activeSaleNfce({admin,organizationId:org,saleIds:ids});
     for(const sale of sales){
       const prior=operations.filter(x=>x.sales_order_id===sale.id);
       const authorized=prior.some(x=>x.state==="authorized"&&x.official_number);
       const nfce=consumer.filter(d=>d.source_id===sale.id);
       if((authorized||nfce.some(d=>d.state==="authorized"))&&!includeAuthorized)continue;
       const gross=cents(sale.subtotal),discount=cents(sale.discount_amount),total=cents(sale.total_amount);
       const historical=prior.some(x=>x.binding_id!==b.id||x.account_id!==b.account_id);
       const conflict=prior.length>1||historical||prior.some(x=>!!x.official_number&&x.state!=="cancelled"&&x.state!=="authorized")||returns.some(r=>r.order_id===sale.id)||nfce.length>0;
       const valid=gross!==null&&discount!==null&&total!==null&&total>0&&gross-discount===total;
       const state=authorized?"authorized":conflict||prior[0]?.state==="authorized"?"review":prior[0]?.state??"pending";
       const reviewRequired=!valid||historical||(!authorized&&conflict)||["cancelled","rejected","issue_uncertain","awaiting_confirmation","review"].includes(state);
       rows.push({id:sale.id,osNumber:String(sale.order_number),sourceType:"sale",customerName:sale.customer_name_snapshot||null,completedAt:sale.fulfilled_at,updatedAt:sale.updated_at,total,documents:valid?[{model:"55",gross,discount,net:total,state,needsReview:reviewRequired,operationId:!historical&&prior.length===1&&prior[0].session_revision===account.session_revision?prior[0].id:null,remoteRevision:prior[0]?.remote_revision??null,canChangeRemote:!reviewRequired&&prior.length===1&&prior[0].session_revision===account.session_revision&&prior[0].state==="draft"&&!prior[0].issue_requested_at}]:[],reviewRequired});
     }
     return {rows,page,hasMore:start+sales.length<(fetched.count??0),candidates:fetched.count??0};
   }
   let query=acting.from("service_orders")
    .select("id,os_number,completed_at,closure_outcome,return_root_id,service_price,parts_total,warranty_amount,subtotal,discount_amount,final_total,customer:customers"+(customerTerm?"!inner":"")+"(full_name,legal_name),service_type:service_types!inner(charge_customer,is_disposal)",{count:"exact"})
    .eq("organization_id",org).not("completed_at","is",null).is("cancelled_at",null).is("return_root_id",null).gt("final_total",0)
    .eq("service_type.charge_customer",true).eq("service_type.is_disposal",false)
    .or("closure_outcome.is.null,closure_outcome.not.in.(returned_unrepaired,rejected_quote_return)");
   if(body.search!==undefined){
     if(typeof body.search!=="string"||!/^\d{1,12}$/.test(body.search))fail("INVALID_FILTER");
     query=query.eq("os_number",body.search);
   }
   const customerFilter=pendingCustomerFilter(customerTerm,["full_name","legal_name","trade_name"],["document","cnpj"]);
   if(customerFilter)query=query.or(customerFilter,{referencedTable:"customer"});
   query=dateRange(query,"completed_at");
   const fetched=await query.order("completed_at",{ascending:false}).order("id",{ascending:false}).range(start,start+size-1);
   const orders=result(fetched);
   if(!Array.isArray(orders))fail("FISCAL_WORKSPACE_PERSISTENCE_FAILED");
   if(!orders.length)return {rows:[],page,hasMore:false,candidates:fetched.count??0};
   const ids=orders.map(o=>o.id);
   // Look up production history across bindings in this organization: a prior
   // authorization must not become a fresh emission after changing accounts.
   const [goods,services,local]=await Promise.all([
     admin.from("fiscal_goods_production_operations").select("id,service_order_id,state,official_number,issue_requested_at,binding_id,account_id,session_revision,remote_revision").eq("organization_id",org).in("service_order_id",ids),
     admin.from("fiscal_nfse_production_drafts").select("id,service_order_id,state,official_number,issue_requested_at,binding_id,account_id,session_revision,remote_revision").eq("organization_id",org).in("service_order_id",ids).neq("state","discarded"),
     scope(admin.from("fiscal_order_drafts").select(draftFields)).in("service_order_id",ids).order("updated_at",{ascending:false})
   ]);
   const g=result(goods),n=result(services),l=result(local);
   const rows=[];
   for(const o of orders){
     let plan;
     try{plan=planOrderDocuments(o);}catch(error){
       if(error.message==="FISCAL_ORDER_REVIEW_REQUIRED")continue;
       rows.push({id:o.id,osNumber:o.os_number,customerName:customerName(o.customer),completedAt:o.completed_at,total:null,documents:[],reviewRequired:true});continue;
     }
     const documents=plan.documents.map(d=>{
       const existing=(d.model==="55"?g:n).filter(x=>x.service_order_id===o.id);
       // An existing official number/issue attempt or different binding always
       // needs reconciliation; the UI cannot authorize another note on that basis.
       const authorized=existing.some(x=>x.state==="authorized"&&x.official_number);
       const historical=existing.some(x=>x.binding_id!==b.id||x.account_id!==b.account_id);
       const local=l.find(x=>x.service_order_id===o.id&&x.model===d.model&&x.state==="review")??l.find(x=>x.service_order_id===o.id&&x.model===d.model);
       const state=authorized?"authorized":historical||existing.length>1||existing[0]?.state==="authorized"||!!existing[0]?.official_number&&existing[0]?.state!=="cancelled"?"review":existing[0]?.state??(local?.state==="discarded"?"discarded":local?"local_draft":"pending");
       return {...d,state,localDraft:historical||local?.state!=="review"?null:local,operationId:!historical&&existing.length===1&&existing[0].session_revision===account.session_revision?existing[0].id:null,remoteRevision:existing[0]?.remote_revision??null,canChangeRemote:!historical&&existing.length===1&&existing[0].session_revision===account.session_revision&&existing[0].state==="draft"&&!existing[0].issue_requested_at,needsReview:historical||existing.length>1||["cancelled","rejected","issue_uncertain","awaiting_confirmation","review"].includes(state)};
     });
     if(!includeAuthorized&&documents.every(d=>d.state==="authorized"))continue;
     rows.push({id:o.id,osNumber:o.os_number,customerName:customerName(o.customer),completedAt:o.completed_at,total:plan.total,documents,reviewRequired:documents.some(d=>d.needsReview)});
   }
   return {rows,page,hasMore:start+orders.length<(fetched.count??0),candidates:fetched.count??0};
 }
 if(action==="draft_list"){
   let query=scope(admin.from("fiscal_order_drafts").select(draftFields));
   if(body.orderId!==undefined){
     if(!uuid.test(body.orderId||"")||!["orders.view","orders.details.view","orders.section.financial","orders.section.customer","orders.section.address","fiscal.documents.download"].every(permitted))fail("FISCAL_ACCESS_DENIED");
     const order=result(await acting.from("service_orders").select("id").eq("organization_id",org).eq("id",body.orderId).maybeSingle());
     if(!order)fail("FISCAL_ACCESS_DENIED");
     query=query.eq("service_order_id",order.id).eq("state","review");
   }
   const rows=result(await query.order("updated_at",{ascending:false}).limit(100));
   const operations=rows.length?result(await scope(admin.from("fiscal_homologation_operations").select("id,order_draft_id,state")).eq("account_id",b.account_id).eq("cnpj",b.cnpj).in("order_draft_id",rows.map(r=>r.id))):[];
   const nfse=rows.length?result(await scope(admin.from("fiscal_nfse_production_drafts").select("id,order_draft_id,state,error_code,issue_enabled,official_number,protocol,access_key,rps_number,cancel_state")).eq("account_id",b.account_id).eq("cnpj",b.cnpj).in("order_draft_id",rows.map(r=>r.id))):[];
   const goods=rows.length?result(await scope(admin.from("fiscal_goods_production_operations").select("id,order_draft_id,state,official_number,access_key,protocol,error_code")).eq("account_id",b.account_id).eq("cnpj",b.cnpj).in("order_draft_id",rows.map(r=>r.id))):[];
   return rows.map(r=>({...r,goodsOperation:goods.find(o=>o.order_draft_id===r.id)??null,operation:operations.find(o=>o.order_draft_id===r.id)??null,nfseOperation:nfse.find(o=>o.order_draft_id===r.id)??null}));
 }
 if(nfseDraftActions.includes(action)){
   if(!uuid.test(body.draftId||""))fail("FISCAL_DRAFT_NOT_FOUND");
   const draft=result(await scope(admin.from("fiscal_order_drafts").select(draftFields)).eq("id",body.draftId).eq("model","NFSE").eq("state","review").maybeSingle());
   if(!draft)fail("FISCAL_DRAFT_NOT_FOUND");
   const order=result(await acting.from("service_orders").select("id,organization_id,completed_at,closure_outcome,return_root_id,service_price,parts_total,warranty_amount,subtotal,discount_amount,final_total,updated_at,service_type:service_types(charge_customer,is_disposal),customer:customers(customer_type,full_name,legal_name,document,cnpj,email,phone,whatsapp,addresses:customer_addresses(street,number,complement,neighborhood,city,state,zip_code,is_default))").eq("organization_id",org).eq("id",draft.service_order_id).maybeSingle());
   if(!order||order.organization_id!==org)fail("FISCAL_ACCESS_DENIED");
   if(["nfse_cancel_status","nfse_cancel_send","nfse_cancel_process","nfse_cancel_download"].includes(action))return providerCall(action,{eventText:body.eventText,reasonCode:body.reasonCode,attest:body.attest,municipalRequirementsConfirmed:body.municipalRequirementsConfirmed,operationNotCompleted:body.operationNotCompleted,confirm:body.confirm},false,draft.id,{orderId:order.id,sourceUpdatedAt:draft.source_updated_at});
   if(["nfse_recovery_list","nfse_recovery_link"].includes(action))return providerCall(action,{remoteId:body.remoteId,confirm:body.confirm},false,draft.id,{orderId:order.id,sourceUpdatedAt:draft.source_updated_at});
   if(["nfse_draft_check","nfse_draft_download","nfse_draft_reconcile"].includes(action))return providerCall(action,{kind:body.kind,confirm:body.confirm},false,draft.id,{orderId:order.id,sourceUpdatedAt:draft.source_updated_at});
   const totals=orderDraftSummary(order,"NFSE");
   if(order.updated_at!==draft.source_updated_at||Object.entries(totals).some(([k,v])=>draft.summary?.[k]!==v))fail("FISCAL_DRAFT_SOURCE_CHANGED");
   // Mixed orders use separate documents; only the service share reaches NFS-e.
   const items=result(await acting.from("service_order_items").select("id,item_type,general_service_id,title_snapshot,quantity,unit_price,additional_cost,subtotal").eq("organization_id",org).eq("service_order_id",order.id).order("id").limit(101));
   const split=totals.mixed?splitMixedOrderItems(order,items,"NFSE"):null;
   const serviceItems=split?split.items:items;
   // Existing remote operations retain their original profile. Only new
   // preparations require explicit selection; do not make a user reclassify
   // a document that already has a persisted fiscal identity.
   if(["nfse_draft_issue","nfse_draft_process","nfse_draft_validate","nfse_draft_retry_unsent"].includes(action))return providerCall(action,{confirm:body.confirm},false,draft.id,{orderId:order.id,sourceUpdatedAt:draft.source_updated_at});
   if(body.consolidateServices===true&&["nfse_draft_edit_preview","nfse_draft_save"].includes(action)){
     if(!permitted("fiscal.drafts.edit"))fail("FISCAL_ACCESS_DENIED");
     return providerCall(action,{consolidateServices:true,confirm:body.confirm,requestKey:body.requestKey,expectedVersion:body.expectedVersion},false,draft.id,{orderId:order.id,sourceUpdatedAt:draft.source_updated_at});
   }
   const commercialItems=buildNfseServiceItems(serviceItems,split?{...totals,products:0,discount:split.discount}:totals);
   const provenShape=commercialItems.length===1&&commercialItems[0].quantity==="1";
   const serviceIssuePermission=permitted("fiscal.homologation.issue");
   const catalogItems=serviceItems.filter(i=>i.item_type==="service");
   if(serviceItems.some(i=>!["service","custom_service"].includes(i.item_type)))fail("FISCAL_PROFILE_LINK_REQUIRED");
   let linkedProfile=null,serviceGroups=[];
   if(catalogItems.length){
     if(catalogItems.some(i=>!uuid.test(i.general_service_id||"")))fail("FISCAL_PROFILE_LINK_REQUIRED");
     const allLinks=result(await scope(admin.from("fiscal_catalog_links").select(linkFields)).eq("model","NFSE").eq("environment",1).in("target_id",[...new Set(catalogItems.map(i=>i.general_service_id))]));
     const links=(await checkedGroupLinks(allLinks,"NFSE",1)).filter(l=>l.session_revision===account.session_revision);
     // Preserve the existing mixed/multi-item link requirement. A single
     // service without a link can be classified explicitly for this note.
     if(links.length||!provenShape||totals.mixed){
       if(catalogItems.length===serviceItems.length){
         serviceGroups=planLinkedNfseGroups(serviceItems,commercialItems,links);
         if(serviceGroups.length===1)linkedProfile=serviceGroups[0].profile;
         else if(action!=="nfse_draft_defaults")fail("FISCAL_NFSE_LINKED_SPLIT_REQUIRED");
       }else linkedProfile=selectServiceLink(catalogItems,links);
     }
   }
   if(action==="nfse_draft_defaults"){
     const catalog=(await providerCall("fiscal_profile_catalog",{environment:1})).profiles.filter(p=>p.model==="NFSE");
     const availableProfiles=catalog.filter(p=>!linkedProfile||String(p.id)===String(linkedProfile.id)&&String(p.version)===String(linkedProfile.version));
     const servicePlan=serviceGroups.map(g=>{const match=catalog.find(p=>String(p.id)===String(g.profile.id)&&String(p.version)===String(g.profile.version));return {...g,label:match?.label??"Perfil fiscal não disponível",available:!!match};});
     const addresses=Array.isArray(order.customer?.addresses)?order.customer.addresses:[];
     const defaults=addresses.filter(a=>a.is_default===true);
     const address=defaults.length===1?defaults[0]:defaults.length===0&&addresses.length===1?addresses[0]:null;
     const date=new Date(order.completed_at);
     const parts=Number.isFinite(date.getTime())?new Intl.DateTimeFormat("en-CA",{timeZone:"America/Maceio",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(date):[];
     const part=k=>parts.find(p=>p.type===k)?.value;
     return {contacts:registryContacts(order.customer),city:address?.city??null,uf:address?.state??null,competence:parts.length?[part("year"),part("month"),part("day")].join("-"):null,requiresExplicitProfile:true,linkedProfile,servicePlan,requiresSplit:servicePlan.length>1,availableProfiles,preferredProfile:linkedProfile||servicePlan.length>1?null:(await suggestedPreference("NFSE",{profiles:availableProfiles})).profile};
   }
   if(!uuid.test(body.serviceProfileId||"")||typeof body.serviceProfileVersion!=="string"||!/^\d+$/.test(body.serviceProfileVersion))fail("FISCAL_PROFILE_LINK_REQUIRED");
   if(linkedProfile&&(String(linkedProfile.id)!==body.serviceProfileId||String(linkedProfile.version)!==body.serviceProfileVersion))fail("FISCAL_GOODS_PROFILE_CONFLICT");
   const selectedServiceProfile={id:body.serviceProfileId,version:body.serviceProfileVersion};
   const customer=order.customer,addresses=Array.isArray(customer?.addresses)?customer.addresses:[],defaults=addresses.filter(a=>a.is_default===true);
   const address=defaults.length===1?defaults[0]:defaults.length===0&&addresses.length===1?addresses[0]:null;
   const txt=(v,max)=>{if(typeof v!=="string"||!v.trim()||v.trim().length>max)fail("FISCAL_NFSE_CUSTOMER_INCOMPLETE");return v.trim()};
   const taxId=String(customer?.customer_type==="PJ"?customer.cnpj??"":customer?.document??"").replace(/\D/g,""),postal=String(address?.zip_code??"").replace(/\D/g,"");
   const uf=String(address?.state??"").toUpperCase();
   if(!/^(?:\d{11}|\d{14})$/.test(taxId)||!/^\d{8}$/.test(postal)||!validFiscalMunicipality(uf,body.municipality))fail("FISCAL_NFSE_CUSTOMER_INCOMPLETE");
   const date=typeof body.competence==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(body.competence)?body.competence:null;
   if(!date||!Number.isFinite(Date.parse(date+"T00:00:00Z"))||new Date(date+"T00:00:00Z").toISOString().slice(0,10)!==date||date>new Date().toLocaleDateString("en-CA",{timeZone:"America/Maceio"}))fail("INVALID_FIELD");
   // Contatos valem só para esta nota e só quando vieram da tela: nada é
   // acrescentado sem o operador ver (a sugestão do cadastro vai nos padrões).
   const contacts=body.customerContacts===undefined?{}:body.customerContacts;
   if(!contacts||typeof contacts!=="object"||Array.isArray(contacts)||Object.keys(contacts).some(k=>!["email","phone"].includes(k)))fail("INVALID_FIELD");
   const commercial={items:commercialItems,customer:withCustomerContacts({name:txt(customer.customer_type==="PJ"?customer.legal_name:customer.full_name,160),tax_id:taxId,address:{uf,number:txt(address.number,30),street:txt(address.street,160),district:txt(address.neighborhood,100),complement:String(address.complement??"").slice(0,120),postal_code:postal,municipality:body.municipality}},contacts,"NFSE"),competence:date};
   return providerCall(action,{confirm:body.confirm,requestKey:body.requestKey,expectedVersion:body.expectedVersion},false,draft.id,{orderId:order.id,sourceUpdatedAt:draft.source_updated_at,commercial:withAdditionalInformation(commercial,body.additionalInformation,"NFSE"),contactsOmitted:body.customerContacts===undefined,issuePermitted:serviceIssuePermission,selectedServiceProfile});
 }
 if(body.sourceType==="sale"&&(goodsDraftActions.includes(action)||goodsEventActions.includes(action))){
   if(!uuid.test(body.draftId||""))fail("INVALID_ORDER_ID");
   const sale=result(await acting.from("sales_orders").select("id,organization_id,order_number,status,payment_status,fulfillment_status,fulfilled_at,customer_id,customer_document_snapshot,subtotal,discount_amount,total_amount,payment_method_id,financial_entry_id,updated_at,cancelled_at,customer:customers(customer_type,full_name,legal_name,document,cnpj,state_registration,addresses:customer_addresses(street,number,neighborhood,city,state,zip_code,is_default))").eq("organization_id",org).eq("id",body.draftId).maybeSingle());
   if(!sale||sale.organization_id!==org)fail("FISCAL_ACCESS_DENIED");
   const context={orderId:sale.id,sourceUpdatedAt:sale.updated_at,sourceType:"sale"};
   // Uma venda já documentada por NFC-e não recebe NF-e.
   if(["goods_draft_preview","goods_draft_create","goods_draft_validate","goods_draft_issue"].includes(action)&&(await activeSaleNfce({admin,organizationId:org,saleIds:[sale.id]})).length)fail("FISCAL_SALE_ALREADY_INVOICED");
   if(action==="goods_draft_defaults")return fiscalAddressDefaults(sale.customer);
   if(goodsEventActions.includes(action))return providerCall(action,{eventId:body.eventId,kind:body.kind,eventText:body.eventText,attest:body.attest,confirm:body.confirm},false,null,context);
   if(["goods_recovery_list","goods_recovery_link"].includes(action))return providerCall(action,{remoteId:body.remoteId,confirm:body.confirm},false,null,context);
   if(["goods_draft_status","goods_draft_check","goods_draft_download"].includes(action)){const data=await providerCall(action,{kind:body.kind},false,null,context);return action==="goods_draft_status"?{...data,preferredSeries:(await suggestedPreference("55",data)).series}:data;}
   const [items,returns,entry,method,installments,settlements]=await Promise.all([
     acting.from("sales_order_items").select("id,inventory_item_id,product_name_snapshot,quantity,base_quantity,conversion_factor_snapshot,unit_price,line_total").eq("organization_id",org).eq("order_id",sale.id).order("id").limit(101),
     admin.from("sales_order_returns").select("id").eq("organization_id",org).eq("order_id",sale.id).limit(1),
     admin.from("financial_entries").select("id,origin_type,origin_reference,approval_status,entry_type,cancelled_at,reversed_at,original_amount,issue_date").eq("organization_id",org).eq("id",sale.financial_entry_id??"00000000-0000-0000-0000-000000000000").maybeSingle(),
     admin.from("financial_payment_methods").select("id,method_type").eq("organization_id",org).eq("id",sale.payment_method_id??"00000000-0000-0000-0000-000000000000").maybeSingle(),
     admin.from("financial_installments").select("total_installments,original_amount,due_date").eq("organization_id",org).eq("financial_entry_id",sale.financial_entry_id??"00000000-0000-0000-0000-000000000000").limit(101),
     admin.from("financial_settlements").select("payment_method_id,principal_amount").eq("organization_id",org).eq("financial_entry_id",sale.financial_entry_id??"00000000-0000-0000-0000-000000000000").is("reversed_at",null).limit(101)
   ]);
   const list=result(items),ret=result(returns);
   if(["goods_draft_validate","goods_draft_issue","goods_draft_process"].includes(action)){
     if(sale.status!=="confirmed"||sale.cancelled_at||sale.payment_status!=="paid"||sale.fulfillment_status!=="delivered"||ret.length)fail("FISCAL_SALE_REVIEW_REQUIRED");
     return providerCall(action,{confirm:body.confirm},false,null,context);
   }
   if(!Array.isArray(list)||!list.length||list.length>100||list.some(i=>!uuid.test(i.inventory_item_id||"")))fail("FISCAL_ORDER_OUTSIDE_PILOT");
   const links=(await checkedGroupLinks(result(await scope(admin.from("fiscal_catalog_links").select(linkFields)).eq("model","55").eq("environment",1).in("target_id",[...new Set(list.map(i=>i.inventory_item_id))])),"55",1)).filter(l=>l.session_revision===account.session_revision);
   const paid=result(settlements);if(!Array.isArray(paid)||!paid.length||paid.length>100||paid.some(p=>!uuid.test(p.payment_method_id||"")))fail("FISCAL_PAYMENT_REVIEW_REQUIRED");
   const paymentMethods=result(await admin.from("financial_payment_methods").select("id,method_type").eq("organization_id",org).in("id",[...new Set(paid.map(p=>p.payment_method_id))]));
   const input=buildSaleNfe({sale,items:list,entry:result(entry),method:result(method),methods:paymentMethods,settlements:paid,installments:result(installments),returns:ret,links,series:body.series,municipality:body.municipality});
   return providerCall(action,{...input,commercial:withAdditionalInformation(input.commercial,body.additionalInformation,"55"),confirm:body.confirm,requestKey:body.requestKey,expectedVersion:body.expectedVersion},false,null,context);
 }
 if(action==="draft_prepare_nfe"||goodsDraftActions.includes(action)||goodsEventActions.includes(action)){
   const production=goodsDraftActions.includes(action)||goodsEventActions.includes(action);
   if(!production&&!allowWrites)fail("NFE_HOMOLOGATION_DISABLED");
   if(!uuid.test(body.draftId||"")||!production&&body.confirm!==true)fail("CONFIRMATION_REQUIRED");
   const draft=result(await scope(admin.from("fiscal_order_drafts").select(draftFields)).eq("id",body.draftId).eq("model","55").eq("state","review").maybeSingle());
   if(!draft)fail("FISCAL_DRAFT_NOT_FOUND");
   const order=result(await acting.from("service_orders").select("id,organization_id,completed_at,closure_outcome,return_root_id,service_price,parts_total,warranty_amount,subtotal,discount_amount,final_total,updated_at,service_type:service_types(charge_customer,is_disposal),customer:customers(customer_type,full_name,legal_name,document,cnpj,state_registration,addresses:customer_addresses(street,number,neighborhood,city,state,zip_code,is_default))").eq("organization_id",org).eq("id",draft.service_order_id).maybeSingle());
   if(!order||order.organization_id!==org)fail("FISCAL_ACCESS_DENIED");
   if(production){
     const context={orderId:order.id,sourceUpdatedAt:draft.source_updated_at};
     if(action==="goods_draft_defaults"){if(order.updated_at!==draft.source_updated_at)fail("FISCAL_DRAFT_SOURCE_CHANGED");return fiscalAddressDefaults(order.customer);}
     if(goodsEventActions.includes(action))return providerCall(action,{eventId:body.eventId,kind:body.kind,eventText:body.eventText,attest:body.attest,confirm:body.confirm},false,draft.id,context);
     if(["goods_recovery_list","goods_recovery_link"].includes(action))return providerCall(action,{remoteId:body.remoteId,confirm:body.confirm},false,draft.id,context);
     if(["goods_draft_status","goods_draft_check","goods_draft_download"].includes(action)){const data=await providerCall(action,{kind:body.kind},false,draft.id,context);return action==="goods_draft_status"?{...data,preferredSeries:(await suggestedPreference("55",data)).series}:data;}
     if(order.updated_at!==draft.source_updated_at)fail("FISCAL_DRAFT_SOURCE_CHANGED");
     if(["goods_draft_validate","goods_draft_issue","goods_draft_process"].includes(action))return providerCall(action,{confirm:body.confirm},false,draft.id,context);
   }
   const prior=production?null:result(await scope(admin.from("fiscal_homologation_operations").select("id,state")).eq("order_draft_id",draft.id).eq("account_id",b.account_id).eq("cnpj",b.cnpj).maybeSingle());
   if(prior)return prior;
   const [itemsResult,usedResult,entriesResult]=await Promise.all([
     admin.from("service_order_items").select("id,item_type,inventory_item_id,title_snapshot,unit_snapshot,quantity,unit_price,additional_cost,subtotal").eq("organization_id",org).eq("service_order_id",order.id).order("id").limit(101),
     admin.from("service_order_used_items").select("inventory_item_id,quantity",{count:"exact"}).eq("organization_id",org).eq("service_order_id",order.id).limit(101),
     admin.from("financial_entries").select("id,entry_type,approval_status,original_amount,cancelled_at,reversed_at,source_details,issue_date").eq("organization_id",org).eq("origin_type","service_order").eq("origin_reference",order.id).eq("entry_type","receivable").is("cancelled_at",null).is("reversed_at",null).limit(2)
   ]);
   const items=result(itemsResult),entries=result(entriesResult),usedItems=result(usedResult);
   if(usedResult.error||usedResult.count===null||!Array.isArray(items)||!Array.isArray(entries))fail("FISCAL_WORKSPACE_PERSISTENCE_FAILED");
   if(!items.length||items.length>100||!production&&items.length!==1||entries.length!==1)fail("FISCAL_ORDER_OUTSIDE_PILOT");
   const entry=entries[0],methodId=entry.source_details?.payment_plan?.[0]?.payment_method_id;
   const methodIds=[...new Set((Array.isArray(entry.source_details?.payment_plan)?entry.source_details.payment_plan:[]).map(p=>p.payment_method_id))];
   if(!methodIds.length||methodIds.length>100||methodIds.some(id=>!uuid.test(id||"")))fail("FISCAL_PAYMENT_REVIEW_REQUIRED");
   const productItems=production?items.filter(i=>i.item_type==="product"):items;
   if(!uuid.test(methodId||"")||!productItems.length||productItems.some(i=>!uuid.test(i.inventory_item_id||"")))fail("FISCAL_PAYMENT_OUTSIDE_PILOT");
   const [linkResult,methodResult,installmentsResult]=await Promise.all([
     scope(admin.from("fiscal_catalog_links").select(linkFields)).eq("model","55").eq("environment",production?1:2).in("target_id",[...new Set(productItems.map(i=>i.inventory_item_id))]),
     admin.from("financial_payment_methods").select("id,method_type").eq("organization_id",org).in("id",methodIds),
     admin.from("financial_installments").select("total_installments,original_amount,due_date").eq("organization_id",org).eq("financial_entry_id",entry.id).limit(production?101:2)
   ]);
   const links=(await checkedGroupLinks(result(linkResult),"55",production?1:2)).filter(l=>l.session_revision===account.session_revision);
   const input=buildLinkedOrderNfe({order,items,usedCount:usedResult.count,usedItems,entry,installments:result(installmentsResult),method:result(methodResult).find(m=>m.id===methodId),methods:result(methodResult),...(production?{links}:{link:links[0]??null}),draft,series:body.series,municipality:body.municipality,confirm:production?true:body.confirm});
   if(production)return providerCall(action,{...input,commercial:withAdditionalInformation(input.commercial,body.additionalInformation,"55"),confirm:body.confirm,requestKey:body.requestKey,expectedVersion:body.expectedVersion},false,draft.id,{orderId:order.id,sourceUpdatedAt:draft.source_updated_at});
   return providerCall("nfe_prepare",input,false,draft.id);
 }
 if(action==="fiscal_order_plan"){
   if(!uuid.test(body.orderId||""))fail("INVALID_ORDER_ID");
   const order=result(await acting.from("service_orders").select("id,organization_id,completed_at,closure_outcome,return_root_id,service_price,parts_total,warranty_amount,subtotal,discount_amount,final_total,updated_at,service_type:service_types(charge_customer,is_disposal)").eq("organization_id",org).eq("id",body.orderId).maybeSingle());
   if(!order||order.organization_id!==org)fail("FISCAL_ACCESS_DENIED");
   const plan=planOrderDocuments(order);
   const [goods,services]=await Promise.all([
    scope(admin.from("fiscal_goods_production_operations").select("state,official_number")).eq("service_order_id",order.id).eq("account_id",b.account_id).eq("cnpj",b.cnpj).maybeSingle(),
    scope(admin.from("fiscal_nfse_production_drafts").select("state,official_number")).eq("service_order_id",order.id).eq("account_id",b.account_id).eq("cnpj",b.cnpj).neq("state","discarded").maybeSingle()
   ]);
   const existing={"55":result(goods),NFSE:result(services)};
   return {...plan,sourceId:order.id,sourceUpdatedAt:order.updated_at,documents:plan.documents.map(d=>({...d,existing:existing[d.model]}))};
 }
 if(action==="fiscal_pdv_plan"){
   if(!uuid.test(body.orderId||""))fail("INVALID_ORDER_ID");
   const sale=result(await acting.from("pdv_sales").select("id,organization_id,status,subtotal,discount_amount,surcharge_amount,total_amount,change_amount,sold_at,cancelled_at").eq("organization_id",org).eq("id",body.orderId).maybeSingle());
   if(!sale||sale.organization_id!==org)fail("FISCAL_ACCESS_DENIED");
   const [a,p]=await Promise.all([
    acting.from("pdv_sale_items").select("id,inventory_item_id,line_subtotal,discount_amount,line_total").eq("organization_id",org).eq("sale_id",sale.id).order("id").limit(101),
    acting.from("pdv_sale_payments").select("method_type_snapshot,amount").eq("organization_id",org).eq("sale_id",sale.id).order("id").limit(101)
   ]);
   const items=result(a),payments=result(p);
   if(!Array.isArray(items)||!items.length||items.length>100||items.some(i=>!uuid.test(i.inventory_item_id||"")))fail("FISCAL_ORDER_TOTALS_UNVERIFIED");
   const links=result(await scope(admin.from("fiscal_catalog_links").select(linkFields)).eq("model","65").eq("environment",1).eq("session_revision",account.session_revision).in("target_id",[...new Set(items.map(i=>i.inventory_item_id))]));
   const plan=planPdvDocuments(sale,items,payments,await checkedGroupLinks(links,"65",1,{preview:true}));
   const availability=await providerCall("fiscal_api_status",{environment:1});
   return {...plan,sourceId:sale.id,availability:availability.models?.find(m=>m.model==="65")??null};
 }
 if(action==="draft_save"){
   validateModel();
   if(!uuid.test(body.orderId||""))fail("INVALID_ORDER_ID");
   const order=result(await acting.from("service_orders").select("id,organization_id,os_number,completed_at,closure_outcome,return_root_id,service_price,parts_total,warranty_amount,subtotal,discount_amount,final_total,updated_at,service_type:service_types(charge_customer,is_disposal)").eq("organization_id",org).eq("id",body.orderId).maybeSingle());
   if(!order||order.organization_id!==org)fail("FISCAL_ACCESS_DENIED");
   const summary=orderDraftSummary(order,body.model);
   const existing=result(await scope(admin.from("fiscal_order_drafts").select(draftFields)).eq("service_order_id",order.id).eq("model",body.model).eq("state","review").maybeSingle());
   if(existing){
      if(body.model==="NFSE"){
        const nfseOperation=result(await scope(admin.from("fiscal_nfse_production_drafts").select("id,state,error_code,issue_enabled,official_number,protocol,access_key,rps_number,cancel_state")).eq("order_draft_id",existing.id).eq("account_id",b.account_id).eq("cnpj",b.cnpj).maybeSingle());
        if(nfseOperation)return {...existing,nfseOperation};
      }
      if(body.model==="55"){
        const goodsOperation=result(await scope(admin.from("fiscal_goods_production_operations").select("id,state,official_number,access_key,protocol,error_code")).eq("order_draft_id",existing.id).eq("account_id",b.account_id).eq("cnpj",b.cnpj).maybeSingle());
        if(goodsOperation)return {...existing,goodsOperation};
      }
      if(existing.source_updated_at!==order.updated_at)fail("FISCAL_DRAFT_SOURCE_CHANGED");
      return existing;
   }
   const inserted=await admin.from("fiscal_order_drafts").insert({organization_id:org,binding_id:b.id,service_order_id:order.id,os_number:order.os_number,model:body.model,summary,source_updated_at:order.updated_at,created_by:actorId,updated_by:actorId}).select(draftFields).single();
   if(inserted.error?.code==="23505")fail("FISCAL_DRAFT_EXISTS");
   return result(inserted);
 }
 if(action==="draft_discard"){
   if(body.confirm!==true||!uuid.test(body.draftId||"")||!["orders.view","orders.details.view","orders.section.financial"].every(permitted))fail("CONFIRMATION_REQUIRED");
   const draft=result(await scope(admin.from("fiscal_order_drafts").select("service_order_id")).eq("id",body.draftId).eq("state","review").maybeSingle());
   if(!draft||!result(await acting.from("service_orders").select("id").eq("organization_id",org).eq("id",draft.service_order_id).maybeSingle()))fail("FISCAL_ACCESS_DENIED");
   const linked=result(await scope(admin.from("fiscal_homologation_operations").select("id")).eq("order_draft_id",body.draftId).maybeSingle());
   if(linked)fail("FISCAL_DRAFT_ALREADY_LINKED");
   const nfseLinked=result(await scope(admin.from("fiscal_nfse_production_drafts").select("id,state,issue_requested_at,official_number,access_key,protocol,cancel_state")).eq("order_draft_id",body.draftId).maybeSingle());
   if(nfseLinked)fail("FISCAL_DRAFT_ALREADY_LINKED");
   // The database archives the linked unsent operation atomically with the draft.
   const goodsLinked=result(await scope(admin.from("fiscal_goods_production_operations").select("id")).eq("order_draft_id",body.draftId).maybeSingle());
   if(goodsLinked)fail("FISCAL_DRAFT_ALREADY_LINKED");
   const row=result(await scope(admin.from("fiscal_order_drafts").update({state:"discarded",updated_at:now(),updated_by:actorId})).eq("id",body.draftId).eq("state","review").select(draftFields).maybeSingle());
   if(!row)fail("FISCAL_DRAFT_NOT_FOUND");
   return row;
 }
 if(groupActions.includes(action))return handleTaxGroups({admin,binding:b,account,body,actorId,getProfiles:async environment=>(await providerCall("fiscal_profile_catalog",{environment})).profiles});
 if(action==="catalog_readiness"){
   validateCatalogModel();
   if(![1,2].includes(body.environment))fail("INVALID_ENVIRONMENT");
   const page=body.page??1,limit=body.limit??25;
   if(!Number.isSafeInteger(page)||page<1||page>4000||!Number.isSafeInteger(limit)||limit<1||limit>50)fail("INVALID_FIELD");
   const search=typeof body.search==="string"?body.search.trim().replace(/[%_\\]/g,"").slice(0,80):"";
   let q=admin.from(targetTable(body.model)).select("id,name",{count:"exact"}).eq("organization_id",org).eq("is_active",true);
   if(search.length>=2)q=q.ilike("name","%"+search+"%");
   const response=await q.order("name").order("id").range((page-1)*limit,page*limit-1);
   const targets=result(response);
   const ids=targets.map(t=>t.id);
   const links=ids.length?result(await scope(admin.from("fiscal_catalog_links").select(linkFields)).eq("environment",catalogEnvironment).eq("model",body.model).in("target_id",ids)):[];
   let profiles=null;
   if(ids.length)try{const data=await providerCall("fiscal_profile_catalog",{environment:catalogEnvironment});if(Array.isArray(data?.profiles))profiles=data.profiles;}catch{/* Never mark a link valid without a confirmed provider catalogue. */}
   const groups=await loadLinkGroups(links,body.model,catalogEnvironment);
   return {rows:projectCatalogReadiness(targets,links,profiles,body.model,account.session_revision,groups),total:response.count??0,providerVerified:profiles!==null,page,limit};
 }
 if(action==="catalog_search"){
   validateCatalogModel();
   const s=typeof body.search==="string"?body.search.trim().replace(/[%_\\]/g,"").slice(0,80):"";
   if(s.length<2)return [];
   return result(await admin.from(targetTable(body.model)).select("id,name").eq("organization_id",org).eq("is_active",true).ilike("name","%"+s+"%").order("name").limit(30));
 }
 if(action==="catalog_links"){
   validateCatalogModel();
   const rows=result(await scope(admin.from("fiscal_catalog_links").select(linkFields)).eq("model",body.model).eq("environment",catalogEnvironment).order("updated_at",{ascending:false}).limit(100));
   const ids=[...new Set(rows.map(r=>r.target_id))];
   const targets=ids.length?result(await admin.from(targetTable(body.model)).select("id,name").eq("organization_id",org).in("id",ids)):[];
   return rows.map(row=>({...row,targetName:targets.find(t=>t.id===row.target_id)?.name??"Cadastro indisponível",sessionCurrent:row.session_revision===account.session_revision}));
 }
 if(action==="catalog_item_status"){
   validateCatalogModel();
   if(!uuid.test(body.targetId||""))fail("INVALID_FIELD");
   const target=result(await admin.from(targetTable(body.model)).select("id,name,is_active").eq("organization_id",org).eq("id",body.targetId).maybeSingle());
   if(!target)fail("FISCAL_ACCESS_DENIED");
   const link=result(await scope(admin.from("fiscal_catalog_links").select(linkFields)).eq("model",body.model).eq("environment",catalogEnvironment).eq("target_id",target.id).maybeSingle());
   if(!target.is_active||!link)return {target,model:body.model,environment:catalogEnvironment,link,status:target.is_active?"missing":"inactive"};
   const {profiles}=await providerCall("fiscal_profile_catalog",{environment:catalogEnvironment});
   const profile=profiles.find(p=>p.model===body.model&&p.id===link.profile_id&&p.version===link.profile_version&&p.catalogCode===link.catalog_code)??null;
   const groups=await loadLinkGroups([link],body.model,catalogEnvironment);
   return {target,model:body.model,environment:catalogEnvironment,link,profile,status:profile&&link.session_revision===account.session_revision&&taxGroupLinkCurrent(link,groups,account.session_revision)?"linked":"review_required"};
 }
 if(action==="catalog_link_save"||action==="catalog_link_bulk_save"){
   validateCatalogModel();
   const bulk=action==="catalog_link_bulk_save";
   const ids=bulk?body.targetIds:[body.targetId];
   if(body.confirm!==true||!Array.isArray(ids)||ids.length<1||ids.length>100||ids.some(x=>typeof x!=="string"||!uuid.test(x))||new Set(ids).size!==ids.length)fail("CONFIRMATION_REQUIRED");
   const targets=result(await admin.from(targetTable(body.model)).select("id,name").eq("organization_id",org).eq("is_active",true).in("id",ids));
   if(!Array.isArray(targets)||targets.length!==ids.length||ids.some(id=>!targets.some(x=>x.id===id)))fail("FISCAL_ACCESS_DENIED");
   const {profiles}=await providerCall("fiscal_profile_catalog",{environment:catalogEnvironment});
   const matches=profiles.filter(p=>p.model===body.model&&p.id===body.profileId&&p.version===body.profileVersion&&(body.model==="NFSE"||p.catalogCode===body.catalogCode));
   if(matches.length!==1)fail("PROFILE_OR_SERIES_UNVERIFIED");
   const p=matches[0];
   const rows=ids.map(id=>({tax_group_id:null,organization_id:org,binding_id:b.id,environment:catalogEnvironment,model:body.model,target_id:id,profile_id:p.id,profile_version:p.version,catalog_code:p.catalogCode,profile_label:p.label||"",session_revision:account.session_revision,updated_by:actorId,updated_at:now()}));
   const saved=result(await admin.from("fiscal_catalog_links").upsert(rows,{onConflict:"binding_id,environment,model,target_id"}).select(linkFields));
   if(!Array.isArray(saved)||saved.length!==ids.length)fail("FISCAL_WORKSPACE_PERSISTENCE_FAILED");
   return bulk?{saved:saved.length,links:saved}:saved[0];
 }
 if(action==="catalog_link_remove"){
   validateCatalogModel();
   if(body.confirm!==true||!uuid.test(body.targetId||""))fail("CONFIRMATION_REQUIRED");
   return result(await scope(admin.from("fiscal_catalog_links").delete()).eq("model",body.model).eq("environment",catalogEnvironment).eq("target_id",body.targetId).select("id"));
 }
 if(action==="nfse_production_prepare"||action==="goods_production_prepare")return providerCall(action,{fiscalModel:body.fiscalModel,fields:body.fields,expectedVersion:body.expectedVersion,confirm:body.confirm});
 if(action==="fiscal_api_status"||action==="fiscal_catalog_details"){
   if(![1,2].includes(body.environment))fail("INVALID_ENVIRONMENT");
   return providerCall(action,{environment:body.environment,fiscalModel:body.fiscalModel});
 }
 if(action==="fiscal_profile_catalog"||action==="goods_preparation"||action==="goods_production_status"||action==="nfse_preparation"||action==="nfse_production_status")return providerCall(action,{fiscalModel:body.fiscalModel,environment:catalogEnvironment});
 if(eventActions.includes(action)){
   if(!allowWrites)fail("NFE_HOMOLOGATION_DISABLED");
   const {operationId,eventId,kind,eventText,attest,confirm}=body;
   return providerCall(action,{operationId,eventId,kind,eventText,attest,confirm},true);
 }
 if(emission.includes(action)){
   if(!allowWrites)fail("NFE_HOMOLOGATION_DISABLED");
   // No tenant access to issuer binding, configuration writes or any other model.
   const {requestKey,profileId,profileVersion,catalogCode,series,commercial,operationId,kind,remoteId,confirm}=body;
   return providerCall(action,{requestKey,profileId,profileVersion,catalogCode,series,commercial,operationId,kind,remoteId,confirm},true);
 }
 fail("INVALID_ACTION");
}
