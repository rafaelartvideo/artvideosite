import { useEffect, useRef, useState } from "react";
import { Pencil, Plus, RefreshCw } from "lucide-react";
import { AdminDialog, AdminIconButton, BtnPrimary, BtnSecondary, Section } from "@/shared/ui/admin/AdminLayout";
import { FInput } from "@/shared/ui/admin/AdminFormControls";
import { AdminInlineSearch } from "@/shared/ui/admin/AdminInlineSearch";
import { PaginationBar } from "@/shared/ui/admin/AdminPagination";
import { invokeUni } from "../infrastructure/uni-client";
import { budgetState, formatUsd } from "../domain/format-usd.mjs";
import { DEFAULT_LIMITS, UniFeatureToggles, UniLimitFields, type UniCatalog, type UniLimits } from "./UniLicenseFields";
import { UniPlatformCompanyPanel, type UniPlan } from "./UniPlatformCompanyPanel";

type Company={organization_id:string;name:string;enabled:boolean;plan_key:string|null;monthly_budget_usd:number;spent_usd:number;reserved_usd:number;requests:number;voice_sessions:number;voice_seconds:number;active_users:number;usage_available:boolean};
type PlanForm={key:string;name:string;limits:UniLimits;features:Record<string,boolean>;is_active:boolean;isNew:boolean};
const slug=(name:string)=>name.normalize("NFKD").replace(/[̀-ͯ]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,40);

