import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { deliveryDiscountChoice, deliveryExtraDiscount, deliveryInstallments, deliveryPaymentWarnings, deliveryTermsError, deliveryTermsPayload, driverInstallmentLimit, driverPaymentError } from "./delivery-payment.mjs";

const options = { installments: [1, 2, 3, 6], max_discount: 30, can_discount: true, suggested_amount: 300 };
const received = (extra = {}) => ({ amount: 300, condition: "normal", method_id: "pix", installments: 1, status: "delivered", conflict: false,
  terms: { amount: 300, cash_amount: null, max_installments: 1 }, ...extra });

test("condições: valor obrigatório, à vista limitado ao desconto permitido e parcelas autorizadas", () => {
  assert.match(deliveryTermsError({ amount: "", cash: "", max: 1 }, options), /valor do pagamento/);
  assert.equal(deliveryTermsError({ amount: "300.00", cash: "", max: 3 }, options), "");
  assert.equal(deliveryTermsError({ amount: "300.00", cash: "270.00", max: 1 }, options), "");
  assert.match(deliveryTermsError({ amount: "300.00", cash: "301.00", max: 1 }, options), /maior que o valor/);
  assert.match(deliveryTermsError({ amount: "300.00", cash: "269.99", max: 1 }, options), /máximo permitido/);
  assert.match(deliveryTermsError({ amount: "300.00", cash: "290.00", max: 1 }, { ...options, can_discount: false }), /concluir OS/);
  assert.match(deliveryTermsError({ amount: "300.00", cash: "", max: 4 }, options), /não autorizada/);
});

test("saldo: não cobra acima; cobrar menos ou definir preço indefinido exige permissão", () => {
  const limited = { ...options, can_discount: false };
  assert.equal(deliveryTermsError({ amount: "300.00", cash: "", max: 1 }, limited), "");
  assert.match(deliveryTermsError({ amount: "300.01", cash: "", max: 1 }, options), /passa do saldo/);
  assert.match(deliveryTermsError({ amount: "200.00", cash: "", max: 1 }, limited), /menos que o saldo/);
  assert.equal(deliveryTermsError({ amount: "200.00", cash: "", max: 1 }, options), "");
  assert.match(deliveryTermsError({ amount: "300.00", cash: "", max: 1 }, { ...options, suggested_amount: 0 }), /Não há saldo/);
  assert.match(deliveryTermsError({ amount: "300.00", cash: "", max: 1 }, { ...limited, suggested_amount: null }), /ainda não está definido/);
  assert.equal(deliveryTermsError({ amount: "900.00", cash: "", max: 1 }, { ...options, suggested_amount: null }), "");
  // Mudar só as parcelas de um valor já autorizado não pede a permissão de novo.
  assert.equal(deliveryTermsError({ amount: "200.00", cash: "180.00", max: 3, saved: { amount: "200.00", cash: "180.00" } }, limited), "");
});

test("recebimento de outra entrega da mesma OS vira aviso na conclusão", () => {
  assert.match(deliveryPaymentWarnings(received({ other_amount: 100 }), 400).join(" "), /outra entrega/);
});

test("ligar o pagamento na entrega não concede desconto", () => {
  assert.deepEqual(deliveryTermsPayload({ amount: "300.00", cash: "", max: 1 }), { payment_amount: 300, payment_cash_amount: null, payment_max_installments: 1 });
  assert.equal(deliveryExtraDiscount(received()), 0);
});

test("à vista gera o desconto autorizado; com conflito, não", () => {
  const cash = received({ amount: 270, condition: "cash", terms: { amount: 300, cash_amount: 270 } });
  assert.equal(deliveryExtraDiscount(cash), 30);
  assert.equal(deliveryExtraDiscount({ ...cash, conflict: true }), 0);
});

test("pagamento normal recebido por inteiro vira uma parcela recebida", () => {
  assert.deepEqual(deliveryInstallments(received(), 300, "2026-12-28"),
    [{ amount: 300, due_date: "2026-12-28", payment_method_id: "pix", received: true }]);
});

