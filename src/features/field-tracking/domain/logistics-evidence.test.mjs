import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const sql=readFileSync(new URL("../../../../supabase/migrations-archive/20261130004905_logistics_private_evidence.sql",import.meta.url),"utf8");
const listing=readFileSync(new URL("../../../../supabase/migrations-archive/20261130004937_logistics_evidence_listing.sql",import.meta.url),"utf8");
const repo=readFileSync(new URL("../infrastructure/logistics-evidence.repository.ts",import.meta.url),"utf8");
const ui=readFileSync(new URL("../presentation/LogisticsEvidence.tsx",import.meta.url),"utf8");
test("private evidence uses assigned job RLS and immutable uploader path",()=>{
 assert.match(sql,/false,5242880/);assert.match(sql,/j.status='arrived'/);assert.match(sql,/split_part\(p_name,'\/',3\)=\(select auth.uid\(\)\)::text/);
 assert.match(sql,/logistics_evidence_no_anon/);assert.match(sql,/logistics_evidence_no_overwrite/);assert.match(sql,/logistics_evidence_no_delete/);
 assert.match(listing,/security invoker/);assert.match(listing,/private.logistics_evidence_access\(o.name,false\)/);
});
test("evidence UI uses existing viewer and captured signature without public URLs",()=>{
 assert.match(repo,/upsert:false/);assert.match(repo,/createSignedUrl\(path,300\)/);assert.doesNotMatch(repo,/getPublicUrl/);
 assert.match(ui,/<OrderImageLightbox/);assert.match(ui,/<SignaturePad/);assert.match(ui,/!accepted\|\|!ink/);assert.match(ui,/enabled:open/);
});
