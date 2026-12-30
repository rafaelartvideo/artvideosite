import type { UniversalDocument, UniversalEntity } from '../application/universal-telephony';

export class SimpleTrunkSetupError extends Error {}
export type SimpleTrunkInput={name?:string;host:string;username:string;extensionIds:string[];contractLimit:number|null;port?:number;transport?:'udp'|'tcp'|'tls';referenceConnectionId?:string;optionalInbound?:boolean;outbound?:boolean;authMode?:'registration'|'ip';realm?:string;providerName?:string;providerNameAliases?:string[];providerOptions?:Record<string,unknown>};
const HOST=/^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/,USERNAME=/^[A-Za-z0-9_.+-]{1,128}$/,REALM=/^(?:\*|[A-Za-z0-9.-]{1,253})$/;
const INVALID_ACCESS='Confira o nome, o servidor e o usuário SIP. Informe somente o endereço do servidor, sem prefixos ou parâmetros.';
function newIds(document:UniversalDocument,makeId:()=>string){
 const ids=new Set(Object.values(document).flatMap(value=>Array.isArray(value)?value.map(row=>row.id):[]));
 return ()=>{for(let i=0;i<100;i++){const value=makeId();if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value))break;if(!ids.has(value)){ids.add(value);return value;}}throw new SimpleTrunkSetupError('Não foi possível preparar o cadastro.');};
}
export function prepareSimpleTrunk(current:UniversalDocument,organizationId:string,input:SimpleTrunkInput,eligibleExtensionIds:string[],makeId=()=>crypto.randomUUID()):{document:UniversalDocument;connectionId:string}{
 if(current.routing_enabled)throw new SimpleTrunkSetupError('Desative as rotas e aguarde a confirmação da central antes de adicionar uma linha.');
 const authMode=input.authMode??'registration',outbound=input.outbound??true,realm=input.realm?.trim()||'*';
 const host=input.host.trim().toLowerCase(),username=authMode==='ip'?'':input.username.trim();const name=(input.name?.trim()||input.providerName?.trim()||host);
 if(!HOST.test(host)||host.includes('..')||!name||name.length>60||/[\x00-\x1f\x7f]/.test(name)||authMode!=='ip'&&!USERNAME.test(username)||!REALM.test(realm))throw new SimpleTrunkSetupError(INVALID_ACCESS);
 const extensions=outbound?[...new Set(input.extensionIds)]:[];
 if(outbound&&(!extensions.length||extensions.some(id=>!eligibleExtensionIds.includes(id))))throw new SimpleTrunkSetupError('Selecione pelo menos um ramal disponível desta empresa.');
 const limit=input.contractLimit;if(limit!==null&&(!Number.isInteger(limit)||limit<1||limit>10000))throw new SimpleTrunkSetupError('Informe um limite contratado inteiro entre 1 e 10000, ou deixe em branco.');
 const port=input.port??5060,transport=input.transport??'udp';if(!Number.isInteger(port)||port<1||port>65535||!['udp','tcp','tls'].includes(transport))throw new SimpleTrunkSetupError('Confira a porta e o transporte SIP.');
 if(current.connections.some(row=>String(row.host).toLowerCase()===host&&String(row.username||'').toLowerCase()===username.toLowerCase()))throw new SimpleTrunkSetupError('Este acesso SIP já está cadastrado. Use Editar na linha existente.');
 const providerNames=new Set([input.providerName,...(input.providerNameAliases??[])].filter(Boolean).map(value=>value!.trim().toLowerCase()));
 const matching=current.connections.filter(row=>String(row.host).toLowerCase()===host&&
  (!providerNames.size||providerNames.has(String(current.providers.find(provider=>provider.id===row.provider_id)?.name||'').trim().toLowerCase())));
 let reference=input.referenceConnectionId?current.connections.find(row=>row.id===input.referenceConnectionId):undefined;
 if(reference&&providerNames.size&&!providerNames.has(String(current.providers.find(provider=>provider.id===reference?.provider_id)?.name||'').trim().toLowerCase()))throw new SimpleTrunkSetupError('Selecione um contrato da mesma operadora.');
 if(input.referenceConnectionId&&!reference)throw new SimpleTrunkSetupError('Contrato de referência indisponível. Atualize o cadastro.');
 if(!reference&&matching.length){if(new Set(matching.map(row=>row.contract_id)).size!==1)throw new SimpleTrunkSetupError('Há mais de um contrato nesse servidor. Escolha a linha de referência em Configurações avançadas.');reference=matching[0];}
 const document=structuredClone(current),id=newIds(current,makeId);
 let providerId=reference?.provider_id,contractId=reference?.contract_id;
 if(reference&&(!document.providers.some(row=>row.id===providerId)||!document.contracts.some(row=>row.id===contractId&&row.provider_id===providerId)))throw new SimpleTrunkSetupError('Referência de contrato inválida. Revise em Avançado.');
 const providerName=input.providerName?.trim().slice(0,60)||name;
 // O catálogo é copiado para a empresa: alterá-lo depois não muda linhas existentes.
 if(!providerId){providerId=id();document.providers.push({id:providerId,name:providerName,enabled:true,options:structuredClone(input.providerOptions??{})});}
 if(!contractId){contractId=id();document.contracts.push({id:contractId,provider_id:providerId,name:'Contrato · '+providerName,enabled:true});}
 const connectionId=id(),trunkId=id();document.connections.push({id:connectionId,provider_id:providerId,contract_id:contractId,name,auth_mode:authMode,host,port,transport,username,realm,inbound_cidrs:[],enabled:true,inbound_enabled:false,outbound_enabled:outbound});
 document.trunks.push({id:trunkId,name:'Linha · '+name,connection_ids:[connectionId],enabled:true});
 const groupId=outbound?joinOutbound(current,document,{connectionId,trunkId,name,extensions},id):undefined;
 // Só recebimento não precisa de teto no PABX quando a central aceita entrada sem limite.
 function pool(scope:string,scope_id:string,provided:number|null){
  const existing=document.capacity_pools.find(row=>row.scope===scope&&row.scope_id===scope_id);
  if(!existing){const unlimitedInbound=input.optionalInbound&&!outbound;document.capacity_pools.push({id:id(),scope,scope_id,mode:input.optionalInbound?'independent':'shared',shared_limit:input.optionalInbound?null:provided,inbound_limit:null,outbound_limit:input.optionalInbound&&outbound?provided:null,confidence:unlimitedInbound?'provider':provided===null?'unknown':'contract'});return;}
  // Limites informados são imutáveis; só se preenche a saída de um nível que ainda não tinha nenhuma linha de saída.
  const inScope=(row:UniversalEntity)=>scope==='organization'||scope==='provider'&&row.provider_id===scope_id||scope==='contract'&&row.contract_id===scope_id;
  if(outbound&&provided!==null&&existing.mode==='independent'&&existing.outbound_limit===null&&!current.connections.some(row=>inScope(row)&&row.outbound_enabled))Object.assign(existing,{outbound_limit:provided,confidence:'contract'});
 }
 // Existing upper limits are immutable here. A new credential never expands them.
 pool('organization',organizationId,current.connections.length&&current.connections.some(row=>row.outbound_enabled)?null:limit);pool('provider',providerId,limit);pool('contract',contractId,limit);pool('connection',connectionId,limit);pool('trunk',trunkId,limit);if(groupId)pool('group',groupId,limit);
 return {document,connectionId};
}