test("parcial deixa o saldo em aberto sem forma de pagamento", () => {
  const rows = deliveryInstallments(received({ amount: 100 }), 300, "2026-12-28");
  assert.deepEqual(rows.map((row) => [row.amount, row.received, row.payment_method_id]), [[100, true, "pix"], [200, false, ""]]);
  assert.match(deliveryPaymentWarnings(received({ amount: 100 }), 300).join(" "), /em aberto/);
});

test("cartão parcelado gera parcelas mensais sem perder centavo", () => {
  const rows = deliveryInstallments(received({ amount: 100, installments: 3 }), 100, "2026-12-28");
  assert.deepEqual(rows.map((row) => row.amount), [33.34, 33.33, 33.33]);
  assert.deepEqual(rows.map((row) => row.due_date), ["2026-12-28", "2027-01-28", "2027-02-28"]);
  assert.ok(rows.every((row) => row.received));
});

test("recebido acima do total não é marcado como recebido", () => {
  const rows = deliveryInstallments(received(), 250, "2026-12-28");
  assert.deepEqual(rows.map((row) => [row.amount, row.received]), [[250, false]]);
  assert.match(deliveryPaymentWarnings(received(), 250)[0], /a mais/);
});

test("contrato do banco: recebimento só pela função do motorista e confirmação protegida", () => {
  const sql = readFileSync("supabase/migrations/20261228230000_delivery_payment_terms.sql", "utf8");
  assert.ok(sql.includes("grant insert (payment_amount, payment_cash_amount, payment_max_installments) on table public.logistics_jobs to authenticated;"));
  assert.ok(!/grant (insert|update)[^;]*payment_received/i.test(sql));
  assert.ok(sql.includes("private.owns_logistics_shift(p_org, j.shift_id)"));
  assert.ok(sql.includes("if previous->>'op' = p_op::text"));
  assert.ok(sql.includes("if previous is not null and late then"));
  assert.ok(sql.includes("p_condition is null or p_condition not in ('normal', 'cash')"));
  assert.ok(!sql.includes("can_access_shared_organization_resource"));
  assert.ok(sql.includes("create or replace trigger ac_require_delivery_payment_record"));
  // As validações antigas recusam alteração sem mudança de etapa: condições e recebimento precisam passar.
  const bypass = "- '{payment_amount,payment_cash_amount,payment_max_installments,payment_received,payment_authorized}'::text[]";
  for (const name of ["guard_logistics_driver_transition", "validate_logistics_job"]) {
    const start = sql.indexOf("create or replace function private." + name + "()");
    assert.ok(start > 0 && sql.slice(start, start + 600).includes(bypass), name);
  }
  // Teto autorizado, saldo no banco e aviso para versões publicadas do aplicativo.
  assert.ok(!/grant (insert|update)[^;]*payment_authorized/i.test(sql));
  assert.ok(sql.includes("received > (j.payment_authorized->>'amount')::numeric"));
  assert.ok(sql.includes("private.delivery_payment_balance(new.organization_id, new.order_id, new.id)"));
  assert.ok(sql.includes("Atualize o aplicativo para confirmar esta entrega: há pagamento a receber."));
  assert.ok(!/drop table|drop column|delete from|truncate/i.test(sql));
});

test("portal web: parcial permitido, à vista por inteiro e parcelas só no crédito", () => {
  const job = { payment_amount: 300, payment_cash_amount: 270, payment_max_installments: 3 };
  const pix = { id: "p", type: "pix" }, card = { id: "c", type: "credit_card" };
  assert.match(driverPaymentError(job, { method: null, amount: "300.00", condition: "normal" }), /forma/);
  assert.equal(driverPaymentError(job, { method: pix, amount: "100.00", condition: "normal", installments: 1 }), "");
  assert.match(driverPaymentError(job, { method: pix, amount: "260.00", condition: "cash", installments: 1 }), /inteiro/);
  assert.match(driverPaymentError(job, { method: pix, amount: "300.00", condition: "normal", installments: 2 }), /parcelas/);
  assert.equal(driverInstallmentLimit(job, card, "normal"), 3);
  assert.equal(driverPaymentError({ payment_amount: null }, { method: null, amount: "" }), "");
});

