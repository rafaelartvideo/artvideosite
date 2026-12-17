import { isValidElement, useEffect, useRef, useState, type ReactNode } from "react";
import { ADMIN_LOADING_DELAY_MS } from "./useDelayedLoading";
import { AdminWorkspaceSkeleton } from "./AdminWorkspaceSkeleton";
import { LoadingSpinner, LoadingState, OperationPreparing } from "./AdminFeedback";
import { ChevronUp } from "lucide-react";
import { AdminButton, AdminCard } from "./AdminLayout";

type Props = {
  children: ReactNode;
  className?: string;
  legend?: ReactNode;
  pending?: boolean;
  pendingText?: string | false;
  pendingDelayMs?: number;
  countLabel?: string;
  hasActiveFilters?: boolean;
  square?: boolean;
  fadeBottom?: boolean;
  fill?: boolean;
  backToTopMode?: "default" | "long-table" | "hidden";
  loadedCount: number;
  totalCount: number;
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreError?: boolean;
  onLoadMore: () => void;
  onRetry: () => void;
};

function findScrollRoot(node: HTMLElement) {
  let root = node.parentElement;
  const view = node.ownerDocument.defaultView ?? window;
  while (root && !/auto|scroll/.test(view.getComputedStyle(root).overflowY)) root = root.parentElement;
  return root;
}

/** Tabela de fluxo contínuo: a página é o único scroll vertical.
 * A camada de dados do módulo controla cursor/páginas, cache e permissões.
 */