/** Batch registration is prepared entirely in memory; persist once with all secrets. */
export function prepareSimpleTrunkAccount(current:UniversalDocument,organizationId:string,input:SimpleTrunkInput,accountLimit:number|null,eligible:string[]){
 if(accountLimit!==null&&(!Number.isInteger(accountLimit)||accountLimit<1||accountLimit>10000))throw new SimpleTrunkSetupError('Informe um limite válido para cada conta SIP.');
 const prepared=prepareSimpleTrunk(current,organizationId,input,eligible);
 const trunk=prepared.document.trunks.find(row=>row.connection_ids.includes(prepared.connectionId));
 for(const pool of prepared.document.capacity_pools){
  if((pool.scope==='connection'&&pool.scope_id===prepared.connectionId)||(pool.scope==='trunk'&&pool.scope_id===trunk?.id)){
   if(pool.mode==='independent'){if(input.outbound!==false)pool.outbound_limit=accountLimit;}
   else pool.shared_limit=accountLimit;
   pool.confidence=input.optionalInbound&&input.outbound===false?'provider':accountLimit===null?'unknown':'contract';
  }
 }
 return prepared;
}

/** Adds the line to the outbound rule of exactly these extensions, or creates one. */
function joinOutbound(current:UniversalDocument,document:UniversalDocument,line:{connectionId:string;trunkId:string;name:string;extensions:string[]},id:()=>string):string{
 const {connectionId,trunkId,name,extensions}=line;
 const sameExtensions=(group:UniversalEntity)=>group.extension_ids.length===extensions.length&&extensions.every(value=>group.extension_ids.includes(value));
 const overlapping=current.outbound_routes.filter(route=>route.enabled).slice().sort((a,b)=>a.priority-b.priority||a.id.localeCompare(b.id)).map(route=>({route,group:current.groups.find(row=>row.id===route.group_id)})).filter(value=>value.group?.enabled&&value.group.extension_ids.some((value:string)=>extensions.includes(value)));
 const first=overlapping[0];const compatible=first&&first.route.destination_pattern==='br_national'&&sameExtensions(first.group!)&&first.route.caller_id===null&&first.route.max_cost===null?first:undefined;
 if(overlapping.length&&!compatible)throw new SimpleTrunkSetupError('Esses ramais já utilizam uma regra de saída diferente. Ajuste as preferências em Avançado.');
 if(compatible){const group=document.groups.find(row=>row.id===compatible.group!.id)!;const priority=Math.max(0,...group.members.map((row:UniversalEntity)=>row.priority))+1;if(priority>9999)throw new SimpleTrunkSetupError('Revise a prioridade das linhas em Avançado.');group.members.push({connection_id:connectionId,trunk_id:trunkId,priority});return group.id;}
 const groupId=id();document.groups.push({id:groupId,name:'Saída · '+name,strategy:'priority',members:[{connection_id:connectionId,trunk_id:trunkId,priority:1}],extension_ids:extensions,enabled:true});
 const priority=Math.max(0,...current.outbound_routes.map(row=>row.priority))+1;if(priority>9999)throw new SimpleTrunkSetupError('Revise as regras de saída em Avançado.');
 document.outbound_routes.push({id:id(),name:'Nacionais · '+name,group_id:groupId,priority,destination_pattern:'br_national',prefix:null,caller_id:null,max_cost:null,options:{},enabled:true});
 return groupId;
}

