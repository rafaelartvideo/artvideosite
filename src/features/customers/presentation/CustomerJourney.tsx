import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { Section } from "@/shared/ui/admin/AdminLayout";
import { formatDateTime } from "@/shared/domain/formatters";

type EventKind = "cadastro" | "os" | "orcamento" | "venda" | "financeiro" | "fiscal" | "whatsapp" | "solicitacao" | "agenda" | "equipamento" | "atividade" | "lead" | "negocio";
type JourneyEvent = { key: string; kind: EventKind; at: string; label: string; detail?: string; orderId?: string };
type Result = { data: any[] | null; error: unknown };
type Source = { label: string; load: () => PromiseLike<Result>; map: (row: any) => JourneyEvent[] };
const labels: Record<EventKind,string> = {cadastro:"Cadastro",os:"Ordens de serviço",orcamento:"Orçamentos",venda:"Vendas",financeiro:"Financeiro",fiscal:"Fiscal",whatsapp:"WhatsApp",solicitacao:"Solicitações",agenda:"Agendamentos",equipamento:"Equipamentos",atividade:"Atividades comerciais",lead:"Leads comerciais",negocio:"Negócios comerciais"};
import {STATUS_TONE_CLASSES,type StatusTone} from "@/shared/domain/status-tone";
const kindTones:Record<EventKind,StatusTone>={cadastro:"neutral",os:"progress",orcamento:"warning",venda:"success",financeiro:"success",fiscal:"neutral",whatsapp:"success",solicitacao:"warning",agenda:"progress",equipamento:"neutral",atividade:"warning",lead:"review",negocio:"review"};
const LIMIT = 50;
function event(kind: EventKind, id: string, suffix: string, at: string | null, label: string, detail?: string, orderId?: string): JourneyEvent[] {
  return at && Number.isFinite(Date.parse(at)) ? [{key:kind+":"+id+":"+suffix,kind,at,label,detail,orderId}] : [];
}
function money(value: unknown) {
  return value == null || !Number.isFinite(Number(value)) ? undefined : Number(value).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
}
async function loadJourney(org: string, entityId: string, customerId: string | null) {
  const sources: Source[] = [
    {label:"Pós-venda",load:()=>supabase.from("crm_followup_feedback").select("source_id,source_kind,status,recommendation_score,satisfaction_score,updated_at").eq("organization_id",org).eq("entity_id",entityId).order("updated_at",{ascending:false}).limit(LIMIT),map:r=>event("atividade",r.source_id,r.source_kind+":feedback",r.updated_at,"Pós-venda: "+(({pending:"Pendente",no_response:"Sem resposta",resolved:"Concluído",issue:"Problema relatado",skipped:"Dispensado"} as Record<string,string>)[r.status]||r.status),[r.recommendation_score==null?null:"Recomendação "+r.recommendation_score+"/10",r.satisfaction_score==null?null:"Satisfação "+r.satisfaction_score+"/5"].filter(Boolean).join(" · "),r.source_kind==="os"?r.source_id:undefined)},
    {label:"Negócios comerciais",load:()=>supabase.from("crm_deal_stage_events").select("id,stage,previous_stage,stage_label,created_at,deal:crm_deals(title)").eq("organization_id",org).eq("entity_id",entityId).order("created_at",{ascending:false}).limit(LIMIT),map:r=>event("negocio",r.id,"stage",r.created_at,r.previous_stage?"Negócio: etapa alterada":"Negócio criado",[r.deal?.title,r.stage_label||({qualified:"Qualificação",proposal:"Proposta",negotiation:"Negociação",won:"Ganho",lost:"Perdido"} as Record<string,string>)[r.stage]||r.stage].filter(Boolean).join(" · "))},
    {label:"Leads comerciais",load:()=>supabase.from("crm_manual_leads").select("id,interest,created_at,converted_at").eq("organization_id",org).eq("customer_entity_id",entityId).order("converted_at",{ascending:false}).limit(LIMIT),map:r=>[
      ...event("lead",r.id,"created",r.created_at,"Lead registrado",r.interest),
      ...event("lead",r.id,"converted",r.converted_at,"Lead vinculado ao cliente",r.interest)
    ]},
    {label:"Atividades comerciais",load:()=>supabase.from("crm_customer_activities").select("id,title,created_at,updated_at,status").eq("organization_id",org).eq("entity_id",entityId).order("created_at",{ascending:false}).limit(LIMIT),map:r=>[
      ...event("atividade",r.id,"created",r.created_at,"Atividade registrada",r.title),
      ...(r.status==="completed"||r.status==="cancelled"?event("atividade",r.id,r.status,r.updated_at,r.status==="completed"?"Atividade concluída":"Atividade cancelada",r.title):[])
    ]},
    {label:"Financeiro",load:()=>supabase.from("financial_entries").select("id,created_at,entry_type,original_amount").eq("organization_id",org).eq("counterpart_entity_id",entityId).order("created_at",{ascending:false}).limit(LIMIT),map:r=>event("financeiro",r.id,"created",r.created_at,"Lançamento financeiro registrado",money(r.original_amount))},
  ];
  if(customerId) sources.push(
    {label:"Ordens de serviço",load:()=>supabase.from("service_orders").select("id,os_number,created_at,completed_at,cancelled_at").eq("organization_id",org).eq("customer_id",customerId).order("created_at",{ascending:false}).limit(LIMIT),map:r=>[
      ...event("os",r.id,"created",r.created_at,"OS "+r.os_number+" aberta",undefined,r.id),
      ...event("os",r.id,"completed",r.completed_at,"OS "+r.os_number+" concluída",undefined,r.id),
      ...event("os",r.id,"cancelled",r.cancelled_at,"OS "+r.os_number+" cancelada",undefined,r.id)]},
    {label:"Orçamentos de serviço",load:()=>supabase.from("quote_requests").select("id,protocol,created_at").eq("organization_id",org).eq("customer_id",customerId).order("created_at",{ascending:false}).limit(LIMIT),map:r=>event("orcamento",r.id,"service",r.created_at,"Orçamento de serviço "+(r.protocol||"registrado"))},
    {label:"Propostas comerciais",load:()=>supabase.from("sales_proposals").select("id,proposal_number,created_at,total_amount,converted_at").eq("organization_id",org).eq("customer_id",customerId).order("created_at",{ascending:false}).limit(LIMIT),map:r=>[
      ...event("orcamento",r.id,"proposal",r.created_at,"Proposta "+r.proposal_number+" criada",money(r.total_amount)),
      ...event("orcamento",r.id,"converted",r.converted_at,"Proposta "+r.proposal_number+" convertida")]},
    {label:"Pedidos de venda",load:()=>supabase.from("sales_orders").select("id,order_number,created_at,total_amount,cancelled_at,fulfilled_at").eq("organization_id",org).eq("customer_id",customerId).order("created_at",{ascending:false}).limit(LIMIT),map:r=>[
      ...event("venda",r.id,"order",r.created_at,"Pedido "+r.order_number+" registrado",money(r.total_amount)),
      ...event("venda",r.id,"cancelled",r.cancelled_at,"Pedido "+r.order_number+" cancelado"),
      ...event("venda",r.id,"fulfilled",r.fulfilled_at,"Pedido "+r.order_number+" entregue")]},
    {label:"PDV",load:()=>supabase.from("pdv_sales").select("id,sale_number,sold_at,total_amount,cancelled_at").eq("organization_id",org).eq("customer_id",customerId).order("sold_at",{ascending:false}).limit(LIMIT),map:r=>[
      ...event("venda",r.id,"pdv",r.sold_at,"Venda PDV "+r.sale_number,money(r.total_amount)),
      ...event("venda",r.id,"pdv_cancelled",r.cancelled_at,"Venda PDV "+r.sale_number+" cancelada")]},
    {label:"Fiscal",load:()=>supabase.from("fiscal_documents").select("id,created_at,document_type").eq("organization_id",org).eq("customer_id",customerId).order("created_at",{ascending:false}).limit(LIMIT),map:r=>event("fiscal",r.id,"created",r.created_at,"Documento fiscal registrado")},
    {label:"Agendamentos",load:()=>supabase.from("appointments").select("id,created_at,appointment_date,start_time,service_order_id").eq("organization_id",org).eq("customer_id",customerId).order("created_at",{ascending:false}).limit(LIMIT),map:r=>event("agenda",r.id,"created",r.created_at,"Agendamento registrado",r.appointment_date?String(r.appointment_date).split("-").reverse().join("/")+(r.start_time?" · "+String(r.start_time).slice(0,5):""):undefined,r.service_order_id||undefined)},
    {label:"Equipamentos",load:()=>supabase.from("customer_equipments").select("id,created_at,equipment_type_name,equipment_brand_name,equipment_model_name").eq("organization_id",org).eq("customer_id",customerId).order("created_at",{ascending:false}).limit(LIMIT),map:r=>event("equipamento",r.id,"created",r.created_at,"Equipamento cadastrado",[r.equipment_type_name,r.equipment_brand_name,r.equipment_model_name].filter(Boolean).join(" · ")||undefined)},
    {label:"Solicitações",load:()=>supabase.from("customer_requests").select("id,created_at").eq("organization_id",org).eq("customer_id",customerId).order("created_at",{ascending:false}).limit(LIMIT),map:r=>event("solicitacao",r.id,"created",r.created_at,"Solicitação registrada")}
  );
  const results = await Promise.allSettled(sources.map(async source=>{
    const result=await source.load();
    if(result.error) throw result.error;
    return {events:(result.data||[]).flatMap(source.map),truncated:(result.data||[]).length===LIMIT};
  }));
  const events: JourneyEvent[]=[];
  const unavailable: string[]=[];
  let limited=false;
  results.forEach((result,i)=>{
    if(result.status==="fulfilled"){events.push(...result.value.events);limited ||= result.value.truncated;}
    else unavailable.push(sources[i].label);
  });
  // Use explicit OS links only; matching a phone number alone may reveal another person's history.
  const orderIds=[...new Set(events.flatMap(e=>e.kind==="os"&&e.orderId?[e.orderId]:[]))];
  if(orderIds.length){
    try{
      const {data,error}=await supabase.from("service_order_quote_proposals").select("id,service_order_id,status,version,created_at,updated_at,rejection_reason").eq("organization_id",org).in("service_order_id",orderIds).order("updated_at",{ascending:false}).limit(LIMIT);
      if(error)throw error;
      limited ||= (data||[]).length===LIMIT;
      const quoteLabels:Record<string,string>={draft:"Rascunho",awaiting_approval:"Aguardando aprovação",approved:"Aprovado",rejected:"Rejeitado",renegotiation:"Em renegociação"};
      for(const q of data||[]){
        events.push(...event("orcamento",q.id,"os_quote_created",q.created_at,"Orçamento de OS criado",undefined,q.service_order_id));
        events.push(...event("orcamento",q.id,"os_quote_current",q.updated_at,"Orçamento de OS: "+(quoteLabels[q.status]||q.status),["Situação atual · versão "+q.version,q.status==="rejected"?q.rejection_reason:null].filter(Boolean).join(" · "),q.service_order_id));
      }
    }catch{unavailable.push("Orçamentos de OS");}
    try{
      const {data,error}=await supabase.from("union_whatsapp_order_contacts").select("id,service_order_id,conversation_id,created_at").eq("organization_id",org).in("service_order_id",orderIds).order("created_at",{ascending:false}).limit(LIMIT);
      if(error) throw error;
      limited ||= (data||[]).length===LIMIT;
      events.push(...(data||[]).flatMap(r=>event("whatsapp",r.id,"linked",r.created_at,"Contato de WhatsApp vinculado à OS",undefined,r.service_order_id)));
      const conversationIds=[...new Set((data||[]).flatMap(r=>r.conversation_id?[r.conversation_id]:[]))];
      if(conversationIds.length){
        const protocols=await supabase.from("union_whatsapp_protocols").select("id,protocol_number,opened_at,closed_at,conversation_id").eq("organization_id",org).in("conversation_id",conversationIds).order("opened_at",{ascending:false}).limit(LIMIT);
        if(protocols.error)throw protocols.error;
        limited ||= (protocols.data||[]).length===LIMIT;
        // Only events on the explicitly linked conversation, after the OS link exists.
        const linkedAt=new Map<string,number>();
        for(const link of data||[]){if(!link.conversation_id)continue;const at=Date.parse(link.created_at);if(Number.isFinite(at))linkedAt.set(link.conversation_id,Math.min(linkedAt.get(link.conversation_id)??at,at));}
        for(const p of protocols.data||[]){
          const since=linkedAt.get(p.conversation_id);
          if(since===undefined||Date.parse(p.opened_at)<since)continue;
          events.push(...event("whatsapp",p.id,"opened",p.opened_at,"Atendimento "+(p.protocol_number||"")+" iniciado"),...event("whatsapp",p.id,"closed",p.closed_at,"Atendimento "+(p.protocol_number||"")+" encerrado"));
        }
      }
    }catch{unavailable.push("WhatsApp");}
  }
  return {events,unavailable,limited};
}
export function CustomerJourney({organizationId,entityId,customerId,createdAt,onOpenOrder}:{organizationId:string;entityId:string;customerId:string|null;createdAt:string;onOpenOrder?:(id:string,customerId?:string)=>void}){
  const [filter,setFilter]=useState<EventKind|"all">("all");
  const [visible,setVisible]=useState(15);
  const query=useQuery({queryKey:["crm-journey",organizationId,entityId,customerId],queryFn:()=>loadJourney(organizationId,entityId,customerId),enabled:!!organizationId&&!!entityId,staleTime:30_000,retry:false});
  const events=[...event("cadastro",entityId,"created",createdAt,"Cadastro criado"),...(query.data?.events||[])].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)||a.key.localeCompare(b.key));
  const filtered=events.filter(e=>filter==="all"||e.kind===filter);
  return <Section title="Jornada do cliente">
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">Histórico vinculado ao cadastro, conforme as permissões dos módulos. Até 50 registros recentes por origem.</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar jornada">
        {(["all",...Object.keys(labels)] as (EventKind|"all")[]).map(k=><button key={k} type="button" aria-pressed={filter===k} onClick={()=>{setFilter(k);setVisible(15);}} className={"inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold "+(filter===k?"border-primary bg-primary/10 text-primary":"border-border text-muted-foreground hover:text-foreground")}>{k!=="all"&&<span className={"size-2 rounded-full "+STATUS_TONE_CLASSES[kindTones[k]].dot}/>}{k==="all"?"Todos":labels[k]}</button>)}
      </div>
      {query.isPending&&<p className="text-xs text-muted-foreground" role="status">Consultando histórico vinculado…</p>}
      {query.isError&&<p className="text-sm text-destructive" role="alert">Não foi possível consultar o histórico.</p>}
      {!!query.data?.unavailable.length&&<p className="text-xs text-muted-foreground">Origens não consultadas: {query.data.unavailable.join(", ")}.</p>}
      {query.data?.limited&&<p className="text-xs text-muted-foreground">Algumas origens atingiram o limite desta visualização.</p>}
      {!query.isPending&&!filtered.length&&<p className="py-5 text-center text-sm text-muted-foreground">Nenhum evento disponível neste filtro.</p>}
      <ol className="space-y-0 border-l border-border pl-4">
        {filtered.slice(0,visible).map(e=><li key={e.key} className="relative border-b border-border/60 py-3 last:border-0">
          <span className={"absolute -left-[21px] top-5 size-2.5 rounded-full border border-background "+STATUS_TONE_CLASSES[kindTones[e.kind]].dot} aria-hidden="true"/>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0"><p className={"text-xs font-medium "+STATUS_TONE_CLASSES[kindTones[e.kind]].text}>{labels[e.kind]}</p><p className="text-sm font-semibold text-foreground">{e.label}</p>{e.detail&&<p className="text-xs text-muted-foreground">{e.detail}</p>}</div>
            <div className="text-right"><p className="text-xs text-muted-foreground">{formatDateTime(e.at,"—")}</p>{e.orderId&&onOpenOrder&&<button type="button" className="text-xs font-semibold text-primary hover:underline" onClick={()=>onOpenOrder(e.orderId!,customerId||undefined)}>Abrir OS</button>}</div>
          </div>
        </li>)}
      </ol>
      {visible<filtered.length&&<button type="button" className="mx-auto block rounded-lg border border-border px-4 py-2 text-sm font-semibold text-primary" onClick={()=>setVisible(n=>n+15)}>Mostrar mais</button>}
    </div>
  </Section>;
}
