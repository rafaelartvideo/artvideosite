import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";

type Props = {
  total: number;
  children: (visibleCount: number) => ReactNode;
  label: string;
  resetKey?: string;
  initialCount?: number;
  batchSize?: number;
  className?: string;
};

/** A fixed-height local list: render more already-fetched records near the
 * scroll boundary, without new requests or replacing existing draggable cards. */
export function AdminProgressiveScrollArea({
  total, children, label, resetKey = "", initialCount = 6, batchSize = 6, className = "",
}: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(initialCount);
  const [edges, setEdges] = useState({ above: false, below: false });
  const visibleCount = Math.min(total, count);
  const update = useCallback(() => {
    const node = viewport.current;
    if (!node) return;
    const remaining = node.scrollHeight - node.clientHeight - node.scrollTop;
    const above = node.scrollTop > 3;
    const below = remaining > 3;
    setEdges(old => old.above === above && old.below === below ? old : { above, below });
    // Also fill a short initial batch on wide screens, without waiting for a
    // scroll event that cannot occur until the viewport actually overflows.
    if (remaining < 160 && visibleCount < total)
      setCount(old => Math.min(total, Math.max(old, visibleCount + batchSize)));
  }, [visibleCount, total, batchSize]);

  useLayoutEffect(() => {
    setCount(initialCount);
    if (viewport.current) viewport.current.scrollTop = 0;
  }, [resetKey, initialCount]);

  useLayoutEffect(() => {
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    if (viewport.current) observer.observe(viewport.current);
    if (content.current) observer.observe(content.current);
    return () => observer.disconnect();
  }, [update, resetKey]);

  const hasMore = visibleCount < total;
  const down = edges.below || hasMore;
  const canScroll = total > 0 && (edges.above || down);
  const move = () => {
    const node = viewport.current;
    if (!node) return;
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
    if (down) {
      if (hasMore && !edges.below) setCount(old => Math.min(total, old + batchSize));
      node.scrollBy({ top: Math.max(160, node.clientHeight * .85), behavior: behavior === "instant" ? "auto" : "smooth" });
    } else node.scrollTo({ top: 0, behavior: behavior === "instant" ? "auto" : "smooth" });
  };
  return <div className={"flex min-h-0 min-w-0 flex-col " + className}>
    <div className="relative min-h-0 min-w-0 flex-1">
      {/* Native scroll chaining: a short list, or a list at its edge, must not trap page scrolling. */}
      <div ref={viewport} onScroll={update} role="region" aria-label={label} tabIndex={0}
        className="h-full min-h-0 overflow-y-auto overflow-x-hidden overscroll-y-auto [scrollbar-gutter:stable] focus-visible:outline focus-visible:outline-1 focus-visible:outline-primary">
        <div ref={content} className={total===0?"h-full min-w-0":"min-h-full min-w-0"}>{children(visibleCount)}</div>
      </div>
      <div aria-hidden="true" className={"pointer-events-none absolute inset-x-0 top-0 h-7 bg-gradient-to-b from-background via-background/60 to-transparent transition-opacity duration-200 motion-reduce:transition-none " + (edges.above ? "opacity-100" : "opacity-0")}/>
      <div aria-hidden="true" className={"pointer-events-none absolute inset-x-0 bottom-0 h-9 bg-gradient-to-t from-background via-background/60 to-transparent transition-opacity duration-200 motion-reduce:transition-none " + (down && total > 0 ? "opacity-100" : "opacity-0")}/>
    </div>
    {total > 0 && <div className="flex h-8 shrink-0 items-end justify-end">
      {canScroll && <button type="button" onClick={move} title={down ? "Rolar para baixo" : "Voltar ao início"}
        aria-label={down ? "Rolar " + label + " para baixo" : "Voltar ao início de " + label}
        className="grid size-7 place-items-center rounded-md border border-border bg-card text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-primary">
        {down ? <ChevronDown size={18}/> : <ChevronUp size={18}/>}
      </button>}
    </div>}
  </div>;
}
