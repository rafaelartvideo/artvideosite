// Pagamento na entrega: condições autorizadas no CRM e aproveitamento do recebimento na conclusão.
// O servidor valida tudo de novo; aqui é só para avisar antes e preencher sem redigitar.
import { buildInstallments } from "../../finance/domain/finance-integration.mjs";

const cents = (value) => Math.round(Number(value || 0) * 100);
const money = (value) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);

/** Mensagem do primeiro erro nas condições, ou "" quando podem ser registradas. */
export function deliveryTermsError(form, options, { requireCash = false } = {}) {
  const amount = cents(form.amount);
  const cash = String(form.cash ?? "").trim() === "" ? null : cents(form.cash);
  const balance = options?.suggested_amount == null ? null : cents(options.suggested_amount);
  // form.saved: valores já gravados. O que não mudou não pede permissão de novo.
  const amountChanged = !form.saved || cents(form.saved.amount) !== amount;
  const cashChanged = amountChanged || cents(form.saved.cash) !== cents(form.cash);
  if (balance !== null && balance <= 0) return "Não há saldo a receber nesta OS.";
  if (balance === null && amountChanged && !options?.can_discount) return "O valor desta OS ainda não está definido: somente quem pode concluir OS informa a cobrança.";
  if (!Number.isFinite(amount) || amount <= 0) return "Informe o valor do pagamento.";
  if (requireCash && (cash === null || !Number.isFinite(cash) || cash <= 0)) return "Informe o valor à vista.";
  if (balance !== null && amount > balance) return "O valor passa do saldo a receber da OS: " + money(balance / 100) + ".";
  if (balance !== null && amountChanged && amount < balance && !options.can_discount) return "Somente quem pode concluir OS autoriza cobrar menos que o saldo.";
  if (cash !== null && cashChanged) {
    if (cash <= 0) return "Informe um valor à vista válido ou deixe o campo vazio.";
    if (cash > amount) return "O valor à vista não pode ser maior que o valor do pagamento.";
    if (cash < amount) {
      if (!options?.can_discount) return "Somente quem pode concluir OS autoriza valor à vista com desconto.";
      if (amount - cash > cents(options.max_discount)) return "O desconto à vista passa do máximo permitido: " + money(options.max_discount) + ".";
    }
  }
  if (!(options?.installments ?? [1]).includes(Number(form.max || 1))) return "Quantidade de parcelas não autorizada pela empresa.";
  return "";
}

export function deliveryTermsPayload(form) {
  const cash = String(form.cash ?? "").trim() === "" ? null : cents(form.cash) / 100;
  return { payment_amount: cents(form.amount) / 100, payment_cash_amount: cash, payment_max_installments: Number(form.max || 1) };
}

/** Desconto a somar na conclusão. Condições alteradas depois do recebimento não geram desconto sozinhas. */
export const confirmationReasons = {remote:"Pagamento realizado remotamente",office:"Pagamento realizado diretamente na assistência",no_proof:"Comprovante indisponível",third_party:"Pagamento realizado por terceiro",renegotiated:"Valor renegociado com a assistência",divergence:"Divergência nas informações do pagamento",equipment_failure:"Falha no equipamento de pagamento",other:"Outro motivo"};

export function deliveryExtraDiscount(payment) {
  if (!payment || payment.confirmation_pending || payment.condition !== "cash" || payment.conflict) return 0;
  return Math.max(0, cents(payment.terms?.amount) - cents(payment.terms?.cash_amount)) / 100;
}

/** Modo em que a conclusão aceita o desconto à vista: reais até o limite em reais, senão percentual. */
export function deliveryDiscountChoice(total, { commercial, maxAmount, servicePrice }) {
  if (!commercial && cents(total) > cents(maxAmount) && servicePrice > 0) {
    return { mode: "percentage", value: Math.round((total * 100 / servicePrice) * 100) / 100 };
  }
  return { mode: "amount", value: total };
}

