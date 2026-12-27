import {OperationalLoading} from "@/shared/ui/operational/OperationalShell";
import { useState } from "react";
import { useQuery,useQueryClient } from "@tanstack/react-query";
import { AdminCard,AdminButton } from "@/shared/ui/admin/AdminLayout";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { advanceJob,type LogisticsJob,type JobStatus } from "../infrastructure/logistics-jobs.repository";
import { driverPortalContext,startDisplacement } from "../infrastructure/driver-portal.repository";
import { uploadEvidence,prepareEvidencePhoto } from "../infrastructure/logistics-evidence.repository";
import { listRoutePlans } from "../infrastructure/logistics-routes.repository";
import { myActiveShift,myShiftJobs,listExpenses,addExpense,logisticsMetrics,type ExpenseCategory } from "../infrastructure/logistics-pilot.repository";
import { listFleet } from "../infrastructure/logistics.repository";
import { NavigationLinks } from "./NavigationLinks";
import { LogisticsJobTools } from "./LogisticsJobTools";
import {ExpenseFinance,IndividualPerformance} from "./LogisticsFinancePerformance";
import {ExpenseReceiptButton} from "./ExpenseReceiptButton";

const field="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm";
const money=(v:number)=>v.toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const fmt=(v:number)=>v.toLocaleString("pt-BR",{maximumFractionDigits:1});
const date=(s:string)=>new Date(s).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"});
const categories:Record<ExpenseCategory,string>={fuel:"Combustível",toll:"Pedágio",parking:"Estacionamento",maintenance:"Manutenção",other:"Outros"};
const labels:Record<JobStatus,string>={requested:"Solicitada",assigned:"Atribuída",loaded:"Carregada",arrived:"No cliente",collected:"Coletada · aguarda recebimento na empresa",received:"Recebida na empresa",delivered:"Entregue",cancelled:"Cancelada"};
function driverNext(j:LogisticsJob):JobStatus|null {
 if(j.kind==="pickup")return ["assigned","arrived"].includes(j.status)?"collected":null;
 return ["assigned","loaded","arrived"].includes(j.status)?"delivered":null;
}
const actionLabel:Partial<Record<JobStatus,string>>={collected:"Confirmar coleta",delivered:"Confirmar entrega"};

