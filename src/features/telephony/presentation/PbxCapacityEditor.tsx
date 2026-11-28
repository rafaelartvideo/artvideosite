import { useState } from 'react';
import { SlidersHorizontal, Save, PhoneOutgoing } from 'lucide-react';
import { AdminButton } from '@/shared/ui/admin/AdminLayout';
import { FInput } from '@/shared/ui/admin/AdminFormControls';
import type { UniversalDocument, UniversalEntity } from '../application/universal-telephony';
import { outboundAccounts, currentOutboundLimit, deriveOutboundCapacity, MAX_CAPACITY } from '../domain/simple-outbound-capacity';

export function PbxCapacityEditor({document,disabled,hotReady,optionalInbound=false,onSave,onAdvanced}:{document:UniversalDocument;disabled:boolean;hotReady:boolean;optionalInbound?:boolean;onSave:(pools:UniversalEntity[])=>Promise<boolean>;onAdvanced:()=>void}){
 const accounts=outboundAccounts(document);
 const initial=()=>Object.fromEntries(accounts.map(row=>[row.id,String(currentOutboundLimit(document,row.id)??'')]));
 const [limits,setLimits]=useState<Record<string,string>>(initial);
 const [pending,setPending]=useState(false);
 const [error,setError]=useState('');
 const locked=disabled||pending||(document.routing_enabled&&!hotReady);
 let pools:UniversalEntity[]|null=null;
 let validation='';
 try{if(accounts.length)pools=deriveOutboundCapacity(document,limits,optionalInbound);}catch(failure){validation=failure instanceof Error?failure.message:'Revise os limites.';}
 const changed=!!pools&&JSON.stringify(pools)!==JSON.stringify(document.capacity_pools);
 const total=accounts.reduce((sum,row)=>sum+(Number(limits[row.id])||0),0);
 const valid=!!pools;
 async function save(){if(locked||!changed||!pools)return;setPending(true);setError('');try{if(!await onSave(pools))setError('Não foi possível confirmar o salvamento dos limites.');}catch{setError('Não foi possível salvar os limites.');}finally{setPending(false);}}
 return <form className="space-y-4" onSubmit={event=>{event.preventDefault();void save();}}>
  <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="flex items-center gap-2 text-sm font-semibold"><PhoneOutgoing size={16}/> Chamadas de saída simultâneas</h3><p className="mt-1 text-xs text-muted-foreground">Informe quantas ligações cada conta pode realizar ao mesmo tempo.</p></div><AdminButton type="button" variant="ghost" disabled={disabled||pending} onClick={onAdvanced}><SlidersHorizontal size={14}/> Avançado</AdminButton></div>
  {document.routing_enabled&&!hotReady&&<p role="status" className="text-sm text-muted-foreground">Aguardando confirmação da central para editar com as rotas ativas.</p>}
  {!accounts.length?<p className="text-sm text-muted-foreground">Nenhuma conta habilitada para saída.</p>:<div className="divide-y divide-border rounded-lg border border-border bg-card">{accounts.map(row=><div key={row.id} className="grid min-w-0 items-center gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_180px]"><div className="min-w-0"><p className="break-words text-sm font-medium">{row.name||row.host}</p><p className="break-all text-xs text-muted-foreground">{row.username||row.host}</p></div><FInput id={`outbound-limit-${row.id}`} label="Saídas simultâneas" type="number" min={1} max={MAX_CAPACITY} step={1} required disabled={locked} value={limits[row.id]??''} onChange={(event:React.ChangeEvent<HTMLInputElement>)=>{setError('');setLimits(current=>({...current,[row.id]:event.target.value}));}}/></div>)}</div>}
  {accounts.length>0&&<div className="flex items-center justify-between gap-3 border-b border-border pb-3"><span className="text-sm font-medium">Total de saídas simultâneas</span><span className="text-lg font-semibold tabular-nums text-foreground">{valid?total:'—'}</span></div>}
  <p className="text-xs text-muted-foreground">Ao salvar, os limites de saída dos vínculos são recalculados automaticamente e passam a ser independentes da entrada. Limites de entrada independentes existentes são preservados; para removê-los, use Avançado. Se houver restrição coletiva adicional da operadora, configure em Avançado.</p>
  {accounts.length>0&&validation&&<p role="status" className="text-xs text-muted-foreground">{validation}</p>}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  <div className="flex flex-wrap justify-end gap-2"><AdminButton type="button" variant="ghost" disabled={locked||!changed} onClick={()=>{setLimits(initial());setError('');}}>Cancelar</AdminButton><AdminButton type="submit" disabled={locked||!changed||!valid}><Save size={15}/> {pending?'Salvando…':'Salvar limites'}</AdminButton></div>
 </form>;
}