/** Extensions currently allowed to dial through this line. */
export function lineExtensions(document:UniversalDocument,connectionId:string):string[]{
 return [...new Set(document.groups.filter(group=>group.enabled&&group.members.some((member:UniversalEntity)=>member.connection_id===connectionId)).flatMap(group=>group.extension_ids as string[]))];
}

/** Outbound permission of an existing line. A group shared by lines changes for all of them. */
export function applyOutboundAccess(current:UniversalDocument,connectionId:string,selected:string[],eligibleExtensionIds:string[],makeId=()=>crypto.randomUUID()):UniversalDocument{
 const extensions=[...new Set(selected)];
 if(!extensions.length)throw new SimpleTrunkSetupError('Selecione pelo menos um ramal autorizado a realizar chamadas.');
 const line=current.connections.find(row=>row.id===connectionId);
 if(!line)throw new SimpleTrunkSetupError('Acesso indisponível neste cadastro. Confira a configuração avançada.');
 const groups=current.groups.filter(group=>group.enabled&&group.members.some((member:UniversalEntity)=>member.connection_id===connectionId));
 const before=lineExtensions(current,connectionId);
 if(groups.length&&before.length===extensions.length&&extensions.every(value=>before.includes(value)))return current;
 if(extensions.some(id=>!before.includes(id)&&!eligibleExtensionIds.includes(id)))throw new SimpleTrunkSetupError('Selecione pelo menos um ramal disponível desta empresa.');
 if(groups.length>1)throw new SimpleTrunkSetupError('Esta linha participa de mais de um grupo de saída. Ajuste os ramais em Avançado.');
 const document=structuredClone(current),id=newIds(current,makeId);
 if(groups.length){
  const elsewhere=current.groups.filter(group=>group.id!==groups[0].id&&group.enabled&&current.outbound_routes.some(route=>route.enabled&&route.group_id===group.id)).flatMap(group=>group.extension_ids as string[]);
  if(extensions.some(value=>!before.includes(value)&&elsewhere.includes(value)))throw new SimpleTrunkSetupError('Esses ramais já utilizam uma regra de saída diferente. Ajuste as preferências em Avançado.');
  document.groups.find(row=>row.id===groups[0].id)!.extension_ids=extensions;
  return document;
 }
 const trunk=current.trunks.find(row=>row.enabled&&row.connection_ids.includes(connectionId));
 if(!trunk)throw new SimpleTrunkSetupError('Configure os ramais e a regra de saída em Avançado.');
 const groupId=joinOutbound(current,document,{connectionId,trunkId:trunk.id,name:String(line.name),extensions},id);
 const source=current.capacity_pools.find(row=>row.scope==='connection'&&row.scope_id===connectionId);
 if(source&&!document.capacity_pools.some(row=>row.scope==='group'&&row.scope_id===groupId))document.capacity_pools.push({...source,id:id(),scope:'group',scope_id:groupId});
 return document;
}

