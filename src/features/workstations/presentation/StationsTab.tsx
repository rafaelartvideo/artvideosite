import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, Camera, Cpu, DownloadCloud, Stethoscope, Eye, Link2, Monitor, MonitorPlay, MousePointer2, Pencil, Printer, Settings2, Trash2, Wrench } from "lucide-react";
import { AdminButton, AdminCard, AdminDialog, AdminRowActionsTrigger, Section } from "@/shared/ui/admin/AdminLayout";
import { FInput, FSelect, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { AdminSearchClearButton, AdminSearchPanel, AdminSearchSortMenu, AdminSearchTextField } from "@/shared/ui/admin/AdminSearchPanel";
import { PaginationBar } from "@/shared/ui/admin/AdminPagination";
import { TopTableScrollbar } from "@/shared/ui/admin/TopTableScrollbar";
import { AdminModuleLoading, ConfirmDialog, EmptyState, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { TableDateTime } from "@/shared/ui/primitives/table-date-time";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/primitives/dropdown-menu";
import { ADMIN_PAGE_SIZE_STORAGE_KEY, DEFAULT_ADMIN_PAGE_SIZE_OPTIONS, initialPageSize } from "@/shared/domain/pagination-preferences";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { AGENT_LABELS, type AgentKey, type WorkstationRow } from "../domain/workstation-format";
import { canSupport, canWatch, isOutdated, type ScreenStation } from "../domain/screens-format";
import { stationLiveState } from "../domain/live-state";
import {
  EMPTY_STATION_FILTERS, filterStations, sortStations, stationVersions,
  type StationFeatureFilter, type StationFilters, type StationItem, type StationSort, type StationStatusFilter,
} from "../domain/stations-table";
import { listWorkstations, renameWorkstation, revokeWorkstation, setWorkstationAgent } from "../infrastructure/workstations.gateway";
import {
  getOverview, getRemotePolicy, getScreenConfig, getScreensOverview, requestStationUpdate, setStationRemote, setStationScreens,
} from "../infrastructure/screens.gateway";
import type { ViewerMode } from "../infrastructure/live-viewer";
import { useLatestWindowsVersion } from "./OverviewTab";
import { LiveStateBadge } from "./LiveStateBadge";
import { LiveViewerDialog } from "./LiveViewerDialog";
import { LinkComputerDialog } from "./LinkComputerDialog";
import { InventoryDialog } from "./InventoryDialog";
import { DiagnosticsDialog } from "./DiagnosticsDialog";
import { HealthUnavailable } from "./HealthUnavailable";
import { useStationHealth } from "./useStationHealth";
import { faultsOf, faultText } from "../domain/health-format";

type Props = { organizationId: string; canManage: boolean; canMonitor: boolean; canLive: boolean; canRemote: boolean };
const fail = (error: unknown) => notifyAdmin(systemErrorMessage(error, "Não foi possível concluir a ação."), "error");
const dateTime = (iso: string | null) => iso
  ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "Nunca";

const STATUS_OPTIONS = [{ value: "", label: "Todas as situações" }, { value: "online", label: "Online" }, { value: "degraded", label: "Online com falha" }, { value: "offline", label: "Offline" }, { value: "outdated", label: "Com atualização disponível" }, { value: "streaming", label: "Com transmissão ativa" }];
const FEATURE_OPTIONS = [{ value: "", label: "Todas as funções" }, { value: "print", label: "Impressão ativa" }, { value: "monitoring", label: "Monitoramento ativo" }, { value: "live", label: "Visualização ao vivo" }, { value: "capture", label: "Capturas" }, { value: "remote", label: "Suporte remoto" }];
const SORT_OPTIONS: { value: StationSort; label: string }[] = [{ value: "name", label: "Nome" }, { value: "status", label: "Online primeiro" }, { value: "last_seen", label: "Última conexão" }, { value: "version", label: "Versão" }, { value: "cpu", label: "Maior CPU" }, { value: "memory", label: "Maior memória" }];

export function StationsTab({ organizationId, canManage, canMonitor, canLive, canRemote }: Props) {
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: ["workstations", organizationId, "list"], queryFn: () => listWorkstations(organizationId), refetchInterval: 30_000, staleTime: 15_000 });
  const overview = useQuery({ queryKey: ["workstations", organizationId, "overview"], queryFn: () => getOverview(organizationId), refetchInterval: 30_000, staleTime: 15_000, enabled: canMonitor });
  const screens = useQuery({ queryKey: ["workstations", organizationId, "screens"], queryFn: () => getScreensOverview(organizationId), refetchInterval: 15_000, staleTime: 8_000, enabled: canLive });
  const config = useQuery({ queryKey: ["workstations", organizationId, "screen-config"], queryFn: () => getScreenConfig(organizationId), staleTime: 15_000 });
  const latest = useLatestWindowsVersion();
  const health = useStationHealth(organizationId);

  const [filters, setFilters] = useState<StationFilters>(EMPTY_STATION_FILTERS);
  const [sort, setSort] = useState<StationSort>("name");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => initialPageSize(DEFAULT_ADMIN_PAGE_SIZE_OPTIONS, ADMIN_PAGE_SIZE_STORAGE_KEY, 20));
  const [linking, setLinking] = useState(false);
  const [configuring, setConfiguring] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [revoking, setRevoking] = useState<{ id: string; name: string } | null>(null);
  const [inventory, setInventory] = useState<{ id: string; name: string } | null>(null);
  const [diagnosing, setDiagnosing] = useState<{ id: string; name: string } | null>(null);
  const [watching, setWatching] = useState<{ station: ScreenStation; mode: ViewerMode } | null>(null);
  useEffect(() => setPage(1), [filters, sort, pageSize, organizationId]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["workstations", organizationId] });
  const update = useMutation({
    mutationFn: (id: string) => requestStationUpdate(organizationId, [id]),
    onSuccess: () => { notifyAdmin("Atualização solicitada. O computador instala quando estiver online."); void refresh(); }, onError: fail,
  });

  const rows = list.data?.workstations ?? [];
  const info = new Map((overview.data?.stations ?? []).map(station => [station.id, station]));
  const screenInfo = new Map((screens.data?.stations ?? []).map(station => [station.id, station]));
  const items: StationItem[] = rows.filter(row => row.status === "active").map(row => {
    const station = info.get(row.id);
    const screen = screenInfo.get(row.id);
    return {
      id: row.id, name: row.name, hostname: row.hostname, os: row.os, windowsUser: row.windows_user, version: row.agent_version, online: row.online, lastSeenAt: row.last_seen_at,
      cpuPct: row.online ? station?.telemetry?.cpu_pct ?? null : null, ramMb: row.online ? station?.telemetry?.ram_mb ?? null : null,
      print: row.agents.print !== false, monitoring: row.agents.monitoring !== false,
      live: screen?.live_allowed ?? station?.live_allowed ?? false, capture: screen?.capture_allowed ?? station?.capture_allowed ?? false,
      remote: screen?.remote_allowed ?? station?.remote_allowed ?? false, streaming: screen ? Boolean(screen.session) : Boolean(station?.streaming),
      outdated: isOutdated(row.agent_version, latest.data), updateRequested: Boolean(station?.update_requested),
      degraded: faultsOf(row.online, health.byStation.get(row.id)).length > 0,
    };
  });
  const revoked = rows.filter(row => row.status === "revoked");
  const versions = stationVersions(items);
  const filtered = sortStations(filterStations(items, filters), sort);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const pageItems = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const hasFilters = JSON.stringify(filters) !== JSON.stringify(EMPTY_STATION_FILTERS);
  const liveOpen = canLive && !!screens.data?.monitoring_enabled && !!screens.data.live_enabled && !!screens.data.in_schedule;
  const remoteOpen = canRemote && screens.data?.remote_enabled === true;
  const canScreenSettings = Boolean(config.data?.can.settings);
  const canRequestUpdate = Boolean(config.data?.can.updates);
  const faults = (item: StationItem) => faultsOf(item.online, health.byStation.get(item.id)).map(faultText);
  const patch = (next: Partial<StationFilters>) => setFilters(current => ({ ...current, ...next }));

  const actions = (item: StationItem) => {
    const screen = screenInfo.get(item.id);
    return <DropdownMenu>
      <DropdownMenuTrigger asChild><AdminRowActionsTrigger label={`Ações de ${item.name}`} /></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {canLive && <DropdownMenuItem disabled={!screen || !canWatch(screen, liveOpen)} onSelect={() => screen && setWatching({ station: screen, mode: "view" })}><Eye size={15} /> Visualizar tela</DropdownMenuItem>}
        {canRemote && <DropdownMenuItem disabled={!screen || !canSupport(screen, liveOpen, remoteOpen)} onSelect={() => screen && setWatching({ station: screen, mode: "support" })}><Wrench size={15} /> Iniciar suporte remoto</DropdownMenuItem>}
        {canMonitor && <DropdownMenuItem onSelect={() => setInventory(item)}><Cpu size={15} /> Inventário</DropdownMenuItem>}
        {canScreenSettings && <DropdownMenuItem onSelect={() => setDiagnosing(item)}><Stethoscope size={15} /> Diagnóstico</DropdownMenuItem>}
        {(canManage || canScreenSettings) && <DropdownMenuItem onSelect={() => setConfiguring(item.id)}><Settings2 size={15} /> Configurar estação</DropdownMenuItem>}
        {canManage && <DropdownMenuItem onSelect={() => setRenaming(item)}><Pencil size={15} /> Renomear</DropdownMenuItem>}
        {canRequestUpdate && <DropdownMenuItem disabled={!item.outdated || item.updateRequested} onSelect={() => update.mutate(item.id)}><DownloadCloud size={15} /> Atualizar agente</DropdownMenuItem>}
        {canManage && <DropdownMenuItem variant="destructive" onSelect={() => setRevoking(item)}><Trash2 size={15} /> Revogar vínculo</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>;
  };
  const status = (item: StationItem) => {
    const screen = screenInfo.get(item.id);
    const state = screen ? stationLiveState({ ...screen, degraded: item.degraded }) : !item.online ? "offline" : item.degraded ? "degraded" : "online";
    const failing = faults(item);
    return <span className="inline-flex flex-wrap items-center gap-1">
      <LiveStateBadge state={state} title={failing.join(" · ") || undefined} />
      {!screen && item.streaming && <span title="Há uma sessão de tela aberta" className="text-red-600"><MonitorPlay size={14} aria-label="Sessão de tela ativa" /></span>}
      {failing.length > 0 && <span className="basis-full break-words text-[11px] text-amber-700 dark:text-amber-300">{failing.join(" · ")}</span>}
    </span>;
  };
  const version = (item: StationItem) => <span className="inline-flex items-center gap-1 whitespace-nowrap tabular-nums">{item.version ?? "—"}
    {item.outdated && <span title={item.updateRequested ? "Atualização solicitada" : `Atualização disponível: ${latest.data}`} className="text-amber-600 dark:text-amber-400"><DownloadCloud size={14} aria-label={item.updateRequested ? "Atualização solicitada" : "Atualização disponível"} /></span>}</span>;
  const cpu = (item: StationItem) => item.cpuPct == null ? "—" : <span title={`CPU do computador: ${item.cpuPct}%${info.get(item.id)?.telemetry.agent_cpu_pct != null ? ` · do agente: ${info.get(item.id)!.telemetry.agent_cpu_pct}%` : ""}`}>{item.cpuPct}%</span>;
  const memory = (item: StationItem) => item.ramMb == null ? "—" : <span title="Memória usada pelo agente Union World">{item.ramMb} MB</span>;
  const feature = (on: boolean, label: string, Icon: typeof Printer) => <span title={`${label}: ${on ? "ativo" : "desativado"}`} className={`inline-flex ${on ? "text-primary" : "text-muted-foreground/40"}`}><Icon size={15} aria-label={`${label} ${on ? "ativo" : "desativado"}`} /></span>;
  const monitoringCell = (item: StationItem) => <span className="inline-flex items-center gap-1.5">
    {feature(item.monitoring, "Agente de monitoramento", Activity)}
    {feature(item.monitoring && item.live, "Visualização ao vivo", MonitorPlay)}
    {feature(item.monitoring && item.capture, "Capturas periódicas", Camera)}
    {feature(item.monitoring && item.remote, "Suporte remoto", MousePointer2)}
  </span>;

  if (list.isPending) return <AdminModuleLoading className="flex-1" label="Carregando estações" />;
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-muted-foreground" role="status">
        {`${items.filter(i => i.online).length} online`}{items.some(i => i.degraded) ? ` (${items.filter(i => i.degraded).length} com falha)` : ""}{` · ${items.filter(i => !i.online).length} offline`}
        {list.data && list.data.pending_codes > 0 ? ` · ${list.data.pending_codes} código${list.data.pending_codes === 1 ? "" : "s"} de vínculo pendente${list.data.pending_codes === 1 ? "" : "s"}` : ""}
      </p>
      {canManage && <AdminButton onClick={() => setLinking(true)}><Link2 size={16} /> Vincular computador</AdminButton>}
    </div>
    <HealthUnavailable show={health.isError} />
    {list.isError && <p role="alert" className="text-sm text-red-600">Não foi possível carregar os computadores. <button className="underline" onClick={() => void list.refetch()}>Tentar novamente</button></p>}

    <AdminSearchPanel title="Buscar estações" headerActions={<>
      {hasFilters && <AdminSearchClearButton onClick={() => setFilters(EMPTY_STATION_FILTERS)} />}
      <AdminSearchSortMenu value={sort} onChange={setSort} options={SORT_OPTIONS} />
    </>} fields={[
      { value: "search", label: "Computador ou usuário", content: <AdminSearchTextField label="Computador ou usuário" value={filters.search} onChange={search => patch({ search })} placeholder="Nome do computador ou usuário" /> },
      { value: "status", label: "Situação", content: <FSelect label="Situação" value={filters.status} options={STATUS_OPTIONS} onChange={(e: { target: { value: string } }) => patch({ status: e.target.value as StationStatusFilter })} /> },
      { value: "version", label: "Versão", content: <FSelect label="Versão do agente" value={filters.version} options={[{ value: "", label: "Todas as versões" }, ...versions.map(v => ({ value: v, label: v }))]} onChange={(e: { target: { value: string } }) => patch({ version: e.target.value })} /> },
      { value: "feature", label: "Função", content: <FSelect label="Função ativada" value={filters.feature} options={FEATURE_OPTIONS} onChange={(e: { target: { value: string } }) => patch({ feature: e.target.value as StationFeatureFilter })} /> },
    ]} fieldColumns={4} />

    {!list.isPending && !list.isError && items.length === 0
      ? <EmptyState icon={Monitor} title="Nenhum computador vinculado" message="Instale o Union World em um computador Windows e vincule-o com o código gerado aqui." />
      : <AdminCard square>
        {/* Telas estreitas: lista compacta, sem rolagem lateral para chegar às ações. */}
        <ul className="divide-y divide-border md:hidden">{pageItems.map(item => <li key={item.id} className="flex items-start justify-between gap-2 px-3 py-2.5">
          <div className="min-w-0 space-y-1">
            <p className="truncate text-sm font-semibold">{item.name}</p>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">{status(item)}{version(item)}{monitoringCell(item)}{feature(item.print, "Agente de impressão", Printer)}</div>
            <p className="break-words text-xs text-muted-foreground">{[item.windowsUser, dateTime(item.lastSeenAt)].filter(Boolean).join(" · ")}</p>
          </div>
          {actions(item)}
        </li>)}</ul>
        <div className="hidden overflow-x-auto md:block"><TopTableScrollbar />
          <table className="w-full min-w-[1100px] text-left text-xs [&_td]:!px-3 [&_td]:!py-2 [&_th]:!px-3 [&_th]:!py-2">
            <thead><tr><th>Computador</th><th>Status</th><th>Usuário do Windows</th><th>SO</th><th>Última conexão</th><th>Versão do agente</th><th>CPU</th><th>Memória</th><th>Impressão</th><th>Monitoramento</th><th className="text-right">Ações</th></tr></thead>
            <tbody>{pageItems.map(item => <tr key={item.id}>
              <td className="max-w-[180px]"><span className="block truncate text-sm font-semibold" title={item.name}>{item.name}</span>{item.hostname && item.hostname !== item.name && <span className="block truncate text-muted-foreground">{item.hostname}</span>}</td>
              <td>{status(item)}</td>
              <td className="max-w-[140px] truncate" title={item.windowsUser ?? undefined}>{item.windowsUser ?? "—"}</td>
              <td className="max-w-[160px] truncate" title={item.os ?? undefined}>{item.os ?? "—"}</td>
              <td><TableDateTime value={dateTime(item.lastSeenAt)} /></td>
              <td>{version(item)}</td><td className="tabular-nums">{cpu(item)}</td><td className="whitespace-nowrap tabular-nums">{memory(item)}</td>
              <td>{feature(item.print, "Agente de impressão", Printer)}</td>
              <td>{monitoringCell(item)}</td>
              <td className="text-right">{actions(item)}</td>
            </tr>)}</tbody>
          </table>
        </div>
        {filtered.length === 0 && !list.isPending && <p role="status" className="px-3 py-6 text-center text-sm text-muted-foreground">Nenhum computador com os filtros escolhidos.</p>}
        <PaginationBar page={currentPage} pageSize={pageSize} totalItems={filtered.length} onPageChange={setPage} onPageSizeChange={setPageSize} />
      </AdminCard>}

    {revoked.length > 0 && <Section title="Computadores revogados" description="Não recebem mais configurações nem enviam dados. A identidade local é descartada na próxima conexão.">
      <ul className="divide-y divide-border text-sm">{revoked.map(row => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <span className="min-w-0 break-words">{row.name}</span>
        <span className="text-xs text-muted-foreground">{row.revoked_at ? new Date(row.revoked_at).toLocaleDateString("pt-BR") : ""}{row.revoked_reason ? ` · ${row.revoked_reason}` : ""}</span>
      </li>)}</ul>
    </Section>}

    {linking && <LinkComputerDialog organizationId={organizationId} onClose={() => setLinking(false)} />}
    {configuring && <StationConfigDialog organizationId={organizationId} row={rows.find(row => row.id === configuring)} canManage={canManage}
      canScreenSettings={canScreenSettings} onClose={() => setConfiguring(null)} />}
    {renaming && <RenameDialog station={renaming} onClose={() => setRenaming(null)} onSaved={() => { setRenaming(null); void refresh(); }} />}
    {revoking && <ConfirmDialog message={`Revogar "${revoking.name}"? O computador deixa de enviar dados e precisará de um novo código para voltar.`}
      onCancel={() => setRevoking(null)}
      onConfirm={async () => { try { await revokeWorkstation(revoking.id, null); setRevoking(null); void refresh(); } catch (error) { fail(error); } }} />}
    {inventory && <InventoryDialog workstation={inventory} onClose={() => setInventory(null)} />}
    {diagnosing && <DiagnosticsDialog workstation={diagnosing} onClose={() => setDiagnosing(null)} />}
    {watching && <LiveViewerDialog organizationId={organizationId} station={watching.station} initialMode={watching.mode} canSupport={canSupport(watching.station, liveOpen, remoteOpen)}
      onClose={() => { setWatching(null); void screens.refetch(); }} />}
  </div>;
}

