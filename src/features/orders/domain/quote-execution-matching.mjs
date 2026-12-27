/** Commercial equality is mandatory; manual selection only waives the custom title equality. */
export function compatibleExecutionItems(execution, item) {
  return execution.filter(previous => {
    if (previous.quote_proposal_id || previous.item_type !== item.item_type ||
        previous.unit_price == null || Number(previous.quantity) !== Number(item.quantity) ||
        Number(previous.unit_price) !== Number(item.unit_price) ||
        Number(previous.additional_cost) !== Number(item.additional_cost || 0)) return false;
    if (item.item_type === "service") return Boolean(previous.general_service_id) && previous.general_service_id === item.general_service_id;
    if (item.item_type === "product") return Boolean(previous.inventory_item_id) && previous.inventory_item_id === item.inventory_item_id;
    return item.item_type === "custom_service";
  });
}
export function canReuseQuoteExecution(execution, proposed) {
  if (!execution.length || !Array.isArray(proposed) || execution.length !== proposed.length) return false;
  const matched = new Set();
  for (const item of proposed) {
    const matches = compatibleExecutionItems(execution,item).filter(previous => !matched.has(previous.id) &&
      (item.item_type !== "custom_service" || previous.title_snapshot.trim().toLocaleLowerCase("pt-BR") === String(item.title_snapshot || "").trim().toLocaleLowerCase("pt-BR")));
    if (matches.length !== 1) return false;
    matched.add(matches[0].id);
  }
  return matched.size === execution.length;
}
export function resolveQuoteExecutionMapping(execution, proposed, mapping) {
  if (!execution.length || execution.length !== proposed.length) return null;
  const ids = proposed.map((item,index) => {
    const id = mapping[index];
    return compatibleExecutionItems(execution,item).some(previous=>previous.id===id) ? id : null;
  });
  return ids.every(Boolean) && new Set(ids).size === execution.length ? ids : null;
}
