/** Busca, filtros e ordenação da tabela de estações. Funções puras: a comparação de versão é recebida de fora. */
export type StationItem = {
  id: string; name: string; hostname: string | null; os: string | null; windowsUser: string | null; version: string | null; online: boolean;
  lastSeenAt: string | null; cpuPct: number | null; ramMb: number | null; print: boolean; monitoring: boolean;
  live: boolean; capture: boolean; remote: boolean; streaming: boolean; outdated: boolean; updateRequested: boolean; degraded?: boolean;
};
export type StationStatusFilter = "" | "online" | "degraded" | "offline" | "outdated" | "streaming";
export type StationFeatureFilter = "" | "print" | "monitoring" | "live" | "capture" | "remote";
export type StationFilters = { search: string; status: StationStatusFilter; version: string; feature: StationFeatureFilter };
export type StationSort = "name" | "status" | "last_seen" | "version" | "cpu" | "memory";
export const EMPTY_STATION_FILTERS: StationFilters = { search: "", status: "", version: "", feature: "" };

const fold = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");

export function filterStations(items: StationItem[], filters: StationFilters): StationItem[] {
  const term = fold(filters.search.trim());
  return items.filter(item => {
    if (term && ![item.name, item.hostname, item.windowsUser].some(value => value && fold(value).includes(term))) return false;
    if (filters.status === "online" && !item.online) return false;
    if (filters.status === "offline" && item.online) return false;
    if (filters.status === "degraded" && !item.degraded) return false;
    if (filters.status === "outdated" && !item.outdated) return false;
    if (filters.status === "streaming" && !item.streaming) return false;
    if (filters.version && (item.version ?? "—") !== filters.version) return false;
    return !filters.feature || item[filters.feature];
  });
}

export function sortStations(items: StationItem[], sort: StationSort): StationItem[] {
  const byName = (a: StationItem, b: StationItem) => a.name.localeCompare(b.name, "pt-BR", { numeric: true });
  const compare: Record<StationSort, (a: StationItem, b: StationItem) => number> = {
    name: byName,
    status: (a, b) => Number(b.online) - Number(a.online),
    last_seen: (a, b) => (Date.parse(b.lastSeenAt ?? "") || 0) - (Date.parse(a.lastSeenAt ?? "") || 0),
    version: (a, b) => (b.version ?? "").localeCompare(a.version ?? "", "pt-BR", { numeric: true }),
    cpu: (a, b) => (b.cpuPct ?? -1) - (a.cpuPct ?? -1),
    memory: (a, b) => (b.ramMb ?? -1) - (a.ramMb ?? -1),
  };
  return [...items].sort((a, b) => compare[sort](a, b) || byName(a, b));
}

export const stationVersions = (items: StationItem[]) =>
  [...new Set(items.map(item => item.version ?? "—"))].sort((a, b) => b.localeCompare(a, "pt-BR", { numeric: true }));
