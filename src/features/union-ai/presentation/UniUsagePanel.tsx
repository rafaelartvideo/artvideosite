import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { BtnSecondary, Section } from "@/shared/ui/admin/AdminLayout";
import { invokeUni } from "../infrastructure/uni-client";
import { budgetState, formatUsd } from "../domain/format-usd.mjs";
const usd=(n:unknown)=>formatUsd(n);
type UserUsage={user_id:string;name?:string|null;requests:number;transcriptions?:number;cost_usd:number;web_calls:number};
type Report={monthly_budget_usd:number;usage:{spent_usd:number;reserved_usd:number;unconfirmed_usd?:number;transcriptions?:number;input_tokens?:number;output_tokens?:number;requests:number;web_calls:number;embedding_tokens?:number;index_jobs?:number;by_user:UserUsage[];by_channel?:{channel:string;requests:number;cost_usd:number}[];by_tool?:{tool:string;uses:number;users:number}[];by_model?:{model:string;purpose:string;requests:number;cost_usd:number}[];speeches?:number;voice_sessions?:number;voice_seconds?:number;by_kind?:KindUsage[];by_month?:{month:string;requests:number;cost_usd:number}[]}};
type KindUsage={kind:string;model:string;requests:number;cost_usd:number;input_tokens:number;cached_tokens:number;output_tokens:number;audio_input_tokens:number;audio_output_tokens:number;seconds:number;estimated_usd:number};
const n=(value:unknown)=>Number(value||0).toLocaleString("pt-BR");
const PURPOSES:Record<string,string>={chat:"conversa",transcribe:"ditado",index:"indexação",speech:"leitura em voz",realtime:"conversa por voz"};
const CHANNELS:Record<string,string>={crm_web:"CRM web",mobile:"Aplicativo",whatsapp:"WhatsApp",pbx:"PABX"};
export function UniUsagePanel({organizationId}:{organizationId:string}){
 const [report,setReport]=useState<Report|null>(null);
 const [error,setError]=useState("");
 const [busy,setBusy]=useState(false);
 const generation=useRef(0);
 const refresh=async()=>{
  const id=++generation.current;setBusy(true);setError("");
  try{const result=await invokeUni({action:"uni_usage",organization_id:organizationId});if(id===generation.current)setReport(result);}
  catch(e){if(id===generation.current)setError(e instanceof Error?e.message:"Consumo indisponível.");}
  finally{if(id===generation.current)setBusy(false);}
 };
 useEffect(()=>{setReport(null);void refresh();return()=>{generation.current++;};},[organizationId]);
 const state=report?budgetState(report.monthly_budget_usd,report.usage.spent_usd+report.usage.reserved_usd):"ok";
 return <Section title="Consumo do agente Uni" actions={<BtnSecondary disabled={busy} onClick={()=>void refresh()}><RefreshCw size={14}/> Atualizar</BtnSecondary>}>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {!report&&busy?<p className="text-sm text-muted-foreground">Preparando consumo…</p>:null}
  {report&&<div className="space-y-4">
   {state!=="ok"&&<p role="alert" className={"rounded-lg border px-3 py-2 text-sm "+(state==="blocked"?"border-destructive/40 bg-destructive/10 text-destructive":"border-amber-500/40 bg-amber-500/10 text-foreground")}>{state==="blocked"?"Sem saldo no orçamento do mês: novas consultas do Uni estão bloqueadas.":"O Uni já usou 80% ou mais do orçamento deste mês."}</p>}
   <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[["Gasto",usd(report.usage.spent_usd)],["Reservas pendentes",usd(report.usage.reserved_usd)],["Limite contratado",usd(report.monthly_budget_usd)],["Consultas / pesquisas",String(report.usage.requests)+" / "+String(report.usage.web_calls)]].map(([label,value])=><div key={label} className="rounded-lg border border-border p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-lg font-bold tabular-nums">{value}</p></div>)}</div>
   <p className="text-xs text-muted-foreground">A Union define o limite comercial. As reservas pendentes são consideradas no bloqueio de consumo; após 24 horas sem confirmação do provedor, entram como gasto não confirmado. Os valores são em dólar e calculados pelo consumo informado pelo provedor. A leitura de documentos tem controle próprio e não entra neste limite.</p>
   <p className="text-xs text-muted-foreground">Tokens de entrada: {Number(report.usage.input_tokens||0).toLocaleString("pt-BR")} · de saída: {Number(report.usage.output_tokens||0).toLocaleString("pt-BR")} · Transcrições de voz: {report.usage.transcriptions??0} · Não confirmado: {usd(report.usage.unconfirmed_usd)}</p>
   {report.usage.embedding_tokens!==undefined&&<p className="text-xs text-muted-foreground">Tokens de busca semântica: {Number(report.usage.embedding_tokens).toLocaleString("pt-BR")} · Indexações contabilizadas: {report.usage.index_jobs??0}</p>}
   <div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr className="border-b border-border"><th className="p-2">Funcionário</th><th className="p-2 text-right">Consultas</th><th className="p-2 text-right">Ditado</th><th className="p-2 text-right">Pesquisas</th><th className="p-2 text-right">Custo</th></tr></thead><tbody>{report.usage.by_user.map(u=><tr key={u.user_id} className="border-b border-border"><td className="p-2">{u.name||<span className="font-mono">{u.user_id}</span>}</td><td className="p-2 text-right">{u.requests}</td><td className="p-2 text-right">{u.transcriptions??0}</td><td className="p-2 text-right">{u.web_calls}</td><td className="p-2 text-right">{usd(u.cost_usd)}</td></tr>)}</tbody></table></div>
   {!!report.usage.by_channel?.length&&<p className="text-xs text-muted-foreground">Por canal: {report.usage.by_channel.map(c=>`${CHANNELS[c.channel]||c.channel} ${c.requests} (${usd(c.cost_usd)})`).join(" · ")}</p>}
   {!!report.usage.by_kind?.length&&<div className="overflow-x-auto"><table className="w-full min-w-[40rem] text-left text-xs" aria-label="Custo por modalidade e modelo"><thead><tr className="border-b border-border">{["Modalidade","Modelo","Pedidos","Tokens de texto (entrada / cache / saída)","Tokens de áudio (entrada / saída)","Duração","Custo","Estimado"].map((h,i)=><th key={h} className={"p-2"+(i>1?" text-right":"")}>{h}</th>)}</tr></thead>
    <tbody>{report.usage.by_kind.map(k=><tr key={k.kind+k.model} className="border-b border-border"><td className="p-2">{PURPOSES[k.kind]||k.kind}</td><td className="p-2">{k.model}</td><td className="p-2 text-right">{k.requests}</td><td className="p-2 text-right">{n(k.input_tokens)} / {n(k.cached_tokens)} / {n(k.output_tokens)}</td><td className="p-2 text-right">{n(k.audio_input_tokens)} / {n(k.audio_output_tokens)}</td><td className="p-2 text-right">{k.seconds?Math.ceil(k.seconds/60)+" min":"—"}</td><td className="p-2 text-right">{usd(k.cost_usd)}</td><td className="p-2 text-right">{k.estimated_usd?usd(k.estimated_usd):"—"}</td></tr>)}</tbody></table></div>}
   {report.usage.voice_sessions!==undefined&&<p className="text-xs text-muted-foreground">Leituras em voz: {report.usage.speeches??0} · Conversas por voz: {report.usage.voice_sessions} ({Math.ceil((report.usage.voice_seconds??0)/60)} min)</p>}
   {!!report.usage.by_month?.length&&<p className="text-xs text-muted-foreground">Histórico mensal: {report.usage.by_month.map(m=>`${m.month} · ${m.requests} (${usd(m.cost_usd)})`).join(" · ")}</p>}
   {!report.usage.by_kind?.length&&!!report.usage.by_model?.length&&<p className="text-xs text-muted-foreground">Por modelo: {report.usage.by_model.map(m=>`${m.model} · ${PURPOSES[m.purpose]||m.purpose} ${m.requests} (${usd(m.cost_usd)})`).join(" · ")}</p>}
   {!!report.usage.by_tool?.length&&<div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr className="border-b border-border"><th className="p-2">Ferramenta</th><th className="p-2 text-right">Usos</th><th className="p-2 text-right">Funcionários</th></tr></thead><tbody>{report.usage.by_tool.map(t=><tr key={t.tool} className="border-b border-border"><td className="p-2 font-mono">{t.tool}</td><td className="p-2 text-right">{t.uses}</td><td className="p-2 text-right">{t.users}</td></tr>)}</tbody></table></div>}
  </div>}
 </Section>;
}
