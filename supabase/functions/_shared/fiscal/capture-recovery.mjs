// The sliding seven-day window has an independent filter cursor. Never rewind the main feed.
export function nfseRecoveryFilters(now=Date.now()){
 const date=new Date(now);
 if(!Number.isFinite(date.getTime()))throw Error("INVALID_FILTER");
 const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(date);
 const value=type=>parts.find(p=>p.type===type)?.value;
 const end=value("year")+"-"+value("month")+"-"+value("day");
 const start=new Date(Date.parse(end+"T00:00:00Z")-6*86400000).toISOString().slice(0,10);
 return {ator:"PREST",data_ini:start,data_fim:end};
}
const codes=new Set(["FISCAL_CURSOR_INVALID","FISCAL_PAGE_INVALID","FISCAL_PAGE_ITEM_INVALID","FISCAL_CURSOR_INCONSISTENT","FISCAL_XML_INVALID","FISCAL_XML_TOO_LARGE","FISCAL_XML_CHECKSUM_MISMATCH","FISCAL_SCOPE_CHANGED","FISCAL_CURSOR_CONFLICT","FISCAL_STORAGE_UNAVAILABLE","FISCAL_STORAGE_CONFLICT","FISCAL_PERSISTENCE_UNAVAILABLE","FISCAL_SCOPE_UNAVAILABLE","FISCAL_SECRET_UNAVAILABLE","FISCAL_SYNC_DISABLED"]);
export function captureErrorCode(error){
 if(error instanceof Error&&error.name==="FiscalProviderError"&&error.status===402)return "FISCAL_PROVIDER_BILLING_REQUIRED";
 return error instanceof Error&&codes.has(error.message)?error.message:"FISCAL_PROVIDER_UNAVAILABLE";
}
