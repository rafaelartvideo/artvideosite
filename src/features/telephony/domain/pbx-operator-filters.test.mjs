import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";
const read=p=>readFileSync(new URL("../../../../"+p,import.meta.url),"utf8");
test("operator filters use server pagination and preserve pending calls after a return",async()=>{
 const ui=read("src/features/telephony/presentation/UnionPbxOperatorWorkspace.tsx");
 assert.ok((await transformWithEsbuild(ui,"UnionPbxOperatorWorkspace.tsx",{loader:"tsx"})).code);
 assert.match(ui, /\["nao_retornadas","Não retornadas"\]/);
 assert.match(ui, /\["sem_cadastro","Sem cadastro"\]/);
 assert.match(ui, /rpc\("pbx_operator_filtered_calls_v1"/);
 assert.equal((ui.match(/<PendingAttempts count=\{row\.attempts\}/g)||[]).length,2);
 assert.match(ui,/recentFilter!=="sem_cadastro"&&recentFilter!=="nao_retornadas"/);
});
test("database groups normalized inbound missed calls only until answered outbound and excludes saved registrations",()=>{
 const sql=read("supabase/migrations/20261216120641_pbx_operator_filtered_calls.sql");
 assert.match(sql,/security invoker/i);
 assert.match(sql,/private\.pbx_has_permission\(p_org,'pbx.view'\)/);
 assert.match(sql,/c\.organization_id=p_org/);
 assert.match(sql,/c\.call_outcome in \('unanswered','queue_unanswered'\)/);
 assert.match(sql,/c\.direction='outbound' and c\.call_outcome='answered'/);
 assert.match(sql,/count\(\*\) over\(partition by c\.number_key\)/);
 assert.match(sql,/where p_filter='unregistered' or rn=1/);
 assert.match(sql,/not i\.registered/);
 assert.match(sql,/public\.customers/);
 assert.match(sql,/public\.pbx_contacts/);
 assert.match(sql,/offset \(p_page::bigint-1\)\*25 limit 25/);
});