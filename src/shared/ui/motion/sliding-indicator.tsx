import * as React from "react";
import { cn } from "@/shared/domain/formatters";

/**
 * Indicador ativo compartilhado do Union World.
 *
 * Um único elemento absoluto dentro do container desliza (transform) até o item
 * ativo, partindo da posição anterior. A navegação nunca espera a animação: o
 * item ativo muda na hora e o indicador apenas acompanha.
 *
 * - Medição por offsetLeft/offsetTop: não sofre com `scale` de ancestrais
 *   (ex.: abertura de modal) nem com a rolagem horizontal das abas.
 * - Reposiciona sozinho quando o item ativo muda, o container é redimensionado,
 *   fontes carregam, menus expandem/recolhem ou permissões alteram os itens.
 * - Só anima quando o item ativo muda (`activeKey`). Reposicionamento causado pelo
 *   layout (abrir modal, barra de rolagem, fontes, redimensionar, submenu) é aplicado
 *   na hora, sem deslizar: movimento intencional ≠ ajuste de layout.
 * - A primeira medição não anima (sem "voo" ao montar).
 * - Durações e curva vêm de design-tokens.css (`motion-nav`) e respeitam
 *   prefers-reduced-motion.
 */

// Evita o aviso de SSR (renderToString em testes) sem custo no navegador.
const useIsomorphicLayoutEffect = typeof window === "undefined" ? React.useEffect : React.useLayoutEffect;

export type SlidingIndicatorRect = { x: number; y: number; width: number; height: number };

export const SLIDING_INDICATOR_ACTIVE_SELECTOR = '[data-indicator-active="true"]';

/** Soma offsets até o container, ignorando ancestrais que não são offsetParent. */
export function offsetWithin(element: HTMLElement, container: HTMLElement) {
  let x = 0;
  let y = 0;
  let node: HTMLElement | null = element;
  while (node && node !== container) {
    x += node.offsetLeft;
    y += node.offsetTop;
    const parent = node.offsetParent as HTMLElement | null;
    if (parent === container) break;
    if (!parent || !container.contains(parent)) {
      // offsetParent fora do container: o container não é posicionado.
      // Cai para a geometria relativa, suficiente para o caso sem transform.
      const a = element.getBoundingClientRect();
      const b = container.getBoundingClientRect();
      return { x: a.left - b.left + container.scrollLeft, y: a.top - b.top + container.scrollTop };
    }
    node = parent;
  }
  return { x, y };
}

export function useSlidingIndicator<T extends HTMLElement = HTMLElement>(
  /** Valor qualquer que muda quando o item ativo muda (reforça a remedição). */
  activeKey?: unknown,
  selector: string = SLIDING_INDICATOR_ACTIVE_SELECTOR,
) {
  const containerRef = React.useRef<T | null>(null);
  const [rect, setRect] = React.useState<SlidingIndicatorRect | null>(null);
  const [ready, setReady] = React.useState(false);
  const [animating, setAnimating] = React.useState(false);
  const frameRef = React.useRef(0);
  const lastKeyRef = React.useRef<unknown>(activeKey);
  const settleRef = React.useRef(0);

  const measure = React.useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const active = container.querySelector<HTMLElement>(selector);
    if (!active) {
      setRect(current => (current === null ? current : null));
      return;
    }
    const { x, y } = offsetWithin(active, container);
    const next = { x, y, width: active.offsetWidth, height: active.offsetHeight };
    setRect(current => current
      && current.x === next.x && current.y === next.y
      && current.width === next.width && current.height === next.height
      ? current
      : next);
  }, [selector]);

  const schedule = React.useCallback(() => {
    if (typeof window === "undefined") return;
    window.cancelAnimationFrame(frameRef.current);
    frameRef.current = window.requestAnimationFrame(measure);
  }, [measure]);

  // Mede antes da pintura quando o item ativo muda.
  useIsomorphicLayoutEffect(() => {
    if (lastKeyRef.current !== activeKey) {
      // Mudança intencional de item: libera a transição só para este deslize.
      lastKeyRef.current = activeKey;
      setAnimating(true);
      window.clearTimeout(settleRef.current);
      settleRef.current = window.setTimeout(() => setAnimating(false), 320);
    }
    measure();
  }, [measure, activeKey]);
  React.useEffect(() => () => window.clearTimeout(settleRef.current), []);

  React.useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    resize?.observe(container);
    const mutation = typeof MutationObserver === "undefined" ? null : new MutationObserver(schedule);
    mutation?.observe(container, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-indicator-active", "aria-current", "aria-selected", "class", "hidden"],
    });
    window.addEventListener("resize", schedule);
    void document.fonts?.ready.then(schedule);
    return () => {
      resize?.disconnect();
      mutation?.disconnect();
      window.removeEventListener("resize", schedule);
      window.cancelAnimationFrame(frameRef.current);
    };
  }, [schedule]);

  // A primeira posição é aplicada sem transição; as seguintes deslizam.
  React.useEffect(() => {
    if (ready || !rect) return undefined;
    const frame = window.requestAnimationFrame(() => setReady(true));
    return () => window.cancelAnimationFrame(frame);
  }, [rect, ready]);

  return { containerRef, rect, ready: ready && animating };
}

type SlidingIndicatorProps = {
  rect: SlidingIndicatorRect | null;
  ready: boolean;
  /** `x`: abas horizontais (largura acompanha o item). `y`: menu vertical (altura acompanha). */
  axis: "x" | "y" | "box";
  /** Espessura da barra nas abas horizontais (fica na borda inferior do item). */
  thickness?: number;
  className?: string;
};

/** Elemento visual do indicador. Estilize via className (cor, borda, altura fixa). */
export function SlidingIndicator({ rect, ready, axis, thickness = 3, className }: SlidingIndicatorProps) {
  return <span
    aria-hidden="true"
    data-sliding-indicator={axis}
    data-ready={ready ? "true" : "false"}
    className={cn(
      "pointer-events-none absolute left-0 top-0 z-0 will-change-transform",
      ready && "motion-nav",
      className,
    )}
    style={rect ? axis === "box" ? {
      // Pílula que acompanha o retângulo inteiro do item (controle segmentado).
      transform: `translate3d(${rect.x}px, ${rect.y}px, 0)`,
      width: rect.width,
      height: rect.height,
      opacity: 1,
    } : {
      transform: `translate3d(${rect.x}px, ${axis === "y" ? rect.y : rect.y + rect.height - thickness}px, 0)`,
      // Menu vertical ocupa a largura toda do container (acompanha o recolher/expandir sem atraso).
      width: axis === "y" ? "100%" : rect.width,
      height: axis === "y" ? rect.height : thickness,
      opacity: 1,
    } : { opacity: 0 }}
  />;
}
