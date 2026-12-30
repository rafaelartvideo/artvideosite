import {useEffect,useState} from "react";
import {CalendarClock,MoreVertical,Images,AlertTriangle,CircleX} from "lucide-react";
import {DropdownMenu,DropdownMenuTrigger,DropdownMenuContent,DropdownMenuItem} from "@/shared/ui/primitives/dropdown-menu";
import {LogisticsEvidence,canShowLogisticsEvidence} from "./LogisticsEvidence";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {AdminButton,AdminDialog,AdminIconButton} from "@/shared/ui/admin/AdminLayout";
import {FInput,FSelect,FTextarea} from "@/shared/ui/admin/AdminFormControls";
import {systemErrorMessage} from "@/shared/domain/error-message";
import {listIncidents,reportIncident,resolveIncident,rescheduleJob,canCancelLogisticsJob,cancelLogisticsJob,type IncidentCategory,type LogisticsJob} from "../infrastructure/logistics-jobs.repository";
const labels:Record<IncidentCategory,string>={absent:"Cliente ausente",address:"Endereço incorreto",vehicle:"Problema no veículo",damage:"Avaria",delay:"Atraso",other:"Outros"};
const terminal=(job:LogisticsJob)=>["received","delivered","cancelled"].includes(job.status);
const local=(s:string|null)=>{if(!s)return "";const d=new Date(s);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);};
export type LogisticsAction="incident"|"schedule"|"cancel"|"evidence";
export function LogisticsJobTools({org,job,manager=false,cardHeader=false,embeddedAction,onBack,onBusyChange}:{org:string;job:LogisticsJob;manager?:boolean;cardHeader?:boolean;embeddedAction?:Exclude<LogisticsAction,"evidence">;onBack?:()=>void;onBusyChange?:(busy:boolean)=>void}){
 const [evidenceOpen,setEvidenceOpen]=useState(false);
 const [localOpen,setLocalOpen]=useState<"incident"|"schedule"|"cancel"|null>(null);
 const open=embeddedAction??localOpen;
 const setOpen=(value:typeof localOpen)=>{if(embeddedAction){if(value===null)onBack?.();}else setLocalOpen(value);};
 const [category,setCategory]=useState<IncidentCategory>("absent");
 const [description,setDescription]=useState("");
 const [start,setStart]=useState(()=>embeddedAction==="schedule"?local(job.window_start):"");const [end,setEnd]=useState(()=>embeddedAction==="schedule"?local(job.window_end):"");
 const [resolution,setResolution]=useState("");const [resolving,setResolving]=useState<string|null>(null);
 const [error,setError]=useState("");const [busy,setBusy]=useState(false);
 useEffect(()=>{onBusyChange?.(busy);return()=>onBusyChange?.(false);},[busy,onBusyChange]);
 const qc=useQueryClient();
 const q=useQuery({queryKey:["logistics-incidents",org,job.id],queryFn:()=>listIncidents(org,job.id),enabled:open==="incident",retry:false,refetchOnWindowFocus:false});
 const validSchedule=Boolean(start&&end&&Date.parse(end)>Date.parse(start)&&Date.parse(end)>Date.now()&&(Date.parse(start)!==Date.parse(job.window_start||"")||Date.parse(end)!==Date.parse(job.window_end||"")));
 const execute=async(action:()=>Promise<void>,close=false)=>{if(busy)return;setBusy(true);setError("");try{await action();setDescription("");setResolution("");setResolving(null);await Promise.all([qc.invalidateQueries({queryKey:["logistics-incidents",org,job.id]}),qc.invalidateQueries({queryKey:["logistics-jobs",org]}),qc.invalidateQueries({queryKey:["logistics-my-jobs",org]}),qc.invalidateQueries({queryKey:["logistics-route-jobs",org]})]);if(close)setOpen(null);}catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 const canSchedule=manager&&["requested","assigned","arrived","loaded"].includes(job.status);
 const canCancel=manager&&canCancelLogisticsJob(job);
 const cancel=()=>{setOpen("cancel");setDescription("");setError("");};
 const incident=()=>{setOpen("incident");setError("");setDescription("");setResolving(null);};
 const schedule=()=>{setOpen("schedule");setStart(local(job.window_start));setEnd(local(job.window_end));setDescription("");setError("");};
 const iconClass="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary";
 const content=(
 <div className="space-y-3">
 {open==="cancel"&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();if(canCancel&&description.trim())void execute(()=>cancelLogisticsJob(org,job,description),true);}}>
 <p className="text-sm text-muted-foreground">A operação será encerrada como cancelada. O motivo, o responsável, os registros anteriores e as evidências permanecerão no histórico.</p>
 <FTextarea label="Motivo do cancelamento" required maxLength={1000} value={description} disabled={busy} onChange={e=>setDescription(e.target.value)}/>
 <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-3">{!embeddedAction&&<AdminButton variant="secondary" disabled={busy} onClick={()=>setOpen(null)}>Voltar</AdminButton>}<AdminButton variant="quaternary" type="submit" loading={busy} disabled={busy||!canCancel||!description.trim()}><CircleX size={16}/> Confirmar cancelamento</AdminButton></div>
 </form>}
 {open==="schedule"&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();if(validSchedule&&description.trim())void execute(()=>rescheduleJob(org,job,new Date(start).toISOString(),new Date(end).toISOString(),description.trim()),true);}}>
 <p className="text-xs text-muted-foreground">A etapa atual e o veículo permanecem vinculados. Se a operação estiver em um roteiro salvo, revise a sequência e os horários.</p>
 <div className="grid gap-3 sm:grid-cols-2"><FInput label="Início" type="datetime-local" value={start} disabled={busy} onChange={e=>setStart(e.target.value)} required/><FInput label="Fim" type="datetime-local" value={end} disabled={busy} onChange={e=>setEnd(e.target.value)} required/></div>
 <FTextarea label="Motivo" maxLength={1000} required value={description} disabled={busy} onChange={e=>setDescription(e.target.value)}/>
 <div className="flex justify-end border-t border-border pt-3"><AdminButton type="submit" loading={busy} disabled={busy||!validSchedule||!description.trim()}>Confirmar reagendamento</AdminButton></div>
 </form>}
 {open==="incident"&&<>
 {!terminal(job)&&<form className="space-y-2" onSubmit={e=>{e.preventDefault();if(description.trim())void execute(()=>reportIncident(org,job.id,category,description.trim()));}}>
 <FSelect label="Tipo" required value={category} disabled={busy} onChange={e=>setCategory(e.target.value as IncidentCategory)} options={Object.entries(labels).map(([value,label])=>({value,label}))}/>
 <FTextarea label="Descrição" required maxLength={1000} value={description} disabled={busy} onChange={e=>setDescription(e.target.value)}/>
 <div className="flex justify-end"><AdminButton type="submit" loading={busy} disabled={busy||!description.trim()}>Registrar ocorrência</AdminButton></div>
 </form>}
 <div className="space-y-3 border-t border-border pt-3" aria-label="Histórico de ocorrências">{q.isPending?<p>Carregando...</p>:q.isError?<p role="alert">Não foi possível consultar ocorrências.</p>:q.data?.length?q.data.map(i=><div key={i.id} className="space-y-2 border-t border-border pt-3 text-sm"><strong>{labels[i.category]} · {i.resolved_at?"Resolvida":"Pendente"}</strong><p>{i.description}</p><p className="text-xs text-muted-foreground">{new Date(i.created_at).toLocaleString("pt-BR")}</p>{i.resolution&&<p>Resolução: {i.resolution}</p>}
 {manager&&!i.resolved_at&&(resolving===i.id?<form className="space-y-2" onSubmit={e=>{e.preventDefault();if(resolution.trim())void execute(()=>resolveIncident(org,i.id,resolution.trim()));}}><FTextarea label="Resolução" required maxLength={1000} value={resolution} disabled={busy} onChange={e=>setResolution(e.target.value)}/><AdminButton type="submit" loading={busy} disabled={busy||!resolution.trim()}>Confirmar resolução</AdminButton></form>:<AdminButton variant="secondary" onClick={()=>{setResolving(i.id);setResolution("");}}>Resolver</AdminButton>)}</div>):<p className="py-3 text-center text-xs text-muted-foreground">Nenhuma ocorrência registrada.</p>}</div>
 </>}
 {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
 </div>);
 if(embeddedAction)return content;
 return <>{cardHeader?<><div className="flex shrink-0 items-center gap-0.5">{canSchedule&&<AdminIconButton variant="tertiary" title="Reagendar" ariaLabel="Reagendar" onClick={schedule}><CalendarClock size={16}/></AdminIconButton>}<DropdownMenu modal={false}><DropdownMenuTrigger asChild><button type="button" className={iconClass} aria-label="Mais ações" title="Mais ações"><MoreVertical size={17}/></button></DropdownMenuTrigger><DropdownMenuContent align="end" className="z-[300] min-w-[160px]">{canShowLogisticsEvidence(job)&&<DropdownMenuItem onSelect={()=>setEvidenceOpen(true)}><Images size={15}/> Evidências</DropdownMenuItem>}<DropdownMenuItem onSelect={incident}><AlertTriangle size={15}/> Ocorrências</DropdownMenuItem>{canCancel&&<DropdownMenuItem className="text-destructive" onSelect={cancel}><CircleX size={15}/> Cancelar operação</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu></div><LogisticsEvidence org={org} job={job} controlledOpen={evidenceOpen} onOpenChange={setEvidenceOpen}/></>:<div className="flex flex-wrap items-center justify-center gap-2"><LogisticsEvidence org={org} job={job}/><AdminButton variant="secondary" size="sm" onClick={incident}><AlertTriangle size={15}/> Ocorrências</AdminButton>{canSchedule&&<AdminIconButton variant="tertiary" ariaLabel="Reagendar" onClick={schedule}><CalendarClock size={16}/></AdminIconButton>}{canCancel&&<AdminIconButton variant="quaternary" ariaLabel="Cancelar operação" onClick={cancel}><CircleX size={16}/></AdminIconButton>}</div>}<AdminDialog open={Boolean(open)} onClose={()=>{if(!busy)setOpen(null);}} title={(open==="cancel"?"Cancelar operação":open==="schedule"?"Reagendar":"Ocorrências")+" · "+(job.order_number?"OS "+job.order_number:"Pré-OS "+job.id.slice(0,8).toUpperCase())} className={open==="cancel"?"max-w-md h-[min(400px,calc(100dvh-2rem))]":open==="schedule"?"max-w-lg h-[min(460px,calc(100dvh-2rem))]":"max-w-xl h-[min(600px,calc(100dvh-2rem))]"} bodyClassName="min-h-0 overflow-y-auto overscroll-contain" nestedScrollAssist>
 {content}</AdminDialog></>;
}


