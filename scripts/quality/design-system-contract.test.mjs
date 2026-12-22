import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contrato do Design System do Union World (CRM). Estes testes protegem a ARQUITETURA
// (tokens centrais, componentes compartilhados e regras de motion), não pixels.
// Documentação: cofre Obsidian, nota "Design System do Union World".
const read = path => readFileSync(path, "utf8");
const tokens = read("src/styles/design-tokens.css");
const css = read("src/styles/index.css");

test("tokens de motion, camadas, elevação e controles existem em um só arquivo", () => {
  for (const token of [
    "--motion-duration-press", "--motion-duration-hover", "--motion-duration-state",
    "--motion-duration-overlay-in", "--motion-duration-overlay-out", "--motion-duration-nav", "--motion-duration-panel",
    "--motion-ease-out", "--motion-ease-in-out", "--motion-ease-standard",
    "--z-sticky", "--z-page", "--z-overlay", "--z-dialog", "--z-popover", "--z-toast",
    "--elevation-1", "--elevation-2", "--elevation-3",
    "--control-height-sm", "--control-height-md", "--control-height-lg",
    "--radius-control", "--radius-card", "--state-press-scale",
  ]) assert.ok(tokens.includes(token + ":"), `Falta o token ${token}`);
  assert.ok(css.includes("@import './design-tokens.css';"), "index.css deve importar os tokens");
});

test("durações seguem as faixas de referência e a saída é mais curta que a entrada", () => {
  const ms = name => Number(new RegExp(`${name}:\\s*(\\d+)ms`).exec(tokens)?.[1]);
  assert.ok(ms("--motion-duration-press") >= 60 && ms("--motion-duration-press") <= 150);
  assert.ok(ms("--motion-duration-hover") >= 80 && ms("--motion-duration-hover") <= 150);
  assert.ok(ms("--motion-duration-state") >= 120 && ms("--motion-duration-state") <= 200);
  assert.ok(ms("--motion-duration-nav") >= 180 && ms("--motion-duration-nav") <= 250);
  assert.ok(ms("--motion-duration-overlay-out") < ms("--motion-duration-overlay-in"));
});

test("prefers-reduced-motion zera as durações pelos tokens", () => {
  const block = tokens.slice(tokens.indexOf("@media (prefers-reduced-motion: reduce)"));
  for (const name of ["press", "hover", "state", "overlay-in", "overlay-out", "nav", "panel"]) {
    assert.match(block, new RegExp(`--motion-duration-${name}:\\s*0\\.01ms`), name);
  }
  assert.match(block, /--state-press-scale:\s*1/);
});

test("camadas literais usadas pelos modais coincidem com os tokens", () => {
  const z = name => Number(new RegExp(`--z-${name}:\\s*(\\d+)`).exec(tokens)?.[1]);
  assert.equal(z("overlay"), 140);
  assert.equal(z("dialog"), 150);
  assert.equal(z("popover"), 300);
  assert.ok(read("src/shared/ui/primitives/dialog.tsx").includes("z-[140]"));
  assert.ok(read("src/shared/ui/primitives/dialog.tsx").includes("z-[150]"));
  assert.ok(read("src/shared/ui/primitives/select.tsx").includes("z-[300]"));
});

test("componentes compartilhados usam utilitários de motion, nunca transition-all", () => {
  for (const file of [
    "src/shared/ui/primitives/button.tsx", "src/shared/ui/primitives/switch.tsx", "src/shared/ui/primitives/checkbox.tsx",
    "src/shared/ui/primitives/radio-group.tsx", "src/shared/ui/primitives/input.tsx", "src/shared/ui/primitives/textarea.tsx",
    "src/shared/ui/admin/AdminLayout.tsx", "src/shared/ui/admin/AdminSubsectionTabs.tsx",
    "src/features/admin-shell/presentation/AdminNavigation.tsx",
  ]) {
    const src = read(file);
    assert.doesNotMatch(src, /\btransition-all\b/, `${file} não deve usar transition-all`);
    if (file.includes("/primitives/")) assert.doesNotMatch(src, /\bduration-\d{3,}\b/, `${file} não deve fixar duração em ms; use os tokens`);
  }
  for (const utility of ["motion-interactive", "motion-press", "motion-state", "motion-nav", "motion-rotate"]) {
    assert.ok(tokens.includes(`@utility ${utility}`), utility);
  }
});

