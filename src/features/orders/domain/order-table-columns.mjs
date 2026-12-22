/** Presentation preferences never grant permissions. The order of columns stays stable. */
export const ORDER_TABLE_COLUMNS = Object.freeze([
  { id: "os", label: "OS" },
  { id: "external_os", label: "OS externa" },
  { id: "customer", label: "Cliente" },
  { id: "service_type", label: "Tipo de atendimento" },
  { id: "equipment", label: "Equipamento" },
  { id: "created_at", label: "Data de abertura" },
  { id: "scheduled_at", label: "Agendamento" },
  { id: "situation", label: "Situação" },
  { id: "actions", label: "Ações" },
]);
export const DEFAULT_ORDER_TABLE_COLUMNS = Object.freeze(ORDER_TABLE_COLUMNS.map(column => column.id));
export function normalizeOrderTableColumns(value) {
  if (!Array.isArray(value)) return [...DEFAULT_ORDER_TABLE_COLUMNS];
  const selected = DEFAULT_ORDER_TABLE_COLUMNS.filter(id => value.includes(id));
  return selected.length ? selected : [...DEFAULT_ORDER_TABLE_COLUMNS];
}
export function visibleOrderTableColumns(value, hasPermission) {
  const selected = normalizeOrderTableColumns(value).filter(id => id === "created_at" || hasPermission("orders.table." + id));
  // A restricted user must not get an entirely empty table. Date was already visible to every table viewer.
  return selected.length ? selected : ["created_at"];
}
export function toggleOrderTableColumn(value, id, checked) {
  const selected = normalizeOrderTableColumns(value);
  if (!DEFAULT_ORDER_TABLE_COLUMNS.includes(id)) return selected;
  if (!checked && selected.length === 1 && selected.includes(id)) return selected;
  return normalizeOrderTableColumns(checked ? [...selected, id] : selected.filter(key => key !== id));
}
