// Provider contract: plain text, normalized whitespace, model-specific limits.
export const ARACAJU_INFO_SEPARATOR=" | Informações complementares: ";
export function normalizeAdditionalInformation(value,model,{aracaju=false,items=[]}={}){
 if(value===undefined||value==="")return "";
 if(typeof value!=="string"||value.length>20000||/[<>]|\p{Extended_Pictographic}|\p{Cf}|[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/u.test(value))throw Error("FISCAL_ADDITIONAL_INFORMATION_INVALID");
 const text=value.normalize("NFC").replace(/\s+/gu," ").trim();
 const limit=model==="NFSE"?2000:["55","65"].includes(model)?5000:0;
 if([...text].length>limit)throw Error("FISCAL_ADDITIONAL_INFORMATION_LIMIT");
 // The provider remains authoritative for the complete municipal layout.
 if(aracaju&&text){
  const descriptions=items.map(i=>String(i?.description??"").replace(/\s+/gu," ").trim()).join(" ");
  if([...descriptions+ARACAJU_INFO_SEPARATOR+text].length>2000)throw Error("FISCAL_ADDITIONAL_INFORMATION_LIMIT");
 }
 return text;
}
export function withAdditionalInformation(commercial,value,model,options){
 const text=normalizeAdditionalInformation(value,model,options);
 const {additional_information:previous,...rest}=commercial;
 return text?{...rest,additional_information:text}:rest;
}
