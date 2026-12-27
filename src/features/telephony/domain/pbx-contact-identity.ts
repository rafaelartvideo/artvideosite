type Source="crm"|"pbx"|"whatsapp"|"ramal"|null;
type Candidate={name?:string|null;source?:Source}|null|undefined;
const ranks:Record<Exclude<Source,null>,number>={ramal:0,crm:1,pbx:2,whatsapp:3};

function phoneKey(value:string){
 let digits=value.replace(/[^0-9]/g,"");
 if(/^0(?:55[1-9][0-9]{9,10}|[1-9][0-9]{9,10})$/.test(digits))digits=digits.slice(1);
 if(/^[1-9][0-9]{9,10}$/.test(digits))digits="55"+digits;
 return digits;
}
/** Page data already contains the saved identity. A cached photo lookup can
 * supply a higher-priority identity or fill a placeholder, never mask a name. */
export function preferredPbxContactIdentity(phone:string,...candidates:Candidate[]){
 let best:{name:string;source:Source}|null=null,bestRank=Infinity;
 for(const candidate of candidates){
  const name=candidate?.name?.trim();
  if(!name||/^(contato whatsapp|número não identificado|numero nao identificado|desconhecido)$/i.test(name))continue;
  if(/^[+0-9 ().-]+$/.test(name)&&phoneKey(name)===phoneKey(phone))continue;
  const source=candidate?.source??null;
  const rank=source?ranks[source]:4;
  if(rank<bestRank){best={name,source};bestRank=rank;}
 }
 return best;
}