export function Expenses({org,shift,allowFinance=true}:{org:string;shift:string;allowFinance?:boolean}){
 const q=useQuery({queryKey:["logistics-expenses",org,shift],queryFn:()=>listExpenses(org,shift),retry:false,refetchOnWindowFocus:!allowFinance,refetchInterval:allowFinance?false:60000,refetchIntervalInBackground:false});
 const qc=useQueryClient();
 const [category,setCategory]=useState<ExpenseCategory>("fuel");
 const [amount,setAmount]=useState("");const [liters,setLiters]=useState("");const [description,setDescription]=useState("");
 const [busy,setBusy]=useState(false);const [message,setMessage]=useState("");const [error,setError]=useState("");
 const valid=Number.isFinite(Number(amount))&&Number(amount)>0&&Number(amount)<=100000&&description.trim().length>0&&(category!=="fuel"||!liters||Number(liters)>0);
 const save=async()=>{if(!valid||busy)return;setBusy(true);setError("");setMessage("");try{await addExpense(org,shift,{category,amount:Number(amount),description:description.trim(),liters:category==="fuel"&&liters?Number(liters):null});setAmount("");setLiters("");setDescription("");setMessage("Despesa registrada.");await qc.invalidateQueries({queryKey:["logistics-expenses",org]});await qc.invalidateQueries({queryKey:["logistics-metrics",org]});}catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 if(!allowFinance&&q.isPending)return <OperationalLoading/>;
 return <AdminCard className="space-y-3 p-4"><h2 className="font-semibold">Despesas da jornada</h2><form className="grid gap-2 sm:grid-cols-2" onSubmit={e=>{e.preventDefault();void save();}}>
 <label className="text-xs">Categoria<select className={field} value={category} onChange={e=>setCategory(e.target.value as ExpenseCategory)}>{Object.entries(categories).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
 <label className="text-xs">Valor (R$)<input className={field} type="number" min="0.01" max="100000" step="0.01" required value={amount} onChange={e=>setAmount(e.target.value)}/></label>
 {category==="fuel"&&<label className="text-xs">Litros (opcional)<input className={field} type="number" min="0.001" step="0.001" value={liters} onChange={e=>setLiters(e.target.value)}/></label>}
 <label className="text-xs sm:col-span-2">Descrição<input className={field} required maxLength={500} value={description} onChange={e=>setDescription(e.target.value)}/></label>
 <button disabled={!valid||busy} className="rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50 sm:col-span-2">Registrar despesa</button></form>
 {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}{message&&<p role="status" className="text-sm text-emerald-600">{message}</p>}
 {q.isError?<p role="alert" className="text-sm">Não foi possível consultar despesas.</p>:q.isPending?<p>Carregando...</p>:<><strong>{q.data.length>500?"Primeiras 500 despesas":"Total registrado"}: {money(q.data.slice(0,500).reduce((n,e)=>n+Number(e.amount),0))}</strong>{q.data.slice(0,500).map(e=><div className="flex justify-between gap-2 border-t border-border pt-2 text-sm" key={e.id}><div>{categories[e.category]} · {e.description}<p className="text-xs text-muted-foreground">{date(e.created_at)}</p></div><div className="flex flex-col items-end gap-1"><span>{money(Number(e.amount))}</span><ExpenseReceiptButton path={e.receipt_path}/>{allowFinance&&<ExpenseFinance org={org} expense={e}/>}</div></div>)}</>}
 </AdminCard>;
}
export function DriverWorkspace({org,employeeId}:{org:string;employeeId:string}){
 const q=useQuery({queryKey:["logistics-my-shift",org,employeeId],queryFn:()=>myActiveShift(org,employeeId),retry:false,refetchOnWindowFocus:true});
 if(q.isPending)return <AdminCard className="p-4">Carregando minha jornada...</AdminCard>;
 if(q.isError)return <AdminCard className="p-4">Não foi possível consultar sua jornada. <AdminButton variant="secondary" onClick={()=>void q.refetch()}>Atualizar</AdminButton></AdminCard>;
 if(!q.data)return <AdminCard className="space-y-2 p-4"><p>Nenhuma jornada aberta. Solicite a abertura à gestão.</p><AdminButton variant="secondary" onClick={()=>void q.refetch()}>Atualizar</AdminButton></AdminCard>;
 return <DriverShift key={q.data.id} org={org} shift={q.data.id} refresh={()=>void q.refetch()}/>;
}
function DriverShift({org,shift,refresh}:{org:string;shift:string;refresh:()=>void}){
 const jobs=useQuery({queryKey:["logistics-my-jobs",org,shift],queryFn:()=>myShiftJobs(org,shift),retry:false,refetchOnWindowFocus:true});
 const plans=useQuery({queryKey:["logistics-route-plans",org,shift],queryFn:()=>listRoutePlans(org,shift),retry:false,refetchOnWindowFocus:true});
 const qc=useQueryClient();
 const context=useQuery({queryKey:["driver-portal",org],queryFn:()=>driverPortalContext(org),retry:false});
 const [proof,setProof]=useState<File|null>(null);const [proofUploaded,setProofUploaded]=useState(false);
 const [selected,setSelected]=useState<LogisticsJob|null>(null);const [person,setPerson]=useState("");const [notes,setNotes]=useState("");const [busy,setBusy]=useState(false);const [error,setError]=useState("");
 const status=selected?driverNext(selected):null;const needsPerson=status&&["loaded","collected","delivered"].includes(status);
 const confirm=async()=>{if(!selected||!status||busy||(needsPerson&&!person.trim())||(!proof&&!proofUploaded))return;setBusy(true);setError("");try{if(proof&&!proofUploaded){await uploadEvidence(org,selected.id,"photo",await prepareEvidencePhoto(proof));setProofUploaded(true);}await advanceJob(org,selected,status,{...(needsPerson?{recipient:person.trim()}:{}),notes:notes.trim()});setSelected(null);await qc.invalidateQueries({queryKey:["logistics-my-jobs",org,shift]});await qc.invalidateQueries({queryKey:["logistics-jobs",org]});}catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 if(jobs.isPending||plans.isPending)return <AdminCard className="p-4">Carregando minha rota...</AdminCard>;
 if(jobs.isError||plans.isError)return <AdminCard className="p-4">Rota indisponível. <AdminButton variant="secondary" onClick={()=>{void jobs.refetch();void plans.refetch();refresh();}}>Atualizar</AdminButton></AdminCard>;
 const list=jobs.data.slice(0,200),plan=plans.data?.[0],sequence=plan?.stops.map(s=>s.id)??[];
 const ordered=[...list].sort((a,b)=>(sequence.includes(a.id)?sequence.indexOf(a.id):999)-(sequence.includes(b.id)?sequence.indexOf(b.id):999));
 const outdated=Boolean(plan?.stops.some(s=>{const j=list.find(x=>x.id===s.id);return j&&!["received","delivered","cancelled"].includes(j.status)&&(Date.parse(s.window_start)!==Date.parse(j.window_start)||Date.parse(s.window_end)!==Date.parse(j.window_end));}));
 const done=ordered.filter(j=>["received","delivered","cancelled"].includes(j.status)).length;
 const next=ordered.find(j=>driverNext(j));
 const started=Boolean(next&&context.data?.displacements.some(d=>d.job_id===next.id));
 const move=async(job:LogisticsJob)=>{if(busy)return;setBusy(true);setError("");try{await startDisplacement(org,job.id);await Promise.all([context.refetch(),jobs.refetch()]);}catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 return <div className="space-y-3"><AdminCard className="space-y-3 p-4"><div className="flex justify-between gap-2"><h2 className="font-semibold">Minha rota</h2><AdminButton variant="secondary" onClick={()=>{void jobs.refetch();void plans.refetch();refresh();}}>Atualizar</AdminButton></div>
 <p className="text-sm">{done} de {ordered.length} operações encerradas{jobs.data.length>200?" (lista limitada)":""}</p><div className="h-2 overflow-hidden rounded bg-muted"><div className="h-full bg-primary" style={{width:(ordered.length?done/ordered.length*100:0)+"%"}}/></div>
 {!plan&&<p className="text-xs text-muted-foreground">Sem roteiro salvo. Ordem por agendamento.</p>}
 {outdated&&<p role="alert" className="text-xs text-amber-600">Há horários reagendados. Confirme a sequência com a gestão.</p>}
 {next&&<div className="space-y-2 rounded-lg border border-border p-3"><p className="text-xs font-semibold text-muted-foreground">PRÓXIMA OPERAÇÃO</p><strong>{next.kind==="pickup"?"Coleta":"Entrega"} · {next.order_number?"OS "+next.order_number:"Pré-OS "+next.id.slice(0,8).toUpperCase()}</strong><p className="text-sm">{next.address}</p>{next.pickup_contact&&<p className="text-sm">{next.pickup_contact} · <a className="underline" href={"tel:"+next.pickup_phone?.replace(/[^+\d]/g,"")}>{next.pickup_phone}</a> · {next.pickup_equipment}</p>}<NavigationLinks destination={next.address}/><LogisticsJobTools org={org} job={next}/>{started?<AdminButton variant="primary" disabled={busy} onClick={()=>{setSelected(next);setPerson("");setNotes("");setProof(null);setProofUploaded(false);setError("");}}>{actionLabel[driverNext(next)!]}</AdminButton>:<AdminButton variant="primary" disabled={busy||context.isPending||context.isError} onClick={()=>void move(next)}>Iniciar deslocamento</AdminButton>}</div>}
 {selected&&status&&<form className="space-y-2 rounded-lg border border-border p-3" onSubmit={e=>{e.preventDefault();void confirm();}}><strong>{actionLabel[status]} · {selected.order_number?"OS "+selected.order_number:"Pré-OS "+selected.id.slice(0,8).toUpperCase()}</strong>
 {needsPerson&&<label className="block text-xs">Quem entregou ou recebeu<input className={field} required maxLength={200} value={person} onChange={e=>setPerson(e.target.value)}/></label>}
 <label className="block text-xs">Comprovante de coleta ou entrega<input type="file" accept="image/*" capture="environment" disabled={busy||proofUploaded} onChange={e=>setProof(e.target.files?.[0]??null)}/></label>
 <label className="block text-xs">Observações<textarea className={field} maxLength={1000} value={notes} onChange={e=>setNotes(e.target.value)}/></label>
 {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}<div className="flex gap-2"><button disabled={busy||(!proof&&!proofUploaded)||(Boolean(needsPerson)&&!person.trim())} className="rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50">Confirmar</button><AdminButton variant="secondary" disabled={busy} onClick={()=>setSelected(null)}>Cancelar</AdminButton></div></form>}
 {ordered.map((j,i)=><div key={j.id} className="space-y-1 border-t border-border pt-2 text-sm"><strong>{i+1}. {j.kind==="pickup"?"Coleta":"Entrega"} · {j.order_number?"OS "+j.order_number:"Pré-OS "+j.id.slice(0,8).toUpperCase()}</strong><p className="text-xs text-muted-foreground">{labels[j.status]} · {date(j.window_start)}</p>{!["received","delivered","cancelled"].includes(j.status)&&<><p>{j.address}</p><NavigationLinks destination={j.address}/><LogisticsJobTools org={org} job={j}/></>}</div>)}
 </AdminCard><Expenses org={org} shift={shift}/></div>;
}
export function LogisticsDashboard({org,since:providedSince}:{org:string;since?:string}){
 const [defaultSince]=useState(()=>new Date(Date.now()-30*86400000).toISOString());const since=providedSince??defaultSince;
 const q=useQuery({queryKey:["logistics-metrics",org,since],queryFn:()=>logisticsMetrics(org,since),retry:false,staleTime:60000,gcTime:30*60_000,refetchOnWindowFocus:false});
 const fleet=useQuery({queryKey:["logistics-fleet",org],queryFn:()=>listFleet(org),retry:false,staleTime:60000,refetchOnWindowFocus:false});
 const [shift,setShift]=useState("");
 if(q.isPending||fleet.isPending)return <div className="min-h-24" aria-busy="true"/>;
 if(!q.data||!fleet.data)return <AdminCard className="p-4">Indicadores indisponíveis. <AdminButton variant="secondary" onClick={()=>{void q.refetch();void fleet.refetch();}}>Atualizar</AdminButton></AdminCard>;
 const jobs=q.data.jobs.slice(0,500),shifts=q.data.shifts.slice(0,500),expenses=q.data.expenses.slice(0,500);
 const km=shifts.reduce((n,s)=>n+(s.gps_quality==="complete"&&s.gps_distance_km!=null?Number(s.gps_distance_km):s.final_odometer_km!=null&&s.initial_odometer_km!=null?Math.max(0,Number(s.final_odometer_km)-Number(s.initial_odometer_km)):0),0);
 const total=expenses.reduce((n,e)=>n+Number(e.amount),0);
 const average=(rows:number[])=>rows.length?fmt(rows.reduce((a,b)=>a+b,0)/rows.length)+" min":"—";
 const duration=(start:string|null,end:string|null)=>start&&end?Math.max(0,(Date.parse(end)-Date.parse(start))/60000):null;
 const pickups=jobs.filter(j=>j.kind==="pickup"),deliveries=jobs.filter(j=>j.kind==="delivery");
 const elapsed=(rows:typeof jobs,pickup:boolean)=>rows.map(j=>duration(j.arrived_at,pickup?j.collected_at:j.finished_at)).filter((n):n is number=>n!==null);
 const onTime=jobs.filter(j=>j.arrived_at&&Date.parse(j.arrived_at)<=Date.parse(j.window_end)).length;
 const measured=jobs.filter(j=>j.arrived_at).length;
 const limited=q.data.jobs.length>500||q.data.shifts.length>500||q.data.expenses.length>500;
 return <div className="space-y-3"><AdminCard className="space-y-3 p-4"><div className="flex items-center justify-between"><h2 className="font-semibold">Indicadores · últimos 30 dias</h2><AdminButton variant="secondary" onClick={()=>{void q.refetch();void fleet.refetch();}}>Atualizar</AdminButton></div>
 {limited&&<p role="alert" className="text-xs text-muted-foreground">Amostra limitada a 500 registros por categoria. Totais parciais.</p>}
 <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{[["Coletas recebidas",pickups.length],["Entregas concluídas",deliveries.length],["KM pelo hodômetro",fmt(km)+" km"],["Despesas registradas",money(total)],["Tempo médio de coleta",average(elapsed(pickups,true))],["Tempo médio de entrega",average(elapsed(deliveries,false))],["Chegadas no prazo",measured?fmt(onTime/measured*100)+"%":"—"],["Jornadas encerradas",shifts.length]].map(([label,value])=><div key={label} className="rounded-lg border border-border p-3"><p className="text-xs text-muted-foreground">{label}</p><strong className="text-lg">{value}</strong></div>)}</div>
 <p className="text-xs text-muted-foreground">Tempo médio no local. Despesas são registros operacionais. A exportação gera conta a pagar sem baixa.</p></AdminCard>
 <IndividualPerformance org={org}/><AdminCard className="space-y-2 p-3"><label className="block text-sm">Registrar/consultar despesas de uma jornada<select className={field} value={shift} onChange={e=>setShift(e.target.value)}><option value="">Selecione</option>{[...fleet.data.activeShifts,...fleet.data.recentShifts].map(s=><option key={s.id} value={s.id}>{fleet.data.vehicles.find(v=>v.id===s.vehicle_id)?.name??"Veículo"} · {date(s.started_at)}</option>)}</select></label></AdminCard>
 {shift&&<Expenses key={shift} org={org} shift={shift}/>}</div>;
}
