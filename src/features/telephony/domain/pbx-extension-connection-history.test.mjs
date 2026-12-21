import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const read = path => readFileSync(path,"utf8");
test("ramais: histórico separado do login CRM, visível no funcionário e dashboard",()=>{
 const registration=read("src/features/registrations/presentation/RegistrationDetails.tsx");
 const dashboard=read("src/features/dashboard/presentation/DashboardPbx.tsx");
 const history=read("src/features/telephony/presentation/PbxConnectionHistory.tsx");
 assert.match(registration, /<RegistrationLoginHistory/);
 assert.match(registration, /<PbxConnectionHistory[^>]*employeeId=\{selected\.legacy_employee_id\}/);
 assert.match(dashboard, /<PbxConnectionHistory[^>]*periodDays=\{periodDays\}/);
 assert.match(history, /pbx_extension_connection_history_v1/);
 assert.match(history, /refetchInterval:600_000/);
 assert.match(history, /Telemetria interrompida/);
 assert.match(history, /pbx_presence_revision/);
 assert.match(history, /setInterval\(\(\)=>setNow\(Date\.now\(\)\),1000\)/);
});
test("ramais: ingestão assinada, isolamento e duração sem telemetria não confirmada",()=>{
 const edge=read("supabase/functions/union-pbx-agent/index.ts");
 const agent=read("scripts/union-pbx-agent/agent.py");
 const dir="supabase/migrations";
 const file=readdirSync(dir).find(x=>x.endsWith("_pbx_event_driven_presence.sql"));
 assert.ok(file);
 const sql=read(dir+"/"+file);
 assert.match(edge,/pbx_record_extension_presence_v1/);
 assert.ok(edge.indexOf("if(admission?.allowed!==true)")<edge.indexOf("pbx_record_extension_presence_v1"));
 assert.match(agent,/report_extension_presence/);
 assert.doesNotMatch(agent,/extension_presence_snapshot\(config/);
 assert.match(agent,/parse_extension_presence\(strip_ansi\(asterisk\("pjsip show contacts"\)\)/);
 assert.match(sql,/e\.organization_id=a\.organization_id/);
 assert.match(sql,/grant execute on function public\.pbx_record_extension_presence_v1\(uuid,bigint,jsonb\) to service_role/);
 assert.match(sql,/and \(p_employee is null or h\.employee_id=p_employee\)/);
 assert.match(sql,/ended_at=s\.last_confirmed_at,end_reason='gap'/);
 assert.match(sql,/least\(counted_until,p_to\)-greatest\(connected_at,p_from\)/);
});
