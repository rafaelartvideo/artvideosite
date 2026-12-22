export type OrderTableColumn = "os" | "external_os" | "customer" | "service_type" | "equipment" | "created_at" | "scheduled_at" | "situation" | "actions";
export const ORDER_TABLE_COLUMNS: readonly { id: OrderTableColumn; label: string }[];
export const DEFAULT_ORDER_TABLE_COLUMNS: readonly OrderTableColumn[];
export function normalizeOrderTableColumns(value: unknown): OrderTableColumn[];
export function visibleOrderTableColumns(value: unknown, hasPermission: (permission: string) => boolean): OrderTableColumn[];
export function toggleOrderTableColumn(value: unknown, id: OrderTableColumn, checked: boolean): OrderTableColumn[];
