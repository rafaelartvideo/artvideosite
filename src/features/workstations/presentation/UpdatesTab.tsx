import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, DownloadCloud, FlaskConical, PauseCircle, PlayCircle, RefreshCw, Search } from "lucide-react";
import { AdminButton, AdminCard, Section } from "@/shared/ui/admin/AdminLayout";
import { FInput, FSelect, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { AdminModuleLoading, ConfirmDialog, EmptyState, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { formatLastSeen } from "../domain/workstation-format";
import {
  CHANNEL_OPTIONS, FAILURE_STATES, MODE_OPTIONS, WEEKDAYS, formatBytes, stationUpdateText, validateUpdatePolicy, windowSummary,
  type UpdateChannel, type UpdateMode, type UpdatePolicy, type UpdatesStation,
} from "../domain/updates-format";
import { SaveRow, useDraft, useReportDirty } from "./settings-draft";
import { getUpdatesOverview, refreshAppReleases, requestStationUpdate, requestStationUpdateCheck, saveUpdatePolicy, setStationPilot } from "../infrastructure/screens.gateway";
import { useStationHealth } from "./useStationHealth";

const fail = (error: unknown) => notifyAdmin(systemErrorMessage(error, "Não foi possível concluir a ação."), "error");
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const dateText = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });

function Metric({ label, value, tone }: { label: string; value: number | string; tone?: "ok" | "warn" | "bad" }) {
  const color = tone === "ok" ? "text-emerald-600 dark:text-emerald-400" : tone === "warn" ? "text-amber-600 dark:text-amber-400" : tone === "bad" ? "text-red-600 dark:text-red-400" : "";
  return <AdminCard className="min-w-0 p-4">
    <p className="text-xs text-muted-foreground">{label}</p>
    <p className={`mt-1 text-2xl font-semibold tabular-nums ${color}`}>{value}</p>
  </AdminCard>;
}

