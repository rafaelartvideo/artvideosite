import { useEffect, useMemo, useState } from "react";
import { STATUS_TONE_CLASSES } from "@/shared/domain/status-tone";
import { AlertTriangle, Clock, History } from "lucide-react";
import { cn, formatDateTime, formatDurationHours, formatNumber } from "@/shared/domain/formatters";
import { AdminCard } from "@/shared/ui/admin/AdminLayout";
import type { ServiceOrderSituationVisit } from "../infrastructure/order-situation-visits.repository";

export function formatElapsedHours(hours: number) {
  return formatDurationHours(hours);
}

function elapsedHours(start?: string | null, end?: string | null, now = Date.now()) {
  if (!start) return 0;
  const startTime = new Date(start).getTime();
  const endTime = end ? new Date(end).getTime() : now;
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime)) return 0;
  return Math.max(0, (endTime - startTime) / 3_600_000);
}

export function ServiceOrderSlaCards({
  order,
  slaHours,
  visits,
  onOpenRecords,
}: {
  order: any;
  slaHours: number | null;
  visits: ServiceOrderSituationVisit[];
  onOpenRecords: () => void;
}) {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    setNow(Date.now());
    if (order.completed_at || order.cancelled_at) return;
    const interval = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(interval);
  }, [order.id, order.situation_id, order.situation_started_at, order.completed_at, order.cancelled_at]);

  const currentSituationVisits = useMemo(
    () => visits
      .filter(visit => visit.situation_id === order.situation_id)
      .sort((left, right) => right.visit_number - left.visit_number),
    [visits, order.situation_id],
  );

  const endAt = order.completed_at || order.cancelled_at || null;
  const situationStart = order.situation_started_at || order.updated_at || order.created_at;
  const situationStartTime = new Date(situationStart).getTime();
  const situationElapsed = elapsedHours(situationStart, endAt, now);
  const orderElapsed = elapsedHours(order.created_at, endAt, now);
  const orderStartTime = new Date(order.created_at).getTime();
  const forecastDays = Number(order.service_type?.forecast_days);
  const hasForecast = Number.isFinite(orderStartTime) && Number.isFinite(forecastDays) && forecastDays > 0;
  const forecastEnd = hasForecast ? new Date(orderStartTime + forecastDays * 86_400_000) : null;
  const validSla = slaHours != null && Number.isFinite(slaHours) && slaHours > 0;
  const situationForecastEnd = validSla && Number.isFinite(situationStartTime)
    ? new Date(situationStartTime + slaHours * 3_600_000)
    : null;
  const exceededBy = validSla ? Math.max(0, situationElapsed - slaHours) : 0;
  const usage = validSla ? situationElapsed / slaHours : 0;
  const state = !validSla ? "neutral" : usage > 1 ? "danger" : usage >= 0.8 ? "warning" : "success";
  const styles = {
    neutral: { card: "border-border bg-muted/65", icon: "bg-muted text-muted-foreground", title: "text-muted-foreground", bar: "bg-muted-foreground", infoBorder: "border-border" },
    success: { card: "border-emerald-300 bg-emerald-50", icon: "bg-emerald-100 text-emerald-700", title: "text-emerald-700", bar: "bg-emerald-500", infoBorder: "border-emerald-200" },
    warning: { card: STATUS_TONE_CLASSES.warning.badge, icon: "bg-orange-500/15 text-orange-700 dark:text-orange-300", title: STATUS_TONE_CLASSES.warning.text, bar: STATUS_TONE_CLASSES.warning.dot, infoBorder: "border-orange-500/30" },
    danger: { card: "border-red-400 bg-red-50", icon: "bg-red-100 text-red-700", title: "text-red-700", bar: "bg-red-500", infoBorder: "border-red-300" },
  }[state];

  return <div className="grid min-w-0 gap-3 sm:grid-cols-2">
    <AdminCard className={cn("p-4 sm:p-5", styles.card)}>
      <div className="flex min-w-0 items-start gap-3">
        <div className={cn("shrink-0 rounded-lg p-2", styles.icon)}>{state === "danger" ? <AlertTriangle size={18} /> : <Clock size={18} />}</div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className={cn("break-words text-[10px] font-black uppercase tracking-wider", styles.title)}>Situação: {order.situation?.name || "Não definida"}</p>
            {currentSituationVisits.length > 1 && <span
              title={`${currentSituationVisits.length} passagens por esta situação`}
              className={cn("inline-flex h-5 min-w-5 items-center justify-center rounded-full border bg-card px-1 text-[10px] font-black", styles.infoBorder, styles.title)}
            >{currentSituationVisits.length}</span>}
          </div>
          <p className="mt-1 min-h-14 break-words text-2xl font-black leading-[1.15] text-foreground">{formatElapsedHours(situationElapsed)}</p>
          <p className="break-words text-[11px] leading-relaxed text-muted-foreground">{endAt ? "Tempo encerrado nesta situação" : "Tempo corrido nesta passagem pela situação"}</p>
        </div>
        <button
          type="button"
          onClick={onOpenRecords}
          className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs font-bold text-foreground transition-colors hover:bg-muted"
        >
          <History size={14} /> Registros
        </button>
      </div>

      <div className={cn("mt-4 flex min-w-0 flex-col rounded-lg border-2 bg-card/70 px-3 py-3 text-[11px] sm:flex-row sm:items-center", styles.infoBorder)}>
        <div className="flex min-w-0 flex-1 items-center justify-between gap-3 sm:pr-3">
          <span className="shrink-0 font-semibold text-muted-foreground">Início</span>
          <span className="break-words text-right font-bold text-foreground">{formatDateTime(situationStart)}</span>
        </div>
        <div aria-hidden="true" className="my-2 h-px bg-current opacity-15 sm:my-0 sm:h-8 sm:w-px" />
        <div className="flex min-w-0 flex-1 items-center justify-between gap-3 sm:pl-3">
          <span className="shrink-0 font-semibold text-muted-foreground">Término previsto</span>
          <span className="break-words text-right font-bold text-foreground">{situationForecastEnd ? formatDateTime(situationForecastEnd) : "Não configurado"}</span>
        </div>
      </div>

      {validSla ? <>
        <div className="mt-4 flex min-w-0 flex-wrap justify-between gap-2 text-[11px]">
          <span className="font-semibold text-muted-foreground">Prazo: {formatElapsedHours(slaHours)}</span>
          {exceededBy > 0
            ? <span className="font-black text-red-700">Estourou: +{formatElapsedHours(exceededBy)}</span>
            : <span className={cn("font-bold", styles.title)}>{formatNumber(Math.max(0, 100 - usage * 100), { maximumFractionDigits: 0 }, "0")}% restante</span>}
        </div>
        <div className="mt-2 h-3 overflow-hidden rounded-full border border-border bg-muted shadow-inner">
          <div className={cn("h-full rounded-full transition-all", styles.bar)} style={{ width: `${Math.min(100, Math.max(0, usage * 100))}%` }} />
        </div>
      </> : <p className="mt-4 break-words rounded-lg border border-border bg-muted px-3 py-2 text-[11px] font-semibold text-muted-foreground">Prazo de SLA não configurado.</p>}
    </AdminCard>

    <AdminCard className="border-primary/30 bg-gradient-to-br from-primary-soft to-primary-soft-strong p-4 sm:p-5">
      <div className="flex min-w-0 items-start gap-3">
        <div className="shrink-0 rounded-lg bg-primary-soft-strong p-2 text-primary"><Clock size={18} /></div>
        <div className="min-w-0">
          <p className="break-words text-[10px] font-black uppercase tracking-wider text-primary">Tempo total da ordem de serviço</p>
          <p className="mt-1 min-h-14 break-words text-2xl font-black leading-[1.15] text-foreground">{formatElapsedHours(orderElapsed)}</p>
          <p className="break-words text-[11px] leading-relaxed text-muted-foreground">{order.cancelled_at ? "Tempo encerrado no cancelamento" : order.completed_at ? "Tempo encerrado na conclusão" : "Correndo desde a abertura da OS"}</p>
        </div>
      </div>
      <div className="mt-4 flex min-w-0 flex-col rounded-lg border-2 border-blue-200 bg-card/70 px-3 py-3 text-[11px] sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-center justify-between gap-3 sm:pr-3">
          <span className="shrink-0 font-semibold text-muted-foreground">Início</span>
          <span className="break-words text-right font-bold text-foreground">{formatDateTime(order.created_at)}</span>
        </div>
        <div aria-hidden="true" className="my-2 h-px bg-blue-200 sm:my-0 sm:h-8 sm:w-px" />
        <div className="flex min-w-0 flex-1 items-center justify-between gap-3 sm:pl-3">
          <span className="shrink-0 font-semibold text-muted-foreground">Término previsto</span>
          <span className="break-words text-right font-bold text-foreground">{forecastEnd ? formatDateTime(forecastEnd) : "Não configurado"}</span>
        </div>
      </div>
    </AdminCard>
  </div>;
}