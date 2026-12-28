import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = path => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const manual = read("supabase/migrations/20261230100000_logistics_manual_operations.sql");
const costs = read("supabase/migrations/20261230110000_logistics_costs_and_driver_pay.sql");
const rollback = read("docs/logistics/rollback-20261230.sql");

test("as migrations são aditivas: não apagam tabela, coluna nem dado", () => {
  for (const sql of [manual, costs]) assert.doesNotMatch(sql, /\b(drop table|drop column|truncate|delete from)\b/i);
});

test("toda tabela nova tem RLS e nenhuma é aberta ao anônimo", () => {
  const tables = [...costs.matchAll(/create table (public\.\w+)/g)].map(m => m[1]);
  assert.equal(tables.length, 7);
  for (const table of tables) assert.ok(costs.includes(`alter table ${table} enable row level security;`), table);
  assert.doesNotMatch(costs, /grant [^;]* to anon/i);
  // Valores de remuneração só mudam pelas funções que validam permissão.
  assert.doesNotMatch(costs, /grant (insert|update|delete)[^;]*logistics_(pay_items|journey_pay|driver_pay_rules)/i);
});

test("funções com privilégio elevado fixam o search_path e as públicas não são anônimas", () => {
  for (const sql of [manual, costs]) {
    for (const header of sql.match(/create or replace function [\s\S]*?\bas \$\w*\$/gi) ?? []) {
      if (/security definer/i.test(header)) assert.match(header, /set search_path\s*(=|to)\s*''/i, header.slice(0, 80));
    }
  }
  assert.ok(costs.includes("public.driver_earnings_v1(uuid), public.driver_journey_earnings_v1(uuid, uuid)\n  from public, anon"));
  assert.ok(manual.includes("revoke all on function public.create_manual_logistics_job_v1(uuid, jsonb) from public, anon"));
});

test("o motorista recebe só a própria remuneração, sem custos da empresa", () => {
  const driver = costs.slice(costs.indexOf("function public.driver_earnings_v1"), costs.indexOf("revoke all on function public.save_driver_pay_rule_v1"));
  assert.ok(driver.includes("private.my_logistics_driver(p_org)"));
  assert.doesNotMatch(driver, /depreciation|maintenance|tyres|vehicleTotal|costPerKm|fuelPrice/);
  assert.doesNotMatch(driver, /p_driver/);
});

test("pagamento usa o Financeiro existente, sem financeiro paralelo", () => {
  assert.ok(costs.includes("public.save_financial_entry(p_org"));
  assert.doesNotMatch(costs, /insert into public\.financial_(entries|settlements)/i);
});

test("falha na apuração nunca impede o encerramento da jornada", () => {
  const trigger = costs.slice(costs.indexOf("function private.logistics_shift_closed_costs"), costs.indexOf("create trigger zzy_logistics_shift_costs"));
  assert.match(trigger, /exception when others then\s+raise warning/);
});

test("o rollback desliga o comportamento novo sem apagar e deixa a remoção de dados comentada", () => {
  const active = rollback.split("\n").filter(line => !line.startsWith("--")).join("\n");
  assert.doesNotMatch(active, /\b(drop table|drop column|drop function|truncate|delete from)\b/i);
  for (const name of ["require_driver_operation_photo", "driver_app_snapshot_v2", "driver_history_extras_v1"]) assert.ok(active.includes(name), name);
});

test("as funções substituídas partem da versão vigente: o nome do cliente continua no histórico", () => {
  const extras = sql => sql.slice(sql.indexOf("function public.driver_history_extras_v1"));
  for (const sql of [manual, rollback]) assert.ok(extras(sql).includes("'customer_name', coalesce(nullif(btrim(j.pickup_contact), '')"));
  assert.ok(extras(manual).includes("'is_manual', j.is_manual, 'is_service', j.is_service"));
});
