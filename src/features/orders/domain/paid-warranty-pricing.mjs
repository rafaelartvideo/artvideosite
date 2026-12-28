// Cálculos monetários em centavos; a garantia nunca entra na própria base.
const cents = value => Math.round((Number(value) + Number.EPSILON * Math.max(1, Math.abs(Number(value)))) * 100);
export function roundWarrantyMoney(value) { return cents(value) / 100; }
export function percentageAmount(baseCents, percentage) {
  const bps = cents(percentage);
  return (Math.floor(baseCents / 10000) * bps + Math.round((baseCents % 10000) * bps / 10000)) / 100;
}
export function isPaidWarranty(option) {
  return option != null && (option.price != null || option.percentage != null);
}
export function calculateWarrantyPrice(option, subtotal, discountAmount) {
  if (!isPaidWarranty(option)) return 0;
  if (option.percentage == null) return Number(option.price) || 0;
  return percentageAmount(Math.max(0, cents(subtotal) - cents(discountAmount)), option.percentage);
}
