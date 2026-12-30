import type { UniversalDocument, UniversalEnvelope } from '../application/universal-telephony';

export type SipTransport='udp'|'tcp'|'tls';
export type DidSource='request_uri'|'to_header'|'registered_account';
export type SipOperator={id:string;name:string;technical_profile?:string|null;host:string;port:number;transport:SipTransport;auth_mode:'registration'|'ip';realm:string;signaling_cidrs:string[];options:Record<string,any>;shared_signaling:boolean;status:'draft'|'homologated'|'disabled';revision:number};
export type ConnectionEvidence={connection_id:string;inbound_answered_at:string|null;outbound_answered_at:string|null};

export const MANUAL_OPERATOR='manual';
export type OperatorProfile={name:string;technicalProfile?:string|null;host:string;port:number;transport:SipTransport;authMode:'registration'|'ip';realm:string;networks:string[];options:Record<string,any>};
export type OperatorChoice={key:string;label:string;source:'catalog'|'company'|'manual';profile:OperatorProfile|null;referenceConnectionId?:string};

const normalized=(value:unknown)=>String(value??'').trim().toLowerCase();
const sameHost=(left:unknown,right:unknown)=>normalized(left)===normalized(right);
const carrierNames=(profile:OperatorProfile):string[]=>[
 profile.name,
 // Only this confirmed legacy catalog entry used the infrastructure/hostname as its name.
 ...(normalized(profile.name)==='linha virtual'&&normalized(profile.technicalProfile)==='fvx'&&normalized(profile.host)==='sip2.fvx.com.br'?['FVX','sip2.fvx.com.br']:[])
];
const matchesProfile=(profile:OperatorProfile,document:UniversalDocument,row:UniversalDocument['connections'][number])=>
 sameHost(row.host,profile.host)&&Number(row.port)===profile.port&&row.transport===profile.transport&&row.auth_mode===profile.authMode&&
 carrierNames(profile).some(name=>normalized(name)===normalized(document.providers.find(item=>item.id===row.provider_id)?.name));
export function operatorProviderNames(profile:OperatorProfile):string[]{return carrierNames(profile);}

/** Catalog names identify commercial providers, not servers shared by different carriers. */
export function operatorChoices(catalog:SipOperator[],document:UniversalDocument):OperatorChoice[]{
 const homologated=catalog.filter(operator=>operator.status==='homologated');
 const choices:OperatorChoice[]=homologated.map(operator=>{
  const profile:OperatorProfile={name:operator.name,technicalProfile:operator.technical_profile,host:operator.host,port:operator.port,transport:operator.transport,authMode:operator.auth_mode,realm:operator.realm,networks:operator.signaling_cidrs,options:operator.options};
  const existing=document.connections.find(row=>matchesProfile(profile,document,row));
  return {key:'catalog:'+operator.id,label:operator.name,source:'catalog',referenceConnectionId:existing?.id,profile:{...profile,networks:profile.networks.length?profile.networks:[...(existing?.inbound_cidrs??[])]}};
 });
 const seen=new Set<string>();
 for(const row of document.connections){
  const key=[row.provider_id,normalized(row.host),row.port,row.transport,row.auth_mode].join(':');
  if(seen.has(key)||row.auth_mode==='digest'||choices.some(choice=>choice.source==='catalog'&&matchesProfile(choice.profile!,document,row)))continue;
  seen.add(key);
  const provider=document.providers.find(item=>item.id===row.provider_id);
  const name=String(provider?.name||row.host);
  choices.push({key:'company:'+row.id,label:name+' · configuração da empresa',source:'company',referenceConnectionId:row.id,profile:{name,host:String(row.host),port:Number(row.port),transport:row.transport,authMode:row.auth_mode==='ip'?'ip':'registration',realm:String(row.realm||'*'),networks:[...(row.inbound_cidrs??[])],options:structuredClone(provider?.options??{})}});
 }
 choices.push({key:MANUAL_OPERATOR,label:'Configurar manualmente',source:'manual',profile:null});
 return choices;
}

/** Operator shown for an existing line. Never infer it from a shared hostname alone. */
export function choiceForLine(choices:OperatorChoice[],document:UniversalDocument,connectionId:string):string{
 const row=document.connections.find(item=>item.id===connectionId);
 if(!row)return MANUAL_OPERATOR;
 return choices.find(choice=>choice.profile&&matchesProfile(choice.profile,document,row))?.key??MANUAL_OPERATOR;
}

export type CheckStatus='ok'|'fail'|'waiting'|'off';
export type ConnectionCheck={key:'reachability'|'registration'|'sync'|'inbound'|'outbound';label:string;status:CheckStatus;detail:string};

const when=(value:string)=>new Date(value).toLocaleString('pt-BR');

