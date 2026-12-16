import { useEffect, useRef, useState } from "react";
import { Bot, Save, RefreshCw } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { BtnPrimary, BtnSecondary, Section } from "@/shared/ui/admin/AdminLayout";
import { invokeUni } from "../infrastructure/uni-client";
const empty={monthly_budget_usd:0,daily_request_limit:40,per_minute_limit:5,allow_advanced:false,allow_web_search:false};
type License=typeof empty;
export function UniPlatformCompanyPanel({organizationId}:{organizationId:string}){
 const {activeOrganizationId,organizations,hasPermission}=useAuth();
 const platform=organizations.find(o=>o.organization_id===activeOrganizationId&&o.is_platform_operator&&o.is_direct_member);
 const allowed=Boolean(platform&&hasPermission("platform.management.manage")&&hasPermission("organizations.modules.manage"));
 const [form,setForm]=useState<License>(empty);
 const [status,setStatus]=useState<{enabled:boolean;available:boolean}|null>(null);
 const [usage,setUsage]=useState<{spent_usd:number;reserved_usd:number;requests:number;web_calls:number}|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[feedback,setFeedback]=useState("");
 const generation=useRef(0),lock=useRef(false);
 const base={organization_id:activeOrganizationId,target_organization_id:organizationId};
 const load=async()=>{
  if(!allowed)return;
  const id=++generation.current;setBusy(true);setError("");
  try{
   const data=await invokeUni({action:"uni_platform_status",...base});
   if(id!==generation.current)return;
   setStatus({enabled:data.enabled,available:data.available});setForm({...empty,...(data.entitlement||{})});
   const report=await invokeUni({action:"uni_platform_usage",...base});
   if(id===generation.current)setUsage(report.usage);
  }catch(e){if(id===generation.current)setError(e instanceof Error?e.message:"Licenciamento indisponível.");}
  finally{if(id===generation.current)setBusy(false);}
 };
 useEffect(()=>{setForm(empty);setStatus(null);setUsage(null);setFeedback("");lock.current=false;if(allowed)void load();return()=>{generation.current++;};},[allowed,activeOrganizationId,organizationId]);
 const save=async()=>{
  if(!allowed||!status||busy||lock.current)return;
  if(!window.confirm("Salvar estes limites comerciais para a empresa selecionada?"))return;
  lock.current=true;const id=generation.current;setBusy(true);setError("");setFeedback("");
  try{await invokeUni({action:"uni_platform_configure",...base,...form});if(id===generation.current){setFeedback("Limites comerciais salvos.");await load();}}
  catch(e){if(id===generation.current)setError(e instanceof Error?e.message:"Falha ao salvar limites.");}
  finally{lock.current=false;if(id===generation.current)setBusy(false);}
 };
 if(!allowed)return null;
 return <Section title={<span className="inline-flex items-center gap-2"><Bot size={17}/> Uni — Licença e créditos</span>} actions={<BtnSecondary disabled={busy} onClick={()=>void load()}><RefreshCw size={14}/> Atualizar</BtnSecondary>}>
  <p className="mb-3 text-xs text-muted-foreground">Controle comercial exclusivo da Union World. O módulo deve ser ativado separadamente. Nenhum valor é cobrado pela simples configuração.</p>
  {error&&<p role="alert" className="mb-3 text-xs text-destructive">{error}</p>}{feedback&&<p role="status" className="mb-3 text-xs text-emerald-600">{feedback}</p>}
  {status&&<div className="space-y-3">
   <p className="text-sm">{!status.available?"Agente ainda indisponível na plataforma":status.enabled?"Módulo habilitado":"Módulo desabilitado"}</p>
   {usage&&<p className="text-xs text-muted-foreground">Consumo mensal: US$ {Number(usage.spent_usd).toFixed(4)} · Reservas: US$ {Number(usage.reserved_usd).toFixed(4)} · {usage.requests} consultas / {usage.web_calls} pesquisas</p>}
   <div className="grid gap-3 sm:grid-cols-3">{([["monthly_budget_usd","Orçamento mensal (US$)",0,500,.01],["daily_request_limit","Consultas por dia / usuário",1,500,1],["per_minute_limit","Consultas por minuto / usuário",1,30,1]] as const).map(([key,label,min,max,step])=><label key={key} className="space-y-1 text-xs font-medium"><span>{label}</span><input type="number" min={min} max={max} step={step} value={form[key]} onChange={e=>setForm(old=>({...old,[key]:Number(e.target.value)}))} disabled={busy} className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"/></label>)}</div>
   <div className="flex flex-wrap gap-4">{([["allow_advanced","Liberar modo avançado"],["allow_web_search","Liberar pesquisa de manuais"]] as const).map(([key,label])=><label key={key} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={form[key]} disabled={busy} onChange={e=>setForm(old=>({...old,[key]:e.target.checked}))}/>{label}</label>)}</div>
   <div className="flex justify-end"><BtnPrimary disabled={busy} onClick={()=>void save()}><Save size={15}/> Salvar limites</BtnPrimary></div>
  </div>}
 </Section>;
}
