import { useEffect, useRef, useState } from "react";
import { Save, RefreshCw } from "lucide-react";
import { UniMark } from "./UniBrand";
import { useAuth } from "@/lib/auth";
import { BtnPrimary, BtnSecondary, Section } from "@/shared/ui/admin/AdminLayout";
import { FSelect } from "@/shared/ui/admin/AdminFormControls";
import { ConfirmDialog } from "@/shared/ui/admin/AdminFeedback";
import { invokeUni } from "../infrastructure/uni-client";
import { formatUsd } from "../domain/format-usd.mjs";
import { COLUMN_FEATURES, DEFAULT_LIMITS, UniFeatureToggles, UniLimitFields, type UniCatalog, type UniLimits } from "./UniLicenseFields";

type License=UniLimits&{allow_advanced:boolean;allow_web_search:boolean;plan_key:string|null;features:Record<string,boolean>};
export type UniPlan={key:string;name:string;features:Record<string,boolean>;limits:Partial<UniLimits>;is_active:boolean};
type Loaded={enabled:boolean;available:boolean;plans:UniPlan[];plansAvailable:boolean;catalog:UniCatalog|null;audit:{event:string;created_at:string}[]};
const empty:License={...DEFAULT_LIMITS,allow_advanced:false,allow_web_search:false,plan_key:null,features:{}};
const AUDIT_LABELS:Record<string,string>={license_changed:"Licença alterada pela Union",company_rules_changed:"Regras alteradas pela empresa"};
// Só os campos do contrato voltam para o servidor.
const read=(row:any):License=>row?Object.fromEntries(Object.entries(empty).map(([key,fallback])=>[key,row[key]??fallback])) as License:empty;

