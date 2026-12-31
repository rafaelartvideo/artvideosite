export function setDialogMinimizedState(tasks, id, minimized) {
  return tasks.map(item => {
    if (item.id === id) return { ...item, minimized };
    if (!minimized && !item.minimized) return { ...item, minimized: true };
    return item;
  });
}

export function resolveAdminBrowserBottomInset(measuredInset, isMobile) {
  const normalized = Math.max(0, Math.round(Number(measuredInset) || 0));
  return isMobile ? Math.max(64, normalized) : normalized;
}

export function resolveDialogModalMode(_isManaged, requestedModal) {
  // Um modal restaurado conserva a mesma modalidade da primeira abertura.
  // O Radix faz o bloqueio de scroll, a camada escura e o focus trap.
  // Enquanto minimizado, a raiz fica fechada (ver primitives/dialog.tsx).
  return requestedModal;
}

export function dialogSizingClass(isAdminDialog) {
  return isAdminDialog
    ? "w-[calc(100%-2rem)] max-w-none"
    : "w-full max-w-[calc(100%-2rem)] sm:max-w-lg";
}

export function preventAdminDialogOutsideInteraction(event) {
  event.preventDefault();
}

export function clampAdminDialogPosition({ left, top, width, height, viewportWidth, viewportHeight, topInset = 72, gap = 8 }) {
  const minTop = Math.min(topInset, Math.max(gap, viewportHeight - height - gap));
  return {
    left: Math.max(gap, Math.min(left, Math.max(gap, viewportWidth - width - gap))),
    top: Math.max(minTop, Math.min(top, Math.max(minTop, viewportHeight - height - gap))),
  };
}

// Janela aberta sobre outra: menor que a de baixo, com uma sobra dos quatro lados.
// O piso evita que uma janela pequena por baixo esprema o formulário de cima.
export function nestedAdminDialogLimit(parent, viewportWidth) {
  const gutter = viewportWidth >= 768 ? 32 : 12;
  return {
    width: Math.max(300, Math.round(parent.width - gutter * 2)),
    height: Math.max(360, Math.round(parent.height - gutter * 2)),
  };
}

export function fitNestedAdminDialog(node) {
  const doc = node.ownerDocument;
  const view = doc.defaultView;
  const open = [...doc.querySelectorAll('[data-admin-dialog-content="true"][data-state="open"]')];
  const parent = open[open.indexOf(node) - 1];
  if (!parent) return () => {};
  const clear = () => {
    node.style.removeProperty("max-width");
    node.style.removeProperty("max-height");
  };
  const fit = () => {
    clear();
    // O limite só reduz: a largura própria da janela continua valendo quando é menor.
    const own = view.getComputedStyle(node).maxWidth;
    const limit = nestedAdminDialogLimit({ width: parent.offsetWidth, height: parent.offsetHeight }, view.innerWidth);
    node.style.setProperty("max-width", own && own !== "none" ? `min(${limit.width}px, ${own})` : `${limit.width}px`, "important");
    node.style.setProperty("max-height", `min(${limit.height}px, calc(100dvh - var(--admin-shell-header-height, 4rem) - var(--admin-browser-bottom-inset, 0px) - 0.75rem))`, "important");
  };
  fit();
  const observer = new view.ResizeObserver(fit);
  observer.observe(parent);
  view.addEventListener("resize", fit);
  return () => {
    observer.disconnect();
    view.removeEventListener("resize", fit);
    clear();
  };
}

export function activateAdminFloatingDialog(node) {
  for (const dialog of node.ownerDocument.querySelectorAll('[data-admin-dialog-floating="true"]')) {
    // Keep ordinary dialogs at z-150 above parked windows and preserve their overlays.
    dialog.style.zIndex = dialog === node ? "150" : "149";
  }
}

