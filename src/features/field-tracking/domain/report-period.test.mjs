import test from "node:test";
import assert from "node:assert/strict";
import { defaultPeriod, localDate, periodBounds } from "./report-period.mjs";

test("período padrão cobre 30 dias, contando hoje", () => {
  assert.deepEqual(defaultPeriod(new Date(2026, 11, 29, 15)), { from: "2026-11-30", to: "2026-12-29" });
});

test("limites incluem o último dia inteiro", () => {
  const bounds = periodBounds({ from: "2026-12-01", to: "2026-12-01" });
  assert.equal(localDate(new Date(bounds.from)), "2026-12-01");
  assert.equal(localDate(new Date(bounds.to)), "2026-12-02");
});

test("datas ausentes, invertidas, inválidas ou acima de um ano são recusadas", () => {
  assert.match(periodBounds({ from: "", to: "2026-12-01" }).error, /duas datas/);
  assert.match(periodBounds({ from: "2026-02-30", to: "2026-12-01" }).error, /duas datas/);
  assert.match(periodBounds({ from: "2026-12-02", to: "2026-12-01" }).error, /posterior/);
  assert.match(periodBounds({ from: "2025-01-01", to: "2026-12-01" }).error, /um ano/);
  assert.equal(periodBounds({ from: "2025-12-30", to: "2026-12-29" }).error, undefined);
});
