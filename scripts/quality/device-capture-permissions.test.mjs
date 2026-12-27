import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const edge = readFileSync("supabase/functions/device-capture/index.ts", "utf8");
const migration = readFileSync("supabase/migrations/20261223212640_service_type_warranty_service.sql", "utf8");

test("captura pelo celular: a permissão vem do banco e nunca de leitura direta de overrides", () => {
  assert.ok(edge.includes('admin.rpc("check_device_capture_permission_v1"'));
  assert.ok(!edge.includes('"user_permission_overrides"'), "uma linha de override com is_allowed=false não pode virar concessão");
  assert.ok(!edge.includes('from("role_permissions")'));
  assert.ok(!edge.includes("async function activeMember"));
});

test("captura pelo celular: sessão, contexto e dono continuam validados com a permissão efetiva", () => {
  assert.ok(edge.includes("canUseCapture(admin, session, session.created_by)"), "cada chamada do celular reavalia o criador da sessão");
  assert.ok(edge.includes("canUseCapture(admin, session, user.id)"));
  assert.ok(edge.includes('"orders.create"') && edge.includes('"orders.edit"'));
});

test("RPC de permissão: nega explicitamente, exige membro ativo e só o service role executa", () => {
  assert.ok(migration.includes("check_device_capture_permission_v1"));
  assert.ok(migration.includes("private.has_effective_organization_permission(p_organization_id, p_permission_key)"));
  assert.ok(migration.includes("m.status = 'active'") && migration.includes("p.is_active") && migration.includes("o.status = 'active'"));
  assert.match(migration, /revoke all on function public\.check_device_capture_permission_v1\(uuid, uuid, text\) from public, anon, authenticated;/);
  assert.match(migration, /grant execute on function public\.check_device_capture_permission_v1\(uuid, uuid, text\) to service_role;/);
});
