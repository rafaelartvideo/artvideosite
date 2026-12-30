import { Pencil, Plus } from 'lucide-react';
import { useId, useRef, useState, type ReactNode } from 'react';
import { AdminButton } from '@/shared/ui/admin/AdminLayout';
import { AdminSelect, FInput, FToggle } from '@/shared/ui/admin/AdminFormControls';
import { CrmFieldHeading } from '@/features/customers/presentation/CrmUi';
import { supabase } from '@/lib/supabase';
import { saveSipOperator, SipOperatorError, type SipOperatorInput } from '../application/sip-operators';
import type { DidSource, SipOperator, SipTransport } from '../domain/operator-setup';
import { PbxSettingsFooter, usePbxWizardNavigationLock } from './PbxSettingsPreparation';

const statusLabel={draft:'Rascunho',homologated:'Homologada',disabled:'Desativada'} as const;
type Draft={providerOptions:Record<string,any>;target:SipOperator|null;name:string;technicalProfile:string;host:string;port:string;transport:SipTransport;auth_mode:'registration'|'ip';realm:string;networks:string;didSource:DidSource;shared:boolean;status:SipOperator['status']};
const draftFrom=(operator:SipOperator|null):Draft=>({providerOptions:operator?.options??{},target:operator,name:operator?.name??'',technicalProfile:operator?.technical_profile??'',host:operator?.host??'',port:String(operator?.port??5060),transport:operator?.transport??'udp',auth_mode:operator?.auth_mode??'registration',realm:operator?.realm??'*',networks:(operator?.signaling_cidrs??[]).join(', '),didSource:operator?.options?.did_source??'request_uri',shared:operator?.shared_signaling??false,status:operator?.status??'draft'});
export function operatorInput(draft:Draft):SipOperatorInput{
 const networks=draft.networks.split(/[,;\s]+/).filter(Boolean).map(value=>value.includes('/')?value:value+(value.includes(':')?'/128':'/32'));
 return {name:draft.name.trim(),technical_profile:draft.technicalProfile.trim()||null,host:draft.host.trim().toLowerCase(),port:Number(draft.port),transport:draft.transport,auth_mode:draft.auth_mode,realm:draft.realm.trim()||'*',signaling_cidrs:networks,
  options:{...draft.providerOptions,did_source:draft.didSource},shared_signaling:draft.auth_mode==='registration'&&networks.length>0&&draft.shared,status:draft.status};
}

function Field({label,help,htmlFor,required,wide,children}:{label:string;help?:ReactNode;htmlFor?:string;required?:boolean;wide?:boolean;children:ReactNode}){
 return <div className={`min-w-0 space-y-1.5 ${wide?'sm:col-span-2':''}`}><CrmFieldHeading label={label} htmlFor={htmlFor} required={required} help={help}/>{children}</div>;
}

