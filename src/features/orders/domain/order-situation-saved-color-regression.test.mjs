import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = path => readFileSync(path, "utf8");

test("badge de situação prioriza sempre a cor salva, mesmo em nomes reconhecidos", async () => {
  const feedback = read("src/shared/ui/admin/AdminFeedback.tsx");
  assert.ok((await transformWithEsbuild(feedback, "AdminFeedback.tsx", { loader: "tsx" })).code);
  assert.match(feedback, /const savedColor = color\?\.trim\(\)/);
  assert.match(feedback, /const customColor = Boolean\(savedColor && isHexColor\(savedColor\)\)/);
  assert.match(feedback, /if \(!customColor\) \{/);
  assert.match(feedback, /customColor \? "border-solid" : STATUS_TONE_CLASSES\[tone\]\.badge/);
  assert.match(feedback, /backgroundColor: `\$\{savedColor\}18`/);
  assert.match(feedback, /borderColor: `\$\{savedColor\}66`/);
  assert.match(feedback, /color: savedColor/);
  assert.match(feedback, /boxShadow: "none"/);
  assert.match(feedback, /animation: "none"/);
  assert.doesNotMatch(feedback, /tone === "neutral" && Boolean\(color/);
});

test("lista de OS usa a situação cadastrada nos badges desktop e mobile", async () => {
  const table = read("src/features/orders/presentation/OrdersTable.tsx");
  assert.ok((await transformWithEsbuild(table, "OrdersTable.tsx", { loader: "tsx" })).code);
  // Badge compartilhado: a cor salva é passada pela mesma função nos dois layouts.
  assert.match(table, /<StatusBadge status=\{order\.situation\.name\} color=\{order\.situation\?\.color\} \/>/);
  assert.equal((table.match(/\{situationDisplay\(o\)\}/g)||[]).length, 2,
    "A listagem usa a mesma apresentação no desktop e no mobile.");
  assert.match(table, /order\.completed_at && order\.closure_outcome === "rejected_quote_return"/);
});

test("legenda de OS compartilha a cor da barra vertical, sem cores duplicadas", async () => {
  const table = read("src/features/orders/presentation/OrdersTable.tsx");
  const palette = read("src/features/orders/domain/order-status-palette.ts");
  const tones = read("src/shared/domain/status-tone.ts");
  assert.ok((await transformWithEsbuild(table, "OrdersTable.tsx", { loader: "tsx" })).code);
  assert.match(table, /\(\["Aberta", "Fechada", "Cancelada", "Retorno"\] as const\)\.map\(status =>/);
  assert.match(table, /color=\{getOrderStatusHex\(status\)\}/);
  const legend = read("src/shared/ui/admin/AdminProgressiveTable.tsx");
  assert.match(legend, /backgroundColor:color,backgroundImage:gradient/);
  assert.equal((table.match(/backgroundColor: getOrderStatusHex\(\(o\.order_status as any\)\?\.name/g) || []).length, 2,
    "As barras vertical desktop e mobile devem consumir a mesma paleta da legenda.");
  assert.match(palette, /STATUS_TONE_HEX\[tone\]/);
  assert.match(palette, /ORDER_RETURN_HEX = "#f97316"/);
  assert.match(table, /Boolean\(o\.return_root_id\)/);
  assert.match(palette, /isReturn \|\| String\(status/);
  assert.match(tones, /success: "#059669"/);
  assert.match(tones, /progress: "#3b82f6"/);
  assert.match(tones, /danger: "#dc2626"/);
  assert.doesNotMatch(table, /rounded-full bg-\[#16a34a\]|rounded-full bg-\[#0057e7\]/);
});

test("conclusão usa o botão primário do CRM e cancelamento aplica o estilo 4 de rejeitar orçamento", async () => {
  const conclusion = read("src/features/orders/presentation/OrderConclusionButton.tsx");
  const details = read("src/features/orders/presentation/OrderDetailsActions.tsx");
  const kanban = read("src/features/orders/presentation/OrdersKanban.tsx");
  const dialog = read("src/features/orders/presentation/OrderCancelDialog.tsx");
  const quote = read("src/features/orders/presentation/OrderQuoteWorkspace.tsx");
  for (const [name, source] of [
    ["OrderConclusionButton", conclusion],
    ["OrderDetailsActions", details],
    ["OrdersKanban", kanban],
    ["OrderCancelDialog", dialog],
  ]) assert.ok((await transformWithEsbuild(source, name + ".tsx", { loader: "tsx" })).code);

  // A conclusão segue a cor, o raio e o tamanho do componente primário compartilhado.
  assert.match(conclusion, /<AdminButton/);
  assert.match(conclusion, /variant="primary"/);
  assert.match(conclusion, /<CircleCheck\b/);
  assert.doesNotMatch(conclusion, /#059669|rounded-full|PaymentsIcon/);
  assert.doesNotMatch(conclusion, /ArrowRight|border-\[3px\]/);
  assert.doesNotMatch(conclusion, /bg-\[#B9FC01\]/);
  assert.match(quote, /variant="quaternary"[^>]*onClick=\{\(\)=>openAction\("reject"\)\}/);
  assert.match(details, /variant="quaternary" onClick=\{\(\) => setCancelOpen\(true\)\}/);
  assert.match(kanban, /<AdminButton variant="quaternary" size="sm"[^\n]*setCancelTarget\(order\)/);
  assert.match(dialog, /variant="quaternary"/);
  assert.match(dialog, /onClick=\{\(\) => void onConfirm\(reason\.trim\(\)\)\}/);
  assert.match(dialog, /loadingText="Cancelando\.\.\."/);
});

test("OS aberta sem equipamento tem barra verde e amarela e legenda correspondente",()=>{
 const table=read("src/features/orders/presentation/OrdersTable.tsx");
 const palette=read("src/features/orders/domain/order-status-palette.ts");
 assert.match(palette,/STATUS_TONE_HEX.success\} 50%, \$\{STATUS_TONE_HEX.pending\} 50%/);
 assert.equal((table.match(/backgroundImage: isOpenPendingEquipment\(o\) \? ORDER_PENDING_EQUIPMENT_GRADIENT/g)||[]).length,2);
 assert.match(table,/label="Aberta · Equipamento pendente" gradient=\{ORDER_PENDING_EQUIPMENT_GRADIENT\}/);
 assert.match(table,/hasPendingEquipment\(order\) && !isCancelled\(order\) && !order.completed_at/);
 assert.match(table,/canPrint && !hasPendingEquipment\(order\)/);
});

test("cancelamento de OS usa motivos persistentes por empresa e rodapé compacto", async () => {
  const dialog = read("src/features/orders/presentation/OrderCancelDialog.tsx");
  const migration = read("supabase/migrations/20261221215526_service_order_cancellation_reason_catalog.sql");
  assert.ok((await transformWithEsbuild(dialog,"OrderCancelDialog.tsx",{loader:"tsx"})).code);
  assert.match(dialog, /<FSelect label="Motivo do cancelamento"/);
  assert.match(dialog, /ariaLabel="Adicionar motivo"/);
  assert.match(dialog, /\.eq\("organization_id", organizationId\)/);
  assert.match(dialog, /\.insert\(\{ organization_id: organizationId, reason: name \}\)/);
  assert.match(dialog, /!creating && reason\.trim\(\)\.length >= 3/);
  assert.match(dialog, /onClick=\{onClose\} className="shrink-0">Fechar/);
  assert.doesNotMatch(dialog, /<textarea|flex-col-reverse/);
  assert.match(migration, /enable row level security/);
  assert.match(migration, /has_effective_organization_permission\(organization_id,'orders.cancel'\)/);
  assert.match(migration, /grant insert \(organization_id, reason\)/);
  assert.match(migration, /created_by=\(select auth.uid\(\)\)/);
});

test("Fechar de modal tem X e Voltar de navegação conserva a seta", async () => {
  const layout = read("src/shared/ui/admin/AdminLayout.tsx");
  const finance = read("src/features/finance/presentation/FinanceEntriesSection.tsx");
  const footer = read("src/features/orders/presentation/OrderDetailsActions.tsx");
  assert.ok((await transformWithEsbuild(layout,"AdminLayout.tsx",{loader:"tsx"})).code);
  assert.match(layout, /const isCloseAction/);
  assert.match(layout, /onClick === dialogDismiss/);
  assert.match(layout, /<X size=\{17\} className="shrink-0" aria-hidden="true" \/><span>Fechar<\/span>/);
  assert.match(layout, /!isCloseAction && \/\^voltar/);
  assert.match(footer, /ariaLabel="Voltar"/);
  assert.match(finance, /onClick=\{closePaymentCorrection\}>Voltar/);
});
