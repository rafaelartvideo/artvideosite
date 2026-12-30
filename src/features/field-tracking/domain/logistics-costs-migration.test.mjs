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
  assert.equal(tables.length, 9);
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
  // Toda função pública nova entra na revogação antes da concessão só a autenticados.
  const revoked = costs.slice(costs.indexOf("revoke all on function public.save_driver_pay_rule_v1"), costs.indexOf("grant execute on function public.save_driver_pay_rule_v1"));
  assert.match(revoked, /from public, anon, authenticated, service_role;/);
  for (const [, name] of costs.matchAll(/create or replace function public\.(\w+)/g)) assert.ok(revoked.includes(`public.${name}(`), name);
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

test("falha na apuração nunca impede o encerramento da jornada e fica registrada para reprocessar", () => {
  const trigger = costs.slice(costs.indexOf("function private.logistics_shift_closed_costs"), costs.indexOf("create trigger zzy_logistics_shift_costs"));
  assert.match(trigger, /exception when others then\s+raise warning/);
  assert.ok(trigger.includes("private.logistics_record_cost_failure("));
  assert.ok(costs.includes("function public.logistics_reprocess_shift_costs_v1"));
});

test("histórico imutável: custos e preços são versões datadas pelo servidor e regra nova não retroage", () => {
  assert.ok(costs.includes("grant select, insert on public.logistics_vehicle_costs to authenticated;"));
  assert.ok(costs.includes("grant select, insert on public.logistics_fuel_prices to authenticated;"));
  assert.ok(costs.includes("new.effective_from := clock_timestamp()"));
  assert.ok(costs.includes("r.created_at <= p_known"));
  assert.ok(costs.includes("private.logistics_pay_rule_at(p_org, s.driver_id, s.started_at, s.ended_at)"));
  // Jornadas encerradas antes da migration ficam congeladas.
  assert.ok(costs.includes("where s.ended_at is not null and s.cancel_reason is null and not s.start_pending\non conflict (shift_id) do nothing;"));
});

test("cancelar valor trava a linha antes de conferir o Financeiro", () => {
  const cancel = costs.slice(costs.indexOf("function public.logistics_cancel_pay_item_v1"), costs.indexOf("function public.logistics_add_pay_adjustment_v1"));
  assert.ok(cancel.indexOf("id = p_item for update;") > 0 && cancel.indexOf("id = p_item for update;") < cancel.indexOf("update public.logistics_pay_items set status = 'cancelled'"));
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

test("o valor aprovado não muda no Financeiro e um hodômetro digitado errado não zera a remuneração", () => {
  const payable = costs.slice(costs.indexOf("function public.logistics_create_pay_payable_v1"), costs.indexOf("function public.logistics_pay_overview_v1"));
  // Só lançamento manual pode ser editado ou reprevisto.
  assert.ok(payable.includes("set origin_type = 'other', origin_reference = 'Remuneração de motorista'"));
  assert.ok(costs.includes("between 0 and 5000"));
  assert.ok(!costs.includes("p_shift for update;"), "travar a jornada sem conflitar com as chaves estrangeiras");
});