export function AdminProgressiveTable({
  children, className, legend, pending=false, pendingText, pendingDelayMs=ADMIN_LOADING_DELAY_MS, countLabel, hasActiveFilters, square, fadeBottom=false, fill = false, backToTopMode="default", loadedCount, totalCount, hasMore, loadingMore,
  loadMoreError, onLoadMore, onRetry,
}: Props) {
  const initialLoading = pending || isValidElement<{variant?:string}>(children) && ((children.type === AdminWorkspaceSkeleton && (!children.props.variant || children.props.variant === "table")) || children.type === OperationPreparing);
  const surface = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const [showBackToTop, setShowBackToTop] = useState(false);
  useEffect(() => {
    const node = surface.current;
    if (!node || backToTopMode==="hidden") return;
    const root = findScrollRoot(node);
    const view = (node.ownerDocument.defaultView ?? window) as typeof window;
    const target = root ?? view;
    const update = () => {
      const rect = node.getBoundingClientRect();
      const bounds = root?.getBoundingClientRect();
      const scrolled = (root?.scrollTop ?? view.scrollY) > 120;
      const isLong=rect.height>(root?.clientHeight ?? view.innerHeight);
      setShowBackToTop(scrolled && (backToTopMode!=="long-table" || isLong) && rect.bottom > (bounds?.top ?? 0) && rect.top < (bounds?.bottom ?? view.innerHeight));
    };
    update();
    target.addEventListener("scroll", update, { passive: true });
    view.addEventListener("resize", update);
    const observer = typeof view.ResizeObserver === "undefined" ? null : new view.ResizeObserver(update);
    observer?.observe(node);
    if (root) observer?.observe(root);
    return () => {
      target.removeEventListener("scroll", update);
      view.removeEventListener("resize", update);
      observer?.disconnect();
    };
  }, [initialLoading,backToTopMode]);
  const backToTop = () => {
    const node = surface.current;
    if (!node) return;
    const root = findScrollRoot(node);
    const view = node.ownerDocument.defaultView ?? window;
    const behavior = view.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    (root ?? view).scrollTo({ top: 0, behavior });
  };
  const loadRef = useRef(onLoadMore);
  useEffect(() => { loadRef.current = onLoadMore; }, [onLoadMore]);
  useEffect(() => {
    const node = sentinel.current;
    if (!node || !hasMore || loadingMore || loadMoreError) return;
    const view = (node.ownerDocument.defaultView ?? window) as typeof window;
    if (typeof view.IntersectionObserver === "undefined") return;
    // O CRM usa um contêiner de conteúdo rolável; não usar um segundo scroll na tabela.
    const root = findScrollRoot(node);
    const observer = new view.IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        loadRef.current();
      }
    }, { root, rootMargin: "0px 0px 200px 0px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, loadMoreError, loadedCount, onLoadMore, initialLoading]);

  // Keep only the real legend and its count row while the initial result is missing.
  if (initialLoading) return <>
    {legend && <AdminCard square className={className}>{legend}
      {countLabel && <div className="flex min-h-[38px] items-center gap-x-4 border-t border-transparent px-4 py-2.5 text-[11px] text-muted-foreground" aria-label="Resumo dos registros"><span className="ml-auto min-w-[24ch] text-right tabular-nums"><span aria-hidden="true">&nbsp;</span></span></div>}
    </AdminCard>}
    {!legend && !pending && children}
    {(legend || pending) && pendingText!==false && <div className={fill?"flex min-h-0 flex-1 items-center justify-center":"min-w-0"}><LoadingState text={pendingText||"Consultando registros..."} delayMs={pendingDelayMs} /></div>}
  </>;
  return <div ref={surface} className={fill?"relative flex min-w-0 flex-1 flex-col":"relative min-w-0"}>
    <AdminCard className={fill?`flex flex-1 flex-col ${className||""}`:className} square={square}>
    {legend}
    {(Boolean(legend) || fadeBottom) && countLabel && <div className="flex min-h-[38px] flex-wrap items-center gap-x-4 gap-y-1 border-b border-border px-4 py-2.5 text-[11px] text-muted-foreground" aria-label="Resumo dos registros">
      {hasActiveFilters && <span className="font-semibold text-[var(--admin-link-text,var(--primary))]">Total do filtro: {totalCount.toLocaleString("pt-BR")} {countLabel}</span>}
      <span className="ml-auto min-w-[24ch] text-right tabular-nums" aria-live="polite">{loadedCount.toLocaleString("pt-BR")} de {totalCount.toLocaleString("pt-BR")} {countLabel}</span>
    </div>}
    {children}
    {fadeBottom && hasMore && !loadMoreError && loadedCount>0 && <div aria-hidden="true" className="pointer-events-none relative z-10 -mt-6 h-6 bg-gradient-to-t from-card to-transparent"/>}
    {(hasMore || loadMoreError || (loadingMore && loadedCount > 0)) && <div
      ref={sentinel} className="flex min-h-12 items-center justify-center border-t border-border px-4 py-2"
      aria-busy={loadingMore}>
      {loadingMore ? <span role="status" aria-label="Carregando mais registros"><span className="text-primary"><LoadingSpinner size="sm" /></span></span>
        : loadMoreError ? <AdminButton variant="tertiary" size="sm" onClick={onRetry}>Tentar carregar novamente</AdminButton>
        : <AdminButton variant="tertiary" size="sm" onClick={onLoadMore}>Carregar mais ({loadedCount} de {totalCount})</AdminButton>}
    </div>}
    </AdminCard>
    <div className="pointer-events-none sticky bottom-4 z-20 h-0">
      {backToTopMode!=="hidden" && showBackToTop && loadedCount > 0 && <button type="button" onClick={backToTop} title="Voltar ao topo" aria-label="Voltar ao topo"
        className="pointer-events-auto absolute bottom-0 left-3 grid size-9 place-items-center rounded-full admin-back-to-top-button border border-current bg-card shadow-sm transition-colors hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current">
        <ChevronUp size={20} strokeWidth={2.5} className="admin-back-to-top-arrow" aria-hidden="true"/>
      </button>}
    </div>
  </div>;
}

/** Interactive legends reuse the module's actual filters, never filter a partial page locally. */
export function AdminLegendFilter({label,color,gradient,selected=false,onToggle}:{label:string;color?:string;gradient?:string;selected?:boolean;onToggle?:()=>void}) {
  const dot=<span className="h-3 w-3 shrink-0 rounded-full" style={{backgroundColor:color,backgroundImage:gradient}} aria-hidden="true"/>;
  if(!onToggle)return <span className="inline-flex items-center gap-1.5 px-2 py-1">{dot}{label}</span>;
  return <button type="button" aria-pressed={selected} onClick={onToggle}
    className={"inline-flex min-h-6 items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary "+(selected?"border-primary bg-primary-soft text-[var(--admin-link-text,var(--primary))] dark:border-[var(--primary-light)]":"border-transparent text-muted-foreground hover:border-border hover:bg-muted/50")}>
    {dot}{label}
  </button>;
}
