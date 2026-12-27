import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueries, useQuery, useQueryClient, type QueryKey, type UseQueryOptions, type UseQueryResult } from "@tanstack/react-query";

type QueryOptions<T> = Omit<UseQueryOptions<T, Error, T, QueryKey>, "queryKey" | "queryFn" | "enabled"> & {
  queryKey: QueryKey;
  queryFn: (page: number) => Promise<T>;
  enabled?: boolean;
  pageSize: number;
  /** By default the existing last key object has a page field. Scalar page keys specify their index. */
  pageIndex?: number;
};
export type ProgressiveTableState = { loadedCount: number; totalCount: number; hasMore: boolean; loadingMore: boolean; loadMoreError: boolean; onLoadMore: () => void; onRetry: () => void };
type Adapter<T, R> = { rows: (data: T) => readonly R[]; total: (data: T) => number; rowKey: (row: R) => string; merge: (first: T, rows: R[], pages: T[]) => T };

export function progressivePageKey(key: QueryKey, page: number, index = key.length - 1): QueryKey {
  return key.map((part, i) => i !== index ? part : typeof part === "object" && part !== null && !Array.isArray(part) ? { ...part, page } : page);
}

/** Cache each bounded page separately, using the module's original keys and permissions.
 * Only the first page can be a placeholder. Never append stale rows to a new filter. */
export function useProgressivePageQuery<T, R>(options: QueryOptions<T>, adapter: Adapter<T, R>): UseQueryResult<T, Error> & { progressive: ProgressiveTableState } {
  const { queryKey, queryFn, pageSize, pageIndex, enabled = true, placeholderData, ...rest } = options;
  const client = useQueryClient();
  const firstKey = progressivePageKey(queryKey, 1, pageIndex);
  const scope = JSON.stringify(firstKey);
  const [progress, setProgress] = useState({ scope, count: 1 });
  const first = useQuery<T, Error, T, QueryKey>({ ...rest, queryKey: firstKey, queryFn: () => queryFn(1), enabled, placeholderData });
  const total = first.data ? adapter.total(first.data) : 0;
  const pageLimit = Math.max(1, Math.ceil(total / pageSize));
  const count = enabled && !first.isPlaceholderData && first.data && progress.scope === scope ? Math.min(progress.count, pageLimit) : 1;
  useEffect(() => {
    setProgress(current => current.scope !== scope ? { scope, count: 1 } : first.data && !first.isPlaceholderData && current.count > pageLimit ? { scope, count: pageLimit } : current);
  }, [scope, pageLimit, first.data, first.isPlaceholderData]);
  const queries: UseQueryOptions<T, Error, T, QueryKey>[] = Array.from({ length: count - 1 }, (_, i) => ({
    ...rest, queryKey: progressivePageKey(queryKey, i + 2, pageIndex),
    queryFn: () => queryFn(i + 2), enabled: enabled && !first.isPlaceholderData,
    refetchOnWindowFocus: false, refetchInterval: false, placeholderData: undefined,
  }));
  const combine = useCallback((results: UseQueryResult<T, Error>[]) => {
    const pages: T[] = [];
    for (const query of results) {
      if (!query.data) break;
      pages.push(query.data);
    }
    return {
      pages,
      loadingMore: results.some(query => query.isPending || query.isFetching),
      loadMoreError: results.some(query => query.isError),
      failedIndexes: results.flatMap((query, i) => query.isError ? [i] : []),
    };
  }, []);
  const extra = useQueries({ queries, combine });
  // useQueries combine structurally shares unchanged page data. Keep the merged
  // data stable for module effects that depend on arrays returned by queries.
  const merged = useMemo(() => {
    if (!first.data) return { data: undefined, loadedCount: 0 };
    if (first.isPlaceholderData || extra.pages.length === 0) return { data: first.data, loadedCount: adapter.rows(first.data).length };
    const pages = [first.data, ...extra.pages];
    const rows = Array.from(new Map(pages.flatMap(data => adapter.rows(data)).map(row => [adapter.rowKey(row), row] as const)).values());
    return { data: adapter.merge(first.data, rows, pages), loadedCount: rows.length };
  }, [first.data, first.isPlaceholderData, extra.pages]);
  const { loadingMore, loadMoreError } = extra;
  const hasMore = enabled && !!first.data && !first.isPlaceholderData && !first.isFetching && count < pageLimit;
  const onLoadMore = () => {
    if (!hasMore || loadingMore || loadMoreError) return;
    setProgress(current => {
      const requested = current.scope === scope ? current.count : 1;
      return requested !== count ? current : { scope, count: count + 1 };
    });
  };
  return { ...first, data: merged.data, progressive: {
    loadedCount: merged.loadedCount, totalCount: total, hasMore, loadingMore, loadMoreError,
    onLoadMore, onRetry: () => { for (const i of extra.failedIndexes) void client.refetchQueries({ queryKey: progressivePageKey(queryKey, i + 2, pageIndex), exact: true }); },
  }} as UseQueryResult<T, Error> & { progressive: ProgressiveTableState };
}

export function useProgressiveItemsQuery<T extends { items: { id: string | number }[]; total: number }>(options: QueryOptions<T>) {
  return useProgressivePageQuery<T, T["items"][number]>(options, {
    rows: data => data.items as T["items"], total: data => data.total, rowKey: row => String(row.id),
    merge: (first, rows) => ({ ...first, items: rows }),
  });
}
