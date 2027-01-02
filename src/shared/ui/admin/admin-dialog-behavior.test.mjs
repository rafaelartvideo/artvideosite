import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { transform } from "esbuild";

test("drag keeps the full window inside every viewport edge", () => {
  const dimensions = {width:930,height:560,viewportWidth:1280,viewportHeight:720};
  for (const [left,top,expected] of [
    [-300,-100,{left:8,top:72}],
    [2000,2000,{left:342,top:152}],
    [175,111,{left:175,top:111}],
  ]) assert.deepEqual(clampAdminDialogPosition({...dimensions,left,top}), expected);
  const narrow = clampAdminDialogPosition({left:1500,top:900,width:768,height:620,viewportWidth:800,viewportHeight:700});
  assert.deepEqual(narrow,{left:24,top:72});
  assert.ok(narrow.left+768<=800 && narrow.top+620<=700);
});

function dialogStack(parentSize, childMaxWidth = "720px", viewportWidth = 1280) {
  const style = () => {
    const values = {};
    return { values, setProperty: (name, value, priority) => { values[name] = [value, priority]; }, removeProperty: name => { delete values[name]; } };
  };
  const observed = [];
  const view = {
    innerWidth: viewportWidth,
    getComputedStyle: () => ({ maxWidth: childMaxWidth }),
    ResizeObserver: class { observe(node) { observed.push(node); } disconnect() { observed.length = 0; } },
    addEventListener() {}, removeEventListener() {},
  };
  const open = [];
  const ownerDocument = { defaultView: view, querySelectorAll: () => open };
  const node = () => ({ ownerDocument, style: style(), offsetWidth: parentSize.width, offsetHeight: parentSize.height });
  const parent = node(), child = node();
  return { open, parent, child, observed };
}

