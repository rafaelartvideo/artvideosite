import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

const read = path => readFileSync(path, "utf8");
const feature = "src/features/orders/";
const migration = read("supabase/migrations/20261228123610_order_history_manual_only.sql");

test("CRM: o histórico é exclusivamente manual, inclusive contador e cache do workspace", () => {
  const repository = read(feature + "infrastructure/orders.repository.ts");
  const hook = read(feature + "application/useOrderHistory.ts");
  const detail = read(feature + "application/useOrderDetails.ts");
  const page = read(feature + "presentation/OrderHistoryPage.tsx");
  assert.match(repository, /\.eq\("entry_source", "manual"\)/);
  assert.match(repository, /entry_source: "manual"/);
  assert.match(hook, /item\.entry_source === "manual"/);
  assert.match(detail, /note\.entry_source === "manual"/);
  assert.doesNotMatch(hook, /statusHistory|equipmentReceivedAt|equipmentReceivedBy/);
  assert.doesNotMatch(page, /loadWorkItemsForOrder|activityEntries|label: "Sistema"/);
  assert.match(page, /item\.type === "note"/);
  assert.match(page, /<BtnPrimary onClick=\{\(\) => \{ history\.setText\(""\); history\.setModalOpen\(true\); \}\}[^>]*>Novo/);
  assert.match(page, /onClick=\{history\.submit\}/);
});

test("nenhum fluxo automático do frontend usa o produtor de registros manuais", () => {
  for (const name of readdirSync(feature + "application")) {
    if (!name.endsWith(".ts") || name === "useOrderHistory.ts") continue;
    assert.doesNotMatch(read(feature + "application/" + name), /createServiceOrderHistoryNote/, name);
  }
});

test("banco: dados antigos preservados, novas escritas exigem origem explícita e acesso ao histórico", () => {
  assert.match(migration, /alter column entry_source drop default/);
  assert.match(migration, /new\.entry_source is null or new\.entry_source not in \('manual', 'daily_note'\)/);
  assert.match(migration, /alter policy service_order_history_notes_tenant_(select|insert)/);
  assert.match(migration, /author_id = \(select auth\.uid\(\)\)/);
  assert.match(migration, /private\.can_access_service_order_child/);
  assert.match(migration, /set entry_source = 'legacy_automatic'/);
  assert.match(migration, /insert into private\.service_order_automatic_audit/);
  assert.match(migration, /private\.audit_log_row_change\(\)/);
  assert.doesNotMatch(migration, /delete from public\.service_order_history_notes/i);
  assert.match(migration, /record_approved_quote_reopening_v1/);
  assert.match(migration, /close_rejected_quote_return_v1/);
  assert.match(migration, /get_service_order_workspace_v1/);
  assert.match(migration, /create_my_technician_order_record_v1/);
  assert.match(migration, /create_crm_daily_note_v1/);
  assert.match(migration, /daily_note.*returning id into v_order_note/);
  const technician = migration.split("create or replace function public.list_my_technician_order_records_v1")[1];
  assert.match(technician, /note\.entry_source = 'manual'/);
  assert.match(technician, /private\.can_access_technician_order_v1/);
  assert.doesNotMatch(technician, /union all|service_order_situation_visits|service_order_item_tasks/i);
});