/** Global catalog, edited only by the platform. It holds no company data or credentials. */
export function PbxOperatorCatalog({operators,onSaved}:{operators:SipOperator[];onSaved:()=>void}){
 const formId=useId();
 const [draft,setDraft]=useState<Draft|null>(null);
 const [pending,setPending]=useState(false);
 const [error,setError]=useState('');
 const saving=useRef(false);
 usePbxWizardNavigationLock(pending||Boolean(draft));
 const update=(patch:Partial<Draft>)=>setDraft(current=>current?{...current,...patch}:current);
 const input=(id:string,current:string,key:'name'|'technicalProfile'|'host'|'port'|'realm'|'networks',extra:Record<string,unknown>={})=><FInput id={id} autoComplete="off" disabled={pending} value={current} onChange={(event:React.ChangeEvent<HTMLInputElement>)=>update({[key]:event.target.value})} {...extra}/>;
 async function submit(){
  if(!draft||saving.current)return;
  saving.current=true;setPending(true);setError('');
  try{await saveSipOperator(supabase,draft.target,operatorInput(draft));setDraft(null);onSaved();}
  catch(failure){setError(failure instanceof SipOperatorError?failure.message:'Alteração sem confirmação. Atualize antes de repetir.');}
  finally{setPending(false);saving.current=false;}
 }
 if(!draft)return <section className="space-y-3">
  <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">Operadoras da plataforma</h3><AdminButton type="button" onClick={()=>{setError('');setDraft(draftFrom(null));}}><Plus size={16}/> Nova operadora</AdminButton></div>
  <p className="text-xs text-muted-foreground">Alterar o catálogo não muda as linhas já cadastradas nas empresas.</p>
  <ul className="divide-y divide-border rounded-lg border border-border bg-card">{operators.map(operator=><li key={operator.id} className="flex flex-wrap items-center justify-between gap-2 p-4"><div className="min-w-0"><p className="break-words text-sm font-semibold">{operator.name}</p><p className="break-all text-xs text-muted-foreground">{operator.technical_profile&&<>{operator.technical_profile} · </>}{statusLabel[operator.status]} · {operator.host}:{operator.port} · {operator.transport.toUpperCase()}</p></div><AdminButton type="button" variant="ghost" aria-label={'Editar operadora '+operator.name} onClick={()=>{setError('');setDraft(draftFrom(operator));}}><Pencil size={14}/> Editar</AdminButton></li>)}{!operators.length&&<li className="p-4 text-sm text-muted-foreground">Nenhuma operadora cadastrada.</li>}</ul>
 </section>;
 return <form id={formId} className="space-y-4" onSubmit={event=>{event.preventDefault();void submit();}}>
  <h3 className="text-base font-semibold">{draft.target?'Editar operadora':'Nova operadora'}</h3>
  <fieldset disabled={pending} className="grid gap-4 sm:grid-cols-2">
   <Field label="Nome comercial da operadora" htmlFor="operator-name" required>{input('operator-name',draft.name,'name',{required:true,maxLength:60})}</Field>
   <Field label="Situação" help="Somente operadoras homologadas aparecem para as empresas."><AdminSelect ariaLabel="Situação" disabled={pending} value={draft.status} onValueChange={status=>update({status:status as Draft['status']})} options={Object.entries(statusLabel).map(([value,label])=>({value,label}))}/></Field>
   {!draft.target&&operators.length>0&&<Field label="Reaproveitar modelo técnico" wide><AdminSelect ariaLabel="Reaproveitar modelo técnico" value="" disabled={pending} onValueChange={id=>{const source=operators.find(item=>item.id===id);if(!source)return;const model=draftFrom(source);setDraft(previous=>previous?{...model,target:null,name:previous.name,technicalProfile:model.technicalProfile||source.name,status:'draft',shared:false}:previous);}} options={[{value:'',label:'Selecionar modelo (opcional)'},...operators.map(item=>({value:item.id,label:(item.technical_profile||item.name)+' · '+item.host}))]}/></Field>}
   <Field label="Modelo técnico SIP" htmlFor="operator-profile" wide help="Nome da infraestrutura ou perfil técnico usado pela operadora, sem credenciais.">{input('operator-profile',draft.technicalProfile,'technicalProfile',{maxLength:60,placeholder:'Ex.: FVX'})}</Field>
   <Field label="Servidor SIP" htmlFor="operator-host" required>{input('operator-host',draft.host,'host',{required:true})}</Field>
   <Field label="Autenticação"><AdminSelect ariaLabel="Autenticação" disabled={pending} value={draft.auth_mode} onValueChange={value=>update({auth_mode:value as Draft['auth_mode']})} options={[{value:'registration',label:'Registro SIP (usuário e senha)'},{value:'ip',label:'IP fixo autorizado'}]}/></Field>
   <Field label="Porta SIP" htmlFor="operator-port" required>{input('operator-port',draft.port,'port',{required:true,type:'number',min:1,max:65535})}</Field>
   <Field label="Protocolo"><AdminSelect ariaLabel="Protocolo" disabled={pending} value={draft.transport} onValueChange={transport=>update({transport:transport as SipTransport})} options={[{value:'udp',label:'UDP'},{value:'tcp',label:'TCP'},{value:'tls',label:'TLS'}]}/></Field>
   <Field label="IPs de sinalização" htmlFor="operator-networks" wide help="IPs ou redes específicas confirmadas pela operadora, separadas por vírgulas. Faixas abertas são recusadas.">{input('operator-networks',draft.networks,'networks')}</Field>
   <Field label="Identificação do número recebido" wide><AdminSelect ariaLabel="Identificação do número recebido" disabled={pending} value={draft.didSource} onValueChange={didSource=>update({didSource:didSource as DidSource})} options={[{value:'request_uri',label:'Destino da chamada (Request-URI)'},{value:'to_header',label:'Cabeçalho To'},{value:'registered_account',label:'Conta SIP registrada'}]}/></Field>
   <div className="sm:col-span-2"><FToggle label="Várias empresas podem usar os mesmos IPs" description="Marque só depois de confirmar em teste que a operadora devolve a identificação de cada registro. Exige registro SIP e IPs informados." checked={draft.shared&&draft.auth_mode==='registration'} disabled={pending||draft.auth_mode!=='registration'} onChange={shared=>update({shared})}/></div>
  </fieldset>
  <details className="border-t border-border pt-4"><summary className="cursor-pointer text-sm font-medium">Configurações avançadas</summary><fieldset disabled={pending} className="mt-3 grid gap-4 sm:grid-cols-2"><Field label="Realm" htmlFor="operator-realm">{input('operator-realm',draft.realm,'realm')}</Field></fieldset></details>
  {draft.target?.shared_signaling&&<p role="note" className="text-xs text-muted-foreground">Desativar esta operadora, ou mudar servidor, porta ou redes, pode impedir uma empresa que divide o IP de reativar a linha.</p>}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  <PbxSettingsFooter><AdminButton type="button" variant="secondary" disabled={pending} onClick={()=>setDraft(null)}>Voltar</AdminButton><AdminButton type="submit" form={formId} disabled={pending}>{pending?'Salvando…':'Salvar operadora'}</AdminButton></PbxSettingsFooter>
 </form>;
}
