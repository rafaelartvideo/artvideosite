import { Pause, Play } from 'lucide-react';
import { AdminButton } from '@/shared/ui/admin/AdminLayout';
import { queueControlState, type AvailabilityMap } from '../application/queue-availability';
import { isQueueSnapshotCurrent, type PbxQueueLive } from './UnionPbxQueueLiveStatus';

export function UnionPbxMemberAvailability({queueId,members,controls,status,now,ready,busy,onChange}:{
 queueId:string;members:{id:string;number:number;name:string}[];controls:AvailabilityMap;
 status:PbxQueueLive|undefined;now:number;ready:boolean;busy:boolean;
 onChange:(extensionId:string,paused:boolean)=>Promise<void>;
}) {
 const current=isQueueSnapshotCurrent(status,now);
 return <section className="divide-y divide-border" aria-label="Pausa dos atendentes">

  {!ready && <p className="text-xs text-muted-foreground">Controle de pausa ainda indisponível nesta central. Atualize o acompanhamento após a habilitação.</p>}
  {members.map(member=>{
   const control=controls[queueId+'/'+member.id];
   const observed=status?.members.find(item=>item.number===member.number);
   const state=queueControlState(control,observed?.state==='paused',status?.sampled_at,now);
   const confirmed=current && Boolean(observed);
   const labels={available:"Disponível",busy:"Em ligação",ringing:"Chamando",paused:"Pausado",unavailable:"Indisponível",unknown:"Não confirmado"};
   return <div key={member.id} className="flex min-w-0 items-center justify-between gap-3 py-2">
    <div className="min-w-0 flex-1"><p className="break-words text-xs font-semibold">{member.number} · {member.name}</p>
     <p role="status" className="mt-1 text-[11px] text-muted-foreground">{state.pending
      ?control.desired_paused?'Pausa solicitada · aguardando confirmação':'Retomada solicitada · aguardando confirmação'
      :state.failed?'Última solicitação sem confirmação':!confirmed?'Sem leitura recente':state.paused?'Pausado nesta fila':labels[observed?.state||'unknown']}</p></div>
    <AdminButton variant="secondary" size="sm" className="shrink-0" disabled={!ready || !confirmed || busy || state.pending}
     onClick={()=>onChange(member.id,!state.paused)} ariaLabel={`${state.paused?'Retomar':'Pausar'} ramal ${member.number} nesta fila`}>
     {state.paused?<Play size={14}/>:<Pause size={14}/>} {state.paused?'Retomar':'Pausar'}
    </AdminButton>
   </div>;
  })}

 </section>;
}
