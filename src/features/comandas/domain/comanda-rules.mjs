// Regras puras das comandas (valores em centavos). O banco repete estas contas e é quem decide o valor
// gravado; a tela usa este módulo só para mostrar a prévia. Manter os dois lados iguais.

export const PLATE_MODES = ["weight", "buffet", "child"];

export function quotePlate({ mode, grams = 0, settings, plateTotalCents = 0, hasFixedPlate = false, hasPlate = false }) {
  if (!PLATE_MODES.includes(mode)) return { error: "invalid_mode" };
  if (hasFixedPlate) return { error: "fixed_already_charged" };
  if (mode !== "weight") {
    // Quem já passou na balança não é cobrado de novo como buffet.
    if (hasPlate) return { error: "plate_already_weighed" };
    const price = mode === "buffet" ? settings.buffetPriceCents : settings.childPriceCents;
    if (!(price > 0)) return { error: "price_not_configured" };
    return { totalCents: price, netGrams: null, capped: false };
  }
  if (!(settings.pricePerKgCents > 0)) return { error: "price_not_configured" };
  const netGrams = Math.trunc(grams) - settings.tareGrams;
  if (!(netGrams > 0)) return { error: "invalid_weight" };
  let totalCents = Math.round((settings.pricePerKgCents * netGrams) / 1000);
  let capped = false;
  // Teto: a soma dos pratos no quilo nunca passa do preço do buffet livre.
  if (settings.capAtBuffet && settings.buffetPriceCents > 0) {
    const room = Math.max(0, settings.buffetPriceCents - plateTotalCents);
    if (totalCents > room) {
      totalCents = room;
      capped = true;
    }
  }
  return { totalCents, netGrams, capped };
}

export function exitStatus({ blocked = false, hasTab = true, totalCents = 0, paidCents = 0, hasPlate = false }) {
  if (blocked) return { status: "blocked", amountCents: 0 };
  if (!hasTab) return { status: "empty", amountCents: 0 };
  if (totalCents > paidCents) return { status: "owes", amountCents: totalCents - paidCents };
  if (paidCents > totalCents) return { status: "refund", amountCents: paidCents - totalCents };
  if (!hasPlate) return { status: "check", amountCents: 0 };
  return { status: "ok", amountCents: 0 };
}

export function availableQuantity({ stock, reserved = 0, inOpenTabs = 0 }) {
  return Math.max(0, Math.floor(stock - reserved) - inOpenTabs);
}