/** Parcelas sugeridas: o que o motorista recebeu (nas parcelas escolhidas) e o saldo em aberto. */
export function deliveryInstallments(payment, finalTotal, date) {
  const total = cents(finalTotal);
  if (total <= 0) return [];
  const received = cents(payment.amount);
  const method = payment.method_id || "";
  if (payment.confirmation_pending) return [{ amount: total / 100, due_date: date, payment_method_id: method, received: false }];
  // Recebido acima do total: nada é marcado como recebido; o operador confere.
  if (received > total) return [{ amount: total / 100, due_date: date, payment_method_id: method, received: false }];
  const rows = buildInstallments(received / 100, payment.installments || 1, date)
    .map((item) => ({ amount: item.amount, due_date: item.due_date, payment_method_id: method, received: true }));
  if (total > received) rows.push({ amount: (total - received) / 100, due_date: date, payment_method_id: "", received: false });
  return rows;
}

/** Avisos que o operador precisa ver antes de concluir. */
export function deliveryPaymentWarnings(payment, finalTotal) {
  if (!payment) return [];
  const warnings = [];
  if (payment.confirmation_pending) return ["Confirme o pagamento na assistência antes de marcar como recebido."];
  if (payment.late) warnings.push("Informado depois que a entrega foi encerrada ou saiu da jornada. Confira o comprovante.");
  else if (payment.conflict) warnings.push("O que o motorista informou não confere com as condições atuais ou mudou depois do primeiro registro. Confira o valor e o desconto.");
  if (cents(payment.other_amount) > 0) warnings.push("Há também " + money(Number(payment.other_amount)) + " recebidos em outra entrega desta OS. Confira no lançamento.");
  if (payment.history?.length) warnings.push("Registros anteriores do motorista: " + payment.history.map((item) => money(item.amount)).join(", ") + ".");
  if (payment.status === "cancelled") warnings.push("A entrega deste recebimento foi cancelada. Confira antes de concluir.");
  else if (payment.status !== "delivered") warnings.push("O recebimento foi informado, mas a entrega ainda não foi confirmada.");
  const difference = cents(finalTotal) - cents(payment.amount);
  if (difference < 0) warnings.push("O motorista recebeu " + money(-difference / 100) + " a mais que o total da OS. Nada foi marcado como recebido.");
  else if (difference > 0) warnings.push("Ficam " + money(difference / 100) + " em aberto.");
  return warnings;
}

/** Portal web do motorista: mesma regra do aplicativo para o recebimento. */
export function driverPaymentError(job, form) {
  if (job?.payment_amount == null) return "";
  if (!form.method) return "Selecione a forma de pagamento.";
  const amount = cents(form.amount);
  if (!Number.isFinite(amount) || amount <= 0) return "Informe o valor recebido.";
  if (form.requestConfirmation) {
    if (!Object.hasOwn(confirmationReasons, form.confirmationReason || "") || (form.confirmationReason === "other" && (form.confirmationDetail || "").trim().length < 3)) return "Informe a justificativa para a conferência.";
    if (amount > cents(job.payment_amount)) return "O valor informado não pode passar do valor a receber.";
    if (Number(form.installments || 1) > driverInstallmentLimit(job, form.method, form.condition)) return "Quantidade de parcelas não autorizada.";
    return "";
  }
  if (form.condition === "cash") {
    if (job.payment_cash_amount == null || amount !== cents(job.payment_cash_amount)) return "O valor à vista precisa ser recebido por inteiro.";
  } else if (amount > cents(job.payment_amount)) return "O valor recebido não pode passar do valor a receber.";
  const limit = driverInstallmentLimit(job, form.method, form.condition);
  if (Number(form.installments || 1) > limit) return "Quantidade de parcelas não autorizada.";
  return "";
}

export function driverInstallmentLimit(job, method, condition) {
  return condition === "normal" && method?.type === "credit_card" ? Number(job.payment_max_installments || 1) : 1;
}

