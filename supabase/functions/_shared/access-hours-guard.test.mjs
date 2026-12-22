import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { ACCESS_GUARD_CACHE_MS, accessGuardDenial, createAccessGuard } from "./access-hours-guard.mjs";

const USER = "11111111-1111-4111-8111-111111111111";
const ORG = "22222222-2222-4222-8222-222222222222";

function guardWith(answers, clock = { t: 0 }) {
  const calls = [];
  const guard = createAccessGuard({
    now: () => clock.t,
    rpc: async (user, org) => {
      calls.push([user, org]);
      const next = answers.shift();
      if (next instanceof Error) throw next;
      return next;
    },
  });
  return { guard, calls };
}

test("libera e reaproveita a resposta por poucos segundos", async () => {
  const clock = { t: 1000 };
  const { guard, calls } = guardWith([{ data: { allowed: true } }, { data: { allowed: true } }], clock);
  assert.equal((await guard(USER, ORG)).allowed, true);
  clock.t += ACCESS_GUARD_CACHE_MS - 1;
  assert.equal((await guard(USER, ORG)).allowed, true);
  assert.equal(calls.length, 1);
  clock.t += 2;
  assert.equal((await guard(USER, ORG)).allowed, true);
  assert.equal(calls.length, 2);
});

test("a cache separa usuário e empresa", async () => {
  const { guard, calls } = guardWith([{ data: { allowed: true } }, { data: { allowed: true } }]);
  await guard(USER, ORG);
  await guard(USER, null);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], [USER, null]);
});

test("nega fora do horário com os intervalos do dia e não guarda a negação", async () => {
  const { guard, calls } = guardWith([
    { data: { allowed: false, today_intervals: [{ start: "14:00", end: "18:00" }, { start: "08:00", end: "12:00" }] } },
    { data: { allowed: true } },
  ]);
  const denied = await guard(USER, ORG);
  assert.equal(denied.allowed, false);
  assert.deepEqual(denied.intervals, [{ start: "08:00", end: "12:00" }, { start: "14:00", end: "18:00" }]);
  const denial = accessGuardDenial(denied);
  assert.equal(denial.status, 403);
  assert.equal(denial.body.code, "outside_hours");
  assert.match(denial.body.error, /08:00 às 12:00 e 14:00 às 18:00/);
  // Gestor ampliou o horário: a próxima chamada consulta de novo e libera.
  assert.equal((await guard(USER, ORG)).allowed, true);
  assert.equal(calls.length, 2);
});

test("sem turno hoje a mensagem diz que o acesso não está autorizado", async () => {
  const { guard } = guardWith([{ data: { allowed: false, today_intervals: [] } }]);
  const denial = accessGuardDenial(await guard(USER, ORG));
  assert.equal(denial.status, 403);
  assert.match(denial.body.error, /não está autorizado hoje/i);
});

test("falha da consulta bloqueia (fail-closed) com 503 e nunca guarda", async () => {
  const { guard, calls } = guardWith([
    { error: { message: "boom" } },
    new Error("rede"),
    { data: { allowed: true } },
  ]);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const result = await guard(USER, ORG);
    assert.equal(result.allowed, false);
    assert.equal(result.unavailable, true);
    assert.equal(accessGuardDenial(result).status, 503);
  }
  assert.equal((await guard(USER, ORG)).allowed, true);
  assert.equal(calls.length, 3);
});

test("resposta malformada e usuário vazio são tratados como bloqueio", async () => {
  const { guard } = guardWith([{ data: { allowed: "sim" } }, { data: null }]);
  assert.equal((await guard(USER, ORG)).unavailable, true);
  assert.equal((await guard(USER, ORG)).unavailable, true);
  assert.equal((await guard("", ORG)).allowed, false);
});

test("o contrato SQL libera o guarda só para service_role e a escala é consultada no banco", () => {
  const sql = readFileSync(new URL("../../migrations/20261222200000_access_schedule_realtime_and_guard.sql", import.meta.url), "utf8");
  assert.match(sql, /grant execute on function public\.employee_crm_access_guard_v1\(uuid, uuid\) to service_role/);
  assert.match(sql, /revoke all on function public\.employee_crm_access_guard_v1\(uuid, uuid\) from public, anon, authenticated/);
  assert.match(sql, /access_gate as materialized/);
  assert.match(sql, /'30 seconds'/);
  assert.match(sql, /alter publication supabase_realtime add table public\.employee_crm_access_revision/);
  assert.doesNotMatch(sql, /\b(drop table|truncate|delete from public)\b/i);
});
