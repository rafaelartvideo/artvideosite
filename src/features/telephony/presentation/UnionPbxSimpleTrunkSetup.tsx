import { PbxSettingsFooter, usePbxWizardNavigationLock } from './PbxSettingsPreparation';
import { Eye, EyeOff, Plus, Pencil, ArrowLeft, Check, Trash2, SlidersHorizontal, PhoneIncoming, PhoneOutgoing, Server } from 'lucide-react';
import { PbxTrunkStatus, ChannelUsage, freshObservation, type TrunkObservation } from './PbxTrunkStatus';
import { useEffect, useId, useState, useRef, type ReactNode } from 'react';
import { PbxSection } from './PbxSettingsUi';
import { AdminButton } from '@/shared/ui/admin/AdminLayout';
import { AdminSelect, FInput, FToggle } from '@/shared/ui/admin/AdminFormControls';
import { CrmFieldHeading } from '@/features/customers/presentation/CrmUi';
import type { UniversalDocument } from '../application/universal-telephony';
import { prepareSimpleTrunkAccount, prepareSimpleTrunkEdit, applyOutboundAccess, lineExtensions, SimpleTrunkSetupError, configureSimpleInbound, simpleInboundTemplate } from '../domain/simple-trunk-setup';
import { MANUAL_OPERATOR, operatorChoices, choiceForLine, operatorProviderNames, type SipOperator, type SipTransport, type DidSource, type OperatorChoice } from '../domain/operator-setup';

type Props={organizationId:string;document:UniversalDocument;extensions:{id:string;label:string}[];destinations?:{id:string;kind:string;label:string}[];observations?:TrunkObservation[];operators?:SipOperator[];disabled:boolean;operationalLocked?:boolean;onCapacity?:()=>void;configurationStatus?:string;optionalInbound?:boolean;renderConnectionTest?:(connectionId:string)=>ReactNode;onSave:(document:UniversalDocument,secrets:Record<string,string>)=>Promise<boolean>;onAdvanced:()=>void};

type Technical={host:string;port:string;transport:SipTransport;authMode:'registration'|'ip';realm:string;networks:string;didSource:DidSource};
type Account={id:string;number:string;username:string;password:string;name:string;limit:string;destination:string};
const blankAccount=():Account=>({id:crypto.randomUUID(),number:'',username:'',password:'',name:'',limit:'',destination:''});
const BLANK:Technical={host:'',port:'5060',transport:'udp',authMode:'registration',realm:'*',networks:'',didSource:'request_uri'};
const technicalFrom=(choice?:OperatorChoice):Technical=>choice?.profile?{host:choice.profile.host,port:String(choice.profile.port),transport:choice.profile.transport,authMode:choice.profile.authMode,realm:choice.profile.realm,networks:choice.profile.networks.join(', '),didSource:choice.profile.options?.did_source||'request_uri'}:BLANK;
/** Preselects only when there is no real choice to make. */
function initialOperator(choices:OperatorChoice[]):string{
 const known=choices.filter(choice=>choice.source!=='manual');
 return known.length===1?known[0].key:known.length?'':MANUAL_OPERATOR;
}
const reveal='animate-[uw-fade-in_var(--motion-duration-state)_var(--motion-ease-out)]';
const value=(event:React.ChangeEvent<HTMLInputElement>)=>event.target.value;

function Field({label,help,htmlFor,required,wide,children}:{label:string;help?:ReactNode;htmlFor?:string;required?:boolean;wide?:boolean;children:ReactNode}){
 return <div className={`min-w-0 space-y-1.5 ${wide?'sm:col-span-2':''}`}><CrmFieldHeading label={label} htmlFor={htmlFor} required={required} help={help}/>{children}</div>;
}