export function UniPlatformCompanyPanel({organizationId}:{organizationId:string}){
 const {activeOrganizationId,organizations,hasPermission}=useAuth();
 const platform=organizations.find(o=>o.organization_id===activeOrganizationId&&o.is_platform_operator&&o.is_direct_member);
 const allowed=Boolean(platform&&hasPermission("platform.management.manage")&&hasPermission("organizations.modules.manage"));
 const [form,setForm]=useState<License>(empty);
 const [status,setStatus]=useState<Loaded|null>(null);
 const [usage,setUsage]=useState<{spent_usd:number;reserved_usd:number;requests:number;web_calls:number;voice_sessions?:number;voice_seconds?:number}|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[feedback,setFeedback]=useState(""),[confirming,setConfirming]=useState(false);
 const generation=useRef(0),lock=useRef(false);
 const base={organization_id:activeOrganizationId,target_organization_id:organizationId};
 const load=async()=>{
  if(!allowed)return;
  const id=++generation.current;setBusy(true);setError("");
  try{
   const data=await invokeUni({action:"uni_platform_status",...base});
   if(id!==generation.current)return;
   setStatus({enabled:data.enabled,available:data.available,plans:data.plans||[],plansAvailable:data.plans_available===true,catalog:data.catalog||null,audit:data.audit||[]});
   setForm(read(data.entitlement));
   const report=await invokeUni({action:"uni_platform_usage",...base});
   if(id===generation.current)setUsage(report.usage);
  }catch(e){if(id===generation.current)setError(e instanceof Error?e.message:"Licenciamento indisponível.");}
  finally{if(id===generation.current)setBusy(false);}
 };
 useEffect(()=>{setForm(empty);setStatus(null);setUsage(null);setFeedback("");setConfirming(false);lock.current=false;if(allowed)void load();return()=>{generation.current++;};},[allowed,activeOrganizationId,organizationId]);
 const save=async()=>{
  setConfirming(false);
  if(!allowed||!status||busy||lock.current)return;
  lock.current=true;const id=generation.current;setBusy(true);setError("");setFeedback("");
  // Plano, recursos e voz só seguem quando o banco já tem essas colunas.
  const {plan_key,features,voice_monthly_minutes,voice_max_session_seconds,voice_max_idle_seconds,voice_max_concurrent,...core}=form;
  const full=status.plansAvailable?{plan_key,features,voice_monthly_minutes,voice_max_session_seconds,voice_max_idle_seconds,voice_max_concurrent}:{};
  try{await invokeUni({action:"uni_platform_configure",...base,...core,...full});if(id===generation.current){setFeedback("Licença salva.");await load();}}
  catch(e){if(id===generation.current)setError(e instanceof Error?e.message:"Falha ao salvar a licença.");}
  finally{lock.current=false;if(id===generation.current)setBusy(false);}
 };
 if(!allowed)return null;
 const plan=status?.plans.find(p=>p.key===form.plan_key);
 const value=(key:string)=>COLUMN_FEATURES[key]?form[COLUMN_FEATURES[key]]:form.features[key]??plan?.features?.[key]??status?.catalog?.features.find(f=>f.key===key)?.included??false;
 // Aplicar um plano traz os limites dele e descarta as exceções; depois dá para ajustar só esta empresa.
 const applyPlan=(key:string)=>{
  const next=status?.plans.find(p=>p.key===key);
  setForm(old=>next?{...old,...next.limits,plan_key:key,features:{},allow_advanced:next.features?.advanced_models===true,allow_web_search:next.features?.web_search===true}:{...old,plan_key:null});
 };
 return <Section title={<span className="inline-flex items-center gap-2"><UniMark size={17}/> Uni — Licença e créditos</span>} actions={<BtnSecondary disabled={busy} onClick={()=>void load()}><RefreshCw size={14}/> Atualizar</BtnSecondary>}>
  <p className="mb-3 text-xs text-muted-foreground">Controle comercial exclusivo da Union World. O módulo deve ser ativado separadamente. Nenhum valor é cobrado pela simples configuração.</p>
  {error&&<p role="alert" className="mb-3 text-xs text-destructive">{error}</p>}{feedback&&<p role="status" className="mb-3 text-xs text-emerald-600">{feedback}</p>}
  {!status&&busy&&<p role="status" className="text-sm text-muted-foreground">Carregando licença...</p>}
  {status&&<div className="space-y-4">
   <p className="text-sm">{!status.available?"Agente ainda indisponível na plataforma":status.enabled?"Módulo habilitado":"Módulo desabilitado"}</p>
   {usage&&<p className="text-xs text-muted-foreground">Consumo do mês: {formatUsd(usage.spent_usd)} · Reservas: {formatUsd(usage.reserved_usd)} · {usage.requests} consultas / {usage.web_calls} pesquisas · {usage.voice_sessions??0} conversas por voz ({Math.ceil((usage.voice_seconds??0)/60)} min)</p>}
   {status.plansAvailable&&<div className="max-w-xs"><FSelect label="Plano comercial" value={form.plan_key||""} disabled={busy} onChange={(e:any)=>applyPlan(e.target.value)}
     options={[{value:"",label:"Sem plano (ajuste individual)"},...status.plans.filter(p=>p.is_active||p.key===form.plan_key).map(p=>({value:p.key,label:p.name}))]}/></div>}
   <UniLimitFields value={form} disabled={busy} voice={status.plansAvailable} onChange={next=>setForm(old=>({...old,...next}))}/>
   {status.catalog&&<UniFeatureToggles catalog={status.plansAvailable?status.catalog:{...status.catalog,features:status.catalog.features.filter(f=>COLUMN_FEATURES[f.key])}} value={value} disabled={busy}
     overridden={key=>Boolean(plan)&&!COLUMN_FEATURES[key]&&key in form.features}
     onChange={(key,enabled)=>setForm(old=>COLUMN_FEATURES[key]?{...old,[COLUMN_FEATURES[key]]:enabled}:{...old,features:{...old.features,[key]:enabled}})}
     onReset={key=>setForm(old=>{const {[key]:_removed,...features}=old.features;return {...old,features};})}/>}
   {!!status.audit.length&&<ul className="space-y-1 text-xs text-muted-foreground" aria-label="Alterações recentes">{status.audit.map((entry,i)=><li key={i}>{new Date(entry.created_at).toLocaleString("pt-BR")} · {AUDIT_LABELS[entry.event]||entry.event}</li>)}</ul>}
   <div className="flex justify-end"><BtnPrimary disabled={busy} onClick={()=>setConfirming(true)}><Save size={15}/> Salvar licença</BtnPrimary></div>
  </div>}
  {confirming&&<ConfirmDialog title="Salvar licença" confirmLabel="Salvar" busyLabel="Salvando..." tone="primary" message="Os novos limites e recursos passam a valer imediatamente para a empresa selecionada." onConfirm={()=>void save()} onCancel={()=>setConfirming(false)}/>}
 </Section>;
}
