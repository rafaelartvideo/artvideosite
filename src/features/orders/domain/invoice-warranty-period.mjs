// Informational deadline based on the verified invoice's civil emission date.
// This does not determine legal or contractual coverage or authorize a repair.
export const DEFAULT_INVOICE_WARRANTY_DAYS = 365;
export const MAX_INVOICE_WARRANTY_DAYS = 3650;
export function validInvoiceWarrantyDays(value) {
  return Number.isInteger(value) && value >= 1 && value <= MAX_INVOICE_WARRANTY_DAYS;
}

function civilDay(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value
    ? date.getTime() / 86400000 : null;
}

function brazilToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en", {timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now);
  const part = key => parts.find(p => p.type === key)?.value;
  return [part("year"),part("month"),part("day")].join("-");
}

export function evaluateInvoiceWarranty(issueDate, maxDays, today = brazilToday()) {
  const limit = validInvoiceWarrantyDays(maxDays) ? maxDays : DEFAULT_INVOICE_WARRANTY_DAYS;
  const issued = civilDay(issueDate), current = civilDay(today);
  if (issued === null || current === null) return {status:"unknown", label:"Prazo de garantia não verificado", detail:"Data de emissão não confirmada.", ageDays:null, limitDays:limit};
  const age = current - issued;
  if (age < 0) return {status:"future", label:"Data de emissão futura", detail:"Confira a data da nota antes de avaliar a garantia.", ageDays:null, limitDays:limit};
  return {status:age > limit ? "expired" : "within", label:age > limit ? "Fora do prazo de garantia" : "Dentro do prazo de garantia", detail:`Idade da nota: ${age} dia${age===1?"":"s"} · Prazo configurado: ${limit} dias.`, ageDays:age, limitDays:limit};
}
