/** Etapas automáticas do orçamento e encerramentos não permitem movimentação manual. */
export function isOrderSituationLocked(order: {
  situation?: { name?: string | null; slug?: string | null } | null;
  service_type?: { quote_workflow_enabled?: boolean | null } | null;
  quote_proposal?: { status?: string | null } | { status?: string | null }[] | null;
  return_root_id?: unknown;
  return_classification?: string | null;
  terminal_pending_kind?: string | null;
  completed_at?: unknown;
  cancelled_at?: unknown;
  order_status?: { name?: string | null } | null;
} | null | undefined, quoteExecutionAllowed?: boolean): boolean {
  if (!order) return false;
  const statusName = String(order.order_status?.name || "").trim().toLocaleLowerCase("pt-BR");
  const needsQuote = order.return_root_id
    ? ["unrelated", "not_covered"].includes(order.return_classification || "")
    : order.service_type?.quote_workflow_enabled === true;
  const quote = Array.isArray(order.quote_proposal) ? order.quote_proposal[0] : order.quote_proposal;
  const quoteLocked = quoteExecutionAllowed === false || (quoteExecutionAllowed === undefined && needsQuote && quote?.status !== "approved");
  return Boolean(order.completed_at || order.cancelled_at || quoteLocked)
    || Boolean(order.return_root_id && (!order.return_classification || order.return_classification === "analysis"))
    || (order.terminal_pending_kind!==undefined ? Boolean(order.terminal_pending_kind) : (order.situation?.slug === "aguardando-descarte"
    || String(order.situation?.name || "").trim().toLocaleLowerCase("pt-BR") === "aguardando descarte"
    || order.situation?.slug === "aguardando-retirada-sem-reparo"
    || String(order.situation?.name || "").trim().toLocaleLowerCase("pt-BR") === "aguardando retirada sem reparo"))
    || statusName === "fechada"
    || statusName === "cancelada";
}
