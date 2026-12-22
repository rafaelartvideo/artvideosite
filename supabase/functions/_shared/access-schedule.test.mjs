import test from "node:test";
import assert from "node:assert/strict";
import {
  accessDeadlineLocal, accessWarningLevel, accessWarningMessage, accessWarningTone,
  formatAccessIntervals, mergeAccessIntervals, outsideHoursMessage,
} from "./access-schedule.mjs";

const MINUTE = 60_000;

test("login fora do horário informa todos os intervalos do dia", () => {
  assert.equal(
    outsideHoursMessage([{ start: "08:00", end: "12:00" }, { start: "14:00", end: "18:00" }]),
    "Você está fora do horário permitido de acesso. Horários de hoje: 08:00 às 12:00 e 14:00 às 18:00.",
  );
  assert.equal(
    formatAccessIntervals([{ start: "08:00", end: "12:00" }, { start: "13:00", end: "15:00" }, { start: "16:00", end: "18:00" }]),
    "08:00 às 12:00, 13:00 às 15:00 e 16:00 às 18:00",
  );
  assert.equal(
    outsideHoursMessage([{ start: "09:00", end: "10:00" }]),
    "Você está fora do horário permitido de acesso. Horários de hoje: 09:00 às 10:00.",
  );
});

test("dia sem expediente informa que o acesso não está autorizado hoje", () => {
  assert.equal(
    outsideHoursMessage([]),
    "Você está fora do horário permitido de acesso. O acesso não está autorizado hoje.",
  );
  assert.equal(outsideHoursMessage(null), outsideHoursMessage([]));
});

test("intervalos são ordenados, validados e unidos quando se tocam", () => {
  assert.deepEqual(
    mergeAccessIntervals([
      { start: "14:00", end: "18:00" }, { start: "08:00", end: "12:00" },
      { start: "12:00", end: "13:00" }, { start: "25:00", end: "26:00" }, { start: "10:00", end: "09:00" }, null,
    ]),
    [{ start: "08:00", end: "13:00" }, { start: "14:00", end: "18:00" }],
  );
});

test("avisos disparam em 15 e 5 minutos e nunca antes", () => {
  assert.equal(accessWarningLevel(16 * MINUTE), null);
  assert.equal(accessWarningLevel(15 * MINUTE), 15);
  assert.equal(accessWarningLevel(10 * MINUTE), 15);
  assert.equal(accessWarningLevel(5 * MINUTE + 1), 15);
  assert.equal(accessWarningLevel(5 * MINUTE), 5);
  assert.equal(accessWarningLevel(1), 5);
  assert.equal(accessWarningLevel(0), null);
  assert.equal(accessWarningLevel(-1), null);
  assert.equal(accessWarningLevel(Number.NaN), null);
});

test("textos dos avisos seguem o padrão e usam âmbar e vermelho", () => {
  assert.equal(
    accessWarningMessage(15, "18:00", 15 * MINUTE),
    "Seu horário de acesso termina em 15 minutos, às 18:00. Organize suas atividades e salve as alterações pendentes.",
  );
  assert.equal(
    accessWarningMessage(5, "18:00", 5 * MINUTE),
    "Seu horário de acesso termina em 5 minutos, às 18:00. Salve suas alterações antes do encerramento automático da sessão.",
  );
  assert.equal(accessWarningTone(15), "warning");
  assert.equal(accessWarningTone(5), "error");
});

test("entrada tardia mostra o tempo real restante, nunca um valor maior", () => {
  assert.match(accessWarningMessage(15, "18:00", 8 * MINUTE - 10_000), /termina em 8 minutos/);
  assert.match(accessWarningMessage(5, "18:00", 30_000), /termina em 1 minuto,/);
  assert.match(accessWarningMessage(5, "18:00", 3 * MINUTE), /termina em 3 minutos/);
});

test("prazo local usa a distância até o fim medida pelo relógio do servidor", () => {
  // Servidor 17:00Z, fim 18:00Z, resposta recebida no instante local 1_000_000.
  assert.equal(
    accessDeadlineLocal("2026-12-22T17:00:00Z", "2026-12-22T18:00:00Z", 1_000_000),
    1_000_000 + 60 * MINUTE,
  );
  assert.equal(accessDeadlineLocal("x", "2026-12-22T18:00:00Z", 1), null);
  assert.equal(accessDeadlineLocal("2026-12-22T17:00:00Z", "2026-12-22T18:00:00Z", Number.NaN), null);
});
