import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = path => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

test("modal fora da garantia possui aviso acessível de alto contraste e exclamação", async () => {
  const dialog = read("src/features/orders/presentation/OrderReturnStartDialog.tsx");
  assert.ok((await transformWithEsbuild(dialog, "OrderReturnStartDialog.tsx", { loader: "tsx" })).code);
  assert.match(dialog, /<CircleAlert size=\{19\} strokeWidth=\{2\.5\} \/>/);
  assert.match(dialog, /role="alert" className="flex items-start gap-3 rounded-xl/);
  assert.match(dialog, /bg-amber-50/);
  assert.match(dialog, /text-amber-950/);
  assert.match(dialog, /dark:bg-amber-500\/15 dark:text-amber-100/);
  assert.match(dialog, /role="alert" className="flex items-start gap-3 rounded-xl[^"]*text-amber-950[^"]*dark:text-amber-100"/);
});

test("validade da garantia acompanha o título Iniciar retorno em azul primário, sem texto duplicado", async () => {
  const dialog = read("src/features/orders/presentation/OrderReturnStartDialog.tsx");
  const layout = read("src/shared/ui/admin/AdminLayout.tsx");
  assert.ok((await transformWithEsbuild(dialog, "OrderReturnStartDialog.tsx", { loader: "tsx" })).code);
  assert.match(dialog, /title=\{isReopening \|\| expired\s*\? <span[\s\S]*?<span>\{dialogTitle\}<\/span>[\s\S]*?: <span className="inline-flex flex-wrap items-baseline[^"]*">\s*<span>\{dialogTitle\}<\/span>/);
  assert.match(dialog, /!loading && eligibility\?\.eligible && eligibility\.warranty_expires_at/);
  assert.match(dialog, /className="text-sm font-semibold text-primary"/);
  assert.match(dialog, /minimizedTitle=\{dialogTitle\}/);
  assert.match(layout, /minimizedTitle: minimizedTitleOverride/);
  assert.match(layout, /const minimizedTitle = minimizedTitleOverride/);
  assert.equal((dialog.match(/Garantia válida até/g) || []).length, 1);
});

test("diagnóstico mostra Cliente com ações normais antes da seção completa de Equipamento", async () => {
  const detail = read("src/features/orders/presentation/OrderDetailsPage.tsx");
  const content = read("src/features/orders/presentation/OrderDetailsContent.tsx");
  assert.ok((await transformWithEsbuild(detail, "OrderDetailsPage.tsx", { loader: "tsx" })).code);
  assert.ok((await transformWithEsbuild(content, "OrderDetailsContent.tsx", { loader: "tsx" })).code);
  assert.match(content, /export function OrderEquipmentDetailsSection/);
  assert.match(content, /<Section title=\{hasPendingEquipment\(detail\)[\s\S]*?: "Equipamento"\}/);
  assert.match(content, /<OrderDeviceUnlockReadOnly/);
  assert.match(content, /<OrderImageDownloadMenu images=\{labelImages\}/);
  assert.match(content, /<OrderImageDownloadMenu images=\{equipmentImages\}/);
  assert.match(content, /<OrderEquipmentDetailsSection detail=\{detail\} hasPermission=\{hasPermission\}/);
  assert.match(content, /export function OrderCustomerDetailsSection/);
  assert.match(content, /hasPermission\("orders\.section\.customer"\)/);
  assert.match(content, /<Section\s+title="Cliente"/);
  const conditionalStart = detail.indexOf("{returnDiagnosisActive\n");
  const customerPosition = detail.indexOf("<OrderCustomerDetailsSection", conditionalStart);
  const equipmentPosition = detail.indexOf("<OrderEquipmentDetailsSection detail={detail}", conditionalStart);
  const gatePosition = detail.indexOf("<OrderReturnDiagnosisGate", conditionalStart);
  assert.ok(conditionalStart >= 0 && customerPosition > conditionalStart
    && equipmentPosition > customerPosition && gatePosition > equipmentPosition,
    "cliente com ações primeiro, depois equipamento, depois diagnóstico");
  assert.match(detail, /onSendSignature=\{!pendingEquipment && !monitorView && hasPermission\("documents\.signatures\.send"\)/);
  assert.match(detail, /onWhatsApp=\{!monitorView && \(canUseWhatsAppModal \|\| canOpenExternalWhatsApp\)/);
  assert.match(detail, /const canOpenExternalWhatsApp = hasPermission\("sac_digital\.messages\.send"\)/);
  assert.match(detail, /const canUseWhatsAppModal = !monitorView && Boolean\(detail\?\.organization_id\) && hasPermission\("whatsapp\.inbox\.view"\)/);
  assert.match(content, /aria-label="Enviar documento para assinatura"/);
  assert.match(content, /aria-label="Abrir endereço no mapa"/);
  assert.match(content, /<OrderCallAction\b/);
  assert.match(content, /aria-label="Abrir WhatsApp do cliente"/);
  assert.equal((content.match(/title="Cliente"/g) || []).length, 1,
    "uma única implementação compartilhada de Cliente");
  const skeleton = read("src/features/orders/presentation/OrdersSkeletons.tsx");
  assert.match(skeleton, /returnDiagnosis && <SectionSkeleton lines=\{3\} \/>/);
  assert.match(detail, /!returnDiagnosisActive && canOpenDocumentsPage/);
  assert.match(detail, /!isDisposal && !returnDiagnosisActive && canShowPartRequests && hasPermission\("orders\.section\.parts"\) && quoteExecutionAllowed/);
  assert.match(detail, /!returnDiagnosisActive && !\(detail\.completed_at && detail\.closure_outcome === "rejected_quote_return"\) && \(detail\.situation as any\)\?\.name && <StatusBadge/);
});

test("classificação do retorno usa toggles exclusivos sem cards e mantém ambas as descrições", async () => {
  const gate = read("src/features/orders/presentation/OrderReturnDiagnosisGate.tsx");
  assert.ok((await transformWithEsbuild(gate, "OrderReturnDiagnosisGate.tsx", { loader: "tsx" })).code);
  assert.match(gate, /role="switch" aria-checked=\{checked\}/);
  assert.match(gate, /setDamageKind\(current => current === option.value \? "" : option.value\)/);
  assert.match(gate, /useState<DamageKind \| "">\(""\)/);
  assert.match(gate, /disabled=\{busy \|\| !canClassify\}/);
  assert.match(gate, /\{option\.description\}/);
  assert.doesNotMatch(gate, /type="radio"|role="radiogroup"|bg-primary\/5/);
});

test("Confirmar aparece somente na toolbar sticky e mantém a validação dos três campos", async () => {
  const gate = read("src/features/orders/presentation/OrderReturnDiagnosisGate.tsx");
  const actions = read("src/features/orders/presentation/OrderDetailsActions.tsx");
  const detail = read("src/features/orders/presentation/OrderDetailsPage.tsx");
  assert.ok((await transformWithEsbuild(actions, "OrderDetailsActions.tsx", { loader: "tsx" })).code);
  assert.match(gate, /footerHost && createPortal\(/);
  assert.match(gate, /setConfirmationOpen\(true\)/);
  assert.match(gate, /<AdminDialog/);
  assert.match(gate, /open=\{confirmationOpen\}/);
  assert.match(gate, /<BtnPrimary disabled=\{!canConfirm\} loading=\{busy\}/);
  assert.match(gate, /<CheckCircle2 size=\{17\} \/><span className="sr-only md:not-sr-only">Confirmar<\/span>/);
  assert.match(gate, /diagnosis\.trim\(\)\.length >= 5 && solution\.trim\(\)\.length >= 5/);
  assert.match(gate, /Boolean\(damageKind\)/);
  assert.match(actions, /<AdminStickyToolbar/);
  assert.match(actions, /returnAwaitingDiagnosis && <div id=\{"os-return-diagnosis-toolbar-" \+ detail\.id\}/);
  assert.match(detail, /footerHostId=\{"os-return-diagnosis-toolbar-" \+ detail\.id\}/);
});