/**
 * Only what the central or a real answered call proved. `since` is the moment the
 * test was requested: older observations are not presented as its result.
 */
export function connectionChecks({envelope,connectionId,evidence,since,now}:{envelope:UniversalEnvelope;connectionId:string;evidence:ConnectionEvidence[];since:number;now:number}):ConnectionCheck[]{
 const document=envelope.document,line=document.connections.find(row=>row.id===connectionId);
 const observation=(envelope.observed?.connections??[]).find((row:{connection_id:string})=>row.connection_id===connectionId) as {state?:string;checked_at?:string}|undefined;
 const stamp=Date.parse(observation?.checked_at??'');
 const fresh=Number.isFinite(stamp)&&stamp>=since-60000&&now-stamp<=120000;
 const calls=evidence.find(row=>row.connection_id===connectionId);
 const active=!!line&&document.routing_enabled&&line.enabled!==false;
 const state=fresh?observation?.state:undefined;
 const check=(key:ConnectionCheck['key'],label:string,status:CheckStatus,detail:string):ConnectionCheck=>({key,label,status,detail});

 let reachability=check('reachability','Alcance do servidor SIP','waiting','Aguardando a resposta da central.');
 let registration=check('registration','Registro e autenticação','waiting','Aguardando a resposta da central.');
 if(!active){
  reachability={...reachability,status:'off',detail:'Ative as linhas para testar a comunicação com a operadora.'};
  registration={...registration,status:'off',detail:'Ative as linhas para registrar a conta.'};
 }else if(line.auth_mode!=='registration'){
  reachability={...reachability,detail:'Na autenticação por IP o alcance só é confirmado por uma chamada real.'};
  registration={...registration,status:'off',detail:'Não se aplica à autenticação por IP.'};
 }else if(state==='registered'){
  reachability={...reachability,status:'ok',detail:'O servidor respondeu.'};
  registration={...registration,status:'ok',detail:'Conta registrada na operadora.'};
 }else if(state==='authentication_failed'){
  reachability={...reachability,status:'ok',detail:'O servidor respondeu.'};
  registration={...registration,status:'fail',detail:'A operadora recusou o registro. Confira usuário e senha; se estiverem corretos, confirme com a operadora se a conta está ativa.'};
 }else if(state==='network_failed'){
  reachability={...reachability,status:'fail',detail:'O servidor não respondeu. Confira endereço, porta e protocolo; se estiverem corretos, confira usuário e senha.'};
  registration={...registration,detail:'Não avaliado enquanto o servidor não responder.'};
 }else if(state==='unregistered'){
  registration={...registration,status:'fail',detail:'A conta não está registrada e a central não informou o motivo. Confira servidor, usuário e senha.'};
 }else if(state==='registering'){
  registration={...registration,detail:'Registro em andamento.'};
 }

 const sync=envelope.status==='failed'
  ?check('sync','Sincronização com o Asterisk','fail','A central não conseguiu aplicar a configuração. Confira os dados e salve novamente.')
  :envelope.status==='applied'&&fresh&&(!active||envelope.observed?.ready===true)
   ?check('sync','Sincronização com o Asterisk','ok','Configuração carregada pela central.')
   :check('sync','Sincronização com o Asterisk','waiting',envelope.status==='pending'?'A central ainda não aplicou a última alteração.':'Sem confirmação recente da central.');

 const call=(key:'inbound'|'outbound',label:string,enabled:boolean,answered:string|null|undefined,instruction:string)=>!enabled
  ?check(key,label,'off','Desativado nesta linha.')
  :answered&&Number.isFinite(Date.parse(answered))
   ?check(key,label,'ok','Última chamada atendida em '+when(answered)+'.')
   :check(key,label,'waiting',active?instruction:'Ative as linhas e faça uma chamada de teste.');

 return [reachability,registration,sync,
  call('inbound','Recebimento de chamadas',line?.inbound_enabled===true,calls?.inbound_answered_at,'Ainda sem chamada recebida e atendida. Ligue para o número, atenda e teste novamente.'),
  call('outbound','Realização de chamadas',line?.outbound_enabled===true,calls?.outbound_answered_at,'Ainda sem chamada realizada e atendida. Ligue por um ramal autorizado e teste novamente.')];
}

/** True once the central has answered about this line after the request. */
export function observedSince(envelope:UniversalEnvelope,connectionId:string,since:number):boolean{
 const row=(envelope.observed?.connections??[]).find((item:{connection_id:string})=>item.connection_id===connectionId) as {state?:string;checked_at?:string}|undefined;
 const stamp=Date.parse(row?.checked_at??'');
 return Number.isFinite(stamp)&&stamp>=since&&row?.state!=='registering'&&envelope.status!=='pending';
}
