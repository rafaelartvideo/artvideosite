// Estado dos cartões de ação na conversa.
const EXPENSE = "finance_expense_create";

/** Só uma prévia de despesa vale por vez (o servidor cancela a anterior); a tela acompanha. */
export function supersedeExpenses(messages, incoming) {
  if (!incoming?.some(action => action.kind === EXPENSE)) return messages;
  return messages.map(message => message.actions?.some(action => action.kind === EXPENSE && action.status === "pending")
    ? { ...message, actions: message.actions.map(action => action.kind === EXPENSE && action.status === "pending"
      ? { ...action, status: "cancelled", duplicate: false, message: "Substituída por uma prévia mais nova. Nada foi gravado." }
      : action) }
    : message);
}

/** Traduz a resposta do servidor para o cartão. */
export function decisionPatch(data) {
  return { status: data.status, message: data.message, duplicate: data.duplicate === true, entryId: data.entry_id || undefined };
}

/** Sem resposta do servidor, a despesa continua pendente: repetir a mesma prévia não duplica. */
export function failurePatch(action, message) {
  return action.kind === EXPENSE ? { message } : { status: "failed", message };
}
