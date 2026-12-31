import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, MonitorCheck, MonitorOff, Radio, RefreshCw } from "lucide-react";
import { AdminButton, AdminCard, Section } from "@/shared/ui/admin/AdminLayout";
import { AdminModuleLoading, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { APPLICATION_CATALOG, fetchApplicationRelease } from "@/features/applications/domain/application-catalog";
import { STATE_LABELS, isOutdated } from "../domain/screens-format";
import { getOverview, requestStationUpdate } from "../infrastructure/screens.gateway";
import { formatLastSeen } from "../domain/workstation-format";
import { faultsOf, faultText } from "../domain/health-format";
import { HealthUnavailable } from "./HealthUnavailable";
import { useStationHealth } from "./useStationHealth";

const WINDOWS_APP = APPLICATION_CATALOG.find(app => app.id === "union-world-windows")!;

/** Última versão publicada do aplicativo Windows (mesma fonte da tela Aplicativos). */
export function useLatestWindowsVersion() {
  return useQuery({
    queryKey: ["workstations", "latest-windows-release"],
    queryFn: ({ signal }) => fetchApplicationRelease(WINDOWS_APP, signal).then(release => release.current.version),
    staleTime: 10 * 60_000, retry: 1,
  });
}

function Metric({ label, value, tone }: { label: string; value: number | string; tone?: "ok" | "warn" }) {
  return <AdminCard className="min-w-0 p-4">
    <p className="text-xs text-muted-foreground">{label}</p>
    <p className={`mt-1 text-2xl font-semibold tabular-nums ${tone === "warn" ? "text-amber-600 dark:text-amber-400" : tone === "ok" ? "text-emerald-600 dark:text-emerald-400" : ""}`}>{value}</p>
  </AdminCard>;
}

export function OverviewTab({ organizationId, canUpdates }: { organizationId: string; canUpdates: boolean }) {
  const queryClient = useQueryClient();
  const overview = useQuery({ queryKey: ["workstations", organizationId, "overview"], queryFn: () => getOverview(organizationId), refetchInterval: 30_000, staleTime: 15_000 });
  const latest = useLatestWindowsVersion();
  const health = useStationHealth(organizationId);
  const data = overview.data;
  const outdated = useMemo(() => (data?.stations ?? []).filter(s => isOutdated(s.agent_version, latest.data)), [data, latest.data]);
  const update = useMutation({
    mutationFn: () => requestStationUpdate(organizationId, outdated.map(s => s.id)),
    onSuccess: (count) => { notifyAdmin(`Atualização solicitada para ${count} computador${count === 1 ? "" : "es"}. Cada um instala assim que estiver online.`); void queryClient.invalidateQueries({ queryKey: ["workstations", organizationId] }); },
    onError: (error) => notifyAdmin(systemErrorMessage(error, "Não foi possível solicitar a atualização."), "error"),
  });

  const failing = (data?.stations ?? []).filter(station => faultsOf(station.online, health.byStation.get(station.id)).length > 0);
  if (overview.isError) return <p role="alert" className="text-sm text-red-600">Não foi possível carregar a visão geral. <button className="underline" onClick={() => void overview.refetch()}>Tentar novamente</button></p>;
  if (!data) return <AdminModuleLoading className="flex-1" label="Carregando visão geral" />;
  const alerts: string[] = [];
  if (failing.length > 0) alerts.push(`${failing.length} computador${failing.length === 1 ? "" : "es"} online com serviço indisponível: ${failing.map(station => station.name).join(", ")}.`);
  if (!data.monitoring_enabled) alerts.push("O monitoramento está desligado nesta empresa: os computadores não enviam presença, estado nem telemetria.");
  if (data.offline_over_24h > 0) alerts.push(`${data.offline_over_24h} computador${data.offline_over_24h === 1 ? "" : "es"} sem conexão há mais de 24 horas.`);
  if (data.update_failures_24h > 0) alerts.push(`${data.update_failures_24h} falha${data.update_failures_24h === 1 ? "" : "s"} de atualização nas últimas 24 horas.`);
  if (outdated.length > 0) alerts.push(`${outdated.length} computador${outdated.length === 1 ? "" : "es"} com versão anterior à ${latest.data}.`);

  return <div className="space-y-4">
    <HealthUnavailable show={health.isError} />
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-9">
      <Metric label="Computadores" value={data.total} />
      <Metric label="Online" value={data.online} tone="ok" />
      <Metric label="Com falha" value={failing.length} tone={failing.length > 0 ? "warn" : undefined} />
      <Metric label="Offline" value={data.offline} tone={data.offline > 0 ? "warn" : undefined} />
      <Metric label="Em uso" value={data.active} />
      <Metric label="Ociosos" value={data.idle} />
      <Metric label="Bloqueados" value={data.locked} />
      <Metric label="Com tela liberada" value={data.live_allowed} />
      <Metric label="Transmitindo agora" value={data.active_sessions} />
    </div>
    {alerts.length > 0 && <AdminCard className="border-amber-500/40 p-4"><div role="status" className="space-y-1">
      {alerts.map(text => <p key={text} className="flex items-start gap-2 text-sm"><AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600" aria-hidden />{text}</p>)}
    </div></AdminCard>}
    <Section title="Versões instaladas" description={latest.data ? `Última versão publicada: ${latest.data}.` : "Consultando a última versão publicada…"}
      actions={canUpdates && outdated.length > 0 ? <AdminButton size="sm" onClick={() => update.mutateAsync()}><RefreshCw size={14} /> Atualizar {outdated.length} desatualizado{outdated.length === 1 ? "" : "s"}</AdminButton> : undefined}>
      {Object.keys(data.versions).length === 0 ? <p className="text-sm text-muted-foreground">Nenhum computador vinculado.</p> :
        <ul className="flex flex-wrap gap-2 text-sm">{Object.entries(data.versions).sort(([a], [b]) => b.localeCompare(a, undefined, { numeric: true })).map(([version, count]) =>
          <li key={version} className={`rounded-full border px-3 py-1 ${isOutdated(version, latest.data) ? "border-amber-500/50 text-amber-700 dark:text-amber-300" : "border-border"}`}>{version} · {count}</li>)}</ul>}
    </Section>
    <Section title="Computadores" description="Estado, uso de recursos do agente e autorização de tela por computador.">
      {data.stations.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum computador vinculado.</p> : <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="text-xs text-muted-foreground"><tr><th className="py-2 pr-3 font-medium">Computador</th><th className="pr-3 font-medium">Estado</th><th className="pr-3 font-medium">Versão</th><th className="pr-3 font-medium">CPU do computador · memória do agente</th><th className="pr-3 font-medium">Rede</th><th className="font-medium">Última conexão</th></tr></thead>
          <tbody className="divide-y divide-border">{data.stations.map(station => { const faults = faultsOf(station.online, health.byStation.get(station.id)); return <tr key={station.id}>
            <td className="py-2 pr-3 font-medium">{station.name}</td>
            <td className="pr-3"><span className="inline-flex items-center gap-1">{faults.length > 0 ? <AlertTriangle size={14} className="text-amber-600" aria-hidden /> : station.online ? <MonitorCheck size={14} className="text-emerald-600" aria-hidden /> : <MonitorOff size={14} className="text-muted-foreground" aria-hidden />}{faults.length > 0 ? "Online com falha" : station.online ? (station.state ? STATE_LABELS[station.state] : "Online") : "Offline"}{station.live_allowed && station.online && <Radio size={12} className="text-primary" aria-label="Tela liberada" />}</span>
              {faults.length > 0 && <span className="block text-xs text-amber-700 dark:text-amber-300">{faults.map(faultText).join(" · ")}</span>}</td>
            <td className="pr-3">{station.agent_version ?? "—"}{isOutdated(station.agent_version, latest.data) && <span className="ml-1 rounded bg-amber-500/15 px-1.5 text-xs text-amber-700 dark:text-amber-300">desatualizado</span>}{station.update_requested && <span className="ml-1 text-xs text-muted-foreground">atualização pedida</span>}</td>
            <td className="pr-3 tabular-nums">{station.telemetry?.cpu_pct != null ? `${station.telemetry.cpu_pct}% · ${station.telemetry.ram_mb ?? "?"} MB` : "—"}</td>
            <td className="pr-3 tabular-nums">{station.telemetry?.net_kbps != null ? `${station.telemetry.net_kbps} kbps` : "—"}</td>
            <td>{formatLastSeen(station.last_seen_at)}</td>
          </tr>; })}</tbody>
        </table></div>}
    </Section>
  </div>;
}
