import { LoaderCircle, Pause, Play } from 'lucide-react';
import { AdminButton } from '@/shared/ui/admin/AdminLayout';
import { PbxStatus } from './PbxSettingsUi';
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
     <div className="mt-1"><PbxStatus tone={state.pending?'pending':state.failed?'danger':!confirmed?'neutral':state.paused?'warning':observed?.state==='available'?'success':observed?.state==='busy'?'progress':observed?.state==='ringing'?'info':observed?.state==='unavailable'?'danger':'neutral'} pending={state.pending}>{state.pending?(control.desired_paused?'Pausa solicitada':'Retomada solicitada'):state.failed?'Falha na aplicação':!confirmed?'Sem leitura recente':state.paused?'Pausado':labels[observed?.state||'unknown']}</PbxStatus></div></div>
    <AdminButton variant="secondary" size="sm" className={`shrink-0 ${state.paused?"!text-emerald-600 dark:!text-emerald-400":"!text-amber-600 dark:!text-amber-400"}`} disabled={!ready || !confirmed || busy || state.pending}
     onClick={()=>onChange(member.id,!state.paused)} ariaLabel={`${state.paused?'Retomar':'Pausar'} ramal ${member.number} nesta fila`}>
     {state.pending?<LoaderCircle size={16} className="animate-spin"/>:state.paused?<Play size={16}/>:<Pause size={16}/>}
    </AdminButton>
   </div>;
  })}

 </section>;
}
