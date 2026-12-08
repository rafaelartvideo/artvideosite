import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {Activity,AlertCircle,ArrowLeftRight,CheckCircle2,Clock3,MessageSquare,RefreshCw,Users} from "lucide-react";
import {CartesianGrid,Legend,Line,LineChart,ResponsiveContainer,Tooltip,XAxis,YAxis} from "recharts";
import {AdminButton,AdminCard} from "@/shared/ui/admin/AdminLayout";
import {TeamDailyNotesButton} from "@/features/whatsapp-channels/presentation/AttendanceDailyNotes";
import {futureOpportunitiesSummary} from "@/features/whatsapp-channels/infrastructure/future-opportunities.repository";
import {systemErrorMessage} from "@/shared/domain/error-message";
import {loadDashboardAttendances,loadDashboardAttendanceFollowups,type AttendanceDashboardData,type AttendanceAlert}
  from "../infrastructure/dashboard-attendances.repository";

type View="overview"|"operators"|"analytics"|"opportunities";
type InboxFilter="waiting"|"in_att"|"unanswered"|"unread"|"forwarded"|"finished";
type Props={
  organizationId:string;periodDays:number;
  visible:(key:string)=>boolean;onRestore:()=>void;
  onOpenInbox?:(filter:InboxFilter,conversationId?:string,operatorId?:string)=>void;
  onConfigureHours?:()=>void;
};
const number=(value:number|null|undefined)=>Number(value||0).toLocaleString("pt-BR");
const duration=(value:number|null|undefined)=>{
  if(value==null||!Number.isFinite(value))return "—";
  const n=Math.max(0,Math.round(value));
  return n>=60?Math.floor(n/60)+"h "+(n%60)+"min":n+"min";
};
const ratio=(n:number,total:number)=>total>0?Math.round(100*n/total)+"%":"—";
const waitingDuration=(value:string|null)=>{
  const delta=value?Math.max(0,Math.floor((Date.now()-Date.parse(value))/60000)):NaN;
  return Number.isFinite(delta)?duration(delta):"—";
};
function Panel({title,subtitle,children}:{
  title:string;subtitle?:string;children:React.ReactNode;
}){
  return <AdminCard className="min-w-0 p-4 sm:p-5">
    <div className="mb-4">
      <h3 className="text-sm font-bold text-foreground">{title}</h3>
      {subtitle&&<p className="mt-1 text-xs text-muted-foreground">{subtitle}</p>}
    </div>
    {children}
  </AdminCard>;
}
function Stat({title,value,detail,icon:Icon,tone="blue",onClick}:{
  title:string;value:string|number;detail:string;icon:typeof Activity;
  tone?:"blue"|"red"|"amber"|"green";onClick?:()=>void;
}){
  const tones={blue:"bg-blue-500/10 text-blue-600 dark:text-blue-400",
    red:"bg-red-500/10 text-red-600 dark:text-red-400",
    amber:"bg-amber-500/10 text-amber-700 dark:text-amber-300",
    green:"bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"};
  const card=<div className="flex min-h-28 items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 transition-colors hover:border-primary/30">
    <div className="min-w-0">
      <p className="text-xs font-semibold text-muted-foreground">{title}</p>
      <p className="mt-1 text-2xl font-extrabold tabular-nums text-foreground">{value}</p>
      <p className="mt-1 text-[11px] text-muted-foreground">{detail}</p>
    </div>
    <div className={"flex h-10 w-10 shrink-0 items-center justify-center rounded-xl "+tones[tone]}><Icon size={19}/></div>
  </div>;
  return onClick?<button type="button" onClick={onClick} className="min-w-0 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">{card}</button>
    :<div className="min-w-0">{card}</div>;
}
function Trend({values}:{values:AttendanceDashboardData["trend"]}){
  const rows=values.map(r=>({day:r.day.slice(8,10)+"/"+r.day.slice(5,7),
    novos:Number(r.opened||0),finalizados:Number(r.finished||0)}));
  if(!rows.length)return <p className="py-16 text-center text-xs text-muted-foreground">Nenhum protocolo no período.</p>;
  return <div className="h-[300px] w-full min-w-0">
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={rows} margin={{top:8,right:16,left:-24,bottom:8}}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)"/>
        <XAxis dataKey="day" minTickGap={16} tick={{fontSize:10,fill:"var(--muted-foreground)"}}/>
        <YAxis allowDecimals={false} tick={{fontSize:11,fill:"var(--muted-foreground)"}}/>
        <Tooltip contentStyle={{background:"var(--card)",color:"var(--card-foreground)",
          border:"1px solid var(--border)",borderRadius:9}}/>
        <Legend wrapperStyle={{fontSize:12}}/>
        <Line dataKey="novos" name="Novos" stroke="#0131CD" strokeWidth={2.5} dot={false} isAnimationActive={false}/>
        <Line dataKey="finalizados" name="Finalizados" stroke="#059669" strokeWidth={2.5} dot={false} isAnimationActive={false}/>
      </LineChart>
    </ResponsiveContainer>
  </div>;
}
function Bars({values,limit=12}:{
  values:Array<{name:string;total:number}>;limit?:number;
}){
  const rows=[...values].sort((a,b)=>b.total-a.total).slice(0,limit);
  if(!rows.length)return <p className="py-14 text-center text-xs text-muted-foreground">Sem registros no período.</p>;
  const largest=Math.max(1,...rows.map(r=>Number(r.total||0)));
  return <div className="max-h-[360px] space-y-4 overflow-y-auto">
    {rows.map((row,index)=><div key={row.name+"-"+index}>
      <div className="mb-1.5 flex items-center justify-between gap-3 text-xs">
        <span className="min-w-0 truncate font-semibold text-foreground" title={row.name}>{row.name}</span>
        <strong className="tabular-nums text-foreground">{number(row.total)}</strong>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary" style={{width:(100*row.total/largest)+"%"}}/>
      </div>
    </div>)}
  </div>;
}
function Queue({rows,limit,onOpenInbox}:{
  rows:AttendanceAlert[];limit:number;onOpenInbox?:Props["onOpenInbox"];
}){
  if(!rows.length)return <p className="py-14 text-center text-xs text-muted-foreground">Nenhum cliente aguardando resposta.</p>;
  return <div className="max-h-[360px] divide-y divide-border overflow-y-auto">
    {rows.map(row=>{
      const diff=row.waiting_since?(Date.now()-Date.parse(row.waiting_since))/60000:0;
      const paused=row.business_open_now===false;
      const effective=row.waiting_useful_minutes;
      const critical=!paused&&(effective??diff)>=limit;
      return <button key={row.conversation_id} type="button"
        onClick={()=>onOpenInbox?.(row.status==="waiting"?"waiting":"in_att",row.conversation_id)}
        className="flex w-full items-center justify-between gap-3 rounded-lg px-1 py-3 text-left hover:bg-muted/40">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-foreground">{row.contact_name||row.contact_phone||"Contato"}</p>
          <p className="mt-1 truncate text-[11px] text-muted-foreground">{row.operator_name+" · "+row.department_name}</p>
        </div>
        <span className="shrink-0 space-y-1 text-right">
          <span className={"inline-block rounded-md px-2 py-1 text-[11px] font-bold "+
            (paused?"bg-muted text-muted-foreground":critical?"bg-red-500/10 text-red-600 dark:text-red-400":
            "bg-amber-500/10 text-amber-700 dark:text-amber-300")}>
            {waitingDuration(row.waiting_since)} corridos
          </span>
          <span className="block text-[10px] text-muted-foreground">
            {effective!=null?duration(effective)+" úteis":"Útil: sem cobertura"}
          </span>
          {paused&&<span className="block text-[10px] font-bold text-blue-600 dark:text-blue-400">
            Fora do expediente · SLA pausado
          </span>}
        </span>
      </button>;
    })}
  </div>;
}
export function DashboardAttendances({organizationId,periodDays,visible,onRestore,onOpenInbox,onConfigureHours}:Props){
  const [view,setView]=useState<View>("overview");
  const [clockMode,setClockMode]=useState<"useful"|"elapsed">("useful");
  // Contagens indexadas sob demanda, sem varrer mensagens ou adicionar consultas ao Dashboard geral.
  const futureSummary=useQuery({
    queryKey:["dashboard","future-opportunities",organizationId],
    queryFn:()=>futureOpportunitiesSummary(organizationId),
    enabled:Boolean(organizationId&&view==="opportunities"),
    staleTime:300_000,refetchOnWindowFocus:false,retry:false,
  });
  // Só é montado quando o usuário abre esta subseção. Nenhuma consulta no Dashboard geral.
  const followups=useQuery({
    queryKey:["dashboard","attendance-followups",organizationId,periodDays],
    queryFn:({signal})=>loadDashboardAttendanceFollowups({organizationId,periodDays,signal}),
    enabled:Boolean(organizationId&&view==="analytics"&&visible("operations")),
    staleTime:300_000,refetchOnWindowFocus:false,retry:false,
  });
  const report=useQuery({
    queryKey:["dashboard","attendances",organizationId,periodDays],
    queryFn:({signal})=>loadDashboardAttendances({organizationId,periodDays,signal}),
    enabled:Boolean(organizationId),
    staleTime:90_000,refetchInterval:120_000,refetchIntervalInBackground:false,
    refetchOnWindowFocus:false,retry:false,
  });
  const data=report.data;
  if(report.isPending&&!data)return <div className="grid grid-cols-2 gap-4 lg:grid-cols-3" aria-label="Preparando dashboard de atendimentos">
    {Array.from({length:6},(_,i)=><div key={i} className="h-28 animate-pulse rounded-xl bg-muted"/>)}
  </div>;
  if(report.isError&&!data)return <AdminCard className="mx-auto flex min-h-64 max-w-2xl flex-col items-center justify-center gap-3 p-6 text-center">
    <AlertCircle className="text-destructive" size={24}/>
    <p className="font-bold text-foreground">Não foi possível consultar os atendimentos.</p>
    <p className="text-xs text-muted-foreground">{systemErrorMessage(report.error)}</p>
    <AdminButton size="sm" onClick={()=>void report.refetch()}>Tentar novamente</AdminButton>
  </AdminCard>;
  if(!data)return null;
  const m=data.metrics;
  const firstReply=clockMode==="useful"?m.avg_first_reply_minutes:m.avg_first_reply_elapsed_minutes;
  const handleTime=clockMode==="useful"?m.avg_handle_useful_minutes:m.avg_handle_minutes;
  const visibleCount=["metrics","trend","situation","attention","operators","departments","hours","operations"].filter(visible).length;
  if(visibleCount===0)return <AdminCard className="p-8 text-center">
    <p className="mb-3 font-semibold text-foreground">Nenhum painel selecionado nesta seção.</p>
    <AdminButton size="sm" onClick={onRestore}>Mostrar todos</AdminButton>
  </AdminCard>;
  const status:Array<{name:string;total:number;filter:InboxFilter;color:string}>=[
    {name:"Em atendimento",total:m.active,filter:"in_att",color:"#0131CD"},
    {name:"Aguardando",total:m.waiting,filter:"waiting",color:"#eab308"},
    {name:"Encaminhados",total:m.forwarded,filter:"forwarded",color:"#8b5cf6"},
    {name:"Finalizados atualmente",total:m.closed_total,filter:"finished",color:"#059669"},
  ];
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div role="tablist" aria-label="Painéis de atendimentos" className="inline-flex gap-1 rounded-lg border border-border bg-muted/30 p-1">
        {([["overview","Visão geral"],["operators","Operadores"],["analytics","Análises"],["opportunities","Oportunidades"]] as const).map(([id,label])=>
          <button key={id} type="button" role="tab" aria-selected={view===id} onClick={()=>setView(id)}
            className={"rounded-md px-3 py-2 text-xs font-bold "+(view===id?"bg-primary text-primary-foreground":"text-muted-foreground hover:bg-muted")}>
            {label}
          </button>)}
      </div>
      <div className="flex items-center gap-2">
        <span className="text-[11px] text-muted-foreground">WhatsApp Union · dados reais</span>
        <button type="button" aria-label="Atualizar indicadores" title="Atualizar indicadores"
          disabled={report.isFetching} onClick={()=>void report.refetch()}
          className="rounded-lg border border-border bg-card p-2 text-foreground hover:bg-muted disabled:opacity-50">
          <RefreshCw size={15} className={report.isFetching?"animate-spin":""}/>
        </button>
      </div>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-3">
      <div className="min-w-0">
        <p className="text-xs font-bold text-foreground">Medição dos tempos</p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">Tempo útil desconta períodos fechados; o tempo corrido mostra a espera completa.</p>
      </div>
      <div className="inline-flex gap-1 rounded-lg border border-border bg-muted/30 p-1">
        {([["useful","Tempo útil"],["elapsed","Tempo corrido"]] as const).map(([id,label])=>
          <button type="button" key={id} onClick={()=>setClockMode(id)}
            aria-pressed={clockMode===id}
            className={"rounded-md px-3 py-2 text-xs font-bold "+(clockMode===id?"bg-primary text-primary-foreground":"text-muted-foreground hover:bg-muted")}>
            {label}
          </button>)}
      </div>
    </div>
    {!data.company_calendar_configured&&<div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-amber-500/5 p-3">
      <p className="text-xs leading-5 text-amber-700 dark:text-amber-300">
        Expediente geral não configurado. Somente departamentos com horário próprio podem ter SLA útil válido;
        os demais ficam sem cobertura. Não foram presumidos horários.
      </p>
      {onConfigureHours&&<button type="button" onClick={onConfigureHours}
        className="rounded-lg border border-primary/30 px-3 py-2 text-xs font-bold text-primary hover:bg-primary/10">
        Configurar expediente
      </button>}
    </div>}
    {view==="overview"&&<>
      {visible("metrics")&&<div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-4">
        <Stat title="Em atendimento" value={number(m.active)} detail="Conversas ativas" icon={Activity} onClick={()=>onOpenInbox?.("in_att")}/>
        <Stat title="Aguardando" value={number(m.waiting)} detail="Na fila agora" icon={Clock3} tone="amber" onClick={()=>onOpenInbox?.("waiting")}/>
        <Stat title="Sem resposta" value={number(m.unanswered)} detail={"Há "+data.unanswered_after_minutes+" min ou mais"} icon={MessageSquare} tone="red" onClick={()=>onOpenInbox?.("unanswered")}/>
        <Stat title="Finalizados" value={number(m.closed_total)} detail="Conversas finalizadas" icon={CheckCircle2} tone="green" onClick={()=>onOpenInbox?.("finished")}/>
        <Stat title="Primeira resposta" value={duration(firstReply)} detail={clockMode==="useful"?"Média em tempo útil":"Média em tempo corrido"} icon={Clock3}/>
        <Stat title="Dentro do SLA útil" value={ratio(m.sla_met,m.sla_valid)}
          detail={"Até "+data.threshold_minutes+" min · "+number(m.sla_valid)+" respostas avaliáveis"} icon={CheckCircle2} tone="green"/>
        <Stat title="Atrasados no SLA" value={data.calendar_configured?number(data.unanswered_overdue_sla):"—"}
          detail="Pendências por tempo útil" icon={AlertCircle} tone="amber"/>
      </div>}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {visible("trend")&&<Panel title="Evolução dos atendimentos" subtitle="Novos protocolos x finalizados por dia">
          <Trend values={data.trend}/>
        </Panel>}
        {visible("situation")&&<Panel title="Distribuição por situação" subtitle="Fotografia atual das conversas">
          <div className="space-y-4">
            {status.map(row=><button key={row.name} type="button" onClick={()=>onOpenInbox?.(row.filter)}
              className="block w-full rounded-lg p-1 text-left hover:bg-muted/40">
              <div className="mb-1.5 flex justify-between text-xs">
                <span className="font-semibold text-foreground">{row.name}</span><strong className="text-foreground">{number(row.total)}</strong>
              </div>
              <div className="h-2.5 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full" style={{background:row.color,width:(100*row.total/Math.max(1,...status.map(s=>s.total)))+"%"}}/>
              </div>
            </button>)}
            <p className="text-[11px] text-muted-foreground">Encaminhados integra as conversas em atendimento; não deve ser somado às demais situações. Finalizados reflete o estado atual, enquanto Análises apresenta as finalizações no período.</p>
          </div>
        </Panel>}
        {visible("attention")&&<Panel title="Clientes que precisam de atenção" subtitle={"Fila e sem resposta há "+data.unanswered_after_minutes+" min ou mais"}>
          <Queue rows={data.attention} limit={data.threshold_minutes} onOpenInbox={onOpenInbox}/>
        </Panel>}
        {visible("operators")&&<Panel title="Carga de trabalho" subtitle="Conversas ativas por operador">
          <Bars values={data.operators.filter(o=>o.active>0).map(o=>({name:o.name,total:o.active}))}/>
          <button type="button" onClick={()=>setView("operators")} className="mt-4 text-xs font-bold text-primary hover:underline">Ver desempenho da equipe</button>
        </Panel>}
      </div>
    </>}
    {view==="opportunities"&&<Panel title="Oportunidades futuras dos atendimentos"
      subtitle="Interesses por situação; acesse Atendimentos → Oportunidades futuras para consultar e atualizar os contatos.">
      {futureSummary.isLoading?<p className="py-8 text-sm text-muted-foreground">Calculando oportunidades...</p>
        :futureSummary.isError?<p role="alert" className="py-6 text-xs text-destructive">
          {systemErrorMessage(futureSummary.error,"Não foi possível consultar oportunidades.")}
        </p>:<div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {([
            ["waiting","Aguardando","text-amber-700 dark:text-amber-300"],
            ["available","Serviço disponível","text-emerald-700 dark:text-emerald-300"],
            ["contacted","Contato realizado","text-blue-700 dark:text-blue-300"],
            ["converted","Convertidas em OS","text-primary"],
            ["lost","Sem conversão","text-muted-foreground"],
          ] as const).map(([key,label,tone])=><div key={key} className="rounded-xl border border-border p-4">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className={"mt-2 text-2xl font-black tabular-nums "+tone}>{futureSummary.data?.[key]||0}</p>
          </div>)}
        </div>}
      <p className="mt-4 text-xs text-muted-foreground">
        Serviços com nome idêntico ao catálogo podem ser sinalizados como disponíveis quando ativados. Nenhuma mensagem é enviada automaticamente.
      </p>
    </Panel>}
    {view==="operators"&&<>
      {visible("operators")&&<Panel title="Desempenho dos operadores" subtitle="Protocolos atribuídos no período; sem contagem artificial de mensagens">
        {data.operators.length===0?<p className="py-14 text-center text-xs text-muted-foreground">Nenhum operador no período.</p>
        :<div className="max-h-[520px] overflow-auto">
          <table className="w-full min-w-[730px] border-collapse text-left text-xs">
            <thead className="sticky top-0 bg-card text-muted-foreground"><tr>
              {["Operador","Ativos","Recebidos","Finalizados","1ª resposta","Em escala","SLA","Notas"].map(h=><th key={h} className="border-b border-border px-3 py-3 font-semibold">{h}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-border">{data.operators.map(o=><tr key={o.id} className="hover:bg-muted/30">
              <td className="px-3 py-3"><button type="button" onClick={()=>onOpenInbox?.("in_att",undefined,o.id)} className="font-semibold text-primary hover:underline">{o.name}</button></td>
              <td className="px-3 py-3 tabular-nums">{number(o.active)}</td>
              <td className="px-3 py-3 tabular-nums">{number(o.opened)}</td>
              <td className="px-3 py-3 tabular-nums">{number(o.finished)}</td>
              <td className="px-3 py-3 tabular-nums">{duration(clockMode==="useful"?o.avg_first_reply_minutes:o.avg_first_reply_elapsed_minutes)}</td>
              <td className="px-3 py-3 tabular-nums">{duration(o.avg_personal_schedule_minutes)}</td>
              <td className="px-3 py-3 tabular-nums">{ratio(o.within_sla,o.answered)}</td>
            <td className="px-3 py-3 text-right"><TeamDailyNotesButton organizationId={organizationId} operatorId={o.id} operatorName={o.name} compact/></td>
            </tr>)}</tbody>
          </table>
        </div>}
      </Panel>}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {visible("operators")&&<Panel title="Carga atual por operador"><Bars values={data.operators.map(o=>({name:o.name,total:o.active}))}/></Panel>}
        {visible("operations")&&<Panel title="Critérios de medição">
          <p className="text-sm leading-6 text-muted-foreground">
            A primeira resposta começa na primeira mensagem efetivamente recebida do cliente e termina
            na primeira mensagem humana posterior enviada pelo Union. O SLA de {data.threshold_minutes} minutos
            desconta os intervalos fechados. A autoria da resposta só é atribuída quando há ID autenticado
            do remetente: mensagens anteriores a esse registro não são atribuídas ao responsável atual.
            O tempo até a finalização inclui somente protocolos encerrados. A escala individual é
            configurada separadamente; o SLA oficial segue o calendário da empresa ou departamento.
            Em escala usa a jornada cadastrada do operador, quando existe; o SLA oficial não muda.
            O volume de mensagens não é utilizado como ranking de produtividade.
          </p>
        </Panel>}
      </div>
    </>}
    {view==="analytics"&&<>
      {visible("operations")&&<div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Stat title="Novos protocolos" value={number(m.opened)} detail="Abertos no período" icon={MessageSquare}/>
        <Stat title="Finalizações no período" value={number(m.finished)} detail="Protocolos encerrados" icon={CheckCircle2} tone="green"/>
        <Stat title="Duração média" value={duration(handleTime)} detail={clockMode==="useful"?"Expediente efetivo":"Tempo corrido até encerrar"} icon={Clock3}/>
        <Stat title="Encaminhamentos" value={number(m.transfers)} detail="Transferências do período" icon={ArrowLeftRight}/>
        <Stat title="Clientes que retornaram" value={number(data.recurrent_contacts)} detail="Possuem protocolo anterior" icon={Users}/>
        <Stat title="Reaberturas" value={number(m.reopened)} detail="Eventos do período" icon={RefreshCw}/>
        <Stat title="Recebidos fora do expediente" value={data.calendar_configured?number(m.received_outside_hours):"—"}
          detail="Primeiro contato fora do horário" icon={Clock3} tone="amber"/>
        <Stat title="Não lidas" value={number(m.unread)} detail="Conversas agora" icon={MessageSquare} onClick={()=>onOpenInbox?.("unread")}/>
        <Stat title="Espera média na fila" value={duration(clockMode==="useful"
          ?m.queue_avg_useful_minutes:m.queue_avg_elapsed_minutes)}
          detail={clockMode==="useful"?"Fila: tempo útil":"Fila: tempo corrido"} icon={Clock3} tone="amber"/>
        <Stat title="Espera sem resposta" value={duration(clockMode==="useful"
          ?m.pending_reply_avg_useful_minutes:m.pending_reply_avg_elapsed_minutes)}
          detail={clockMode==="useful"?"Média útil atual":"Média corrida atual"} icon={MessageSquare} tone="amber"/>
        <Stat title="Fila fora do SLA" value={data.calendar_configured?number(m.queue_overdue_useful):"—"}
          detail="Atraso medido por tempo útil" icon={AlertCircle} tone="red"/>
      </div>}
      {visible("operations")&&<Panel title="Tempo entre respostas" subtitle="Agrupa mensagens consecutivas do cliente antes da próxima resposta humana">
        {followups.isPending&&!followups.data
          ?<div className="h-24 animate-pulse rounded-lg bg-muted" aria-label="Calculando tempo entre respostas"/>
          :followups.isError&&!followups.data
            ?<p className="text-xs text-destructive">Não foi possível consultar os tempos entre respostas.</p>
            :followups.data&&<div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat title="Resposta seguinte" value={duration(clockMode==="useful"
                ?followups.data.avg_followup_useful_minutes
                :followups.data.avg_followup_elapsed_minutes)}
                detail={clockMode==="useful"?"Média útil":"Média corrida"} icon={Clock3}/>
              <Stat title="SLA entre respostas" value={ratio(followups.data.sla_met,followups.data.sla_valid)}
                detail={number(followups.data.sla_valid)+" medidos"} icon={CheckCircle2} tone="green"/>
              <Stat title="Ciclos respondidos" value={number(followups.data.responded)}
                detail="Após a primeira resposta" icon={MessageSquare}/>
              <Stat title="Ainda aguardando" value={number(followups.data.unresolved)}
                detail="Ciclos em protocolos abertos" icon={Clock3} tone="amber"/>
            </div>}
        {followups.data&&<p className="mt-3 text-xs text-muted-foreground">
          {number(followups.data.unscored)} ciclo(s) sem calendário válido ficaram fora do SLA útil.
          Esta análise é carregada somente ao abrir a aba Análises.
        </p>}
      </Panel>}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {visible("hours")&&<Panel title="Horários de maior movimento" subtitle="Aberturas por hora local">
          <Bars limit={24} values={data.hours.map(h=>({name:String(h.hour).padStart(2,"0")+":00",total:h.total}))}/>
        </Panel>}
        {visible("departments")&&<Panel title="Atendimentos por departamento" subtitle="Protocolos abertos no período">
          <Bars values={data.departments}/>
        </Panel>}
      </div>
    </>}
    {Number(m.invalid_reply_times||0)>0&&<div className="flex gap-2 rounded-lg border border-amber-500/25 bg-amber-500/5 p-3 text-xs text-amber-700 dark:text-amber-300">
      <AlertCircle size={17} className="shrink-0"/>
      {number(m.invalid_reply_times)} registros antigos possuem resposta anterior à abertura do protocolo.
      A medição atual utiliza as mensagens reais, e não esse horário incorreto.
    </div>}
    <p className="text-[11px] leading-5 text-muted-foreground">
      {number(m.unscored_without_calendar)} resposta(s) sem calendário válido para toda a espera ficaram fora do SLA útil.
      Dados exclusivos do WhatsApp Union. Situação atual e métricas históricas são diferentes.
      Atualização automática a cada 2 minutos apenas enquanto esta subseção estiver aberta.
      Não realiza consultas no histórico de mensagens nem no SAC Digital antigo.
    </p>
  </div>;
}
