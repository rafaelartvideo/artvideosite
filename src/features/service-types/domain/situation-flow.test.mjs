import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {flowEvents,flowEnabled,isFlowSituation} from "./situation-flow.mjs";
const read=p=>readFileSync(p,"utf8");
test("configuração por atendimento herda o legado somente enquanto não há escolha explícita",()=>{
 assert.equal(flowEnabled({},true),true);
 assert.equal(flowEnabled({situation_flow:{enabled:false}},true),false);
 assert.equal(flowEnabled({situation_flow:{enabled:true}},false),true);
 const type={situation_flow:{enabled:true,events:{solved:"ready",completed:"closed",delivered:null}}};
 assert.equal(isFlowSituation(type,{id:"ready"},false),true);
 assert.equal(isFlowSituation(type,{id:"manual"},false),false);
 assert.equal(isFlowSituation(type,{id:"legacy",automation_key:"assessment"},false),true);
 assert.equal(isFlowSituation({...type,situation_flow:{...type.situation_flow,enabled:false}},{id:"ready"},true),false);
});
test("eventos possuem explicações e configuração gravada no atendimento",()=>{
 assert.equal(flowEvents.length,new Set(flowEvents.map(e=>e[0])).size);
 for(const [key,label,description] of flowEvents){assert.ok(key&&label&&description);}
 const ui=read("src/features/service-types/presentation/ServiceTypeSituationFlow.tsx");
 const panel=read("src/features/service-types/presentation/ServiceTypesAdminPanel.tsx");
 assert.match(ui,/<CrmHelp label=\{String\(label\)\}/);
 assert.match(ui,/Não alterar situação/);
 assert.match(ui,/Restaurar padrão/);
 assert.match(panel,/situation_flow:\{\.\.\.situationFlow,enabled:flowEnabled/);
 assert.match(panel,/<ServiceTypeSituationFlow/);
 assert.match(panel,/queryKeys\.orders\.all/);
 const region=read("src/features/orders/presentation/OrderAutomaticFlowSettings.tsx");
 assert.doesNotMatch(region,/onAutomaticChange|Automatizar situações da OS/);
});
test("banco resolve eventos por atendimento, protege referências e encerra histórico",()=>{
 const sql=read("supabase/migrations/20261217195500_service_type_situation_flow.sql");
 const extended=read("supabase/migrations/20261217213000_service_type_flow_event_separation.sql");
 for(const [key] of flowEvents)assert.ok((sql+extended).includes("'"+key+"'"),key);
 assert.match(extended,/private\.special_order_flow_target/);
 assert.match(extended,/private\.active_order_exit_kind/);
 assert.match(extended,/zz_order_flow_from_part_request/);
 assert.match(extended,/zz_order_flow_from_displacement/);
 assert.match(extended,/diagnosis_recorded/);
 assert.match(extended,/return_classified/);
 assert.equal(flowEvents.length,32);
 assert.match(sql,/new\.situation_flow->'events'/);
 assert.match(sql,/s\.organization_id=new\.organization_id and s\.is_active/);
 assert.match(sql,/private\.guard_configured_flow_situation/);
 assert.match(sql,/private\.order_type_flow_target\(p_new\.organization_id,p_new\.service_type_id,'completed','completed'\)/);
 assert.match(sql,/private\.order_type_flow_target\(p_new\.organization_id,p_new\.service_type_id,'cancelled','cancelled'\)/);
 assert.match(sql,/public\.create_service_order_return_v1/);
 assert.match(sql,/public\.reopen_service_order_as_new_v2/);
 assert.match(sql,/new\.completed_at,new\.cancelled_at/);
 assert.doesNotMatch(sql,/disable trigger|update public\.service_orders set completed_at|delete from public\.service_orders/i);
});

test("conclusão financeira aceita apenas a situação automática prevista no fluxo",()=>{
 const sql=read("supabase/migrations/20261217212000_fix_order_completion_automatic_situation.sql");
 const completion=sql.split("if current_setting('app.complete_service_order',true)='true' then")[1].split("\n  if old.cancelled_at is not null then")[0];
 assert.match(completion,/new\.situation_id is distinct from old\.situation_id/);
 assert.match(completion,/new\.completed_at is null/);
 assert.match(completion,/new\.situation_id is distinct from private\.order_flow_lifecycle_target\(old,new\)/);
 assert.equal((completion.match(/-'status_id'-'situation_id'-'completed_at'/g)||[]).length,2);
 assert.match(completion,/A conclusão só pode alterar os campos financeiros da OS/);
 assert.match(completion,/old\.is_solved is not true/);
 assert.doesNotMatch(completion,/-'diagnosis'|-'solution'|-'organization_id'/);
});


test("fluxo usa situações cadastradas com SLA e modal padrão, com ativo no header",()=>{
 const ui=read("src/features/service-types/presentation/ServiceTypeSituationFlow.tsx");
 const panel=read("src/features/service-types/presentation/ServiceTypesAdminPanel.tsx");
 const standard=read("src/features/order-situations/presentation/OSSituationsView.tsx");
 const fields=read("src/features/order-situations/presentation/OrderSituationFields.tsx");
 assert.match(ui,/label:optionLabel\(s\)/);
 assert.match(ui,/formatDurationHours\(Number\(hours\)\)/);
 assert.match(ui,/title="Nova situação"/);
 assert.match(ui,/hours:form.hours===""\?null:Number\(form.hours\)/);
 assert.doesNotMatch(ui,/newEvent===key/);
 for(const source of [ui,standard]){assert.match(source,/<OrderSituationFields/);assert.match(source,/headerActions=\{<FToggle label="Ativa"/);}
 assert.match(fields,/<FHoursInput label="Prazo SLA \(horas\)"/);
 assert.match(panel,/onLinkSla=\{canManageSla\?/);
 assert.match(panel,/headerActions=\{<FToggle label="Ativo"/);
});
