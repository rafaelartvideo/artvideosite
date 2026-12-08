import { matchQuery, type Query, type QueryClient, type QueryKey } from '@tanstack/react-query';

type ForegroundCheck = (key: QueryKey) => boolean;
type Refresh = { next?: ForegroundCheck; done: Promise<void> };

const refreshes = new WeakMap<Query, Refresh>();

function refreshAfterCurrentBatch(client: QueryClient, query: Query, isForeground: ForegroundCheck) {
  const running = refreshes.get(query);
  if (running) {
    running.next = isForeground;
    return running.done;
  }

  const refresh: Refresh = { next: isForeground, done: Promise.resolve() };
  refresh.done = Promise.resolve().then(async () => {
    try {
      while (refresh.next) {
        const shouldRefetch = refresh.next;
        refresh.next = undefined;
        // The preceding response may have marked this query fresh after the event arrived.
        query.invalidate();
        await client.refetchQueries({
          type: 'active',
          predicate: candidate => candidate === query && shouldRefetch(candidate.queryKey),
        });
      }
    } finally {
      refreshes.delete(query);
    }
  });
  refreshes.set(query, refresh);
  return refresh.done;
}

/** Mark all affected caches stale, then refetch each foreground query once. */
export async function invalidateRealtimeBatch(
  client: QueryClient,
  keys: QueryKey[],
  isForeground: ForegroundCheck,
) {
  if (!keys.length) return;
  const affected = (query: Parameters<typeof matchQuery>[1]) =>
    keys.some(queryKey => matchQuery({ queryKey }, query));
  await client.invalidateQueries({ predicate: affected, refetchType: 'none' });
  const candidates = client.getQueryCache().findAll({ predicate: affected });
  await Promise.all(candidates.filter(query =>
    refreshes.has(query) || (query.isActive() && isForeground(query.queryKey)))
    .map(query => refreshAfterCurrentBatch(client, query, isForeground)));
}
