import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=path=>readFileSync(path,"utf8");
test("catálogo Uni consulta a licença separada e não disponibiliza chat em desenvolvimento",()=>{
 const edge=read("supabase/functions/union-ai-text/index.ts");
 const page=read("src/features/union-ai/presentation/UnionAiToolPage.tsx");
 assert.ok(edge.includes('.eq("organization_id",organizationId).eq("module_key","uni").maybeSingle()'));
 assert.ok(edge.includes('.eq("key","uni").maybeSingle()'));
 assert.ok(edge.includes('uniModule.data?.is_enabled===true&&uniSystem.data?.is_active===true'));
 assert.ok(edge.indexOf('if(authError||!user)')<edge.indexOf('const [uniModule,uniSystem]'));
 assert.ok(edge.indexOf('if(memberError||!member)')<edge.indexOf('const [uniModule,uniSystem]'));
 assert.ok(edge.includes('release:"development"'));
 assert.ok(page.includes('report.organization_id===activeOrganizationId&&report.agents?.map'));
 assert.ok(page.includes('Em desenvolvimento'));
});
