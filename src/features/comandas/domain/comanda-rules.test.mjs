import assert from "node:assert/strict";
import test from "node:test";
import { availableQuantity, exitStatus, quotePlate } from "./comanda-rules.mjs";

const settings = { pricePerKgCents: 6000, buffetPriceCents: 3500, childPriceCents: 2000, tareGrams: 0, capAtBuffet: true };
const quote = (extra) => quotePlate({ mode: "weight", grams: 450, settings, ...extra });

test("cobra o peso pelo preço do quilo", () => {
  assert.deepEqual(quote(), { totalCents: 2700, netGrams: 450, capped: false });
});

test("desconta a tara uma vez e recusa peso sem prato", () => {
  assert.equal(quote({ settings: { ...settings, tareGrams: 350 }, grams: 800 }).totalCents, 2700);
  assert.equal(quote({ settings: { ...settings, tareGrams: 350 }, grams: 350 }).error, "invalid_weight");
  assert.equal(quote({ grams: 0 }).error, "invalid_weight");
});

test("teto vale sobre a soma dos pratos da comanda", () => {
  assert.deepEqual(quote({ grams: 700 }), { totalCents: 3500, netGrams: 700, capped: true });
  assert.equal(quote({ grams: 400, plateTotalCents: 2700 }).totalCents, 800);
  assert.equal(quote({ grams: 700, settings: { ...settings, capAtBuffet: false } }).totalCents, 4200);
});

test("preço fixo não entra depois do prato pesado nem repete", () => {
  assert.equal(quote({ mode: "buffet" }).totalCents, 3500);
  assert.equal(quote({ mode: "buffet", hasPlate: true, plateTotalCents: 2700 }).error, "plate_already_weighed");
  assert.equal(quote({ mode: "child" }).totalCents, 2000);
  assert.equal(quote({ hasFixedPlate: true }).error, "fixed_already_charged");
});

test("sem preço configurado não lança prato", () => {
  assert.equal(quote({ settings: { ...settings, pricePerKgCents: 0 } }).error, "price_not_configured");
  assert.equal(quote({ mode: "buffet", settings: { ...settings, buffetPriceCents: 0 } }).error, "price_not_configured");
});

test("saída: falta, devolução, conferência e liberação", () => {
  assert.deepEqual(exitStatus({ totalCents: 3100, paidCents: 2700, hasPlate: true }), { status: "owes", amountCents: 400 });
  assert.equal(exitStatus({ totalCents: 0, paidCents: 2700 }).status, "refund");
  assert.equal(exitStatus({ totalCents: 600, paidCents: 600 }).status, "check");
  assert.equal(exitStatus({ totalCents: 2700, paidCents: 2700, hasPlate: true }).status, "ok");
  assert.equal(exitStatus({ hasTab: false }).status, "empty");
  assert.equal(exitStatus({ blocked: true, totalCents: 100 }).status, "blocked");
});

test("disponível desconta reservas e comandas abertas", () => {
  assert.equal(availableQuantity({ stock: 10, reserved: 2, inOpenTabs: 3 }), 5);
  assert.equal(availableQuantity({ stock: 1, inOpenTabs: 4 }), 0);
});
