import { useEffect, useState } from "react";
import { useQueries, useQuery, type QueryKey, type UseQueryOptions, type UseQueryResult } from "@tanstack/react-query";

type QueryOptions<T> = Omit<UseQueryOptions<T, Error, T, QueryKey>, "queryKey" | "queryFn" | "enabled"> & {
  queryKey: QueryKey;
  queryFn: (page: number) => Promise<T>;
  enabled?: boolean;
  pageSize: number;
  /** By default the existing last key object has a page field. Scalar page keys specify their index. */
  pageIndex?: number;
};
type Progress = { loadedCount: number; totalCount: number; hasMore: boolean; loadingMore: boolean; loadMoreError: boolean; onLoadMore: () => void; onRetry: () => void };
type Adapter<T, R> = { rows: (data: T) => readonly R[]; total: (data: T) => number; rowKey: (row: R) => string; merge: (first: T, rows: R[], pages: T[]) => T };

export function progressivePageKey(key: QueryKey, page: number, index = key.length - 1): QueryKey {
  return key.map((part, i) => i !== index ? part : typeof part === "object" && part !== null && !Array.isArray(part) ? { ...part, page } : page);
}

/** Cache each bounded page separately, using the module's original keys and permissions.
 * Only the first page can be a placeholder. Never append stale rows to a new filter. */
export function useProgressivePageQuery<T, R>(options: QueryOptions<T>, adapter: Adapter<T, R>): UseQueryResult<T, Error> & { progressive: Progress } {
  const { queryKey, queryFn, pageSize, pageIndex, enabled = true, placeholderData, ...rest } = options;
  const firstKey = progressivePageKey(queryKey, 1, pageIndex);
  const scope = JSON.stringify(firstKey);
  const [progress, setProgress] = useState({ scope, count: 1 });
  const first = useQuery<T, Error, T, QueryKey>({ ...rest, queryKey: firstKey, queryFn: () => queryFn(1), enabled, placeholderData });
  const total = first.data ? adapter.total(first.data) : 0;
  const pageLimit = Math.max(1, Math.ceil(total / pageSize));
  const count = enabled && !first.isPlaceholderData && first.data && progress.scope === scope ? Math.min(progress.count, pageLimit) : 1;
  useEffect(() => {
    setProgress(current => current.scope === scope ? current : { scope, count: 1 });
  }, [scope]);
  const extra = useQueries({ queries: Array.from({ length: count - 1 }, (_, i) => ({
    ...rest, queryKey: progressivePageKey(queryKey, i + 2, pageIndex),
    queryFn: () => queryFn(i + 2), enabled: enabled && !first.isPlaceholderData,
    refetchOnWindowFocus: false, placeholderData: undefined,
  })) }) as UseQueryResult<T, Error>[];
  const pages: T[] = [];
  if (first.data) pages.push(first.data);
  // Only include contiguous successful pages. An error never leaves a gap in the list.
  if (!first.isPlaceholderData && first.data) for (const query of extra) {
    if (!query.data) break;
    pages.push(query.data);
  }
  const rows = Array.from(new Map(pages.flatMap(data => adapter.rows(data)).map(row => [adapter.rowKey(row), row] as const)).values());
  const data = first.data ? adapter.merge(first.data, rows, pages) : undefined;
  const loadingMore = extra.some(query => query.isPending || query.isFetching);
  const loadMoreError = extra.some(query => query.isError);
  const hasMore = enabled && !!first.data && !first.isPlaceholderData && !first.isFetching && count < pageLimit;
  const onLoadMore = () => {
    if (!hasMore || loadingMore || loadMoreError) return;
    setProgress(current => {
      const requested = current.scope === scope ? current.count : 1;
      return requested !== count ? current : { scope, count: count + 1 };
    });
  };
  return { ...first, data, progressive: {
    loadedCount: rows.length, totalCount: total, hasMore, loadingMore, loadMoreError,
    onLoadMore, onRetry: () => { for (const query of extra) if (query.isError) void query.refetch(); },
  }} as UseQueryResult<T, Error> & { progressive: Progress };
}

export function useProgressiveItemsQuery<T extends { items: { id: string }[]; total: number }>(options: QueryOptions<T>) {
  return useProgressivePageQuery<T, T["items"][number]>(options, {
    rows: data => data.items as T["items"], total: data => data.total, rowKey: row => row.id,
    merge: (first, rows) => ({ ...first, items: rows }),
  });
}
