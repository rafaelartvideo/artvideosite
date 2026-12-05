import { useEffect, useRef, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { AdminButton, AdminCard } from "./AdminLayout";

type Props = {
  children: ReactNode;
  className?: string;
  legend?: ReactNode;
  loadedCount: number;
  totalCount: number;
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreError?: boolean;
  onLoadMore: () => void;
  onRetry: () => void;
};

/** Tabela de fluxo contínuo: a página é o único scroll vertical.
 * A camada de dados do módulo controla cursor/páginas, cache e permissões.
 */
export function AdminProgressiveTable({
  children, className, legend, loadedCount, totalCount, hasMore, loadingMore,
  loadMoreError, onLoadMore, onRetry,
}: Props) {
  const sentinel = useRef<HTMLDivElement>(null);
  const loadRef = useRef(onLoadMore);
  useEffect(() => { loadRef.current = onLoadMore; }, [onLoadMore]);
  useEffect(() => {
    const node = sentinel.current;
    if (!node || !hasMore || loadingMore || loadMoreError || typeof IntersectionObserver === "undefined") return;
    // O CRM usa um contêiner de conteúdo rolável; não usar um segundo scroll na tabela.
    let root = node.parentElement;
    while (root && !/auto|scroll/.test(window.getComputedStyle(root).overflowY)) root = root.parentElement;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        loadRef.current();
      }
    }, { root, rootMargin: "0px 0px 200px 0px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, loadMoreError, loadedCount]);

  return <AdminCard className={className}>
    {legend}
    {children}
    {(hasMore || loadMoreError || (loadingMore && loadedCount > 0)) && <div
      ref={sentinel} className="flex min-h-12 items-center justify-center border-t border-border px-4 py-2"
      aria-busy={loadingMore}>
      {loadingMore ? <span role="status" aria-label="Carregando mais registros"><Loader2 size={20} className="animate-spin text-primary motion-reduce:animate-none" /></span>
        : loadMoreError ? <AdminButton variant="tertiary" size="sm" onClick={onRetry}>Tentar carregar novamente</AdminButton>
        : <AdminButton variant="tertiary" size="sm" onClick={onLoadMore}>Carregar mais ({loadedCount} de {totalCount})</AdminButton>}
    </div>}
  </AdminCard>;
}