/** Administração central da Union: empresas licenciadas, consumo e planos comerciais. */
export function UniLicensingPanel({organizationId}:{organizationId:string}){
 const [companies,setCompanies]=useState<Company[]|null>(null),[plans,setPlans]=useState<UniPlan[]>([]),[catalog,setCatalog]=useState<UniCatalog|null>(null);
 const [error,setError]=useState(""),[busy,setBusy]=useState(false);
 const [company,setCompany]=useState<Company|null>(null),[plan,setPlan]=useState<PlanForm|null>(null),[planError,setPlanError]=useState("");
 const [search,setSearch]=useState(""),[page,setPage]=useState(1),[pageSize,setPageSize]=useState(20),[attention,setAttention]=useState(false);
 const generation=useRef(0);
 const load=async()=>{
  const id=++generation.current;setBusy(true);setError("");
  try{
   const data=await invokeUni({action:"uni_platform_overview",organization_id:organizationId});
   if(id!==generation.current)return;
   setCompanies(data.companies||[]);setPlans(data.plans||[]);setCatalog(data.catalog||null);
  }catch(e){if(id===generation.current)setError(e instanceof Error?e.message:"Licenciamento indisponível.");}
  finally{if(id===generation.current)setBusy(false);}
 };
 useEffect(()=>{setCompanies(null);void load();return()=>{generation.current++;};},[organizationId]);
 const edit=(item?:UniPlan)=>{setPlanError("");setPlan(item?{key:item.key,name:item.name,features:item.features||{},limits:{...DEFAULT_LIMITS,...item.limits},is_active:item.is_active,isNew:false}:{key:"",name:"",features:{},limits:{...DEFAULT_LIMITS},is_active:true,isNew:true});};
 const savePlan=async()=>{
  if(!plan||busy)return;
  setBusy(true);setPlanError("");
  try{
   await invokeUni({action:"uni_platform_plan_save",organization_id:organizationId,key:plan.isNew?slug(plan.name):plan.key,name:plan.name,features:plan.features,limits:plan.limits,is_active:plan.is_active});
   setPlan(null);await load();
  }catch(e){setPlanError(e instanceof Error?e.message:"Não foi possível salvar o plano.");setBusy(false);}
 };
 const planName=(key:string|null)=>plans.find(p=>p.key===key)?.name||"—";
 const total=(field:"spent_usd"|"reserved_usd")=>(companies||[]).reduce((sum,c)=>sum+c[field],0);
 const stateOf=(c:Company)=>c.enabled&&c.usage_available?budgetState(c.monthly_budget_usd,c.spent_usd+c.reserved_usd):"ok";
 const flagged=(companies||[]).filter(c=>stateOf(c)!=="ok").length;
 const normalize=(text:string)=>text.normalize("NFD").replace(/\p{Diacritic}/gu,"").toLowerCase();
 const filtered=(companies||[]).filter(c=>normalize(c.name).includes(normalize(search.trim()))&&(!attention||stateOf(c)!=="ok"));
 const current=Math.min(page,Math.max(1,Math.ceil(filtered.length/pageSize)));
 const visible=filtered.slice((current-1)*pageSize,current*pageSize);
 return <div className="space-y-4">
  <Section title="Empresas com o Uni" actions={<BtnSecondary disabled={busy} onClick={()=>void load()}><RefreshCw size={14}/> Atualizar</BtnSecondary>}>
   {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
   {!companies&&busy&&<p role="status" className="text-sm text-muted-foreground">Carregando empresas...</p>}
   {companies&&<div className="space-y-3">
    <div className="grid gap-3 sm:grid-cols-4">{[["Empresas",String(companies.length)],["Habilitadas",String(companies.filter(c=>c.enabled).length)],["Gasto no mês",formatUsd(total("spent_usd"))],["Reservas",formatUsd(total("reserved_usd"))]].map(([label,value])=><div key={label} className="rounded-lg border border-border p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="text-lg font-bold text-foreground">{value}</p></div>)}</div>
    {flagged>0&&<div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-foreground">
     <span>{flagged===1?"1 empresa está":flagged+" empresas estão"} com 80% ou mais do orçamento do mês.</span>
     <BtnSecondary aria-pressed={attention} onClick={()=>{setAttention(value=>!value);setPage(1);}}>{attention?"Ver todas":"Ver somente essas"}</BtnSecondary>
    </div>}
    {companies.length>1&&<AdminInlineSearch value={search} onChange={value=>{setSearch(value);setPage(1);}} placeholder="Buscar empresa..." ariaLabel="Buscar empresa"/>}
    {!companies.length?<p className="text-sm text-muted-foreground">Nenhuma empresa com o módulo Uni.</p>:!visible.length?<p className="text-sm text-muted-foreground">Nenhuma empresa encontrada.</p>:<div className="overflow-x-auto"><table className="w-full min-w-[46rem] text-left text-xs">
     <thead><tr className="border-b border-border">{["Empresa","Situação","Plano","Orçamento","Gasto","Restante","Consultas","Voz","Usuários",""].map((h,i)=><th key={i} className={`p-2 ${i>=3?"text-right":""}`}>{h}</th>)}</tr></thead>
     <tbody>{visible.map(c=><tr key={c.organization_id} className="border-b border-border">
      <td className="p-2 font-semibold">{c.name}</td><td className="p-2">{stateOf(c)==="blocked"?<span className="font-semibold text-destructive">Bloqueada: sem saldo</span>:<>{c.enabled?"Habilitada":"Desabilitada"}{stateOf(c)==="alert"&&<span className="ml-1 font-semibold text-amber-600 dark:text-amber-400">· 80% do orçamento</span>}</>}</td><td className="p-2">{planName(c.plan_key)}</td>
      <td className="p-2 text-right">{formatUsd(c.monthly_budget_usd)}</td><td className="p-2 text-right">{c.usage_available?formatUsd(c.spent_usd):"—"}</td>
      <td className="p-2 text-right">{c.usage_available?formatUsd(Math.max(0,c.monthly_budget_usd-c.spent_usd-c.reserved_usd)):"—"}</td>
      <td className="p-2 text-right">{c.requests}</td><td className="whitespace-nowrap p-2 text-right">{c.voice_sessions} · {Math.ceil(c.voice_seconds/60)} min</td><td className="p-2 text-right">{c.active_users}</td>
      <td className="p-2 text-right"><AdminIconButton variant="ghost" ariaLabel={`Editar licença de ${c.name}`} title="Licença e consumo" onClick={()=>setCompany(c)}><Pencil size={15}/></AdminIconButton></td>
     </tr>)}</tbody>
    </table></div>}
    {filtered.length>pageSize&&<PaginationBar page={current} pageSize={pageSize} totalItems={filtered.length} onPageChange={setPage} onPageSizeChange={value=>{setPageSize(value);setPage(1);}}/>}
   </div>}
  </Section>
  <Section title="Planos comerciais" actions={<BtnSecondary disabled={busy||!catalog} onClick={()=>edit()}><Plus size={14}/> Novo plano</BtnSecondary>}>
   {!plans.length?<p className="text-sm text-muted-foreground">Nenhum plano cadastrado. Cada empresa segue o ajuste individual.</p>:<ul className="divide-y divide-border">{plans.map(p=><li key={p.key} className="flex items-center justify-between gap-3 py-2 text-sm">
    <span><span className="font-semibold">{p.name}</span> <span className="text-xs text-muted-foreground">{formatUsd(p.limits?.monthly_budget_usd||0)} / mês{p.is_active?"":" · inativo"}</span></span>
    <AdminIconButton variant="ghost" ariaLabel={`Editar plano ${p.name}`} title="Editar plano" onClick={()=>edit(p)}><Pencil size={15}/></AdminIconButton>
   </li>)}</ul>}
  </Section>
  {company&&<AdminDialog open onClose={()=>{setCompany(null);void load();}} title={company.name} className="max-w-4xl"><UniPlatformCompanyPanel organizationId={company.organization_id}/></AdminDialog>}
  {plan&&catalog&&<AdminDialog open onClose={()=>setPlan(null)} title={plan.isNew?"Novo plano":`Plano ${plan.name}`} className="max-w-3xl"
    footer={<div className="flex w-full justify-end gap-2"><BtnSecondary onClick={()=>setPlan(null)}>Cancelar</BtnSecondary><BtnPrimary disabled={busy||slug(plan.name).length<2} onClick={()=>void savePlan()}>Salvar plano</BtnPrimary></div>}>
   <div className="space-y-4">
    {planError&&<p role="alert" className="text-sm text-destructive">{planError}</p>}
    <FInput label="Nome do plano" value={plan.name} maxLength={80} onChange={(e:any)=>setPlan({...plan,name:e.target.value})}/>
    <UniLimitFields value={plan.limits} voice onChange={limits=>setPlan({...plan,limits})}/>
    <UniFeatureToggles catalog={catalog} value={key=>plan.features[key]??catalog.features.find(f=>f.key===key)?.included??false} onChange={(key,enabled)=>setPlan({...plan,features:{...plan.features,[key]:enabled}})}/>
   </div>
  </AdminDialog>}
 </div>;
}
