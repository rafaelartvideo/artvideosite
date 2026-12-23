import { useEffect, useRef, useState } from "react";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Activity, CheckCircle2, Clock3, Gauge, Hourglass, Layers, Moon, Play, Timer, TimerOff, XCircle } from "lucide-react";
import { AdminButton, AdminDialog, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { AdminSelect } from "@/shared/ui/admin/AdminFormControls";
import { systemErrorMessage } from "@/shared/domain/error-message";
import {
  fetchOpeningOverview, fetchOpeningSessions, type OpeningFilters, type OpeningOverview, type OpeningSessionRow,
} from "@/features/operational-metrics/infrastructure/operational-metrics.gateway";
import {
  OPENING_INTAKE_LABELS, OPENING_STATUS_LABELS, formatDuration, formatPercent,
} from "@/features/operational-metrics/domain/format-duration";
import { AverageStepBars } from "@/features/operational-metrics/presentation/OpeningTimeBreakdown";
import { DashboardEmpty, DashboardLineChart, DashboardMetricCard, DashboardPanel, type DashboardChartPoint } from "./DashboardUi";

type Granularity = "day" | "week" | "month";
type Range = { from: string; to: string };
const ALL = "";

const FILTER_OPTIONS = {
  intake: [{ value: ALL, label: "Todas as formas" }, ...Object.entries(OPENING_INTAKE_LABELS).map(([value, label]) => ({ value, label }))],
  customer: [{ value: ALL, label: "Cliente novo ou existente" }, { value: "new", label: "Cliente novo" }, { value: "existing", label: "Cliente existente" }],
  equipment: [{ value: ALL, label: "Equipamento pendente ou completo" }, { value: "pending", label: "Equipamento pendente" }, { value: "complete", label: "Equipamento completo" }],
  outcome: [{ value: ALL, label: "Todos os resultados" }, ...Object.entries(OPENING_STATUS_LABELS).map(([value, label]) => ({ value, label }))],
  granularity: [{ value: "day", label: "Evolução diária" }, { value: "week", label: "Evolução semanal" }, { value: "month", label: "Evolução mensal" }],
};

const bucketLabel = (bucket: string, granularity: Granularity) => {
  const [year, month, day] = bucket.split("-");
  if (granularity === "month") return `${month}/${year}`;
  return granularity === "week" ? `Sem. ${day}/${month}` : `${day}/${month}`;
};
const minutes = (ms: number | null) => ms === null ? 0 : Math.round((ms / 60000) * 10) / 10;
const dateTime = (value?: string | null) => value ? new Date(value).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";

function SessionsDialog({ organizationId, range, filters, title, onClose, onOpenOrder }: {
  organizationId: string; range: Range; filters: OpeningFilters; title: string; onClose: () => void; onOpenOrder?: (orderId: string) => void;
}) {
  const query = useInfiniteQuery({
    queryKey: ["dashboard", "opening-sessions", organizationId, range, filters],
    initialPageParam: null as { startedAt: string; id: string } | null,
    queryFn: async ({ pageParam }) => {
      const result = await fetchOpeningSessions({ organizationId, ...range, filters, limit: 25, cursor: pageParam });
      if (!result.ok) throw new Error(result.message || "Falha ao consultar as sessões.");
      return result.data;
    },
    getNextPageParam: page => {
      const last = page.items[page.items.length - 1];
      return page.has_more && last ? { startedAt: last.started_at, id: last.id } : undefined;
    },
    staleTime: 60_000,
  });
  const rows: OpeningSessionRow[] = query.data?.pages.flatMap(page => page.items) || [];
  return <AdminDialog open onClose={onClose} title={title} description="Sessões de abertura do período filtrado" minimizable={false}
    className="w-[calc(100vw-1.5rem)] max-w-4xl" bodyClassName="p-0"
    preparing={query.isPending} preparingText="Consultando sessões..."
    preparingError={query.isError ? systemErrorMessage(query.error, "Não foi possível consultar as sessões.") : null}
    onRetryPreparing={() => { void query.refetch(); }}
    footer={<div className="flex w-full justify-end"><BtnSecondary onClick={onClose}>Fechar</BtnSecondary></div>}>
    {rows.length === 0 ? <DashboardEmpty text="Nenhuma sessão encontrada com estes filtros." /> : <div className="min-w-0 overflow-x-auto">
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead><tr className="border-b border-border text-[11px] uppercase tracking-wide text-muted-foreground">
          <th className="px-4 py-2 font-bold">Início</th><th className="px-3 py-2 font-bold">Usuário</th><th className="px-3 py-2 font-bold">Resultado</th>
          <th className="px-3 py-2 text-right font-bold">Total</th><th className="px-3 py-2 text-right font-bold">Ativo</th><th className="px-4 py-2 font-bold">OS</th>
        </tr></thead>
        <tbody>{rows.map(row => <tr key={row.id} className="border-b border-border/60">
          <td className="px-4 py-2 tabular-nums">{dateTime(row.started_at)}</td>
          <td className="max-w-[180px] truncate px-3 py-2">{row.user_name || "—"}</td>
          <td className="px-3 py-2">{OPENING_STATUS_LABELS[row.status] || row.status}</td>
          <td className="px-3 py-2 text-right tabular-nums">{formatDuration(row.total_ms)}</td>
          <td className="px-3 py-2 text-right tabular-nums">{formatDuration(row.active_ms)}</td>
          <td className="px-4 py-2">{row.service_order_id && row.os_number
            ? (onOpenOrder ? <button type="button" className="font-semibold text-primary hover:underline" onClick={() => onOpenOrder(row.service_order_id!)}>{row.os_number}</button> : row.os_number) : "—"}</td>
        </tr>)}</tbody>
      </table>
      {query.hasNextPage && <div className="flex justify-center p-3"><AdminButton variant="tertiary" loading={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>Carregar mais</AdminButton></div>}
    </div>}
  </AdminDialog>;
}

export function DashboardOpeningPerformance({ organizationId, periodDays, canOpenOrder, onOpenOrder }: {
  organizationId: string; periodDays: number; canOpenOrder: boolean; onOpenOrder?: (orderId: string) => void;
}) {
  const [filters, setFilters] = useState<OpeningFilters>({});
  const [granularity, setGranularity] = useState<Granularity>(periodDays > 90 ? "month" : periodDays > 30 ? "week" : "day");
  const [drill, setDrill] = useState<{ title: string; filters: OpeningFilters } | null>(null);
  const usersRef = useRef<Map<string, string>>(new Map());
  const rangeRef = useRef<Range>({ from: "", to: "" });

  useEffect(() => { setGranularity(periodDays > 90 ? "month" : periodDays > 30 ? "week" : "day"); }, [periodDays]);
  useEffect(() => { setFilters({}); usersRef.current = new Map(); }, [organizationId]);

  const query = useQuery({
    queryKey: ["dashboard", "opening-performance", organizationId, periodDays, granularity, filters],
    enabled: Boolean(organizationId),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<OpeningOverview & { range: Range }> => {
      const range = { from: new Date(Date.now() - periodDays * 86_400_000).toISOString(), to: new Date(Date.now() + 60_000).toISOString() };
      const result = await fetchOpeningOverview({ organizationId, ...range, granularity, filters });
      if (!result.ok) throw new Error(result.message || "Falha ao consultar o desempenho de abertura.");
      return { ...result.data, range };
    },
  });
  const data = query.data;
  if (data?.range) rangeRef.current = data.range;
  if (data?.by_user && !filters.userId) data.by_user.forEach(user => usersRef.current.set(user.user_id, user.name || "Usuário"));

  const canDrill = Boolean(data?.users_visible);
  const open = (title: string, outcome?: string) => canDrill && setDrill({ title, filters: { ...filters, ...(outcome ? { outcome } : {}) } });
  const set = (key: keyof OpeningFilters) => (value: string) => setFilters(current => ({ ...current, [key]: value || null }));
  const userOptions = [{ value: ALL, label: "Todos os usuários" }, ...[...usersRef.current.entries()].map(([value, label]) => ({ value, label }))];

  const counts = data?.counts;
  const durations = data?.durations;
  const resolved = counts ? counts.completed + counts.cancelled + counts.abandoned : 0;
  const goals = data?.goals;
  const goalLine = (label: string, ok: number, total: number, goalSeconds: number | null) => goalSeconds && total > 0
    ? <li>{label}: <strong className="text-foreground">{ok} de {total}</strong> abertura{total === 1 ? "" : "s"} dentro da meta de {formatDuration(goalSeconds * 1000)} ({formatPercent(ok, total)})</li> : null;

  const completedSeries: DashboardChartPoint[] = (data?.series || []).map(point => ({ name: bucketLabel(point.bucket, granularity), value: point.completed, key: point.bucket }));
  const timeSeries: DashboardChartPoint[] = (data?.series || []).filter(point => point.avg_total_ms !== null).map(point => ({ name: bucketLabel(point.bucket, granularity), value: minutes(point.avg_total_ms), key: point.bucket }));

  return <section aria-label="Desempenho de abertura" className="min-w-0 space-y-4 lg:col-span-2">
    <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h3 className="flex items-center gap-2 text-base font-black text-foreground"><Timer size={18} className="text-primary" aria-hidden />Desempenho de abertura</h3>
        <p className="text-xs text-muted-foreground">Tempo de abertura de OS nos últimos {periodDays} dias. Estimativa medida no navegador; velocidade isolada não indica qualidade nem produtividade.</p>
      </div>
      <div className="grid w-full min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 lg:w-auto lg:grid-cols-3 xl:grid-cols-6">
        {data?.users_visible && <AdminSelect ariaLabel="Filtrar por usuário" value={filters.userId || ALL} options={userOptions} onValueChange={set("userId")} />}
        <AdminSelect ariaLabel="Filtrar por forma de atendimento" value={filters.intakeMode || ALL} options={FILTER_OPTIONS.intake} onValueChange={set("intakeMode")} />
        <AdminSelect ariaLabel="Filtrar por cliente novo ou existente" value={filters.customerKind || ALL} options={FILTER_OPTIONS.customer} onValueChange={set("customerKind")} />
        <AdminSelect ariaLabel="Filtrar por equipamento pendente ou completo" value={filters.equipmentState || ALL} options={FILTER_OPTIONS.equipment} onValueChange={set("equipmentState")} />
        <AdminSelect ariaLabel="Filtrar por resultado da sessão" value={filters.outcome || ALL} options={FILTER_OPTIONS.outcome} onValueChange={set("outcome")} />
        <AdminSelect ariaLabel="Granularidade da evolução" value={granularity} options={FILTER_OPTIONS.granularity} onValueChange={value => setGranularity(value as Granularity)} />
      </div>
    </div>

    {query.isPending ? <p role="status" className="py-8 text-center text-sm text-muted-foreground">Consultando desempenho de abertura...</p>
      : query.isError ? <div role="alert" className="flex items-center justify-center gap-2 py-8 text-sm text-destructive">{systemErrorMessage(query.error, "Não foi possível consultar o desempenho de abertura.")}<AdminButton variant="tertiary" size="sm" onClick={() => void query.refetch()}>Tentar novamente</AdminButton></div>
      : data && counts && durations ? <>
        {(filters.intakeMode || filters.customerKind || filters.equipmentState) && <p className="text-xs text-muted-foreground">Forma de atendimento, cliente e equipamento são conhecidos só nas aberturas concluídas; sessões não concluídas ficam fora destes filtros.</p>}
        <div className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
          <DashboardMetricCard label="Aberturas iniciadas" value={counts.started} icon={Play} tone="blue" hint="no período filtrado" onClick={canDrill ? () => open("Aberturas iniciadas") : undefined} />
          <DashboardMetricCard label="OS abertas com sucesso" value={counts.completed} icon={CheckCircle2} tone="green" hint="criação confirmada" onClick={canDrill ? () => open("OS abertas com sucesso", "completed") : undefined} />
          <DashboardMetricCard label="Canceladas" value={counts.cancelled} icon={XCircle} tone="slate" hint="cancelamento explícito" onClick={canDrill ? () => open("Aberturas canceladas", "cancelled") : undefined} />
          <DashboardMetricCard label="Abandonadas" value={counts.abandoned} icon={TimerOff} tone={counts.abandoned ? "amber" : "green"} hint="prazo expirado sem retomar" onClick={canDrill ? () => open("Aberturas abandonadas", "abandoned") : undefined} />
          <DashboardMetricCard label="Interrompidas" value={counts.interrupted} icon={Hourglass} tone="purple" hint="podem ser retomadas" onClick={canDrill ? () => open("Sessões interrompidas", "interrupted") : undefined} />
          <DashboardMetricCard label="Em andamento" value={counts.in_progress} icon={Activity} tone="blue" hint="formulário aberto agora" onClick={canDrill ? () => open("Sessões em andamento", "in_progress") : undefined} />
        </div>
        <div className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4">
          <DashboardMetricCard label="Taxa de conclusão" value={formatPercent(counts.completed, resolved)} icon={CheckCircle2} tone="green" hint="concluídas ÷ (concluídas + canceladas + abandonadas)" />
          <DashboardMetricCard label="Taxa de abandono" value={formatPercent(counts.abandoned, resolved)} icon={TimerOff} tone={counts.abandoned ? "amber" : "green"} hint="abandonadas ÷ mesmas encerradas" />
          <DashboardMetricCard label="Tempo médio total" value={formatDuration(durations.avg_total_ms)} icon={Clock3} tone="blue" hint={durations.suppressed ? "Poucas aberturas no período: tempos ocultos para não identificar pessoas" : `${durations.n} abertura${durations.n === 1 ? "" : "s"} concluída${durations.n === 1 ? "" : "s"}`} />
          <DashboardMetricCard label="Tempo médio ativo" value={formatDuration(durations.avg_active_ms)} icon={Gauge} tone="green" hint="com interação do usuário" />
          <DashboardMetricCard label="Mediana (total)" value={formatDuration(durations.median_total_ms)} icon={Clock3} tone="slate" hint={`ativo: ${formatDuration(durations.median_active_ms)}`} />
          <DashboardMetricCard label="Percentis P75 · P90 · P95" value={<span className="text-xl">{formatDuration(durations.p75_total_ms)} · {formatDuration(durations.p90_total_ms)} · {formatDuration(durations.p95_total_ms)}</span>} icon={Layers} tone="purple" hint="tempo total" />
          <DashboardMetricCard label="Menor · maior tempo" value={<span className="text-xl">{formatDuration(durations.min_total_ms)} · {formatDuration(durations.max_total_ms)}</span>} icon={Timer} tone="slate" hint="tempo total" />
          <DashboardMetricCard label="Inatividade média" value={formatDuration(durations.avg_idle_ms)} icon={Moon} tone="amber" hint={`segundo plano: ${formatDuration(durations.avg_background_ms)} · processamento: ${formatDuration(durations.avg_processing_ms)}`} />
        </div>

        {goals && (goals.total_n > 0 || goals.active_n > 0) && <div className="rounded-xl border border-border bg-card p-4 text-sm">
          <p className="font-bold text-foreground">Comparação com as metas</p>
          <ul className="mt-1 space-y-0.5 text-muted-foreground">
            {goalLine("Tempo total", goals.total_ok, goals.total_n, data.policy.goal_total_seconds)}
            {goalLine("Tempo ativo", goals.active_ok, goals.active_n, data.policy.goal_active_seconds)}
          </ul>
          <p className="mt-1 text-[11px] text-muted-foreground">Cada abertura é comparada com a meta vigente quando foi feita; alterar metas depois não reescreve o passado.</p>
        </div>}

        <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
          <DashboardPanel title="Aberturas concluídas" subtitle={FILTER_OPTIONS.granularity.find(option => option.value === granularity)?.label} icon={CheckCircle2} className="h-[320px]">
            <DashboardLineChart data={completedSeries} color="#16a34a" />
          </DashboardPanel>
          <DashboardPanel title="Tempo médio total (minutos)" subtitle="Aberturas concluídas por período" icon={Clock3} className="h-[320px]">
            <DashboardLineChart data={timeSeries} />
          </DashboardPanel>
          <DashboardPanel title="Tempo médio por etapa" subtitle="Média das aberturas concluídas" icon={Layers} className="h-auto min-h-[200px]">
            <AverageStepBars steps={data.steps} />
          </DashboardPanel>
          <DashboardPanel title="Comparação entre tipos de abertura" subtitle="Aberturas concluídas" icon={Activity} className="h-auto min-h-[200px]">
            {data.by_kind.length === 0 ? <DashboardEmpty text="Sem aberturas concluídas no período." /> : <div className="overflow-x-auto"><table className="w-full min-w-[420px] text-left text-sm">
              <thead><tr className="border-b border-border text-[11px] uppercase tracking-wide text-muted-foreground"><th className="py-2 font-bold">Tipo</th><th className="px-2 py-2 text-right font-bold">OS</th><th className="px-2 py-2 text-right font-bold">Média</th><th className="px-2 py-2 text-right font-bold">Mediana</th><th className="py-2 text-right font-bold">Ativo</th></tr></thead>
              <tbody>{data.by_kind.map(kind => <tr key={`${kind.order_type}:${kind.intake_mode}`} className="border-b border-border/60">
                <td className="py-2">{OPENING_INTAKE_LABELS[kind.intake_mode] || kind.intake_mode}</td>
                <td className="px-2 py-2 text-right tabular-nums">{kind.completed}</td>
                <td className="px-2 py-2 text-right tabular-nums">{formatDuration(kind.avg_total_ms)}</td>
                <td className="px-2 py-2 text-right tabular-nums">{formatDuration(kind.median_total_ms)}</td>
                <td className="py-2 text-right tabular-nums">{formatDuration(kind.avg_active_ms)}</td>
              </tr>)}</tbody>
            </table></div>}
          </DashboardPanel>
        </div>

        {data.by_user && <DashboardPanel title="Desempenho individual" subtitle="Compare o contexto, não apenas a velocidade" icon={Gauge} className="h-auto">
          {data.by_user.length === 0 ? <DashboardEmpty text="Nenhuma abertura iniciada no período." /> : <div className="overflow-x-auto"><table className="w-full min-w-[620px] text-left text-sm">
            <thead><tr className="border-b border-border text-[11px] uppercase tracking-wide text-muted-foreground">
              <th className="py-2 font-bold">Usuário</th><th className="px-2 py-2 text-right font-bold">Iniciadas</th><th className="px-2 py-2 text-right font-bold">Concluídas</th>
              <th className="px-2 py-2 text-right font-bold">Canceladas</th><th className="px-2 py-2 text-right font-bold">Abandonadas</th><th className="px-2 py-2 text-right font-bold">Média total</th><th className="px-2 py-2 text-right font-bold">Média ativa</th><th className="py-2 text-right font-bold">Mediana</th>
            </tr></thead>
            <tbody>{data.by_user.map(user => <tr key={user.user_id} className="border-b border-border/60">
              <td className="max-w-[200px] truncate py-2"><button type="button" className="font-semibold text-primary hover:underline" title="Ver sessões deste usuário" onClick={() => setDrill({ title: `Sessões de ${user.name || "usuário"}`, filters: { ...filters, userId: user.user_id } })}>{user.name || "Usuário"}</button></td>
              <td className="px-2 py-2 text-right tabular-nums">{user.started}</td><td className="px-2 py-2 text-right tabular-nums">{user.completed}</td>
              <td className="px-2 py-2 text-right tabular-nums">{user.cancelled}</td><td className="px-2 py-2 text-right tabular-nums">{user.abandoned}</td>
              <td className="px-2 py-2 text-right tabular-nums">{formatDuration(user.avg_total_ms)}</td><td className="px-2 py-2 text-right tabular-nums">{formatDuration(user.avg_active_ms)}</td>
              <td className="py-2 text-right tabular-nums">{formatDuration(user.median_total_ms)}</td>
            </tr>)}</tbody>
          </table></div>}
        </DashboardPanel>}
        <p className="text-[11px] leading-5 text-muted-foreground">Sessões em andamento ou interrompidas (ainda retomáveis) não entram nas taxas. A medição é uma estimativa operacional feita no navegador e não prova atividade.</p>
      </> : null}

    {drill && <SessionsDialog organizationId={organizationId} range={rangeRef.current} filters={drill.filters} title={drill.title}
      onClose={() => setDrill(null)} onOpenOrder={canOpenOrder ? onOpenOrder : undefined} />}
  </section>;
}