test("janela aberta sobre outra fica menor que ela, com sobra lateral e vertical", () => {
  const { open, parent, child, observed } = dialogStack({ width: 772, height: 820 });
  open.push(parent, child);
  const release = fitNestedAdminDialog(child);
  assert.deepEqual(child.style.values["max-width"], ["min(708px, 720px)", "important"]);
  assert.match(child.style.values["max-height"][0], /^min\(756px, calc\(100dvh/);
  assert.equal(child.style.values["max-height"][1], "important");
  assert.deepEqual(observed, [parent]);
  assert.deepEqual(parent.style.values, {}, "a janela de baixo não muda");
  release();
  assert.deepEqual(child.style.values, {});
});

test("a primeira janela não recebe limite e o celular usa uma sobra menor", () => {
  const alone = dialogStack({ width: 772, height: 820 });
  alone.open.push(alone.child);
  fitNestedAdminDialog(alone.child);
  assert.deepEqual(alone.child.style.values, {});
  assert.deepEqual(nestedAdminDialogLimit({ width: 366, height: 700 }, 390), { width: 342, height: 676 });
  assert.deepEqual(nestedAdminDialogLimit({ width: 1040, height: 820 }, 1366), { width: 976, height: 756 });
  assert.deepEqual(nestedAdminDialogLimit({ width: 320, height: 220 }, 1366), { width: 300, height: 360 }, "janela pequena por baixo não esprime a de cima");
});

test("o AdminDialog aplica o limite, menos em janelas flutuantes e de tela inteira", () => {
  const layout = readFileSync("src/shared/ui/admin/AdminLayout.tsx", "utf8");
  assert.ok(layout.includes("if (!open || !dialogNode || floatingDesktop || coverShell) return;"));
  assert.ok(layout.includes("return fitNestedAdminDialog(dialogNode);"));
});

test("clicking either floating window raises only that window", () => {
  const windows = [{style:{}},{style:{}}];
  const ownerDocument = {querySelectorAll: selector => {
    assert.equal(selector, '[data-admin-dialog-floating="true"]');
    return windows;
  }};
  windows.forEach(node=>node.ownerDocument=ownerDocument);
  activateAdminFloatingDialog(windows[0]);
  assert.deepEqual(windows.map(n=>n.style.zIndex),["150","149"]);
  activateAdminFloatingDialog(windows[1]);
  assert.deepEqual(windows.map(n=>n.style.zIndex),["149","150"]);
});

test("floating mode shares desktop focus, preserves mobile modality and removes drag latency", () => {
  const layout = readFileSync("src/shared/ui/admin/AdminLayout.tsx", "utf8");
  assert.match(layout,/floatingDesktop = floating && desktopWindow/);
  assert.match(layout,/modal=\{floatingDesktop \? false : modal\}/);
  assert.match(layout,/onPointerDownCapture=\{activateWindow\}/);
  assert.match(layout,/onFocusCapture=\{activateWindow\}/);
  assert.match(layout,/event\.target\.closest\('[^']+'\) === event\.currentTarget/);
  assert.match(layout,/node\.style\.setProperty\("transition", "none", "important"\)/);
  assert.match(layout,/const bounds = drag \?\? node\.getBoundingClientRect\(\)/);
  assert.match(layout,/md:cursor-grab md:active:cursor-grabbing/);
  assert.match(layout,/nestedScrollAssist && !floatingDesktop \? scrollNestedDialog : undefined/);
  // A alça visual foi solicitada para indicar movimentação dos modais,
  // sem reintroduzir cursor-move nem atrasos no drag do cabeçalho.
  assert.match(layout, /\{draggable && <GripHorizontal size=\{17\} aria-hidden="true"/);
  assert.match(layout, /pointer-events-none shrink-0 text-muted-foreground/);
  assert.doesNotMatch(layout, /md:cursor-move/);
  const whatsapp = readFileSync("src/features/whatsapp-channels/presentation/WhatsAppConversationModal.tsx", "utf8");
  const editor = readFileSync("src/features/orders/presentation/OrderEditorPage.tsx", "utf8");
  assert.match(whatsapp,/draggable=\{!compactWindow\} floating=\{!compactWindow\} modal=\{!compactWindow\} hideHeader=/);
  assert.match(editor,/draggable floating modal showOverlay=\{false\}/);
});
import {
  activateAdminFloatingDialog,
  clampAdminDialogPosition,
  fitNestedAdminDialog,
  nestedAdminDialogLimit,
  dialogSizingClass,
  preventAdminDialogOutsideInteraction,
  resolveAdminBrowserBottomInset,
  resolveDialogModalMode,
  setDialogMinimizedState,
} from "./admin-dialog-behavior.mjs";

test("DialogContent forwards the React 18 ref to the actual Radix content", async () => {
  const source = readFileSync("src/shared/ui/primitives/dialog.tsx", "utf8");
  const start = source.indexOf("const DialogContent = React.forwardRef");
  assert.ok(start >= 0, "React 18 requires forwardRef for the content DOM ref");
  const component = source.slice(start, source.indexOf("function DialogHeader", start));
  const { code } = await transform(component + "\nreturn DialogContent;", { loader: "tsx" });
  const Content = new Function("React", "DialogRuntimeContext", "useOptionalAdminDialogManager", "useDialogMinimizeAction", "DialogPortal", "DialogOverlay", "DialogPrimitive", "cn", "dialogSizingClass", code)(
    { ...React, useContext: () => null }, {}, () => null, () => () => {},
    "portal", "overlay", { Content: "radix-content" }, () => "", () => "",
  );
  assert.equal(Content.$$typeof, Symbol.for("react.forward_ref"));
  const ref = React.createRef();
  const tree = Content.render({ children: "form", showClose: false }, ref);
  const radix = React.Children.toArray(tree.props.children).find(child => child.type === "radix-content");
  assert.equal(radix.ref, ref, "AdminDialog must receive the actual Radix DOM element");
});

test("restoring one dialog returns any other restored dialog to the dock", () => {
  const tasks = [
    { id: "customer", minimized: false, order: 1 },
    { id: "equipment", minimized: true, order: 2 },
  ];

  assert.deepEqual(setDialogMinimizedState(tasks, "equipment", false), [
    { id: "customer", minimized: true, order: 1 },
    { id: "equipment", minimized: false, order: 2 },
  ]);
});

test("mobile bottom inset keeps a minimum browser-bar clearance when measurement is zero", () => {
  assert.equal(resolveAdminBrowserBottomInset(0, true), 64);
  assert.equal(resolveAdminBrowserBottomInset(28, true), 64);
  assert.equal(resolveAdminBrowserBottomInset(92, true), 92);
  assert.equal(resolveAdminBrowserBottomInset(28, false), 28);
});

test("restored dialogs preserve Radix modal mode, backdrop and body scroll lock", () => {
  // undefined means the Radix default (modal=true).
  assert.equal(resolveDialogModalMode(true, true), true);
  assert.equal(resolveDialogModalMode(true, undefined), undefined);
  assert.equal(resolveDialogModalMode(false, true), true);
  assert.equal(resolveDialogModalMode(false, undefined), undefined);
  // Explicit non-modal calls remain opt-in.
  assert.equal(resolveDialogModalMode(true, false), false);
});

test("admin dialogs do not receive the primitive desktop max-width cap", () => {
  assert.equal(dialogSizingClass(true), "w-[calc(100%-2rem)] max-w-none");
  assert.equal(dialogSizingClass(false), "w-full max-w-[calc(100%-2rem)] sm:max-w-lg");
});

test("outside interaction is prevented instead of dismissing an admin dialog", () => {
  let prevented = false;
  preventAdminDialogOutsideInteraction({ preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
});

test("CRM dialogs use the short tokenized transition and public dialogs keep their animations", () => {
  const dialog = readFileSync("src/shared/ui/primitives/dialog.tsx", "utf8");
  const layout = readFileSync("src/shared/ui/admin/AdminLayout.tsx", "utf8");
  const manager = readFileSync("src/shared/ui/admin/AdminDialogManager.tsx", "utf8");
  const css = readFileSync("src/styles/index.css", "utf8");
  const component = layout.split("export function AdminDialog({")[1].split("export function AdminPage(")[0];

  assert.ok(dialog.includes("const instant = isAdminDialog || Boolean(manager)"));
  assert.match(dialog, /instant\s*\? "admin-dialog-motion"/);
  assert.match(dialog, /: "data-\[state=open\]:animate-in[^"\n]*zoom-in-95/);
  assert.doesNotMatch(component, /\.animate\(|transition-\[max-width,height\]|resizeAnimationRef/);
  assert.ok(component.includes('overlayClassName={cn("admin-dialog-overlay", "admin-dialog-motion"'));
  assert.ok(manager.includes('root.setAttribute("data-crm-dialogs-instant", "true")'));
  assert.ok(manager.includes('root.removeAttribute("data-crm-dialogs-instant")'));
  for(const slot of ["dialog-content","dialog-overlay","alert-dialog-content","alert-dialog-overlay","sheet-content","sheet-overlay","drawer-content","drawer-overlay"]) assert.ok(css.includes('[data-slot="'+slot+'"]'),slot);
  assert.ok(css.includes('html[data-crm-dialogs-instant="true"]'));
  // Decisão de 21/12/2026: modais animam de forma curta, regida por tokens.
  const tokens = readFileSync("src/styles/design-tokens.css", "utf8");
  for (const keyframe of ["uw-dialog-in", "uw-dialog-out", "uw-fade-in", "uw-fade-out"]) assert.ok(tokens.includes("@keyframes " + keyframe), keyframe);
  assert.ok(css.includes("animation-name: uw-dialog-in;") && css.includes("animation-name: uw-dialog-out;"));
  assert.ok(css.includes("var(--motion-duration-overlay-in)") && css.includes("var(--motion-duration-overlay-out)"));
  assert.doesNotMatch(manager,/animate-in fade-in slide-in-from-bottom-2/);
  for(const file of ["FinanceEntriesSection","FinanceCategoriesSection","FinancePaymentMethodsSection","FinanceAccountsSection","FinanceReceiptHistoryDialog"]){
    const src=readFileSync("src/features/finance/presentation/"+file+".tsx","utf8");
    assert.doesNotMatch(src,/transition-\[max-width[^\]]*height\]/,file);
  }
});

test("um único modal mantém o cabeçalho e mostra o conteúdo sem animação após o carregamento", () => {
  const layout = readFileSync("src/shared/ui/admin/AdminLayout.tsx", "utf8");
  const component = layout.split("export function AdminDialog({")[1].split("export function AdminPage(")[0];
  assert.equal((component.match(/<DialogContent\b/g) || []).length, 1);
  assert.equal((component.match(/<Dialog open=\{open\}/g) || []).length, 1);
  assert.match(component, /ref=\{attachDialogContent\}/);
  assert.match(component, /contentRef\.current = node/);
  assert.match(component, /\[open, draggable, dialogNode, floatingDesktop\]/);
  assert.doesNotMatch(component, /node\.animate\(|preparedSizeRef|previousPanelSizeRef|resizeAnimationRef/);
  assert.match(component, /admin-dialog-motion/);
  assert.match(component, /data-admin-dialog-preparing=\{showPreparation/);
  assert.match(component, /data-admin-dialog-ready=\{!showPreparation/);
  assert.match(component, /<DialogTitle className="break-words/);
  assert.match(component, /showPreparation \? "hidden" : "contents"/);
  assert.match(component, /!showPreparation && footer/);
  assert.match(component, /onRetryPreparing && <BtnPrimary/);
  assert.doesNotMatch(component, /h-16 w-16 shrink-0 items-center justify-center rounded-2xl/);
});

test("modais de dados somente revelam formulários e ações depois da preparação real", () => {
  const sources = [
    ["src/features/sales/presentation/SalesOrderDetailDialog.tsx", "Preparando pedido"],
    ["src/features/pdv/presentation/PdvSalesHistory.tsx", "Preparando venda"],
    ["src/features/pdv/presentation/PdvCashReports.tsx", "Preparando relatório de caixa"],
    ["src/features/orders/presentation/OrderSettingsDialog.tsx", "Preparando configurações da OS"],
    ["src/features/finance/presentation/FinanceSettingsSection.tsx", "Preparando configurações financeiras"],
  ];
  for (const [path, label] of sources) {
    const contents = readFileSync(path, "utf8");
    assert.match(contents, /preparing=\{/);
    assert.ok(contents.includes(label), path);
    assert.match(contents, /preparingError=\{/);
    assert.match(contents, /onRetryPreparing=\{/);
  }
});


test("modal de preparação é usado em estoque, comercial, financeiro e operações de auditoria", () => {
  const files = [
    "src/features/products/presentation/InventoryCatalogSettingsDialog.tsx",
    "src/features/sales/presentation/SalesPaymentTermsDialog.tsx",
    "src/features/sales/presentation/SalesReturnsDialog.tsx",
    "src/features/sales/presentation/SalesDeliveryDialog.tsx",
    "src/features/sales/presentation/SalesProposalDetailDialog.tsx",
    "src/features/audit/presentation/TabAuditLog.tsx",
    "src/features/management/presentation/ManagementTrashDialog.tsx",
    "src/features/technician-panel/presentation/TechnicianOrderHistoryDialog.tsx",
    "src/features/platform-providers/presentation/ProviderDetailsDialog.tsx",
    "src/features/sales/presentation/SalesProductDetailsDialog.tsx",
    "src/features/sales/presentation/SalesCheckoutDialog.tsx",
  ];
  for (const path of files) {
    const contents = readFileSync(path, "utf8");
    assert.match(contents, /preparing=\{/);
    assert.match(contents, /preparingText="Preparando /);
  }
});


test("Financeiro aguarda dados de extratos, contas e recibos na primeira abertura", () => {
  const paths = [
    "src/features/finance/presentation/FinanceEntriesSection.tsx",
    "src/features/finance/presentation/FinanceAccountsSection.tsx",
    "src/features/finance/presentation/FinanceReceiptHistoryDialog.tsx",
  ];
  for (const path of paths) {
    const source = readFileSync(path, "utf8");
    assert.match(source, /preparing=\{/);
    assert.match(source, /preparingText="Preparando /);
    assert.match(source, /onRetryPreparing=\{/);
  }
  const entries = readFileSync(paths[0], "utf8");
  const accounts = readFileSync(paths[1], "utf8");
  assert.match(entries, /preparingKey=\{selectedEntryId\}/);
  assert.match(accounts, /preparingKey=\{selectedAccount.id\}/);
});



test("a rolagem assistida dos modais não intercepta o zoom dos visualizadores", () => {
  const layout = readFileSync("src/shared/ui/admin/AdminLayout.tsx", "utf8");
  const orders = readFileSync("src/features/orders/presentation/OrderImages.tsx", "utf8");
  const whatsapp = readFileSync("src/features/whatsapp-channels/presentation/UnionWhatsAppMediaViewer.tsx", "utf8");
  const pdf = readFileSync("src/shared/ui/admin/PdfInlineViewer.tsx", "utf8");
  const assist = layout.split("const scrollNestedDialog =")[1].split("// O conteúdo mantém a mesma janela")[0];
  assert.ok(assist.indexOf('closest("[data-wheel-zoom]")') >= 0);
  assert.ok(assist.indexOf('closest("[data-wheel-zoom]")') < assist.indexOf("event.stopPropagation()"));
  assert.match(orders, /<UnionWhatsAppMediaViewer/);
  for (const source of [whatsapp, pdf]) {
    assert.match(source, /data-wheel-zoom/);
    assert.match(source, /addEventListener\("wheel",\s*onWheel,\s*\{\s*passive:\s*false\s*\}\)/);
    assert.match(source, /removeEventListener\("wheel",\s*onWheel\)/);
  }
  assert.match(pdf, /event.shiftKey/);
  assert.match(pdf, /viewportElement.scrollTop \+=/);
});

test("mobile keyboard overlays the shared modal without shrinking or removing its footer", () => {
  const layout = readFileSync("src/shared/ui/admin/AdminLayout.tsx", "utf8").replace(/\r\n/g, "\n"); // CRLF no checkout do Windows
  const dialog = layout.split("export function AdminDialog({")[1].split("export function AdminPage(")[0];
  assert.doesNotMatch(dialog, /hideFooterWhileKeyboardOpen|keyboardOpen|visibleWidth|visibleHeight/);
  assert.match(dialog, /!showPreparation && footer && <div data-admin-dialog-footer="true"/);
  const html = readFileSync("index.html", "utf8");
  assert.match(html, /interactive-widget=resizes-visual/);

  const start = dialog.indexOf("  React.useEffect(() => {\n    if (!open) return;\n    const viewport = window.visualViewport;");
  const end = dialog.indexOf("  const activateWindow", start);
  assert.ok(start >= 0 && end > start);
  const effect = dialog.slice(start, end);
  const events = new Map();
  const viewport = { height: 740, offsetTop: 0, addEventListener(name, fn) { events.set(name, fn); }, removeEventListener(name) { events.delete(name); } };
  const media = { matches: true, addEventListener() {}, removeEventListener() {} };
  const touch = { ...media };
  const fakeWindow = { innerHeight: 740, visualViewport: viewport, matchMedia: query => query === "(pointer: coarse)" ? touch : media, addEventListener() {}, removeEventListener() {} };
  let inset;
  let cleanup;
  new Function("React", "open", "window", "setBrowserBottomInset", "resolveAdminBrowserBottomInset", effect)(
    { useEffect: fn => { cleanup = fn(); } }, true, fakeWindow, value => { inset = value; }, resolveAdminBrowserBottomInset);
  assert.equal(inset, 64);
  viewport.height = 400;
  events.get("resize")();
  assert.equal(inset, 64);
  viewport.offsetTop = 240;
  events.get("scroll")();
  assert.equal(inset, 64);
  viewport.height = 740;
  viewport.offsetTop = 0;
  events.get("resize")();
  assert.equal(inset, 64);
  // Wide touch tablets must not receive keyboard-induced insets either.
  media.matches = false;
  viewport.height = 400;
  events.get("resize")();
  assert.equal(inset, 0);
  // Preserve desktop viewport handling.
  touch.matches = false;
  events.get("resize")();
  assert.equal(inset, 340);
  cleanup();
});