test("menu lateral, abas e subnav usam o indicador deslizante compartilhado", () => {
  const indicator = read("src/shared/ui/motion/sliding-indicator.tsx");
  assert.ok(indicator.includes("translate3d(") && indicator.includes("motion-nav"));
  assert.ok(indicator.includes("offsetLeft") && indicator.includes("offsetTop"));
  assert.ok(indicator.includes("ResizeObserver") && indicator.includes("MutationObserver"));
  for (const file of [
    "src/features/admin-shell/presentation/AdminSidebar.tsx",
    "src/shared/ui/admin/AdminSubsectionTabs.tsx",
    "src/shared/ui/admin/AdminSubnav.tsx",
  ]) {
    const src = read(file);
    assert.ok(src.includes("useSlidingIndicator") && src.includes("<SlidingIndicator"), file);
  }
  const item = read("src/features/admin-shell/presentation/AdminNavigation.tsx");
  assert.ok(item.includes('data-indicator-active={active ? "true" : undefined}'));
  // O destaque do item ativo pertence ao indicador; o item não pinta fundo próprio ao ficar ativo.
  assert.doesNotMatch(item, /bg-\[#1c3153\]/);
  // A navegação é imediata: o clique chama onNavigate sem esperar a animação.
  assert.ok(item.includes("onClick={onClick}"));
});

test("AdminButton tem estados: pressionado, carregando sem salto, sucesso e erro", () => {
  const layout = read("src/shared/ui/admin/AdminLayout.tsx");
  const button = layout.slice(layout.indexOf("export const AdminButton"), layout.indexOf("export const AdminRowActionsTrigger"));
  assert.ok(button.includes("motion-press"));
  assert.ok(button.includes("lockedWidth"), "carregando/confirmando não pode alterar a largura");
  // useLayoutEffect direto no AdminButton emite aviso de SSR nos testes com renderToStaticMarkup e travou o CI.
  assert.ok(button.includes("useIsomorphicLayoutEffect(() =>"), "AdminButton deve usar o layout effect isomórfico");
  assert.ok(button.includes("data-admin-status"));
  assert.ok(button.includes("if (!resolvedOnClick || resolvedLoading) return;"), "bloqueia clique duplo");
  // O sucesso só aparece depois de a Promise resolver, e só quando a tela pediu `feedback`.
  assert.match(button, /result\.then\(\s*\(\) => \{\s*setActionLoading\(false\);\s*if \(feedback\)/);
  assert.match(button, /\(\) => \{\s*setActionLoading\(false\);\s*if \(feedback\) \{ setLocalStatus\("error"\)/);
});

test("Switch compartilhado anima o estado e bloqueia durante operação assíncrona", () => {
  const sw = read("src/shared/ui/primitives/switch.tsx");
  assert.ok(sw.includes("motion-state") && sw.includes("loading"));
  assert.ok(sw.includes("disabled={disabled || loading}"));
});

test("modais do CRM usam transição curta tokenizada e respeitam reduced-motion", () => {
  assert.ok(css.includes("animation-name: uw-dialog-in;") && css.includes("animation-name: uw-dialog-out;"));
  assert.ok(css.includes("var(--motion-duration-overlay-in)") && css.includes("var(--motion-duration-overlay-out)"));
  assert.doesNotMatch(css, /admin-dialog-no-animation/);
});

test("indicador só desliza quando o item ativo muda (ajuste de layout não anima)", () => {
  const hook = read("src/shared/ui/motion/sliding-indicator.tsx");
  assert.ok(hook.includes("lastKeyRef.current !== activeKey"), "animação liberada só por mudança de activeKey");
  assert.ok(hook.includes("ready: ready && animating"), "ajuste causado por layout (modal, fontes, resize) é aplicado na hora");
  assert.ok(!hook.includes("React.useLayoutEffect("), "usar o layout effect isomórfico (aviso de SSR travou o CI)");
});

test("camada de acabamento do CRM é importada, escopada e sem layout", () => {
  const index = read("src/styles/index.css");
  const polish = read("src/styles/crm-polish.css");
  assert.ok(index.includes("@import './crm-polish.css';"));
  // Nada de transição de dimensões nem seletores globais soltos de elementos do site público.
  assert.doesNotMatch(polish, /transition(-property)?:[^;]*\b(width|height|margin|padding|top|left)\b/);
  assert.doesNotMatch(polish, /^(button|input|a|table|\.btn)\b/m);
});

test("botão de conclusão da OS não tem separador entre ícone e texto", () => {
  const source = read("src/features/orders/presentation/OrderConclusionButton.tsx");
  assert.ok(!source.includes("border-r"), "o ícone não pode ter borda lateral");
  assert.ok(!source.includes("transition-all"), "transição vem do AdminButton (motion-press)");
});

test("AdminButton com carregamento mantém o espaçamento entre ícone e texto", () => {
  const layout = read("src/shared/ui/admin/AdminLayout.tsx");
  assert.ok(layout.includes('className="inline-grid min-w-0 items-center justify-items-center gap-[inherit]"'), "o grid de estados deve herdar o gap do botão");
});