export type SimpleTrunkEditInput=Pick<SimpleTrunkInput,'name'|'host'|'username'|'port'|'transport'|'realm'>;
/** Edit the existing credential in place; never recreate the linked routing graph. */
export function prepareSimpleTrunkEdit(current:UniversalDocument,connectionId:string,input:SimpleTrunkEditInput):{document:UniversalDocument;connectionId:string;identityChanged:boolean}{
 if(current.routing_enabled)throw new SimpleTrunkSetupError('Desative as rotas e aguarde a confirmação da central antes de editar a linha.');
 const previous=current.connections.find(row=>row.id===connectionId);
 if(!previous)throw new SimpleTrunkSetupError('Acesso indisponível neste cadastro. Confira a configuração avançada.');
 const ip=previous.auth_mode==='ip',realm=input.realm?.trim()||String(previous.realm||'*');
 const host=input.host.trim().toLowerCase(),username=ip?'':input.username.trim();const name=(input.name?.trim()||host);
 if(!HOST.test(host)||host.includes('..')||!name||name.length>60||/[\x00-\x1f\x7f]/.test(name)||!ip&&!USERNAME.test(username)||!REALM.test(realm))throw new SimpleTrunkSetupError(INVALID_ACCESS);
 const port=input.port??5060,transport=input.transport??'udp';if(!Number.isInteger(port)||port<1||port>65535||!['udp','tcp','tls'].includes(transport))throw new SimpleTrunkSetupError('Confira a porta e o transporte SIP.');
 if(current.connections.some(row=>row.id!==connectionId&&String(row.host).toLowerCase()===host&&String(row.username||'').toLowerCase()===username.toLowerCase()))throw new SimpleTrunkSetupError('Este acesso SIP já está cadastrado em outra linha.');
 const document=structuredClone(current);
 const connection=document.connections.find(row=>row.id===connectionId)!;
 Object.assign(connection,{name,host,username,port,transport},input.realm===undefined?{}:{realm});
 return {document,connectionId,identityChanged:previous.host!==host||String(previous.username||'')!==username};
}

