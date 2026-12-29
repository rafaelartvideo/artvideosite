import { CheckCircle2, Clock3, LoaderCircle, MinusCircle, PlugZap, XCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { AdminButton } from '@/shared/ui/admin/AdminLayout';
import { supabase } from '@/lib/supabase';
import { listUniversalTelephony } from '../application/universal-telephony';
import { listConnectionEvidence } from '../application/sip-operators';
import { connectionChecks, observedSince, type CheckStatus, type ConnectionCheck } from '../domain/operator-setup';

const WAIT=75000,STEP=5000;
const look:Record<CheckStatus,{Icon:typeof CheckCircle2;tone:string;text:string}>={
 ok:{Icon:CheckCircle2,tone:'text-emerald-600 dark:text-emerald-400',text:'Confirmado'},
 fail:{Icon:XCircle,tone:'text-red-600 dark:text-red-400',text:'Falhou'},
 waiting:{Icon:Clock3,tone:'text-amber-600 dark:text-amber-400',text:'Sem confirmação'},
 off:{Icon:MinusCircle,tone:'text-muted-foreground',text:'Não se aplica'},
};

/** Reads what the central observed in Asterisk; it never places calls or changes the line. */
export function PbxConnectionTest({organizationId,connectionId,lineName}:{organizationId:string;connectionId:string;lineName:string}){
 const [checks,setChecks]=useState<ConnectionCheck[]|null>(null);
 const [running,setRunning]=useState(false);
 const [error,setError]=useState('');
 const current=useRef<AbortController|null>(null);
 useEffect(()=>()=>current.current?.abort(),[organizationId,connectionId]);
 async function run(){
  current.current?.abort();
  const controller=new AbortController();current.current=controller;
  const since=Date.now();
  setRunning(true);setError('');setChecks(null);
  try{
   for(;;){
    const [envelope,evidence]=await Promise.all([listUniversalTelephony(supabase,organizationId,controller.signal),listConnectionEvidence(supabase,organizationId,controller.signal)]);
    if(controller.signal.aborted)return;
    setChecks(connectionChecks({envelope,connectionId,evidence,since,now:Date.now()}));
    if(!envelope.document.routing_enabled||envelope.status==='failed'||observedSince(envelope,connectionId,since)||Date.now()-since>=WAIT)break;
    await new Promise(resolve=>window.setTimeout(resolve,STEP));
    if(controller.signal.aborted)return;
   }
  }catch{
   if(!controller.signal.aborted)setError('Não foi possível consultar a central. Tente novamente.');
  }finally{
   if(!controller.signal.aborted)setRunning(false);
  }
 }
 return <div className="min-w-0 space-y-2">
  <AdminButton type="button" variant="ghost" disabled={running} onClick={()=>void run()} aria-label={'Testar conexão da linha '+lineName}>{running?<LoaderCircle size={14} className="animate-spin"/>:<PlugZap size={14}/>} {running?'Testando…':'Testar conexão'}</AdminButton>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {checks&&<ul aria-live="polite" className="divide-y divide-border rounded-lg border border-border animate-[uw-fade-in_var(--motion-duration-state)_var(--motion-ease-out)]">{checks.map(check=>{const {Icon,tone,text}=look[check.status];return <li key={check.key} className="flex items-start gap-2 p-3"><Icon size={16} aria-hidden="true" className={'mt-0.5 shrink-0 '+tone}/><div className="min-w-0"><p className="text-sm font-medium">{check.label}<span className="sr-only">: {text}</span></p><p className="break-words text-xs text-muted-foreground">{check.detail}</p></div></li>;})}</ul>}
 </div>;
}
