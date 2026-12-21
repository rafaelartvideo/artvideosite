// Customer-facing pricing: the additional amount belongs to the entire quote line,
// not to each unit. Keep the saved internal breakdown unchanged.
export function quotePrintLineTotal(item) {
  return Number(item.quantity || 0)*Number(item.unit_price || 0)+Number(item.additional_cost || 0);
}
export function quotePrintUnitPrice(item) {
  const quantity=Number(item.quantity || 0);
  return quantity>0 ? quotePrintLineTotal(item)/quantity : Number(item.unit_price || 0);
}
