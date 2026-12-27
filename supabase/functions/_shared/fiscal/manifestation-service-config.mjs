import {serviceCredentials} from "./recipient-manifestation.mjs";

export async function resolveServiceCredential(admin,binding,account,env){
 if(env("FISCAL_MANIFESTATION_ENABLED")==="false")return null;
 const stored=await admin.rpc("fiscal_manifestation_credential_read",{p_binding:binding.id,p_account:account.id,p_revision:account.session_revision});
 if(stored.error||!stored.data)return null;
 if(stored.data.managed)return serviceCredentials(stored.data.credential);
 if(env("FISCAL_MANIFESTATION_ENABLED")!=="true"||!/^\w{8}-[0-9a-f-]{27}$/i.test(account.id))return null;
 return serviceCredentials(env("FISCAL_MANIFESTATION_SERVICE_"+account.id.replace(/-/g,"").toUpperCase()));
}
export async function verifyServiceCredential(credential,cnpj,fetchImpl=globalThis.fetch){
 const valid=serviceCredentials(JSON.stringify(credential));
 if(!valid||!/^\d{14}$/.test(cnpj))return false;
 try{
  const res=await fetchImpl("https://www.fiscontrole.com.br/app/api/v1/listadfe/empresa",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(valid),redirect:"error",signal:AbortSignal.timeout(12000)});
  if(!res.ok)return false;
  const payload=await res.json();
  return Array.isArray(payload?.empresas)&&payload.empresas.filter(c=>typeof c?.cnpj==="string"&&c.cnpj.replace(/\D/g,"")===cnpj).length===1;
 }catch{return false;}
}
