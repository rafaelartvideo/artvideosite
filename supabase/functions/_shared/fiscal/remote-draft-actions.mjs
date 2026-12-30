import {createFiscontroleProvider} from "./fiscontrole-provider.mjs";
import {inspectEditableDraft,reviseProductionDraft} from "./fiscal-api-contract.mjs";
import {withAdditionalInformation} from "./additional-information.mjs";
import {withCustomerContacts} from "./customer-contacts.mjs";
import {validFiscalMunicipality} from "./nfe-homologation.mjs";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=code=>{throw Error(code)};
const result=r=>{if(r.error)fail("FISCAL_WORKSPACE_PERSISTENCE_FAILED");return r.data;};
export const remoteDraftActions=["remote_draft_get","remote_draft_edit_preview","remote_draft_edit_save","remote_draft_delete"];
export function draftCanChange(row){
 return !!row&&row.state==="draft"&&!row.issue_requested_at&&!row.official_number&&!row.protocol&&!row.access_key&&!row.cancel_state&&uuid.test(row.remote_id||"")&&Number.isSafeInteger(row.remote_revision)&&row.remote_revision>=0;
}
export function buildRemoteEdit(row,input,linked){
 const customer=input?.customer,address=customer?.address,old=row.payload.commercial.customer;
 const txt=(v,max)=>{if(typeof v!=="string"||!v.trim()||v.trim().length>max)fail("INVALID_FIELD");return v.trim();};
 const digits=(v,re)=>{const d=txt(v,40).replace(/\D/g,"");if(!re.test(d))fail("INVALID_FIELD");return d;};
 const tax=digits(customer?.tax_id,/^(?:\d{11}|\d{14})$/);
 if(linked&&tax!==String(old.tax_id).replace(/\D/g,""))fail("FISCAL_DRAFT_SOURCE_CHANGED");
 const uf=txt(address?.uf,2).toUpperCase(),municipality=digits(address?.municipality,/^\d{7}$/);
 if(!validFiscalMunicipality(uf,municipality))fail("INVALID_FIELD");
 const nextAddress={...old.address,street:txt(address?.street,120),number:txt(address?.number,30),district:txt(address?.district,80),uf,municipality,postal_code:digits(address?.postal_code,/^\d{8}$/)};
 if(Object.hasOwn(old.address,"city"))nextAddress.city=txt(address?.city,80);
 if(Object.hasOwn(old.address,"complement"))nextAddress.complement=typeof address?.complement==="string"?address.complement.trim().slice(0,120):"";
 // Sem as chaves na solicitação, os contatos salvos são mantidos.
 const contacts=Object.hasOwn(customer,"email")||Object.hasOwn(customer,"phone")?customer:old;
 const commercial=withAdditionalInformation({...row.payload.commercial,customer:withCustomerContacts({...old,name:txt(customer.name,120),tax_id:tax,address:nextAddress},contacts,row.payload.model)},Object.hasOwn(input??{},"additional_information")?input.additional_information:row.payload.commercial.additional_information,row.payload.model,{aracaju:row.payload.model==="NFSE"&&row.payload.commercial.service_location==="2800308",items:row.payload.commercial.items});
 return {...row.payload,commercial};
}
export async function handleRemoteDraft({admin,acting,account,binding:b,body,actorId,permitted,tenantPermission,resolvePartnerToken}){
 if(!uuid.test(body.operationId||""))fail("INVALID_OPERATION_ID");
 const sourceFields=["service_order_id","standalone_id"];
 const tables=["fiscal_goods_production_operations","fiscal_nfse_production_drafts"];
 const scope=q=>q.eq("organization_id",b.organization_id).eq("binding_id",b.id).eq("account_id",b.account_id).eq("cnpj",b.cnpj).eq("session_revision",account.session_revision);
 const rows=(await Promise.all(tables.map(async(table,index)=>{const row=result(await scope(admin.from(table).select("*")).eq("id",body.operationId).maybeSingle());return row?{row,table,nfse:index===1}:null;}))).filter(Boolean);
 if(rows.length!==1)fail("OPERATION_NOT_AVAILABLE");
 const {row,table,nfse}=rows[0],source=row.standalone_id?"standalone":row.sales_order_id?"sale":"os";
 const action=body.action;
 const permission=action==="remote_draft_delete"?"fiscal.drafts.discard":"fiscal.drafts.edit";
 if(!permitted(permission)||!tenantPermission(source==="standalone"?"avulsa_get":nfse?"nfse_draft_check":"goods_draft_check",permitted,source==="standalone"?"os":source))fail("FISCAL_ACCESS_DENIED");
 if(source!=="standalone"){
  const sourceId=row.sales_order_id||row.service_order_id;
  if(!uuid.test(sourceId||"")||!result(await acting.from(source==="sale"?"sales_orders":"service_orders").select("id").eq("id",sourceId).eq("organization_id",b.organization_id).maybeSingle()))fail("FISCAL_ACCESS_DENIED");
 }
 if(!draftCanChange(row))fail("FISCAL_DRAFT_EDIT_UNAVAILABLE");
 const company=Number(row.external_company_id);
 const issuer=result(await scope(admin.from("fiscal_homologation_issuers").select("external_company_id")).maybeSingle());
 if(!Number.isSafeInteger(company)||company<1||Number(issuer?.external_company_id)!==company)fail("EMITTER_BINDING_REQUIRED");
 if(action==="remote_draft_get")return {operationId:row.id,model:row.payload.model,commercial:row.payload.commercial,revision:row.remote_revision,linked:source!=="standalone"};
 const token=await resolvePartnerToken?.({bindingId:b.id,environment:1,sessionRevision:account.session_revision});
 if(!token)fail("FISCAL_PARTNER_CREDENTIAL_REQUIRED");
 const provider=createFiscontroleProvider({token,timeoutMs:15000,allowPartnerDraftDelete:action==="remote_draft_delete",allowProductionDraftSave:action==="remote_draft_edit_save"});
 // Partner credentials are authorized for stored panel reads, not legacy administrative detail.
 const readProvider={emission:args=>provider.emission({...args,operation:args.operation==="detail"?"panel_detail":args.operation})};
 const fields="id,state,remote_revision,updated_at,error_code";
 const current=async()=>result(await scope(admin.from(table).select(fields)).eq("id",row.id).maybeSingle());
 const transition=async(previous,patch)=>{
  const next=result(await scope(admin.from(table).update({...patch,updated_by:actorId,updated_at:new Date().toISOString()})).eq("id",row.id).eq("state",previous.state).eq("updated_at",previous.updated_at).eq("remote_revision",previous.remote_revision).select(fields).maybeSingle());
  if(!next)fail("OPERATION_CONFLICT");return next;
 };
 if(action==="remote_draft_delete"){
  if(body.confirm!==true||body.expectedVersion!==row.remote_revision)fail("CONFIRMATION_REQUIRED");
  const cap=await provider.emission({operation:"partner_capabilities",company,environment:1,payload:{}}),ops=cap?.operations;
  const allowed=Array.isArray(ops)?ops.some(x=>x==="partner_draft_delete"||x?.name==="partner_draft_delete"&&x.available===true):ops?.partner_draft_delete===true||ops?.partner_draft_delete?.available===true;
  if(!allowed)fail("FISCAL_PARTNER_DELETE_UNAVAILABLE");
  const remote=inspectEditableDraft(await readProvider.emission({operation:"detail",company,environment:1,payload:{id:row.remote_id}}),row,company);
  if(!remote||remote.revision!==row.remote_revision)fail("FISCAL_DRAFT_EDIT_CONFLICT");
  const claim=await transition(row,{state:"deleting",error_code:null});
  let deleted=false;
  try{const response=await provider.emission({operation:"partner_draft_delete",company,environment:1,payload:{id:row.remote_id,revision:row.remote_revision,confirmed:true}});deleted=response?.id===row.remote_id&&(response.deleted===true||response.state==="deleted");}catch{}
  return transition(claim,{state:deleted?"deleted":"delete_uncertain",error_code:deleted?null:"FISCAL_DELETE_UNCERTAIN"});
 }
 const payload=buildRemoteEdit(row,body.commercial,source!=="standalone");
 const fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([row.id,row.remote_revision,payload]))))).map(x=>x.toString(16).padStart(2,"0")).join("");
 return reviseProductionDraft({provider:readProvider,company,row,payload,profileId:row.profile_id,profileVersion:row.profile_version,body,fingerprint,transition,current});
}
