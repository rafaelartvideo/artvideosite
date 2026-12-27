import type { UniversalDocument, UniversalEntity } from '../application/universal-telephony';

export const MAX_CAPACITY=10000;
export function outboundAccounts(document:UniversalDocument){
 return document.connections.filter(row=>row.enabled===true&&row.outbound_enabled===true);
}
export function currentOutboundLimit(document:UniversalDocument,id:string):number|null{
 const pool=document.capacity_pools.find(p=>p.scope==='connection'&&p.scope_id===id);
 const value=pool?.mode==='shared'?pool.shared_limit:pool?.outbound_limit;
 return Number.isInteger(value)&&value>=1&&value<=MAX_CAPACITY?value:null;
}
/** No new pools or native connections. Retain the existing numeric inbound ceiling.
 * A shared pool becomes independent because this editor manages outbound separately.
 * Saving replaces collective outbound ceilings with the sum of their member accounts.
 */
export function deriveOutboundCapacity(document:UniversalDocument,limits:Record<string,string>,optionalInbound=false):UniversalEntity[]{
 const accounts=outboundAccounts(document);
 if(!accounts.length)throw new Error('Nenhuma conta habilitada para realizar chamadas.');
 const values=new Map<string,number>();
 for(const row of accounts){
  const raw=limits[row.id]??'';
  const value=Number(raw);
  if(!/^\d+$/.test(raw)||!Number.isSafeInteger(value)||value<1||value>MAX_CAPACITY)throw new Error('Informe um número válido de saídas para cada conta.');
  values.set(row.id,value);
 }
 const targets=new Map<string,string[]>();
 const add=(scope:string,id:string,ids:string[])=>{
  const enabled=[...new Set(ids)].filter(cid=>values.has(cid));
  if(enabled.length)targets.set(scope+':'+id,enabled);
 };
 const company=document.capacity_pools.filter(p=>p.scope==='organization');
 if(company.length!==1)throw new Error('Revise o limite da empresa na configuração avançada.');
 add('organization',company[0].scope_id,accounts.map(a=>a.id));
 for(const row of accounts){
  add('connection',row.id,[row.id]);
  add('provider',row.provider_id,accounts.filter(a=>a.provider_id===row.provider_id).map(a=>a.id));
  add('contract',row.contract_id,accounts.filter(a=>a.contract_id===row.contract_id).map(a=>a.id));
 }
 for(const row of document.trunks.filter(r=>r.enabled===true))add('trunk',row.id,row.connection_ids);
 for(const row of document.groups.filter(r=>r.enabled===true))add('group',row.id,row.members.map((m:{connection_id:string})=>m.connection_id));
 for(const key of targets.keys()){
  const matches=document.capacity_pools.filter(p=>p.scope+':'+p.scope_id===key);
  if(matches.length!==1||matches[0].confidence==='unknown')throw new Error('Há limites não confirmados ou ausentes. Revise-os na configuração avançada.');
 }
 return document.capacity_pools.map(pool=>{
  const ids=targets.get(pool.scope+':'+pool.scope_id);
  if(!ids)return pool;
  const outbound_limit=ids.reduce((total,id)=>total+values.get(id)!,0);
  if(outbound_limit>MAX_CAPACITY)throw new Error('O limite agregado excede a capacidade máxima configurável.');
  const inbound_limit=pool.mode==='shared'?(optionalInbound||pool.scope==='group'?null:pool.shared_limit):pool.inbound_limit;
  return {...pool,mode:'independent',shared_limit:null,inbound_limit,outbound_limit};
 });
}