function RenameDialog({ station, onClose, onSaved }: { station: { id: string; name: string }; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(station.name);
  return <AdminDialog open title="Renomear computador" onClose={onClose} className="!max-w-[460px]"
    footer={<div className="flex w-full justify-end gap-2"><AdminButton variant="secondary" onClick={onClose}>Cancelar</AdminButton>
      <AdminButton disabled={!name.trim() || name.trim() === station.name} onClick={async () => { try { await renameWorkstation(station.id, name.trim()); onSaved(); } catch (error) { fail(error); } }}>Salvar</AdminButton></div>}>
    <FInput label="Nome" value={name} maxLength={80} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value)} />
  </AdminDialog>;
}

/** Configuração de um computador. Nunca libera mais do que a política da empresa permite (o banco também recusa). */
function StationConfigDialog({ organizationId, row, canManage, canScreenSettings, onClose }: {
  organizationId: string; row: WorkstationRow | undefined; canManage: boolean; canScreenSettings: boolean; onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const overview = useQuery({ queryKey: ["workstations", organizationId, "overview"], queryFn: () => getOverview(organizationId), staleTime: 15_000 });
  const config = useQuery({ queryKey: ["workstations", organizationId, "screen-config"], queryFn: () => getScreenConfig(organizationId), staleTime: 15_000 });
  const remote = useQuery({ queryKey: ["workstations", organizationId, "remote-policy"], queryFn: () => getRemotePolicy(organizationId), staleTime: 15_000 });
  const change = useMutation({
    mutationFn: (action: () => Promise<unknown>) => action(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["workstations", organizationId] }),
    onError: fail,
  });
  if (!row) return null;
  const station = overview.data?.stations.find(item => item.id === row.id);
  const screen = config.data?.screen;
  const busy = change.isPending;
  const remoteCapable = station?.capabilities?.includes("remote") === true;

  /** Estado de uma liberação por computador diante da regra da empresa. */
  const scoped = (enabled: boolean | undefined, scope: "all" | "selected" | undefined, stationAllowed: boolean | undefined, off: string) => {
    if (enabled === undefined) return { checked: false, locked: true, hint: "Consultando a política da empresa…" };
    if (!enabled) return { checked: false, locked: true, hint: off };
    if (scope === "all") return { checked: true, locked: true, hint: "A empresa libera todos os computadores. Para escolher um a um, mude a abrangência em Configurações." };
    return { checked: stationAllowed === true, locked: !canScreenSettings, hint: undefined as string | undefined };
  };
  const live = scoped(screen?.live_enabled, screen?.scope, station?.live_allowed, "Desligado para a empresa em Configurações → Transmissão.");
  const capture = scoped(screen?.capture_enabled, screen?.scope, station?.capture_allowed, "Desligado para a empresa em Configurações → Capturas.");
  const support = scoped(remote.data?.enabled, remote.data?.scope, station?.remote_allowed, "Desligado para a empresa em Configurações → Controle remoto.");
  const agent = (key: AgentKey) => <FToggle label={`Agente de ${AGENT_LABELS[key].toLowerCase()}`} checked={row.agents[key] !== false} disabled={!canManage || busy}
    onChange={enabled => change.mutate(() => setWorkstationAgent(row.id, key, enabled))} />;

  return <AdminDialog open title={`Configurar · ${row.name}`} onClose={onClose} className="!w-[calc(100vw-1.5rem)] !max-w-[520px]"
    footer={<div className="flex w-full justify-end"><AdminButton variant="secondary" onClick={onClose}>Fechar</AdminButton></div>}>
    <div className="space-y-3">
    <p className="text-xs text-muted-foreground">Cada alteração vale assim que o computador sincronizar. {row.online ? "" : "Este computador está offline."}</p>
    {agent("print")}
    {agent("monitoring")}
    <FToggle label="Permitir visualização ao vivo" description={live.hint} checked={live.checked} disabled={live.locked || busy}
      onChange={enabled => change.mutate(() => setStationScreens(row.id, enabled, null))} />
    <FToggle label="Permitir capturas periódicas" description={capture.hint} checked={capture.checked} disabled={capture.locked || busy}
      onChange={enabled => change.mutate(() => setStationScreens(row.id, null, enabled))} />
    <FToggle label="Permitir suporte remoto" description={support.hint ?? (remoteCapable ? "Cada sessão ainda precisa ser aceita no computador." : "A versão instalada não oferece suporte remoto: atualize o agente.")}
      checked={support.checked} disabled={support.locked || busy} onChange={enabled => change.mutate(() => setStationRemote(row.id, enabled))} />
    </div>
  </AdminDialog>;
}

