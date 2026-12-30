// Contatos opcionais do tomador, usados pelo navegador e pelas Edge Functions.
// O Fiscontrole documenta customer.email e customer.phone somente para NFS-e
// (e para os participantes do CT-e); NF-e e NFC-e não recebem estes campos.
export const CONTACT_EMAIL_MAX=80;
const EMAIL=/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

// "" = não informado; null = inválido.
export function normalizeContactEmail(value){
 if(value===undefined||value===null)return "";
 if(typeof value!=="string")return null;
 // Minúsculas para que a conferência com o provedor não divirja por caixa.
 const email=value.trim().toLowerCase();
 if(!email)return "";
 return email.length<=CONTACT_EMAIL_MAX&&EMAIL.test(email)?email:null;
}
// DDD e número, só dígitos. "" = não informado; null = inválido.
export function normalizeContactPhone(value){
 if(value===undefined||value===null)return "";
 if(typeof value!=="string")return null;
 if(!value.trim())return "";
 if(!/^[\d\s()+.-]+$/.test(value))return null;
 let digits=value.replace(/\D/g,"");
 if((digits.length===12||digits.length===13)&&digits.startsWith("55"))digits=digits.slice(2);
 if((digits.length===11||digits.length===12)&&digits.startsWith("0"))digits=digits.slice(1);
 return /^[1-9][1-9]\d{8,9}$/.test(digits)?digits:null;
}
// Troca os contatos do destinatário pelos informados para esta emissão.
export function withCustomerContacts(customer,contacts,model){
 const {email:previousEmail,phone:previousPhone,...rest}=customer;
 if(model!=="NFSE")return rest;
 const email=normalizeContactEmail(contacts?.email),phone=normalizeContactPhone(contacts?.phone);
 if(email===null)throw Error("INVALID_CUSTOMER_EMAIL");
 if(phone===null)throw Error("INVALID_CUSTOMER_PHONE");
 return {...rest,...(email?{email}:{}),...(phone?{phone}:{})};
}
// Sugestão a partir do cadastro: dado ruim no cadastro fica de fora, sem
// impedir a emissão.
export function registryContacts(record){
 const email=normalizeContactEmail(record?.email);
 const phone=[record?.phone,record?.whatsapp].map(normalizeContactPhone).find(Boolean);
 return {...(email?{email}:{}),...(phone?{phone}:{})};
}
// Prepara o par salvo/devolvido para as comparações estritas. O provedor pode
// devolver o contato com máscara, em branco, ou nem devolver: isso não pode
// travar o rascunho. Um valor diferente continua divergindo.
export function alignContacts(expected,actual){
 const sent=expected?.customer,received=actual?.customer;
 if(!sent||!received)return [expected,actual];
 const left={...sent},right={...received};
 for(const [key,normalize] of [["email",normalizeContactEmail],["phone",normalizeContactPhone]]){
  const remote=received[key];
  if(remote===undefined||remote===null||typeof remote==="string"&&!remote.trim()){delete left[key];delete right[key];}
  else if(sent[key]!==undefined&&normalize(remote)===sent[key])right[key]=sent[key];
 }
 return [{...expected,customer:left},{...actual,customer:right}];
}
// Número colado com o código do país perde o 55. Digitar um algarismo a mais
// num número do DDD 55 não pode mudar os demais.
export function contactPhoneDigits(raw,previous){
 const digits=raw.replace(/\D/g,""),before=String(previous??"").replace(/\D/g,"");
 const pasted=raw.trim().startsWith("+")||digits.length===13||digits.length-before.length>1;
 return pasted&&digits.length>11&&digits.startsWith("55")?digits.slice(2):digits;
}
// Somente os contatos já gravados num destinatário.
export const pickContacts=({email,phone}={})=>({...(email?{email}:{}),...(phone?{phone}:{})});
