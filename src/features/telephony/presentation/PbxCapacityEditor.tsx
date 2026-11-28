import { useState } from 'react';
import { SlidersHorizontal, Save } from 'lucide-react';
import { AdminButton } from '@/shared/ui/admin/AdminLayout';
import { FInput } from '@/shared/ui/admin/AdminFormControls';
import type { UniversalDocument, UniversalEntity } from '../application/universal-telephony';

const scopeLabels:Record<string,string>={organization:'Empresa',provider:'Operadora',contract:'Contrato',connection:'Conta SIP',trunk:'Tronco',group:'Grupo de saída'};
export function capacityTargetName(document:UniversalDocument,pool:UniversalEntity){
 const key=({provider:'providers',contract:'contracts',connection:'connections',trunk:'trunks',group:'groups'} as const)[pool.scope as 'provider'|'contract'|'connection'|'trunk'|'group'];
 const row=key?document[key].find(item=>item.id===pool.scope_id):undefined;
 const related=pool.scope==='connection'?row:pool.scope==='trunk'&&row?.connection_ids?.length===1?document.connections.find(item=>item.id===row.connection_ids[0]):undefined;
 return [scopeLabels[pool.scope]||'Limite',row?.name,related?.username].filter(Boolean).join(' · ');
}
export function PbxCapacityEditor({document,disabled,hotReady,onSave,onAdvanced}:{document:UniversalDocument;disabled:boolean;hotReady:boolean;onSave:(pools:UniversalEntity[])=>Promise<boolean>;onAdvanced:()=>void}){
 const [pools,setPools]=useState(()=>structuredClone(document.capacity_pools));
 const [pending,setPending]=useState(false);
 const locked=disabled||pending||(document.routing_enabled&&!hotReady);
 const changed=JSON.stringify(pools)!==JSON.stringify(document.capacity_pools);
 function update(id:string,key:string,value:unknown){
  setPools(current=>current.map(pool=>pool.id!==id?pool:key==='mode'?{...pool,mode:value,shared_limit:null,inbound_limit:null,outbound_limit:null}:{...pool,[key]:value}));
 }
 async function save(){if(locked||!changed)return;setPending(true);try{await onSave(pools);}finally{setPending(false);}}
 const order=['organization','provider','contract','connection','trunk','group'];
 const sorted=pools.slice().sort((a,b)=>order.indexOf(a.scope)-order.indexOf(b.scope));
 return <form className="space-y-4" onSubmit={event=>{event.preventDefault();void save();}}>
  <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="flex items-center gap-2 text-sm font-semibold"><SlidersHorizontal size={16}/> Limites de chamadas</h3><p className="mt-1 text-xs text-muted-foreground">Ajuste todos os níveis e salve uma única vez. Os limites superiores não aumentam automaticamente.</p></div><AdminButton type="button" variant="ghost" disabled={disabled||pending} onClick={onAdvanced}>Configuração detalhada</AdminButton></div>
  {document.routing_enabled&&<p role="status" className={`rounded-lg border border-border px-3 py-2 text-sm ${hotReady?'text-emerald-700 dark:text-emerald-400':'text-muted-foreground'}`}>{hotReady?'Alteração com rotas ativas disponível. Chamadas em andamento mantêm seus canais até o encerramento.':'A central ainda não confirmou suporte à alteração com rotas ativas. Atualize a VPS e aguarde a sincronização.'}</p>}
  {!sorted.length&&<p className="text-sm text-muted-foreground">Cadastre uma linha ou configure os limites na opção detalhada.</p>}
  <div className="divide-y divide-border rounded-lg border border-border">{sorted.map(pool=><fieldset key={pool.id} disabled={locked} className="space-y-3 p-3 sm:p-4"><legend className="sr-only">{capacityTargetName(document,pool)}</legend><p className="break-words text-sm font-medium">{capacityTargetName(document,pool)}</p><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><label className="space-y-1 text-xs font-medium text-muted-foreground"><span>Tipo de capacidade</span><select className="block h-10 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground" value={pool.mode} onChange={event=>update(pool.id,'mode',event.target.value)}><option value="shared">Compartilhada</option><option value="independent">Independente</option></select></label>
  {(pool.mode==='shared'?[['shared_limit','Limite total']]:[['inbound_limit','Entrada'],['outbound_limit','Saída']]).map(([key,label])=><FInput key={key} id={`capacity-${pool.id}-${key}`} label={label} type="number" min={1} max={10000} step={1} required={pool.mode==='shared'} value={pool[key]??''} onChange={(event:React.ChangeEvent<HTMLInputElement>)=>update(pool.id,key,event.target.value===''?null:Number(event.target.value))}/>)}
  <label className="space-y-1 text-xs font-medium text-muted-foreground"><span>Confirmação</span><select className="block h-10 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground" value={pool.confidence} onChange={event=>update(pool.id,'confidence',event.target.value)}><option value="unknown">Desconhecida</option><option value="contract">Contrato</option><option value="provider">Operadora</option><option value="tested">Teste validado</option></select></label></div></fieldset>)}</div>
  <p className="text-xs text-muted-foreground">Compartilhada: entrada e saída disputam o mesmo limite. Independente: cada direção possui seu próprio limite. Informe somente capacidades confirmadas; direções habilitadas precisam de limite válido.</p>
  <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-3"><AdminButton type="button" variant="ghost" disabled={locked||!changed} onClick={()=>setPools(structuredClone(document.capacity_pools))}>Cancelar</AdminButton><AdminButton type="submit" disabled={locked||!changed||!pools.length}><Save size={15}/> {pending?'Salvando…':'Salvar limites'}</AdminButton></div>
 </form>;
}
