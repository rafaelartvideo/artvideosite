import {useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {AdminButton,AdminCard,AdminDialog} from "@/shared/ui/admin/AdminLayout";
import {useAuth} from "@/lib/auth";
import {systemErrorMessage} from "@/shared/domain/error-message";
import {exportExpense,logisticsFinanceCategories,logisticsPerformance,type Expense} from "../infrastructure/logistics-pilot.repository";
const field="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm";
const money=(v:number)=>v.toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const fmt=(v:number)=>v.toLocaleString("pt-BR",{maximumFractionDigits:1});
export function ExpenseFinance({org,expense}:{org:string;expense:Expense}){
 const {hasModule,hasPermission}=useAuth();const [open,setOpen]=useState(false),[category,setCategory]=useState(""),[due,setDue]=useState(""),[person,setPerson]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const qc=useQueryClient();const can=hasModule("finance")&&hasPermission("finance.payables.create")&&hasPermission("field_tracking.manage")&&hasPermission("field_tracking.view");
 const q=useQuery({queryKey:["logistics-finance-categories",org],queryFn:()=>logisticsFinanceCategories(org),enabled:open&&can,retry:false,staleTime:60000});
 if(expense.financial_entry_id)return <span className="text-xs text-emerald-600">Enviada ao Financeiro</span>;
 if(!can)return null;
 const save=async()=>{if(!category||!due||!person.trim()||busy)return;setBusy(true);setError("");try{await exportExpense(org,expense.id,category,due,person.trim());setOpen(false);await qc.invalidateQueries({queryKey:["logistics-expenses",org]});}catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 return <><AdminButton variant="secondary" onClick={()=>{setOpen(true);setError("");}}>Enviar ao Financeiro</AdminButton><AdminDialog open={open} onClose={()=>{if(!busy)setOpen(false);}} title="Gerar conta a pagar" className="max-w-lg">
 <form className="space-y-3" onSubmit={e=>{e.preventDefault();void save();}}><p className="text-sm">{expense.description} · <strong>{money(Number(expense.amount))}</strong></p>
 <label className="block text-xs">Categoria de despesa<select className={field} required value={category} onChange={e=>setCategory(e.target.value)}><option value="">Selecione</option>{q.data?.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
 {q.isError&&<p role="alert" className="text-xs">Não foi possível carregar as categorias financeiras.</p>}
 <label className="block text-xs">Favorecido / fornecedor<input className={field} required maxLength={200} value={person} onChange={e=>setPerson(e.target.value)}/></label>
 <label className="block text-xs">Vencimento<input className={field} required type="date" value={due} onChange={e=>setDue(e.target.value)}/></label>
 <p className="text-xs text-muted-foreground">Cria uma conta a pagar no valor da despesa. A baixa deve ser realizada no Financeiro; se já foi paga, registre a baixa lá. Não gera duplicata ao repetir.</p>
 {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}<button disabled={busy||!category||!due||!person.trim()||q.isError} className="w-full rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50">Gerar conta a pagar</button></form></AdminDialog></>;
}
export function IndividualPerformance({org}:{org:string}){
 const [days,setDays]=useState(30),[group,setGroup]=useState<"driver"|"vehicle">("driver");
 const [asOf,setAsOf]=useState(()=>new Date().toISOString());const from=new Date(Date.parse(asOf)-days*86400000).toISOString();
 const q=useQuery({queryKey:["logistics-performance",org,from,asOf],queryFn:()=>logisticsPerformance(org,from,asOf),staleTime:60000,retry:false,refetchOnWindowFocus:false});
 const rows=(q.data??[]).filter(r=>r.group_type===group);
 const totalKm=rows.reduce((n,r)=>n+Number(r.km),0),totalExpense=rows.reduce((n,r)=>n+Number(r.expenses),0);
 return <AdminCard className="space-y-3 p-4"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Desempenho individual</h2><AdminButton variant="secondary" onClick={()=>{setAsOf(new Date().toISOString());}}>Atualizar</AdminButton></div>
 <div className="flex flex-wrap gap-2"><select className="rounded-lg border border-border bg-background px-3 py-2 text-sm" value={group} onChange={e=>setGroup(e.target.value as "driver"|"vehicle")}><option value="driver">Motoristas</option><option value="vehicle">Veículos</option></select><select className="rounded-lg border border-border bg-background px-3 py-2 text-sm" value={days} onChange={e=>setDays(Number(e.target.value))}><option value={7}>7 dias</option><option value={30}>30 dias</option><option value={90}>90 dias</option><option value={365}>365 dias</option></select></div>
 <p className="text-xs text-muted-foreground">Jornadas encerradas no período. Custos operacionais vinculados à mesma jornada e quilometragem pelo hodômetro; não representa custo contábil integral.</p>
 {q.isError?<p role="alert">Não foi possível consultar os indicadores.</p>:q.isPending?<p>Carregando...</p>:<><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{[["KM",fmt(totalKm)],["Despesas",money(totalExpense)],["Custo por KM",totalKm>0?money(totalExpense/totalKm):"—"]].map(([k,v])=><div className="rounded-lg border border-border p-3" key={k}><p className="text-xs text-muted-foreground">{k}</p><strong>{v}</strong></div>)}</div>
 {!rows.length?<p className="text-sm text-muted-foreground">Nenhuma jornada encerrada.</p>:<div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-left text-sm"><thead><tr>{[group==="driver"?"Motorista":"Veículo","Jornadas","KM","Coletas","Entregas","Despesas","R$/km","Combustível (L)","Chegadas no prazo","Coleta (min)","Entrega (min)"].map(h=><th className="border-b border-border p-2 text-xs font-medium text-muted-foreground" key={h}>{h}</th>)}</tr></thead><tbody>{rows.map(r=><tr className="border-b border-border" key={r.group_id}>{[r.group_name,r.shifts,fmt(Number(r.km)),r.pickups,r.deliveries,money(Number(r.expenses)),Number(r.km)>0?money(Number(r.expenses)/Number(r.km)):"—",fmt(Number(r.fuel_liters)),Number(r.measured)>0?fmt(Number(r.on_time)/Number(r.measured)*100)+"%":"—",r.avg_pickup_minutes==null?"—":fmt(Number(r.avg_pickup_minutes)),r.avg_delivery_minutes==null?"—":fmt(Number(r.avg_delivery_minutes))].map((v,i)=><td className="p-2" key={i}>{v}</td>)}</tr>)}</tbody></table></div>}</>}
 </AdminCard>;
}
