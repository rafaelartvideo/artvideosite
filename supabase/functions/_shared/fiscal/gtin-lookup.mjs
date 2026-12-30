// Consulta ao Cadastro Centralizado de GTIN (SVRS/SEFAZ) pelo Fiscontrole.
// A SEFAZ informa só descrição, NCM e CEST: nenhuma tributação sai daqui.

// GTIN-8, 12, 13 ou 14 com dígito verificador válido; senão, null.
export function normalizeGtin(value){
 if(typeof value!=="string")return null;
 const digits=value.replace(/[\s-]/g,"");
 if(!/^(?:\d{8}|\d{12,14})$/.test(digits))return null;
 const sum=[...digits.slice(0,-1)].reverse().reduce((total,digit,index)=>total+Number(digit)*(index%2?1:3),0);
 return (10-sum%10)%10===Number(digits.at(-1))?digits:null;
}
const text=(value,max)=>typeof value==="string"?value.replace(/[\p{Cc}\p{Cf}]/gu," ").trim().slice(0,max):"";
export function projectGtin(raw,gtin){
 if(!raw||typeof raw!=="object"||String(raw.gtin??"")!==gtin||typeof raw.found!=="boolean")return null;
 const cest=(Array.isArray(raw.cest)?raw.cest:[raw.cest]).filter(v=>typeof v==="string"&&/^\d{7}$/.test(v));
 return {gtin,found:raw.found,statusCode:text(String(raw.status_code??""),10),statusMessage:text(raw.status_message,300),
  description:text(raw.description,300),ncm:typeof raw.ncm==="string"&&/^\d{8}$/.test(raw.ncm)?raw.ncm:null,cest:[...new Set(cest)].slice(0,10),source:text(raw.source,200)};
}
export async function lookupGtin({provider,company,gtin}){
 let raw;
 try{raw=await provider.emission({operation:"product_gtin",company,environment:1,payload:{gtin}});}
 catch(error){
  // Cobrança do provedor segue o tratamento geral.
  if(error?.status===402)throw error;
  throw Error(error?.status===422?"INVALID_GTIN":error?.status===429?"FISCAL_GTIN_RATE_LIMITED":error?.status===403?"FISCAL_GTIN_NOT_AUTHORIZED":"FISCAL_GTIN_UNAVAILABLE");
 }
 const result=projectGtin(raw,gtin);
 if(!result)throw Error("FISCAL_GTIN_UNAVAILABLE");
 return result;
}
