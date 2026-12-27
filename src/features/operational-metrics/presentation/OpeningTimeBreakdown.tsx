// Representações proporcionais reutilizadas pelo modal da OS e pelo painel de desempenho de abertura.
import { cn } from "@/shared/domain/formatters";
import { formatDuration, openingStepLabel } from "../domain/format-duration";

export const CATEGORY_STYLES = {
  active: { label: "Ativo", bar: "bg-primary", dot: "bg-primary" },
  idle: { label: "Inatividade", bar: "bg-amber-500", dot: "bg-amber-500" },
  background: { label: "Segundo plano", bar: "bg-slate-400", dot: "bg-slate-400" },
  processing: { label: "Processamento", bar: "bg-violet-500", dot: "bg-violet-500" },
} as const;

export type StepTotals = { a: number; i: number; b: number; p: number };

/** Barra empilhada: cada intervalo pertence a uma única categoria, então os segmentos somam 100%. */
export function CategoryBar({ active, idle, background, processing, className }: { active: number; idle: number; background: number; processing: number; className?: string }) {
  const total = active + idle + background + processing;
  if (total <= 0) return <div className={cn("h-2.5 w-full rounded-full bg-muted", className)} />;
  const parts: Array<[keyof typeof CATEGORY_STYLES, number]> = [["active", active], ["idle", idle], ["background", background], ["processing", processing]];
  return <div role="img" aria-label={parts.map(([key, value]) => `${CATEGORY_STYLES[key].label} ${Math.round((value / total) * 100)}%`).join(", ")}
    className={cn("flex h-2.5 w-full overflow-hidden rounded-full bg-muted", className)}>
    {parts.map(([key, value]) => value > 0 && <div key={key} className={CATEGORY_STYLES[key].bar} style={{ width: `${(value / total) * 100}%` }} />)}
  </div>;
}

export function CategoryLegend({ className }: { className?: string }) {
  return <ul className={cn("flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground", className)}>
    {Object.values(CATEGORY_STYLES).map(style => <li key={style.label} className="inline-flex items-center gap-1.5"><span className={cn("size-2 rounded-full", style.dot)} />{style.label}</li>)}
  </ul>;
}

/** Tempo por etapa. A largura de cada barra é proporcional ao tempo total da própria etapa. */
export function StepBars({ steps }: { steps: Record<string, StepTotals> }) {
  const rows = Object.entries(steps).map(([key, value]) => ({ key, ...value, total: value.a + value.i + value.b + value.p }))
    .filter(row => row.total > 0).sort((a, b) => b.total - a.total);
  const grand = rows.reduce((sum, row) => sum + row.total, 0);
  const widest = rows[0]?.total || 1;
  if (!rows.length) return <p className="text-sm text-muted-foreground">Sem detalhamento por etapa nesta medição.</p>;
  return <ul className="space-y-3">
    {rows.map(row => <li key={row.key}>
      <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 truncate font-medium text-foreground">{openingStepLabel(row.key)}</span>
        <span className="shrink-0 tabular-nums text-muted-foreground">{formatDuration(row.total)} · {Math.round((row.total / grand) * 100)}%</span>
      </div>
      <div style={{ width: `${Math.max(6, (row.total / widest) * 100)}%` }}>
        <CategoryBar active={row.a} idle={row.i} background={row.b} processing={row.p} />
      </div>
    </li>)}
  </ul>;
}

export function AverageStepBars({ steps }: { steps: Array<{ key: string; avg_ms: number | null; avg_active_ms: number | null }> }) {
  const rows = steps.filter(step => (step.avg_ms || 0) > 0);
  const widest = Math.max(1, ...rows.map(step => step.avg_ms || 0));
  if (!rows.length) return <p className="text-sm text-muted-foreground">Sem detalhamento por etapa no período.</p>;
  return <ul className="space-y-3">
    {rows.map(step => <li key={step.key}>
      <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 truncate font-medium text-foreground">{openingStepLabel(step.key)}</span>
        <span className="shrink-0 tabular-nums text-muted-foreground">{formatDuration(step.avg_ms)} <span className="text-[11px]">(ativo {formatDuration(step.avg_active_ms)})</span></span>
      </div>
      <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary/80" style={{ width: `${Math.max(3, ((step.avg_ms || 0) / widest) * 100)}%` }} />
      </div>
    </li>)}
  </ul>;
}