test("desconto à vista entra no modo que a conclusão aceita", () => {
  assert.deepEqual(deliveryDiscountChoice(30, { commercial: false, maxAmount: 30, servicePrice: 300 }), { mode: "amount", value: 30 });
  assert.deepEqual(deliveryDiscountChoice(30, { commercial: false, maxAmount: 0, servicePrice: 300 }), { mode: "percentage", value: 10 });
  assert.deepEqual(deliveryDiscountChoice(30, { commercial: true, maxAmount: 300, servicePrice: 300 }), { mode: "amount", value: 30 });
});

test("registro atrasado e registro repetido são avisados", () => {
  assert.match(deliveryPaymentWarnings(received({ late: true, conflict: true }), 300)[0], /depois que a entrega/);
  assert.match(deliveryPaymentWarnings(received({ conflict: true, history: [{ amount: 300 }] }), 300).join(" "), /Registros anteriores/);
});


test("confirmação de pagamento na entrega no CRM exige valor normal e à vista", () => {
  const required = { requireCash: true };
  assert.match(deliveryTermsError({ amount: "300.00", cash: "", max: 1 }, options, required), /valor à vista/);
  assert.match(deliveryTermsError({ amount: "300.00", cash: "0", max: 1 }, options, required), /valor à vista/);
  assert.equal(deliveryTermsError({ amount: "300.00", cash: "300.00", max: 1 }, {...options,can_discount:false}, required), "");
  assert.equal(deliveryTermsError({ amount: "300.00", cash: "270.00", max: 3 }, options, required), "");
  assert.match(deliveryTermsError({ amount: "300.00", cash: "301.00", max: 1 }, options, required), /maior que o valor/);
});

test("solicitação de confirmação aceita R$450 negociados, não concede desconto nem marca recebido", () => {
  const job={payment_amount:550,payment_cash_amount:500,payment_max_installments:3};
  const form={method:{id:"pix",type:"pix"},amount:"450.00",condition:"cash",installments:1,requestConfirmation:true,confirmationReason:"renegotiated"};
  assert.equal(driverPaymentError(job,form),"");
  assert.match(driverPaymentError(job,{...form,confirmationReason:""}),/justificativa/);
  assert.match(driverPaymentError(job,{...form,confirmationReason:"other",confirmationDetail:""}),/justificativa/);
  assert.equal(driverPaymentError(job,{...form,confirmationReason:"other",confirmationDetail:"Outro motivo detalhado"}),"");
  assert.match(driverPaymentError(job,{...form,amount:"600"}),/passar/);
  const pending=received({amount:450,condition:"cash",confirmation_pending:true,terms:{amount:550,cash_amount:500}});
  assert.equal(deliveryExtraDiscount(pending),0);
  assert.deepEqual(deliveryInstallments(pending,550,"2026-12-30"),[{amount:550,due_date:"2026-12-30",payment_method_id:"pix",received:false}]);
  assert.match(deliveryPaymentWarnings(pending,550).join(" "),/antes de marcar como recebido/);
});

test("conferência só por RPC autorizado, preserva prova física e exclui pagamento não confirmado do saldo", ()=>{
  const sql=readFileSync("supabase/migrations/20261231190000_driver_payment_confirmation.sql","utf8");
  assert.match(sql,/private.owns_logistics_shift\(p_org, j.shift_id\)/);
  assert.match(sql,/where organization_id = p_org and id = p_job for update/);
  assert.match(sql,/'confirmation_pending', true/);
  assert.match(sql,/old.requires_evidence and new.status in/);
  assert.match(sql,/coalesce\(old.payment_received->>'confirmation_pending','false'\) <> 'true' and not exists/);
  assert.match(sql,/coalesce\(j.payment_received->>'confirmation_pending','false'\) <> 'true'/);
  assert.match(sql,/union all\s+select x.name, 'Comprovante de pagamento'/);
  assert.doesNotMatch(sql,/grant (insert|update)/i);
});
