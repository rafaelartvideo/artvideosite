import { useEffect, useRef, useState } from "react";
import { RefreshCw, Save, Users } from "lucide-react";
import { AdminButton, AdminDialog, BtnPrimary, BtnSecondary, Section } from "@/shared/ui/admin/AdminLayout";
import { FInput, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { invokeUni } from "../infrastructure/uni-client";
import { formatUsd } from "../domain/format-usd.mjs";

type Feature={key:string;label:string;group:string;licensed:boolean};
type Rules={disabled:string[];users:Record<string,string[]>;limits:Record<string,number>};
type Data={features:Feature[];members:{id:string;name:string}[];contracted:{monthly_budget_usd:number;daily_request_limit:number|null;voice_monthly_minutes:number}};
const LIMITS:[keyof Data["contracted"],string,number][]=[["monthly_budget_usd","Orçamento interno (US$)",.01],["daily_request_limit","Pedidos por dia / funcionário",1],["voice_monthly_minutes","Minutos de voz por mês",1]];
const normalize=(rules:any):Rules=>({disabled:rules?.disabled||[],users:rules?.users||{},limits:rules?.limits||{}});

/** Administrador da empresa: restringe o que foi contratado e define quem usa. Nunca amplia. */
export function UniAccessPanel({organizationId}:{organizationId:string}){
 const [data,setData]=useState<Data|null>(null),[rules,setRules]=useState<Rules>(normalize(null));
 const [error,setError]=useState(""),[feedback,setFeedback]=useState(""),[busy,setBusy]=useState(false);
 const [choosing,setChoosing]=useState<Feature|null>(null),[chosen,setChosen]=useState<string[]>([]);
 const generation=useRef(0);
 const load=async()=>{
  const id=++generation.current;setBusy(true);setError("");
  try{
   const result=await invokeUni({action:"uni_company_rules_get",organization_id:organizationId});
   if(id!==generation.current)return;
   setData(result);setRules(normalize(result.rules));
  }catch(e){if(id===generation.current)setError(e instanceof Error?e.message:"Regras indisponíveis.");}
  finally{if(id===generation.current)setBusy(false);}
 };
 useEffect(()=>{setData(null);setFeedback("");setChoosing(null);void load();return()=>{generation.current++;};},[organizationId]);
 const save=async()=>{
  if(!data||busy)return;
  const id=generation.current;setBusy(true);setError("");setFeedback("");
  try{
   const result=await invokeUni({action:"uni_company_rules_save",organization_id:organizationId,rules});
   if(id===generation.current){setRules(normalize(result.rules));setFeedback("Regras salvas.");}
  }catch(e){if(id===generation.current)setError(e instanceof Error?e.message:"Não foi possível salvar as regras.");}
  finally{if(id===generation.current)setBusy(false);}
 };
 const choose=(feature:Feature)=>{setChoosing(feature);setChosen(rules.users[feature.key]??(data?.members.map(m=>m.id)||[]));};
 const applyChoice=(everyone:boolean)=>{
  if(!choosing)return;
  setRules(old=>{const users={...old.users};if(everyone)delete users[choosing.key];else users[choosing.key]=chosen;return {...old,users};});
  setChoosing(null);
 };
 const licensed=data?.features.filter(f=>f.licensed)||[],missing=data?.features.filter(f=>!f.licensed)||[];
 const who=(key:string)=>{const list=rules.users[key];return !list?"Todos":list.length===1?"1 funcionário":`${list.length} funcionários`;};
 return <Section title="Acesso ao Uni na empresa" actions={<BtnSecondary disabled={busy} onClick={()=>void load()}><RefreshCw size={14}/> Atualizar</BtnSecondary>}>
  <p className="mb-3 text-xs text-muted-foreground">Restrinja os recursos contratados e escolha quem usa cada um. O acesso ao módulo continua dependendo das permissões do cargo.</p>
  {error&&<p role="alert" className="mb-3 text-sm text-destructive">{error}</p>}{feedback&&<p role="status" className="mb-3 text-sm text-emerald-600">{feedback}</p>}
  {!data&&busy&&<p role="status" className="text-sm text-muted-foreground">Carregando regras...</p>}
  {data&&<div className="space-y-4">
   <ul className="divide-y divide-border rounded-lg border border-border">{licensed.map(feature=>{
    const enabled=!rules.disabled.includes(feature.key);
    return <li key={feature.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
     <FToggle label={feature.label} checked={enabled} disabled={busy} onChange={on=>setRules(old=>({...old,disabled:on?old.disabled.filter(k=>k!==feature.key):[...old.disabled,feature.key]}))}/>
     <AdminButton variant="ghost" size="sm" disabled={busy||!enabled} title={`Quem usa: ${feature.label}`} onClick={()=>choose(feature)}><Users size={14}/> {who(feature.key)}</AdminButton>
    </li>;
   })}</ul>
   {!!missing.length&&<p className="text-xs text-muted-foreground">Não contratados: {missing.map(f=>f.label).join(" · ")}.</p>}
   <div className="grid gap-3 sm:grid-cols-3">{LIMITS.map(([key,label,step])=>{
    const contracted=data.contracted[key];
    return <FInput key={key} label={label} type="number" min={0} step={step} disabled={busy} value={rules.limits[key]??""}
     hint={contracted==null?undefined:`Contratado: ${key==="monthly_budget_usd"?formatUsd(contracted):contracted}. Vazio usa o contratado.`}
     onChange={(e:any)=>{const raw=e.target.value;setRules(old=>{const limits={...old.limits};if(raw==="")delete limits[key];else limits[key]=Number(raw);return {...old,limits};});}}/>;
   })}</div>
   <div className="flex justify-end"><BtnPrimary disabled={busy} onClick={()=>void save()}><Save size={15}/> Salvar regras</BtnPrimary></div>
  </div>}
  {choosing&&data&&<AdminDialog open onClose={()=>setChoosing(null)} title={`Quem usa: ${choosing.label}`} className="max-w-md"
    footer={<div className="flex w-full flex-wrap justify-end gap-2"><BtnSecondary onClick={()=>applyChoice(true)}>Liberar para todos</BtnSecondary><BtnPrimary onClick={()=>applyChoice(false)}>Somente os marcados ({chosen.length})</BtnPrimary></div>}>
   <ul className="space-y-1">{data.members.map(member=><li key={member.id}><label className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
    <input type="checkbox" checked={chosen.includes(member.id)} onChange={e=>setChosen(old=>e.target.checked?[...old,member.id]:old.filter(id=>id!==member.id))}/>{member.name}</label></li>)}</ul>
  </AdminDialog>}
 </Section>;
}
