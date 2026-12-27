import { useQuery } from "@tanstack/react-query";
import { Timer } from "lucide-react";
import { AdminDialog, BtnSecondary, Section } from "@/shared/ui/admin/AdminLayout";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { fetchOrderOpeningMetrics, type OrderOpeningMetrics } from "@/features/operational-metrics/infrastructure/operational-metrics.gateway";
import { CATEGORY_STYLES, CategoryBar, CategoryLegend, StepBars } from "@/features/operational-metrics/presentation/OpeningTimeBreakdown";
import { OPENING_INTAKE_LABELS, formatDuration } from "@/features/operational-metrics/domain/format-duration";

const dateTime = (value?: string | null) => value
  ? new Date(value).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })
  : "—";

function Tile({ label, value, share, dot, strong }: { label: string; value: string; share?: string; dot?: string; strong?: boolean }) {
  return <div className="min-w-0 rounded-lg border border-border bg-card p-3">
    <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{dot && <span className={`size-2 shrink-0 rounded-full ${dot}`} />}<span className="truncate">{label}</span></p>
    <p className={`mt-1 truncate tabular-nums text-foreground ${strong ? "text-2xl font-black" : "text-lg font-bold"}`}>{value}</p>
    {share && <p className="text-[11px] text-muted-foreground">{share}</p>}
  </div>;
}

