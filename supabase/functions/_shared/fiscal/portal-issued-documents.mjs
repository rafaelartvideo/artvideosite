import {verifiedFiscalFile} from "./fiscal-api-contract.mjs";
export const portalUuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const normalizeNumber=v=>String(v??"").replace(/^0+(?=\d)/,"");
const fail=()=>{throw Error("FISCAL_PORTAL_IDENTITY_UNVERIFIED")};
export async function resolvePortalIssuer(admin,b,account){
 const r=await admin.from("fiscal_homologation_issuers").select("external_company_id,verified_at").eq("binding_id",b.id).eq("organization_id",b.organization_id).eq("account_id",b.account_id).eq("cnpj",b.cnpj).eq("session_revision",account.session_revision).maybeSingle();
 const company=Number(r.data?.external_company_id);
 if(r.error||!r.data?.verified_at||!Number.isSafeInteger(company)||company<=0||(b.external_company_id!=null&&Number(b.external_company_id)!==company))fail();
 return company;
}
export function portalDetail(raw,remoteId,company,cnpj){
 const d=raw?.document??raw?.note??raw?.data?.document??raw?.data??raw;
 if(!portalUuid.test(remoteId)||d?.id!==remoteId||Number(d.company_id)!==company||Number(d.environment)!==1||String(d.model).toUpperCase()!=="NFSE"||!["authorized","cancelled"].includes(d.state)||!Number.isSafeInteger(d.revision)||d.revision<0)fail();
 const key=typeof d.access_key==="string"?d.access_key.trim().replace(/^NFS/,""):null;
 let fiscalKey=null;
 if(key&&/^\d{50}$/.test(key)){
  const rem=[...key.slice(0,49)].reverse().reduce((sum,v,i)=>sum+Number(v)*(2+i%8),0)%11;
  if(key.slice(9,23)!==cnpj||Number(key[49])!==(rem<2?0:11-rem)||!/^[12]2$/.test(key.slice(7,9)))fail();
  fiscalKey=key;
 }
 const official=String(d.official_id??"");
 const number=/^\d{1,30}$/.test(official)&&!/^[0]+$/.test(official)?official:null;
 if(number&&fiscalKey&&normalizeNumber(number)!==normalizeNumber(fiscalKey.slice(23,36)))fail();
 const name=d.commercial?.customer?.name;
 const recipientName=typeof name==="string"&&name.trim().length>0&&name.trim().length<=240&&!/[\p{Cc}\p{Cf}]/u.test(name)?name.trim():null;
 return {remoteId,state:d.state,revision:d.revision,fiscalKey,number:fiscalKey?fiscalKey.slice(23,36):number,recipientName};
}
export function portalMatchesStored(d,row){
 return d.remoteId===row.remote_id&&d.revision>=row.remote_revision&&(!row.fiscal_key||d.fiscalKey===row.fiscal_key)&&(!d.number||normalizeNumber(d.number)===normalizeNumber(row.official_number));
}
export async function portalStoredFile(provider,company,id,kind){
 if(!portalUuid.test(id)||!["authorized","pdf"].includes(kind))fail();
 const payload={id,kind};
 let raw;
 try{raw=await provider.emission({operation:"panel_download",company,environment:1,payload});}
 catch(e){if(e?.name!=="FiscalProviderError"||![404,408,429,503,0].includes(e.status))throw e;
  raw=await provider.emission({operation:"download",company,environment:1,payload});
 }
 const checked=await verifiedFiscalFile(raw,kind,"nfse-"+id+(kind==="pdf"?".pdf":".xml"));
 return {...checked,sha256:raw.checksum.toLowerCase()};
}