export type SimpleDestination={id:string;kind:string;label:string};
export type SimpleInboundInput={enabled:boolean;numbers:string;networks:string;destinationId:string;destinationKind:string;source:'request_uri'|'to_header'|'registered_account';applyToContract?:boolean};
/** Only exact numbers and explicit trusted provider networks. Never guess public IPs from DNS. */
export function simpleInboundTemplate(document:UniversalDocument,host:string,referenceId?:string){
 const matching=document.connections.filter(row=>row.host.toLowerCase()===host.trim().toLowerCase()&&row.auth_mode==='registration'&&row.inbound_enabled);
 const reference=referenceId?matching.find(row=>row.id===referenceId):matching.length&&new Set(matching.map(row=>row.contract_id)).size===1?matching[0]:undefined;
 if(!reference)return null;
 const dids=document.dids.filter(row=>row.connection_id===reference.id&&row.enabled);
 if(!dids.length||new Set(dids.map(row=>row.destination_kind+':'+row.destination_id)).size!==1)return null;
 return {numbers:dids.map(row=>row.number).join(', '),networks:reference.inbound_cidrs.join(', '),destinationKind:dids[0].destination_kind as string,destinationId:dids[0].destination_id as string,source:(document.providers.find(row=>row.id===reference.provider_id)?.options?.did_source||'request_uri') as 'to_header'|'request_uri'};
}
export function configureSimpleInbound(current:UniversalDocument,connectionId:string,input:SimpleInboundInput,destinations:SimpleDestination[],makeId=()=>crypto.randomUUID()):UniversalDocument{
 if(current.routing_enabled)throw new SimpleTrunkSetupError('Desative as rotas e aguarde a confirmação da central.');
 const document=structuredClone(current),connection=document.connections.find(row=>row.id===connectionId);
 if(!connection||!['registration','ip'].includes(connection.auth_mode))throw new SimpleTrunkSetupError('Configure a entrada deste acesso em Avançado.');
 if(!input.enabled){connection.inbound_enabled=false;return document;}
 const provider=document.providers.find(row=>row.id===connection.provider_id);
 if(!provider)throw new SimpleTrunkSetupError('Operadora indisponível.');
 if(!['request_uri','to_header','registered_account'].includes(input.source))throw new SimpleTrunkSetupError('Selecione o formato de identificação enviado pela operadora.');
 const numbers=[...new Set(input.numbers.split(/[,;\n]+/).map(value=>value.trim().replace(/[() .-]/g,'')).filter(Boolean))];
 if(!numbers.length||numbers.length>20||numbers.some(value=>!/^\+?[0-9]{3,15}$/.test(value)))throw new SimpleTrunkSetupError('Informe os números exatos enviados pela operadora, separados por vírgulas.');
 if(input.source==='registered_account'&&connection.auth_mode!=='registration')throw new SimpleTrunkSetupError('A identificação pela conta SIP exige autenticação por registro.');
 if(input.source==='registered_account'&&numbers.length!==1)throw new SimpleTrunkSetupError('Para recebimento pela conta SIP, vincule um único número público por conta.');
 const networks=[...new Set(input.networks.split(/[,;\s]+/).filter(Boolean).map(value=>value.includes('/')?value:value.includes(':')?value+'/128':value+'/32'))];
 if(!networks.length||networks.length>32||networks.some(value=>! /^(?:[0-9.]+|[0-9a-fA-F:]+)\/[0-9]{1,3}$/.test(value)||Number(value.split('/')[1])<(value.includes(':')?48:22)||Number(value.split('/')[1])>(value.includes(':')?128:32)))throw new SimpleTrunkSetupError('Informe os IPs ou redes CIDR de sinalização de entrada confirmados pela operadora. Não use redes abertas.');
 if(!['extension','queue','flow'].includes(input.destinationKind)||!destinations.some(row=>row.id===input.destinationId&&row.kind===input.destinationKind))throw new SimpleTrunkSetupError('Selecione um destino disponível desta empresa.');
 const targets=input.applyToContract&&connection.auth_mode==='registration'?document.connections.filter(row=>row.provider_id===connection.provider_id&&row.contract_id===connection.contract_id&&row.host.toLowerCase()===connection.host.toLowerCase()&&row.auth_mode==='registration'&&row.enabled):[connection];
 if(!targets.some(row=>row.id===connectionId))throw new SimpleTrunkSetupError('A linha precisa estar habilitada.');
 const ids=new Set(targets.map(row=>row.id));
 const existingSource=provider.options?.did_source||'request_uri';
 if(existingSource!==input.source&&document.connections.some(row=>row.provider_id===provider.id&&row.inbound_enabled&&!ids.has(row.id)))throw new SimpleTrunkSetupError('O formato do DID é compartilhado pela operadora. Ajuste as demais linhas na configuração avançada.');
 for(const row of targets){
  const existing=document.dids.filter(did=>did.connection_id===row.id&&did.enabled);
  if(new Set(existing.map(did=>did.destination_kind+':'+did.destination_id)).size>1)throw new SimpleTrunkSetupError('Esta linha possui destinos distintos. Edite as regras em Avançado.');
  if(existing.some(did=>!numbers.includes(did.number)))throw new SimpleTrunkSetupError('Inclua os números já ativos para preservá-los ou remova-os em Avançado.');
 }
 provider.options={...provider.options,did_source:input.source};
 const used=new Set(Object.values(document).flatMap(value=>Array.isArray(value)?value.map(row=>row.id):[]));
 for(const row of targets){
  row.inbound_enabled=true;row.inbound_cidrs=[...networks];
  for(const number of numbers){
   const previous=document.dids.find(did=>did.connection_id===row.id&&did.number===number);
   if(previous){Object.assign(previous,{destination_kind:input.destinationKind,destination_id:input.destinationId,enabled:true});continue;}
   let id='';for(let i=0;i<100;i++){const candidate=makeId();if(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(candidate)&&!used.has(candidate)){id=candidate;break;}}
   if(!id)throw new SimpleTrunkSetupError('Não foi possível preparar o cadastro de entrada.');
   used.add(id);document.dids.push({id,connection_id:row.id,number,destination_kind:input.destinationKind,destination_id:input.destinationId,enabled:true});
  }
 }
 return document;
}