export function UnionPbxSimpleTrunkSetup({organizationId,document,extensions,destinations=[],observations=[],operators=[],disabled,operationalLocked=false,onCapacity,configurationStatus,optionalInbound=false,renderConnectionTest,onSave,onAdvanced}:Props){
 const formId=useId();
 const choices=operatorChoices(operators,document);
 const [editingId,setEditingId]=useState<string|null>(null);
 const [showForm,setShowForm]=useState(document.connections.length===0);
 // Null follows the default until the user chooses, so a catalog that arrives later still applies.
 const [picked,setPicked]=useState<string|null>(null);
 const [edited,setEdited]=useState<Partial<Technical>>({});
 const [name,setName]=useState('');
 const [operatorName,setOperatorName]=useState('');
 const [number,setNumber]=useState('');
 const [username,setUsername]=useState('');
 const [password,setPassword]=useState('');
 const [showPassword,setShowPassword]=useState(false);
 const [receive,setReceive]=useState<boolean|null>(null);
 const [outbound,setOutbound]=useState(true);
 const [destination,setDestination]=useState('');
 const [selected,setSelected]=useState<string[]>([]);
 const [limit,setLimit]=useState('');
 const [accountLimit,setAccountLimit]=useState('');
 const [extraAccounts,setExtraAccounts]=useState<Account[]>([]);
 const [reference,setReference]=useState('');
 const [applyToContract,setApplyToContract]=useState(false);
 const [advancedOpen,setAdvancedOpen]=useState(false);
 const [error,setError]=useState('');
 const [pending,setPending]=useState(false);
 const saving=useRef(false);
 const accountsRef=useRef<HTMLElement>(null);
 useEffect(()=>{if(extraAccounts.length)accountsRef.current?.lastElementChild?.scrollIntoView?.({block:'nearest'});},[extraAccounts.length]);

 const operatorKey=picked??initialOperator(choices);
 const choice=choices.find(item=>item.key===operatorKey);
 const manual=choice?.source==='manual';
 const technical:Technical={...technicalFrom(choice),...edited};
 const change=(patch:Partial<Technical>)=>setEdited(current=>({...current,...patch}));
 const inbound=receive??Boolean(choice?.profile?.networks.length);
 const ip=technical.authMode==='ip';
 const showLimit=!editingId&&(!optionalInbound||outbound);
 const needsNetworks=inbound&&!manual&&!technical.networks.trim();
 usePbxWizardNavigationLock(pending||Boolean(showForm&&(editingId||name||username||password||number||selected.length||extraAccounts.length||Object.keys(edited).length)));
 const providerNames=choice?.profile?operatorProviderNames(choice.profile):[operatorName];
 const matchingReferences=document.connections.filter(row=>providerNames.some(name=>name.trim().toLowerCase()===String(document.providers.find(provider=>provider.id===row.provider_id)?.name||'').trim().toLowerCase()));
 const templateReference=reference||choice?.referenceConnectionId;
 const template=templateReference&&matchingReferences.some(row=>row.id===templateReference)?simpleInboundTemplate(document,technical.host,templateReference):null;
 const locked=disabled||pending;

 function resetForm(open=false){
  setEditingId(null);setShowForm(open);setPicked(null);setEdited({});setName('');setOperatorName('');setNumber('');setUsername('');setPassword('');setShowPassword(false);
  setReceive(null);setOutbound(true);setDestination('');setSelected([]);setLimit('');setAccountLimit('');setExtraAccounts([]);setReference('');setApplyToContract(false);setAdvancedOpen(false);setError('');
 }
 function selectOperator(key:string){setExtraAccounts([]);setPicked(key);setEdited({});setReference('');setApplyToContract(false);setError('');}
 function editLine(connectionId:string){
  if(locked||saving.current)return;
  const row=document.connections.find(item=>item.id===connectionId);
  if(!row)return;
  if(row.auth_mode==='digest'){setPassword('');setShowPassword(false);onAdvanced();return;}
  const dids=document.dids.filter(did=>did.connection_id===row.id&&did.enabled);
  resetForm(true);
  setEditingId(row.id);setPicked(choiceForLine(choices,document,row.id));setName(String(row.name||''));setUsername(String(row.username||''));
  setEdited({host:String(row.host||''),port:String(row.port??5060),transport:row.transport==='tcp'||row.transport==='tls'?row.transport:'udp',authMode:row.auth_mode==='ip'?'ip':'registration',realm:String(row.realm||'*'),
   networks:(row.inbound_cidrs||[]).join(', '),didSource:document.providers.find(provider=>provider.id===row.provider_id)?.options?.did_source||'request_uri'});
  setReceive(row.inbound_enabled===true);setOutbound(row.outbound_enabled===true);
  setNumber(dids.map(did=>did.number).join(', '));setDestination(dids[0]?dids[0].destination_kind+':'+dids[0].destination_id:'');
  setSelected(lineExtensions(document,row.id));
  setPassword('');setShowPassword(false);
 }
 async function submit(){
  if(saving.current||disabled)return;
  saving.current=true;setPending(true);setError('');
  try{
   if(!choice)throw new SimpleTrunkSetupError('Selecione a operadora.');
   if(!inbound&&!outbound)throw new SimpleTrunkSetupError('Habilite pelo menos uma direção de chamadas.');
   const eligible=extensions.map(row=>row.id);
   const accounts=[{number,username,password,name,limit:accountLimit,destination},...extraAccounts];
   const total=showLimit&&limit!==''?Number(limit):null;
   if(!editingId&&accounts.length>1&&showLimit&&total===null)throw new SimpleTrunkSetupError('Informe o limite total contratado.');
   if(!editingId&&showLimit&&accounts.length>1&&accounts.some(row=>!row.limit))throw new SimpleTrunkSetupError('Informe o limite simultâneo de cada conta.');
   let next=document;
   const secrets:Record<string,string>={};
   let referenceId=reference||undefined;
   for(const account of accounts){
    const credentials={name:account.name||account.number||account.username,host:technical.host,username:account.username,port:Number(technical.port),transport:technical.transport,realm:technical.realm};
    const perAccount=showLimit?(account.limit!==''?Number(account.limit):total):null;
    if(total!==null&&perAccount!==null&&perAccount>total)throw new SimpleTrunkSetupError('O limite da conta não pode superar o limite total contratado.');
    const prepared=editingId?prepareSimpleTrunkEdit(next,editingId,{...credentials,name}):prepareSimpleTrunkAccount(next,organizationId,{...credentials,authMode:technical.authMode,outbound,providerName:manual?operatorName:choice.profile!.name,providerNameAliases:choice.profile?operatorProviderNames(choice.profile):[],providerOptions:choice.profile?.options,extensionIds:selected,contractLimit:total,referenceConnectionId:referenceId,optionalInbound},perAccount,eligible);
    if(!ip&&!account.password&&(!editingId||('identityChanged' in prepared&&prepared.identityChanged)))throw new SimpleTrunkSetupError('Informe a senha SIP de cada conta.');
    prepared.document.connections.find(row=>row.id===prepared.connectionId)!.outbound_enabled=outbound;
    const allowed=editingId&&outbound?applyOutboundAccess(prepared.document,prepared.connectionId,selected,eligible):prepared.document;
    const [destinationKind='',destinationId='']=(account.destination||destination).split(':');
    next=configureSimpleInbound(allowed,prepared.connectionId,{enabled:inbound,numbers:account.number,networks:technical.networks,destinationId,destinationKind,source:technical.didSource,applyToContract:accounts.length===1&&applyToContract},destinations);
    if(account.password)secrets[prepared.connectionId]=account.password;
    referenceId=prepared.connectionId;
   }
   const confirmed=await onSave(next,secrets);
   if(confirmed)resetForm();
  }catch(error){setError(error instanceof SimpleTrunkSetupError?error.message:'Não foi possível preparar o cadastro. Atualize antes de repetir.');}
  finally{setPassword('');setExtraAccounts(rows=>rows.map(row=>({...row,password:''})));setShowPassword(false);setPending(false);saving.current=false;}
 }

 const text=(id:string,current:string,set:(next:string)=>void,extra:Record<string,unknown>={})=><FInput id={id} autoComplete="off" disabled={locked} value={current} onChange={(event:React.ChangeEvent<HTMLInputElement>)=>set(value(event))} {...extra}/>;
 const connectionFields=<>
  <Field label="Servidor SIP" htmlFor="simple-sip-host" required help="Somente o endereço informado pela operadora, sem “sip:” nem parâmetros.">{text('simple-sip-host',technical.host,host=>change({host}),{required:true})}</Field>
  <Field label="Autenticação" help="Registro: a central entra na operadora com usuário e senha. IP fixo: a operadora autoriza o IP da central, sem senha."><AdminSelect ariaLabel="Autenticação" disabled={locked||Boolean(editingId)} value={technical.authMode} onValueChange={next=>change({authMode:next as Technical['authMode']})} options={[{value:'registration',label:'Registro SIP (usuário e senha)'},{value:'ip',label:'IP fixo autorizado'}]}/></Field>
  <Field label="Porta SIP" htmlFor="simple-sip-port" required>{text('simple-sip-port',technical.port,port=>change({port}),{required:true,type:'number',min:1,max:65535})}</Field>
  <Field label="Protocolo"><AdminSelect ariaLabel="Protocolo" disabled={locked} value={technical.transport} onValueChange={next=>change({transport:next as SipTransport})} options={[{value:'udp',label:'UDP (padrão)'},{value:'tcp',label:'TCP'},{value:'tls',label:'TLS'}]}/></Field>
 </>;
 const inboundFields=inbound&&<>
  <Field label="IPs de sinalização da operadora" htmlFor="simple-inbound-networks" required wide help="Endereços de onde a operadora envia as chamadas, separados por vírgulas. Peça à operadora: o IP do nome do servidor nem sempre é o de origem. Faixas abertas são recusadas.">{text('simple-inbound-networks',technical.networks,networks=>change({networks}),{required:true})}</Field>
  <Field label="Identificação do número recebido" wide help="Como a central descobre qual número foi chamado. “Conta SIP registrada” vale para uma conta com um único número."><AdminSelect ariaLabel="Identificação do número recebido" disabled={locked} value={technical.didSource} onValueChange={next=>change({didSource:next as DidSource})} options={[{value:'request_uri',label:'Destino da chamada (Request-URI)'},{value:'to_header',label:'Cabeçalho To'},...(ip?[]:[{value:'registered_account',label:'Conta SIP registrada'}])]}/></Field>
 </>;

 const now=Date.now();
 const listing=!showForm&&document.connections.length>0;
 // "Adicionar conta SIP" fica no cabeçalho: abre o cadastro ou acrescenta outra conta a ele.
 const canAddAccount=!showForm||(!editingId&&!ip);
 const addAccount=()=>{if(!showForm){resetForm(true);return;}setExtraAccounts(rows=>[...rows,blankAccount()]);};
 return <PbxSection title="Linhas SIP" count={document.connections.length} flush={!showForm} actions={canAddAccount&&<AdminButton type="button" size="sm" disabled={locked||(showForm&&(!choice||extraAccounts.length>=19))} onClick={addAccount}><Plus size={16}/> Adicionar conta SIP</AdminButton>}><div className="space-y-5">
 {listing&&<div className="divide-y divide-border">{document.connections.map(row=>{
  const observation=freshObservation(observations.find(state=>state.connection_id===row.id),now);
  const state=!document.routing_enabled||!row.enabled?'disabled':configurationStatus==='pending'?'pending':configurationStatus==='failed'?'failed':observation?.state||'unknown';
  const pool=document.capacity_pools.find(item=>item.scope==='connection'&&item.scope_id===row.id);
  return <article key={row.id} className="min-w-0 space-y-3 p-4"><div className="grid min-w-0 gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)] md:items-start">
   <div className="min-w-0 space-y-2"><div className="flex flex-wrap items-center gap-2"><Server size={16} className="shrink-0 text-muted-foreground"/><h4 className="min-w-0 break-words text-sm font-semibold">{row.name}</h4><PbxTrunkStatus state={state}/></div><p className="break-all text-xs text-muted-foreground">{choices.find(item=>item.key===choiceForLine(choices,document,row.id))?.profile?.name||row.host} · {row.username||'Acesso por IP'}</p>
   <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"><span className="inline-flex items-center gap-1.5"><PhoneIncoming size={14} className={row.inbound_enabled?'text-emerald-600 dark:text-emerald-400':''}/>{row.inbound_enabled?'Recebe chamadas':'Entrada desabilitada'}</span><span className="inline-flex items-center gap-1.5"><PhoneOutgoing size={14} className={row.outbound_enabled?'text-emerald-600 dark:text-emerald-400':''}/>{row.outbound_enabled?'Realiza chamadas':'Saída desabilitada'}</span></div>
   {row.inbound_enabled&&document.dids.filter(did=>did.connection_id===row.id&&did.enabled).map(did=><p key={did.id} className="break-words text-xs"><span className="font-medium">{did.number}</span><span className="text-muted-foreground"> · {destinations.find(target=>target.id===did.destination_id&&target.kind===did.destination_kind)?.label||'Destino indisponível'}</span></p>)}</div>
   <div className="min-w-0 space-y-3 border-t border-border pt-3 md:border-l md:border-t-0 md:pl-4 md:pt-0"><ChannelUsage pool={pool} observation={observation} inbound={row.inbound_enabled} outbound={row.outbound_enabled}/><div className="flex flex-wrap items-center justify-end gap-2"><AdminButton type="button" variant="ghost" disabled={locked} onClick={()=>editLine(row.id)} aria-label={`Editar linha ${row.name} ${row.username||''}`}><Pencil size={14}/> Editar</AdminButton>{onCapacity&&<AdminButton type="button" variant="ghost" disabled={operationalLocked||pending} onClick={onCapacity}><SlidersHorizontal size={14}/> Limites</AdminButton>}</div></div>
  </div>{renderConnectionTest?.(row.id)}</article>})}</div>}
 {showForm&&<form id={formId} className="space-y-5" onSubmit={event=>{event.preventDefault();void submit();}}><div className="flex items-center gap-2">{document.connections.length>0&&<AdminButton variant="ghost" size="sm" type="button" onClick={()=>resetForm()} aria-label="Voltar às linhas"><ArrowLeft size={16}/></AdminButton>}<h3 className="text-base font-semibold">{editingId?"Editar linha SIP":"Nova linha SIP"}</h3>{editingId&&<PbxTrunkStatus state={configurationStatus==='pending'?'pending':configurationStatus==='failed'?'failed':document.routing_enabled?freshObservation(observations.find(row=>row.connection_id===editingId),now)?.state||'unknown':'disabled'}/>}</div>
 <fieldset disabled={locked} className="grid gap-4 sm:grid-cols-2">
  <Field label="Operadora" required wide><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{choices.map(item=><button key={item.key} type="button" disabled={locked||Boolean(editingId)} aria-pressed={operatorKey===item.key} onClick={()=>selectOperator(item.key)} className={`relative flex min-h-20 min-w-0 flex-col items-center justify-center gap-2 rounded-lg border p-3 text-sm font-medium transition-colors ${operatorKey===item.key?'border-primary bg-primary/10':'border-border hover:bg-muted/50'}`}>{item.profile?.name.toLowerCase()==='linha virtual'?<img src="data:image/webp;base64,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" alt="Linha Virtual" className="h-12 w-auto rounded object-contain"/>:<span className="text-center">{item.label}</span>}{operatorKey===item.key&&<Check size={16} className="absolute right-2 top-2 text-emerald-500"/>}</button>)}</div></Field>
 </fieldset>
 {choice&&<div key={operatorKey} className={`space-y-5 ${reveal}`}>
 {manual&&<fieldset disabled={locked} className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2"><legend className="mb-2 text-sm font-semibold">Dados da operadora</legend>
  {!editingId&&<Field label="Nome da operadora" htmlFor="simple-operator-name" required wide>{text('simple-operator-name',operatorName,setOperatorName,{required:true,maxLength:60})}</Field>}
  {connectionFields}{inboundFields}
 </fieldset>}
 <fieldset disabled={locked} className="grid gap-4 sm:grid-cols-2">
  {inbound&&<Field label="Número telefônico" htmlFor="simple-inbound-number" required help="Número público desta linha, no formato enviado pela operadora. Separe formatos adicionais por vírgulas.">{text('simple-inbound-number',number,setNumber,{required:true,inputMode:'tel'})}</Field>}
  {!ip&&<Field label="Usuário SIP" htmlFor="simple-sip-user" required help="Conta fornecida pela operadora. Pode ser diferente do número telefônico.">{text('simple-sip-user',username,setUsername,{required:true})}</Field>}
  {!ip&&<Field label={editingId?"Nova senha SIP":"Senha SIP"} htmlFor="simple-sip-password" required={!editingId}><FInput id="simple-sip-password" disabled={locked} required={!editingId} type={showPassword?"text":"password"} rightAction={<button type="button" disabled={locked} onClick={()=>setShowPassword(value=>!value)} aria-label={showPassword?"Ocultar senha":"Mostrar senha"} aria-pressed={showPassword} title={showPassword?"Ocultar senha":"Mostrar senha"} className="inline-flex h-8 w-9 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50">{showPassword?<EyeOff size={16} aria-hidden="true"/>:<Eye size={16} aria-hidden="true"/>}</button>} maxLength={256} autoComplete="new-password" value={password} onChange={(event:React.ChangeEvent<HTMLInputElement>)=>setPassword(event.target.value)} placeholder={editingId?"Manter senha atual":undefined}/></Field>}
  <Field label="Nome da linha (opcional)" htmlFor="simple-sip-name">{text('simple-sip-name',name,setName,{maxLength:60})}</Field>
  {showLimit&&!editingId&&<Field label="Limite desta conta" htmlFor="simple-account-limit">{text('simple-account-limit',accountLimit,setAccountLimit,{type:'number',min:1,max:10000,placeholder:'Mesmo limite total se conta única'})}</Field>}
 </fieldset>
 {!editingId&&!ip&&extraAccounts.length>0&&<section ref={accountsRef} className="space-y-3">{extraAccounts.map((account,index)=><div key={account.id} className="space-y-3 rounded-lg border border-border p-3"><div className="flex items-center justify-between"><h4 className="text-sm font-semibold">Conta SIP {index+2}</h4><AdminButton type="button" variant="ghost" size="sm" aria-label="Remover conta SIP" disabled={locked} onClick={()=>setExtraAccounts(rows=>rows.filter(row=>row.id!==account.id))}><Trash2 size={16}/></AdminButton></div><div className="grid gap-3 sm:grid-cols-2">{(inbound?['number','username','password','name','limit']:['username','password','name','limit']).filter(key=>key!=='limit'||showLimit).map(key=>{const field=key as 'number'|'username'|'password'|'name'|'limit';return <Field key={field} label={{number:'Número telefônico',username:'Usuário SIP',password:'Senha SIP',name:'Nome da linha (opcional)',limit:'Limite desta conta'}[field]} required={field==='username'||field==='password'||field==='number'}>{text(account.id+field,account[field],v=>setExtraAccounts(rows=>rows.map(row=>row.id===account.id?{...row,[field]:v}:row)),{type:field==='password'?'password':field==='limit'?'number':'text',autoComplete:field==='password'?'new-password':'off',required:field==='username'||field==='password'||field==='number',min:field==='limit'?1:undefined,max:field==='limit'?10000:undefined})}</Field>})}{inbound&&<Field label="Destino desta conta (opcional)"><AdminSelect ariaLabel="Destino desta conta" value={account.destination} onValueChange={v=>setExtraAccounts(rows=>rows.map(row=>row.id===account.id?{...row,destination:v}:row))} options={[{value:'',label:'Mesmo destino das demais contas'},...destinations.map(row=>({value:row.kind+':'+row.id,label:row.label}))]}/></Field>}</div></div>)}</section>}
 <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2"><fieldset disabled={locked} className="space-y-3"><legend className="mb-2 text-sm font-semibold">Chamadas permitidas</legend><div className="grid grid-cols-1 gap-2"><FToggle label="Receber chamadas" checked={inbound} disabled={locked} onChange={setReceive}/><FToggle label="Realizar chamadas" checked={outbound} disabled={locked} onChange={setOutbound}/></div></fieldset>
 {inbound&&<fieldset disabled={locked} className={`space-y-3 ${reveal}`}><legend className="mb-2 text-sm font-semibold">Destino das chamadas recebidas</legend>
  <AdminSelect ariaLabel="Destino das chamadas recebidas" required disabled={locked} value={destination} onValueChange={setDestination} options={[...(destination?[]:[{value:'',label:'Selecione fila, ramal ou fluxo'}]),...destinations.map(row=>({value:row.kind+':'+row.id,label:row.label}))]}/>
  {template&&<AdminButton type="button" variant="ghost" onClick={()=>{if(!number&&editingId)setNumber(template.numbers);if(choice.source!=='catalog')change({networks:template.networks,didSource:template.source});setDestination(template.destinationKind+':'+template.destinationId);}}>Usar configuração de entrada já cadastrada</AdminButton>}
 </fieldset>}</div>
 {outbound&&<fieldset disabled={locked} className={`space-y-2 border-t border-border pt-4 ${reveal}`}><legend className="mb-2 text-sm font-semibold">Ramais autorizados a realizar chamadas</legend>{extensions.length?<div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{extensions.map(row=><div key={row.id} className="rounded-md border border-border p-2"><FToggle key={row.id} label={row.label} disabled={locked} checked={selected.includes(row.id)} onChange={checked=>setSelected(current=>checked?[...current,row.id]:current.filter(id=>id!==row.id))}/></div>)}</div>:<p className="text-sm text-muted-foreground">Cadastre e habilite um ramal desta empresa antes de configurar a saída.</p>}{editingId&&<p className="text-xs text-muted-foreground">A autorização vale para todas as linhas do mesmo grupo de saída.</p>}</fieldset>}
 {showLimit&&<fieldset disabled={locked} className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2"><Field label={optionalInbound?"Total de saídas simultâneas do contrato":"Total de chamadas simultâneas do contrato"} htmlFor="simple-sip-limit" help="Quantas chamadas a operadora permite ao mesmo tempo. Sem essa informação as linhas não podem ser ativadas; dá para informar depois em Capacidade.">{text('simple-sip-limit',limit,setLimit,{type:'number',min:1,max:10000,step:1,placeholder:'Limite contratado na operadora'})}</Field></fieldset>}
 <details className="border-t border-border pt-4" open={advancedOpen||needsNetworks} onToggle={event=>setAdvancedOpen(event.currentTarget.open)}><summary className="cursor-pointer text-sm font-medium">Configurações avançadas</summary><fieldset disabled={locked} className="mt-3 grid gap-4 sm:grid-cols-2">
  {needsNetworks&&<p role="note" className="text-xs text-muted-foreground sm:col-span-2">Esta operadora ainda não tem IPs de sinalização cadastrados. Solicite a homologação à Union World ou use o cadastro manual.</p>}
  {choice.source==='company'&&<>{choice.profile?.technicalProfile&&<div className="sm:col-span-2 text-xs text-muted-foreground">Modelo técnico SIP: <span className="font-medium text-foreground">{choice.profile.technicalProfile}</span></div>}{connectionFields}{inboundFields}</>}
  {choice.source!=='catalog'&&<Field label="Realm" htmlFor="simple-sip-realm" help="Mantenha * a menos que a operadora exija um realm específico.">{text('simple-sip-realm',technical.realm,realm=>change({realm}))}</Field>}
  {!editingId&&document.connections.length>0&&<Field label="Contrato de referência" wide help="Contas do mesmo contrato dividem os limites. Adicionar uma conta nunca aumenta um limite existente."><AdminSelect ariaLabel="Contrato de referência" disabled={locked} value={reference} onValueChange={setReference} options={[{value:'',label:'Automático pelo servidor'},...matchingReferences.map(row=>({value:row.id,label:'Mesmo contrato de '+row.name}))]}/></Field>}
  {inbound&&!ip&&!extraAccounts.length&&matchingReferences.some(row=>row.id!==editingId&&String(row.host).toLowerCase()===technical.host.trim().toLowerCase()&&row.enabled)&&<div className="sm:col-span-2"><FToggle label="Usar a mesma entrada nas contas do contrato" checked={applyToContract} disabled={locked} onChange={setApplyToContract}/></div>}
 </fieldset><div className="mt-3"><AdminButton type="button" variant="ghost" disabled={locked} onClick={()=>{setPassword('');setShowPassword(false);onAdvanced();}}>Revisar conexões especiais</AdminButton></div></details>
 </div>}
 {error&&<p ref={node=>node?.scrollIntoView?.({block:'nearest'})} role="alert" className="text-sm text-destructive">{error}</p>}<PbxSettingsFooter><AdminButton type="button" variant="secondary" disabled={locked} onClick={()=>resetForm(document.connections.length===0)}>{document.connections.length?"Voltar":"Limpar formulário"}</AdminButton><AdminButton type="submit" form={formId} disabled={locked||!choice||needsNetworks}>{pending?'Salvando…':editingId?'Salvar alterações':extraAccounts.length?'Salvar contas':'Salvar linha'}</AdminButton></PbxSettingsFooter>
 </form>}
 </div></PbxSection>;
}
