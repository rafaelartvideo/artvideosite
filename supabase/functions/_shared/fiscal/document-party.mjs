// Role relative to the exact tenant CNPJ, not the invoice's entrada/saida flag.
const digits=v=>typeof v==="string"?v.replace(/\D/g,""):"";
export function classifyDocument({model,company,issuer,recipient,key}){
 const c=digits(company);
 if(!["nfe","nfce","nfse"].includes(model))return "other";
 if(!/^\d{14}$/.test(c))return "unknown";
 let i=digits(issuer),r=digits(recipient);
 if(["nfe","nfce"].includes(model)&&/^\d{44}$/.test(key??"")&&key.slice(20,22)===(model==="nfe"?"55":"65")){
  const fromKey=key.slice(6,20);
  if(i&&i!==fromKey)return "unknown";
  i=fromKey;
 }
 if(i===c&&r===c)return "both";
 if(i===c)return "issued";
 if(r===c&&i&&i!==c)return "received";
 if(i&&r&&i!==c&&r!==c)return "other";
 return "unknown";
}
