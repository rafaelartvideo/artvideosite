const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function canReconcileAracaju(raw,row,company,now=Date.now()){
 const d=raw?.document??raw?.note??raw?.data?.document??raw?.data??raw;
 if(!row||row.payload?.model!=="NFSE"||row.payload.commercial?.service_location!=="2800308"||!["issue_uncertain","awaiting_confirmation","issuing","processing","queued"].includes(row.state)||!row.issue_requested_at||!uuid.test(row.remote_id||"")||!uuid.test(row.issue_key||"")||!Number.isFinite(Date.parse(row.updated_at))||now-Date.parse(row.updated_at)<120000||row.official_number||row.protocol||row.access_key)return false;
 if(!d||d.id!==row.remote_id||Number(d.company_id)!==company||Number(d.environment)!==1||String(d.model).toUpperCase()!=="NFSE"||String(d.series)!==String(row.payload.series)||String(d.profile_id)!==String(row.profile_id)||String(d.profile_version)!==String(row.profile_version)||!Number.isSafeInteger(d.revision)||d.revision<row.remote_revision)return false;
 const number=String(d.number??"");
 return ["uncertain","pending","sending"].includes(d.state)&&/^\d{1,30}$/.test(number)&&!/^0+$/.test(number)&&(!row.rps_number||String(row.rps_number)===number)&&!d.official_id&&!d.protocol&&!d.access_key;
}
