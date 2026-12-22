import {LoadingState} from "@/shared/ui/admin/AdminFeedback";
import { CrmHelp } from "./CrmUi";
import { UserRound } from "lucide-react";
import { CrmSectionTabs } from "./CrmNavigation";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { AdminPage, Section, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { AdminSelect, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { useProgressiveItemsQuery } from "@/shared/application/useProgressivePageQuery";
import { formatPhone } from "@/shared/domain/formatters";
import {STATUS_TONE_CLASSES,type StatusTone} from "@/shared/domain/status-tone";
const lifecycleTones:Record<string,StatusTone>={new:"info",active:"success",recurring:"progress",at_risk:"warning",inactive:"neutral",unclassified:"neutral"};
const loyaltyTones:Record<string,StatusTone>={vip:"review",recurring:"progress",recent:"info",followup:"warning",reactivation:"danger",no_history:"neutral"};
const classes=[{value:"all",label:"Todas"},{value:"unclassified",label:"Não classificado"},{value:"new",label:"Novo"},{value:"active",label:"Ativo"},{value:"recurring",label:"Recorrente"},{value:"at_risk",label:"Em risco"},{value:"inactive",label:"Inativo"}];
const loyaltyOptions=[{value:"all",label:"Todos os perfis"},{value:"vip",label:"VIP sugerido"},{value:"recurring",label:"Recorrentes"},{value:"recent",label:"Recentes"},{value:"followup",label:"Acompanhar"},{value:"reactivation",label:"Possível reativação"},{value:"no_history",label:"Sem recebimento registrado"}];
type Row={loyalty_segment?:string;id:string;name:string;phone:string|null;whatsapp:string|null;is_active:boolean;lifecycle:string;owner_employee_id:string|null;owner_name:string|null;preferred_channel:string};
const channelLabels:Record<string,string>={unspecified:"Não informado",whatsapp:"WhatsApp",phone:"Telefone",email:"E-mail",none:"Não deseja contato"};
export function CrmPortfolioWorkspace({organizationId,onClose,onOpenCustomer}:{organizationId:string;onClose:()=>void;onOpenCustomer:(id:string)=>void}){
 const {user,activeOrganizationId,hasPermission}=useAuth();
 const enabled=!!user?.id&&activeOrganizationId===organizationId&&hasPermission("customers.view");
 const finance=enabled&&hasPermission("finance.receivables.view");
 const [loyalty,setLoyalty]=useState("all");const effectiveLoyalty=finance?loyalty:"all";
 const [name,setName]=useState("");const [search,setSearch]=useState("");const [owner,setOwner]=useState("all");const [classification,setClassification]=useState("all");const [registrationStatus,setRegistrationStatus]=useState("all");
 const showReactivation=()=>{if(!finance)return;setLoyalty("reactivation");setRegistrationStatus("active");setClassification("all");};
 useEffect(()=>{const t=window.setTimeout(()=>setSearch(name.trim().replace(/[%_,.():\\]/g," ")),300);return ()=>window.clearTimeout(t);},[name]);
 const owners=useQuery({queryKey:["crm-portfolio-owners",organizationId,user?.id],enabled,staleTime:60000,queryFn:async()=>{const {data,error}=await supabase.from("employees").select("id,full_name,profile_id,is_active").eq("organization_id",organizationId).eq("is_test",false).order("full_name").limit(500);if(error)throw error;return data||[];}});
 const mine=owners.data?.find(o=>o.profile_id===user?.id&&o.is_active);
 const q=useProgressiveItemsQuery({queryKey:["crm-portfolio",organizationId,user?.id,search,owner,classification,effectiveLoyalty,registrationStatus,1],pageSize:30,enabled,retry:false,queryFn:async(page)=>{
  const columns="id,name,phone,whatsapp,is_active,lifecycle,owner_employee_id,owner_name,preferred_channel";
  let req=supabase.from(effectiveLoyalty==="all"?"crm_customer_portfolio":"crm_customer_loyalty").select(effectiveLoyalty==="all"?columns:columns+",loyalty_segment",{count:"exact"}).eq("organization_id",organizationId);
  if(effectiveLoyalty!=="all")req=req.eq("loyalty_segment",effectiveLoyalty);
  if(search)req=req.ilike("name","%"+search+"%");
  if(owner==="none")req=req.is("owner_employee_id",null);else if(owner!=="all")req=req.eq("owner_employee_id",owner);
  if(classification!=="all")req=req.eq("lifecycle",classification);
  if(registrationStatus!=="all")req=req.eq("is_active",registrationStatus==="active");
  const {data,error,count}=await req.order("name").order("id").range((page-1)*30,page*30-1);if(error)throw error;return {items:(data||[]) as unknown as Row[],total:count||0};
 }});
 if(!enabled)return null;
 return <AdminPage open onClose={onClose} smoothMotion={false} breadcrumb="CRM" title="Carteira de clientes" subtitle="Acompanhe clientes e responsáveis comerciais" maxW="max-w-none" fullPage>
 <div className="min-w-0 space-y-4"><CrmSectionTabs/><Section title={<span className="inline-flex items-center gap-1">Filtros<CrmHelp label="Filtros">Perfis sugeridos pelos recebimentos. Não alteram a classificação manual nem autorizam contato. Cadastro inativo é diferente de cliente comercialmente inativo.</CrmHelp></span>} actions={mine?<BtnSecondary onClick={()=>setOwner(mine.id)}><UserRound size={15}/> Minha carteira</BtnSecondary>:undefined}>
 <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><label className="text-xs font-semibold text-muted-foreground">Cliente<input className={INPUT+" mt-1 w-full"} value={name} onChange={e=>setName(e.target.value)} maxLength={100}/></label><div><p className="mb-1 text-xs font-semibold text-muted-foreground">Responsável</p><AdminSelect ariaLabel="Responsável" value={owner} onValueChange={setOwner} options={[{value:"all",label:"Todos"},{value:"none",label:"Sem responsável"},...(owners.data||[]).map(o=>({value:o.id,label:o.full_name+(o.is_active?"":" (inativo)")}))]}/></div><div><p className="mb-1 text-xs font-semibold text-muted-foreground">Classificação</p><AdminSelect ariaLabel="Classificação" value={classification} onValueChange={setClassification} options={classes}/></div><div><p className="mb-1 text-xs font-semibold text-muted-foreground">Situação cadastral</p><AdminSelect ariaLabel="Situação cadastral" value={registrationStatus} onValueChange={setRegistrationStatus} options={[{value:"all",label:"Todos"},{value:"active",label:"Ativos"},{value:"inactive",label:"Inativos"}]}/></div></div>
 {finance&&<div className="mt-3 flex flex-wrap items-center gap-2"><BtnSecondary onClick={showReactivation}>Revisar reativação</BtnSecondary><span className="text-xs font-semibold text-muted-foreground">Fidelização:</span>{loyaltyOptions.map(x=><button type="button" key={x.value} aria-pressed={effectiveLoyalty===x.value} onClick={()=>setLoyalty(x.value)} className={"rounded-lg border px-3 py-2 text-xs "+(effectiveLoyalty===x.value?"border-primary bg-primary/10 font-semibold text-primary":"border-border text-muted-foreground")}>{x.label}</button>)}</div>}
 </Section><Section title={(q.data?.total??0)+" clientes"}>{q.isError?<p className="text-sm text-destructive">Não foi possível consultar a carteira.</p>:q.isPending?<LoadingState text="Consultando carteira..."/>:!q.data?.items.length?<p className="py-6 text-center text-sm text-muted-foreground">Nenhum cliente encontrado.</p>:<AdminProgressiveTable {...q.progressive} fadeBottom countLabel="clientes"><div className="overflow-x-auto"><table className="min-w-[720px] text-left"><thead><tr><th>Cliente</th><th>Telefone</th><th>Classificação</th><th>Responsável</th><th>Canal preferido</th><th>Ações</th></tr></thead><tbody>{q.data.items.map(r=><tr key={r.id}><td className="font-semibold">{r.name}{!r.is_active&&<span className={"mt-1 inline-block rounded-full border px-2 py-0.5 text-xs font-semibold "+STATUS_TONE_CLASSES.neutral.badge}>Cadastro inativo</span>}</td><td>{formatPhone(r.whatsapp||r.phone)||"—"}</td><td><span className={"inline-block rounded-full border px-2 py-0.5 text-xs font-semibold "+STATUS_TONE_CLASSES[lifecycleTones[r.lifecycle]||"neutral"].badge}>{classes.find(c=>c.value===r.lifecycle)?.label||"—"}</span>{r.loyalty_segment&&<p className="mt-1"><span className={"inline-block rounded-full border px-2 py-0.5 text-xs font-semibold "+STATUS_TONE_CLASSES[loyaltyTones[r.loyalty_segment]||"neutral"].badge}>{loyaltyOptions.find(o=>o.value===r.loyalty_segment)?.label}</span></p>}</td><td>{r.owner_name||(r.owner_employee_id?"Indisponível":"Sem responsável")}</td><td>{channelLabels[r.preferred_channel]||"—"}</td><td><BtnSecondary onClick={()=>onOpenCustomer(r.id)}>Abrir ficha</BtnSecondary></td></tr>)}</tbody></table></div></AdminProgressiveTable>}</Section></div></AdminPage>;
}