export function UpdatesTab({ organizationId, canManage }: { organizationId: string; canManage: boolean }) {
  const queryClient = useQueryClient();
  const key = ["workstations", organizationId, "updates"];
  const query = useQuery({ queryKey: key, queryFn: () => getUpdatesOverview(organizationId), refetchInterval: 30_000, staleTime: 15_000 });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const refreshAll = () => queryClient.invalidateQueries({ queryKey: ["workstations", organizationId] });

  // Ao abrir a tela, atualiza o histórico de versões (a função limita a consulta ao GitHub a 1 vez a cada 10 minutos).
  const releasesRefresh = useMutation({
    mutationFn: refreshAppReleases,
    onSuccess: (result) => { if (result.refreshed) void queryClient.invalidateQueries({ queryKey: key }); },
  });
  useEffect(() => { releasesRefresh.mutate(); }, [organizationId]); // eslint-disable-line react-hooks/exhaustive-deps

  const requestUpdate = useMutation({
    mutationFn: (ids: string[]) => requestStationUpdate(organizationId, ids),
    onSuccess: (count) => { notifyAdmin(`Atualização solicitada para ${plural(count, "computador", "computadores")}. Cada um instala quando estiver online e livre.`); setSelected(new Set()); void refreshAll(); },
    onError: fail,
  });
  const requestCheck = useMutation({
    mutationFn: (ids: string[]) => requestStationUpdateCheck(organizationId, ids),
    onSuccess: (count) => { notifyAdmin(`Verificação solicitada para ${plural(count, "computador", "computadores")}.`); setSelected(new Set()); void refreshAll(); },
    onError: fail,
  });

  const health = useStationHealth(organizationId);
  const [pilotAsk, setPilotAsk] = useState<{ id: string; name: string; pilot: boolean } | null>(null);
  const pilotChange = useMutation({
    mutationFn: (ask: { id: string; name: string; pilot: boolean }) => setStationPilot(ask.id, ask.pilot),
    onSuccess: (_result, ask) => { notifyAdmin(ask.pilot ? `${ask.name} passa a receber a versão de prévia.` : `${ask.name} voltou ao canal da empresa.`); void refreshAll(); },
    onError: fail,
  });

  const data = query.data;
  const stations = data?.stations ?? [];
  const outdated = useMemo(() => stations.filter(s => s.outdated === true), [stations]);
  if (query.isError) return <p role="alert" className="text-sm text-red-600">Não foi possível carregar as atualizações. <button className="underline" onClick={() => void query.refetch()}>Tentar novamente</button></p>;
  if (!data) return <AdminModuleLoading className="flex-1" label="Carregando atualizações" />;

  const toggle = (id: string) => setSelected(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const allSelected = stations.length > 0 && stations.every(s => selected.has(s.id));
  const chosen = [...selected];
  const latest = data.latest[data.policy.channel];
  const alerts: string[] = [];
  if (data.counts.failed > 0) alerts.push(`${plural(data.counts.failed, "computador com falha", "computadores com falha")} na atualização.`);
  if (data.counts.outdated > 0 && data.target_version) alerts.push(`${plural(data.counts.outdated, "computador", "computadores")} com versão anterior à ${data.target_version}.`);
  if (!data.target_version) alerts.push("Nenhuma versão publicada foi encontrada para este canal ainda.");

  return <div className="space-y-4">
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
      <Metric label="Versão disponível" value={data.target_version ?? "—"} />
      <Metric label="Atualizados" value={data.counts.updated} tone="ok" />
      <Metric label="Desatualizados" value={data.counts.outdated} tone={data.counts.outdated > 0 ? "warn" : undefined} />
      <Metric label="Pendentes" value={data.counts.pending} />
      <Metric label="Baixando" value={data.counts.downloading} />
      <Metric label="Instalando" value={data.counts.installing} />
      <Metric label="Com falha" value={data.counts.failed} tone={data.counts.failed > 0 ? "bad" : undefined} />
      <Metric label="Sem informação" value={data.counts.unknown} />
    </div>
    {alerts.length > 0 && <AdminCard className="border-amber-500/40 p-4"><div role="status" className="space-y-1">
      {alerts.map(text => <p key={text} className="flex items-start gap-2 text-sm"><AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600" aria-hidden />{text}</p>)}
    </div></AdminCard>}

    <Section title="Computadores" description={`Última verificação do histórico de versões: ${data.releases_checked_at ? formatLastSeen(data.releases_checked_at) : "ainda não consultado"}.`}
      actions={canManage ? <div className="flex flex-wrap gap-2">
        <AdminButton size="sm" variant="secondary" disabled={chosen.length === 0} onClick={() => requestCheck.mutateAsync(chosen)}><Search size={14} /> Verificar {chosen.length > 0 ? `(${chosen.length})` : ""}</AdminButton>
        <AdminButton size="sm" disabled={chosen.length === 0} onClick={() => requestUpdate.mutateAsync(chosen)}><DownloadCloud size={14} /> Atualizar {chosen.length > 0 ? `(${chosen.length})` : ""}</AdminButton>
        {outdated.length > 0 && <AdminButton size="sm" variant="secondary" onClick={() => requestUpdate.mutateAsync(outdated.map(s => s.id))}><RefreshCw size={14} /> Atualizar {plural(outdated.length, "desatualizado", "desatualizados")}</AdminButton>}
      </div> : undefined}>
      {stations.length === 0 ? <EmptyState title="Nenhum computador vinculado" message="Vincule computadores na aba Estações para acompanhar as versões." /> : <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="text-xs text-muted-foreground"><tr>
            {canManage && <th className="w-8 py-2 pr-2"><input type="checkbox" aria-label="Selecionar todos" checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(stations.map(s => s.id)))} /></th>}
            <th className="py-2 pr-3 font-medium">Computador</th><th className="pr-3 font-medium">Versão instalada</th><th className="pr-3 font-medium">Atualização</th><th className="pr-3 font-medium">Última conexão</th>
            {canManage && <th className="font-medium">Prévia</th>}
          </tr></thead>
          <tbody className="divide-y divide-border">{stations.map(station => <StationRow key={station.id} station={station} target={data.target_version} canManage={canManage} checked={selected.has(station.id)} onToggle={() => toggle(station.id)}
            pilot={health.byStation.get(station.id)?.pilot} onPilot={pilot => setPilotAsk({ id: station.id, name: station.name, pilot })} />)}</tbody>
        </table></div>}
    </Section>

    <Section title="Versões publicadas" description="Histórico com notas de cada versão. Pausar uma versão impede que ela seja instalada nesta empresa; quem já a instalou não é afetado.">
      {data.releases.length === 0 ? <p className="text-sm text-muted-foreground">O histórico ainda não foi publicado.</p> : <ul className="divide-y divide-border">
        {data.releases.map(release => <ReleaseRow key={`${release.channel}-${release.version}`} release={release} canManage={canManage} policy={data.policy} organizationId={organizationId} />)}
      </ul>}
    </Section>
    {pilotAsk && <ConfirmDialog tone="primary" title={pilotAsk.pilot ? "Testar a prévia neste computador" : "Sair da prévia"} confirmLabel={pilotAsk.pilot ? "Testar a prévia" : "Sair da prévia"}
      message={pilotAsk.pilot
        ? `Só “${pilotAsk.name}” passa a receber a versão de prévia, ainda não liberada para os demais. ${data.policy.mode === "automatic" ? "A instalação acontece quando o computador estiver livre." : "A instalação segue o modo da empresa: use o botão Atualizar."}`
        : `“${pilotAsk.name}” volta ao canal da empresa. A versão já instalada continua até sair uma versão maior.`}
      onCancel={() => setPilotAsk(null)} onConfirm={async () => { const ask = pilotAsk; setPilotAsk(null); await pilotChange.mutateAsync(ask).catch(() => undefined); }} />}
  </div>;
}

function StationRow({ station, target, canManage, checked, onToggle, pilot, onPilot }: {
  station: UpdatesStation; target: string | null; canManage: boolean; checked: boolean; onToggle: () => void; pilot: boolean | undefined; onPilot: (pilot: boolean) => void;
}) {
  const failed = station.status ? FAILURE_STATES.has(station.status.state) : false;
  return <tr>
    {canManage && <td className="py-2 pr-2"><input type="checkbox" aria-label={`Selecionar ${station.name}`} checked={checked} onChange={onToggle} /></td>}
    <td className="py-2 pr-3 font-medium">{station.name}{!station.online && <span className="ml-2 text-xs font-normal text-muted-foreground">offline</span>}
      {pilot && <span className="ml-2 rounded-full border border-border px-2 text-xs font-normal">prévia</span>}</td>
    <td className="pr-3 tabular-nums">{station.agent_version ?? "—"}
      {station.outdated === true && target && <span className="ml-1 rounded bg-amber-500/15 px-1.5 text-xs text-amber-700 dark:text-amber-300">desatualizado</span>}
      {station.outdated === false && <CheckCircle2 size={14} className="ml-1 inline text-emerald-600" aria-label="Atualizado" />}</td>
    <td className="pr-3"><span className={failed ? "text-red-600 dark:text-red-400" : undefined}>{stationUpdateText(station)}</span>
      {station.check_requested && <span className="ml-1 text-xs text-muted-foreground">· verificação pedida</span>}
      {failed && station.status?.error && <span className="block max-w-xs truncate text-xs text-muted-foreground" title={station.status.error}>{station.status.error}</span>}</td>
    <td>{formatLastSeen(station.last_seen_at)}</td>
    {canManage && <td className="py-1">{pilot !== undefined && <AdminButton size="sm" variant="secondary" onClick={() => onPilot(!pilot)}><FlaskConical size={14} /> {pilot ? "Sair da prévia" : "Testar a prévia"}</AdminButton>}</td>}
  </tr>;
}

function ReleaseRow({ release, canManage, policy, organizationId }: { release: UpdatesOverviewRelease; canManage: boolean; policy: UpdatePolicy; organizationId: string }) {
  const queryClient = useQueryClient();
  const toggle = useMutation({
    mutationFn: () => saveUpdatePolicy(organizationId, {
      paused_versions: release.paused ? policy.paused_versions.filter(v => v !== release.version) : [...new Set([...policy.paused_versions, release.version])],
    }),
    onSuccess: () => { notifyAdmin(release.paused ? `Versão ${release.version} liberada novamente.` : `Versão ${release.version} pausada nesta empresa.`); void queryClient.invalidateQueries({ queryKey: ["workstations", organizationId] }); },
    onError: fail,
  });
  return <li className="py-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold tabular-nums">{release.version}</span>
        <span className="rounded-full border border-border px-2 text-xs">{release.channel === "stable" ? "Estável" : "Prévia"}</span>
        {release.paused && <span className="rounded-full bg-amber-500/15 px-2 text-xs text-amber-700 dark:text-amber-300">pausada</span>}
        {release.blocked && <span className="rounded-full bg-red-500/15 px-2 text-xs text-red-700 dark:text-red-300">bloqueada pelo fabricante</span>}
        <span className="text-xs text-muted-foreground">{dateText(release.published_at)} · {formatBytes(release.size_bytes)}</span>
      </div>
      {canManage && <AdminButton size="sm" variant="secondary" onClick={() => toggle.mutateAsync()}>{release.paused ? <><PlayCircle size={14} /> Liberar</> : <><PauseCircle size={14} /> Pausar</>}</AdminButton>}
    </div>
    {release.notes.length > 0 && <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">{release.notes.map(note => <li key={note}>{note}</li>)}</ul>}
  </li>;
}
type UpdatesOverviewRelease = import("../domain/updates-format").ReleaseEntry;

/** Política de atualização da empresa (editada no modal de Configurações). */
export function UpdatePolicySection({ organizationId, policy, canManage, latestVersion, onDirtyChange }: {
  organizationId: string; policy: UpdatePolicy; canManage: boolean; latestVersion: string | null; onDirtyChange: (dirty: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const { draft: value, set, dirty } = useDraft(policy);
  const draft = value ?? policy;
  useReportDirty(dirty, onDirtyChange);
  const error = validateUpdatePolicy(draft);
  const save = useMutation({
    mutationFn: () => saveUpdatePolicy(organizationId, {
      mode: draft.mode, channel: draft.channel, pinned_version: draft.pinned_version?.trim() || null, rollout_percent: draft.rollout_percent, window: draft.window,
    }),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["workstations", organizationId] }); notifyAdmin("Política de atualização salva."); },
    onError: fail,
  });
  const setWindow = (patch: Partial<UpdatePolicy["window"]>) => set({ window: { ...draft.window, ...patch } });
  const modeHelp = MODE_OPTIONS.find(option => option.value === draft.mode)?.description;

  return <>
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <div><FSelect label="Modo" value={draft.mode} disabled={!canManage} options={MODE_OPTIONS.map(o => ({ value: o.value, label: o.label }))} onChange={(e: { target: { value: string } }) => set({ mode: e.target.value as UpdateMode })} />
          {modeHelp && <p className="mt-1 text-xs text-muted-foreground">{modeHelp}</p>}</div>
        <FSelect label="Canal" value={draft.channel} disabled={!canManage} options={CHANNEL_OPTIONS} onChange={(e: { target: { value: string } }) => set({ channel: e.target.value as UpdateChannel })} />
        <FInput label="Fixar versão máxima (opcional)" hint={latestVersion ? `Última do canal: ${latestVersion}` : undefined} value={draft.pinned_version ?? ""} disabled={!canManage} placeholder="ex.: 0.1.20"
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ pinned_version: e.target.value })} />
        <FInput label="Liberação gradual (% dos computadores)" hint="Cada computador tem uma posição fixa; 100 libera para todos." type="number" min={0} max={100} value={String(draft.rollout_percent)} disabled={!canManage}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ rollout_percent: Number(e.target.value) })} />
      </div>
      <FToggle label="Limitar a instalação a uma janela de horário" description={draft.window.enabled ? windowSummary(draft) : "Desligado: instala assim que o computador estiver livre."}
        checked={draft.window.enabled} disabled={!canManage} onChange={enabled => setWindow({ enabled })} />
      {draft.window.enabled && <div className="space-y-3 rounded-lg border border-border p-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <FInput label="Início" type="time" value={draft.window.start} disabled={!canManage} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setWindow({ start: e.target.value })} />
          <FInput label="Fim" type="time" value={draft.window.end} disabled={!canManage} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setWindow({ end: e.target.value })} />
          <FInput label="Fuso horário" value={draft.window.timezone} disabled={!canManage} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setWindow({ timezone: e.target.value })} />
        </div>
        <div role="group" aria-label="Dias da janela" className="flex flex-wrap gap-2">{WEEKDAYS.map(({ day, label }) => {
          const on = draft.window.days.includes(day);
          return <button key={day} type="button" aria-pressed={on} disabled={!canManage}
            className={`rounded-full border px-3 py-1 text-xs motion-interactive ${on ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}
            onClick={() => setWindow({ days: on ? draft.window.days.filter(d => d !== day) : [...draft.window.days, day].sort() })}>{label}</button>;
        })}</div>
        <p className="text-xs text-muted-foreground">Uma janela que termina antes de começar atravessa a meia-noite (ex.: 22:00 às 06:00).</p>
      </div>}
      <p className="text-xs text-muted-foreground">A instalação verifica a assinatura e o SHA-256 do pacote e não interrompe transmissões em andamento.</p>
      {canManage && <SaveRow dirty={dirty} error={error} onSave={() => save.mutateAsync()} />}
    </div>
  </>;
}
