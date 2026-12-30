import {alignContacts} from "./customer-contacts.mjs";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const unset=v=>v===null||v===""||v===0;
function same(expected,actual){
 if(Array.isArray(expected))return Array.isArray(actual)&&actual.length===expected.length&&expected.every((v,i)=>same(v,actual[i]));
 if(expected!==null&&typeof expected==="object")return !!actual&&typeof actual==="object"&&!Array.isArray(actual)&&Object.entries(expected).every(([k,v])=>Object.hasOwn(actual,k)&&same(v,actual[k]));
 return expected===actual;
}
export function unsentRetryEvidence(raw,row,company,now=Date.now()){
 const d=raw?.document??raw?.note??raw?.data?.document??raw?.data??raw;
 if(!row||!d||row.payload?.model!=="NFSE"||!["issue_uncertain","awaiting_confirmation"].includes(row.state)||!row.issue_requested_at||!uuid.test(row.remote_id||"")||!uuid.test(row.issue_key||"")||!Number.isFinite(Date.parse(row.updated_at))||now-Date.parse(row.updated_at)<120000||row.official_number||row.protocol||row.access_key)return null;
 if(d.can_retry_unsent!==true||d.id!==row.remote_id||Number(d.company_id)!==company||Number(d.environment)!==1||String(d.model)!=="NFSE"||String(d.series)!==String(row.payload?.series)||String(d.profile_id)!==String(row.profile_id)||String(d.profile_version)!==String(row.profile_version)||!Number.isSafeInteger(d.revision)||d.revision!==row.remote_revision||!["failed","uncertain","pending","sending","queued","validated","rejected"].includes(d.state))return null;
 if(!["official_id","access_key","protocol"].every(k=>Object.hasOwn(d,k)&&unset(d[k])))return null;
 if(!same(...alignContacts(row.payload.commercial,d.commercial))||row.rps_number&&String(d.number)!==String(row.rps_number))return null;
 return {revision:d.revision};
}