function Trait({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0"><dt className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{label}</dt><dd className="mt-0.5 text-sm text-foreground">{value}</dd></div>;
}

function openingKind(data: OrderOpeningMetrics) {
  if (!data.order_type) return "—";
  const intake = data.intake_mode ? OPENING_INTAKE_LABELS[data.intake_mode] || data.intake_mode : data.order_type === "internal" ? OPENING_INTAKE_LABELS.balcao : "—";
  return `${data.order_type === "internal" ? "Interna" : "Externa"} · ${intake}`;
}

function Content({ data }: { data: OrderOpeningMetrics }) {
  if (!data.available) {
    return <div className="rounded-lg border border-dashed border-border bg-muted/30 p-6 text-center">
      <p className="text-sm font-semibold text-foreground">Não existem dados de tempo de abertura para esta OS.</p>
      <p className="mt-1 text-xs text-muted-foreground">A medição passou a existir depois da ativação do recurso. Valores de OS anteriores não são estimados nem reconstruídos.</p>
    </div>;
  }
  const total = data.total_ms || 0;
  const pct = (value?: number) => total > 0 ? `${Math.round(((value || 0) / total) * 100)}% do total` : undefined;
  const goalTotal = data.goal_total_seconds ? data.goal_total_seconds * 1000 : null;
  const goalActive = data.goal_active_seconds ? data.goal_active_seconds * 1000 : null;
  return <div className="min-w-0 space-y-5">
    <div className="grid min-w-0 gap-3 sm:grid-cols-3">
      <Trait label="Responsável pela abertura" value={data.user_name || "Usuário não identificado"} />
      <Trait label="Início" value={dateTime(data.started_at)} />
      <Trait label="Conclusão" value={dateTime(data.ended_at)} />
    </div>
    <div className="grid min-w-0 grid-cols-2 gap-3 md:grid-cols-5">
      <div className="col-span-2 md:col-span-1"><Tile strong label="Tempo total" value={formatDuration(total)} /></div>
      <Tile label={CATEGORY_STYLES.active.label} value={formatDuration(data.active_ms)} share={pct(data.active_ms)} dot={CATEGORY_STYLES.active.dot} />
      <Tile label={CATEGORY_STYLES.idle.label} value={formatDuration(data.idle_ms)} share={pct(data.idle_ms)} dot={CATEGORY_STYLES.idle.dot} />
      <Tile label={CATEGORY_STYLES.background.label} value={data.count_background === false ? "Não contado" : formatDuration(data.background_ms)} share={data.count_background === false ? undefined : pct(data.background_ms)} dot={CATEGORY_STYLES.background.dot} />
      <Tile label={CATEGORY_STYLES.processing.label} value={formatDuration(data.processing_ms)} share={pct(data.processing_ms)} dot={CATEGORY_STYLES.processing.dot} />
    </div>
    <div className="space-y-2">
      <CategoryBar active={data.active_ms || 0} idle={data.idle_ms || 0} background={data.background_ms || 0} processing={data.processing_ms || 0} />
      <CategoryLegend />
    </div>
    {(goalTotal || goalActive) && <div className="rounded-lg border border-border bg-muted/30 p-3 text-sm">
      <p className="font-semibold text-foreground">Metas vigentes na abertura</p>
      <ul className="mt-1 space-y-0.5 text-muted-foreground">
        {goalTotal && <li>Tempo total: meta de {formatDuration(goalTotal)} — {total <= goalTotal ? "dentro da meta" : "acima da meta"}</li>}
        {goalActive && <li>Tempo ativo: meta de {formatDuration(goalActive)} — {(data.active_ms || 0) <= goalActive ? "dentro da meta" : "acima da meta"}</li>}
      </ul>
    </div>}
    <Section title="Tempo por etapa">
      {data.track_steps === false
        ? <p className="text-sm text-muted-foreground">A empresa não acompanhava o tempo por etapa quando esta OS foi aberta.</p>
        : <StepBars steps={data.steps || {}} />}
    </Section>
    <Section title="Características da abertura">
      <dl className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Trait label="Tipo de abertura" value={openingKind(data)} />
        <Trait label="Cliente" value={data.customer_kind === "new" ? "Novo (cadastrado nesta abertura)" : data.customer_kind === "existing" ? "Existente" : "—"} />
        <Trait label="Equipamento" value={data.equipment_state === "pending" ? "Pendente (recebimento posterior)" : data.equipment_state === "complete" ? "Completo" : "—"} />
        <Trait label="Origem" value={data.source === "intake" ? "Pré-OS recebida pelo WhatsApp" : "Cadastro manual"} />
        <Trait label="Retomadas do formulário" value={String(data.resume_count || 0)} />
        <Trait label="Erros de validação / de salvamento" value={`${data.validation_errors || 0} / ${data.save_errors || 0}`} />
      </dl>
      {(data.interrupted_gap_ms || 0) > 0 && <p className="mt-3 text-xs text-muted-foreground">{formatDuration(data.interrupted_gap_ms)} em que a página esteve fechada ou interrompida não entram na medição.</p>}
    </Section>
    <p className="text-[11px] leading-5 text-muted-foreground">Estimativa operacional medida no navegador: não registra o que foi digitado e não prova atividade. O tempo isolado não mede qualidade nem produtividade.</p>
  </div>;
}

export function OrderOpeningMetricsDialog({ orderId, orderNumber, open, onClose }: { orderId: string; orderNumber?: string; open: boolean; onClose: () => void }) {
  const query = useQuery({
    queryKey: ["orders", "opening-metrics", orderId],
    enabled: open && Boolean(orderId),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const result = await fetchOrderOpeningMetrics(orderId);
      if (!result.ok) throw new Error(result.message || "Falha ao consultar o tempo de abertura.");
      return result.data;
    },
  });
  if (!open) return null;
  return <AdminDialog
    open onClose={onClose} title="Tempo de abertura" description={orderNumber ? `OS ${orderNumber}` : undefined}
    titleAccessory={<Timer size={16} className="text-muted-foreground" aria-hidden />}
    minimizable={false} className="w-[calc(100vw-1.5rem)] max-w-3xl" bodyClassName="p-3 sm:p-5"
    preparing={query.isPending} preparingText="Consultando tempo de abertura..."
    preparingError={query.isError ? systemErrorMessage(query.error, "Não foi possível consultar o tempo de abertura.") : null}
    onRetryPreparing={() => { void query.refetch(); }}
    footer={<div className="flex w-full justify-end"><BtnSecondary onClick={onClose}>Fechar</BtnSecondary></div>}
  >
    {query.data && <Content data={query.data} />}
  </AdminDialog>;
}

