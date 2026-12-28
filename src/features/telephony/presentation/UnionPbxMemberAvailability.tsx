import { LoaderCircle, Pause, Play, Plug, Unplug } from 'lucide-react';
import { AdminButton } from '@/shared/ui/admin/AdminLayout';
import { PbxStatus } from './PbxSettingsUi';
import { queueControlState, type AvailabilityMap } from '../application/queue-availability';
import { isQueueSnapshotCurrent, type PbxQueueLive } from './UnionPbxQueueLiveStatus';

import type {RemotePbxAction,RemotePbxCommand} from '../application/remote-connection-commands';

export function UnionPbxMemberAvailability({queueId,members,controls,status,now,ready,busy,onChange,remoteCommands,remoteReady,onRemote}:{
 queueId:string;members:{id:string;number:number;name:string;remoteEligible:boolean}[];controls:AvailabilityMap;
 status:PbxQueueLive|undefined;now:number;ready:boolean;busy:boolean;
 onChange:(extensionId:string,paused:boolean)=>Promise<void>;
 remoteCommands:RemotePbxCommand[];remoteReady:boolean;onRemote:(extensionId:string,action:RemotePbxAction)=>Promise<void>;
}) {
 const current=isQueueSnapshotCurrent(status,now);
 return <section className="divide-y divide-border" aria-label="Pausa dos atendentes">

  {!ready && <p className="text-xs text-muted-foreground">Controle de pausa ainda indisponível nesta central. Atualize o acompanhamento após a habilitação.</p>}
  {members.map(member=>{
   const control=controls[queueId+'/'+member.id];
   const observed=status?.members.find(item=>item.number===member.number);
   const state=queueControlState(control,observed?.state==='paused',status?.sampled_at,now);
   const confirmed=current && Boolean(observed);
   const command=remoteCommands.find(item=>item.extension_id===member.id);
   const remotePending=Boolean(command&&(command.status==="pending"||command.status==="claimed")&&Date.parse(command.expires_at)>now);
   const expired=Boolean(command&&(command.status==="pending"||command.status==="claimed")&&!remotePending);
   const remoteLabel=remotePending?(command?.status==="claimed"?"Executando comando…":"Aguardando CRM do funcionário…"):
    expired?"Comando sem confirmação":command?.result==="connected"?"Conexão confirmada pelo navegador":
    command?.result==="disconnected"?"Desconexão confirmada pelo navegador":command?.result==="busy"?"Ramal em ligação; comando não executado":
    command?.result==="unsupported"?"Navegador não compatível":command?.status==="failed"?"Falha no comando":null;
   const remoteDisabled=!remoteReady||!ready||busy||remotePending||!confirmed||observed?.state==="busy"||observed?.state==="ringing";
   const labels={available:"Disponível",busy:"Em ligação",ringing:"Chamando",paused:"Pausado",unavailable:"Indisponível",unknown:"Não confirmado"};
   return <div key={member.id} className="flex min-w-0 items-center justify-between gap-3 py-2">
    <div className="min-w-0 flex-1"><p className="break-words text-xs font-semibold">{member.number} · {member.name}</p>
     <div className="mt-1"><PbxStatus tone={state.pending?'pending':state.failed?'danger':!confirmed?'neutral':state.paused?'warning':observed?.state==='available'?'success':observed?.state==='busy'?'progress':observed?.state==='ringing'?'info':observed?.state==='unavailable'?'danger':'neutral'} pending={state.pending}>{state.pending?(control.desired_paused?'Pausa solicitada':'Retomada solicitada'):state.failed?'Falha na aplicação':!confirmed?'Sem leitura recente':state.paused?'Pausado':labels[observed?.state||'unknown']}</PbxStatus></div>{member.remoteEligible&&remoteLabel&&<p className="mt-1 text-xs text-muted-foreground">{remoteLabel}</p>}</div>
    <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
     {member.remoteEligible&&<>
      <AdminButton variant="secondary" size="sm" disabled={remoteDisabled||observed?.state==="available"} onClick={()=>onRemote(member.id,"connect")} ariaLabel={`Conectar ramal ${member.number}`}><Plug size={16}/></AdminButton>
      <AdminButton variant="secondary" size="sm" disabled={remoteDisabled||observed?.state==="unavailable"} onClick={()=>onRemote(member.id,"disconnect")} ariaLabel={`Desconectar ramal ${member.number}`}><Unplug size={16}/></AdminButton>
     </> }
    <AdminButton variant="secondary" size="sm" className={`shrink-0 ${state.paused?"!text-emerald-600 dark:!text-emerald-400":"!text-amber-600 dark:!text-amber-400"}`} disabled={!ready || !confirmed || busy || state.pending}
     onClick={()=>onChange(member.id,!state.paused)} ariaLabel={`${state.paused?'Retomar':'Pausar'} ramal ${member.number} nesta fila`}>
     {state.pending?<LoaderCircle size={16} className="animate-spin"/>:state.paused?<Play size={16}/>:<Pause size={16}/>}
    </AdminButton>
    </div>
   </div>;
  })}

 </section>;
}
