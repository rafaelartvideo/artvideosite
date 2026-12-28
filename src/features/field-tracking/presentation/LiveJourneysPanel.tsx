import { useEffect, useState } from "react";
import { cn } from "@/shared/domain/formatters";
import { STATUS_TONE_CLASSES } from "@/shared/domain/status-tone";
import type { LiveJourneys } from "../infrastructure/tracking-live.repository";
import { LIVE_STATE_LABELS, liveJourneyState, serverNow, sinceLabel } from "../domain/live-journeys.mjs";

type State = keyof typeof LIVE_STATE_LABELS;
const TONE: Record<State, keyof typeof STATUS_TONE_CLASSES> = {
  moving: "success", stopped: "neutral", unknown: "neutral", no_signal: "warning", offline: "danger", gps_off: "danger",
};

/** Motoristas com jornada ativa, vindos do aplicativo (sem cadastro manual de rastreador). */
export function LiveJourneysPanel({ data, fetchedAt, selectedId, onSelect }: {
  data?: LiveJourneys; fetchedAt: number; selectedId: string | null; onSelect: (unitId: string) => void;
}) {
  const [tick, setTick] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setTick(Date.now()), 10_000);
    return () => window.clearInterval(timer);
  }, []);
  if (!data?.rows.length) return null;
  const now = serverNow(data.server_time, fetchedAt, tick);
  const rows = data.rows.map(row => ({ row, state: liveJourneyState(row, now, data.stale_after_s) as State }));
  const silent = rows.filter(r => r.state === "no_signal" || r.state === "offline" || r.state === "gps_off").length;
  return <section aria-label="Motoristas em jornada" className="border-b border-border">
    <p className="px-4 pb-1 pt-3 text-xs font-black uppercase tracking-[0.1em] text-muted-foreground">Motoristas em jornada ({rows.length})</p>
    {data.signal_alerts && silent > 0 && <p role="alert" className="px-4 pb-1 text-xs font-semibold text-amber-700 dark:text-amber-300">{silent === 1 ? "1 motorista sem sinal atual." : `${silent} motoristas sem sinal atual.`}</p>}
    <div className="divide-y divide-border">
      {rows.map(({ row, state }) => <button key={row.shift_id} type="button" onClick={() => onSelect(row.unit_id)}
        className={cn("block w-full min-w-0 px-4 py-2.5 text-left transition-colors hover:bg-muted", selectedId === row.unit_id && "bg-primary-soft")}>
        <span className="flex items-center justify-between gap-2">
          <span className="truncate text-xs font-black text-foreground">{row.driver_name}</span>
          <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-wide", STATUS_TONE_CLASSES[TONE[state]].badge)}>{LIVE_STATE_LABELS[state]}</span>
        </span>
        <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">{row.vehicle_name} · {row.plate} · {row.done_jobs}/{row.total_jobs} concluídas</span>
        <span className="mt-0.5 block text-[10px] text-muted-foreground">
          Posição {sinceLabel(row.last_recorded_at, now)}
          {row.accuracy_m != null && ` · ±${Math.round(Number(row.accuracy_m))} m`}
          {state === "moving" && row.speed_mps != null && ` · ${Math.round(Number(row.speed_mps) * 3.6)} km/h`}
          {row.battery_level != null && ` · ${Math.round(Number(row.battery_level))}% bateria`}
        </span>
        {row.next_address && <span className="mt-0.5 block truncate text-[10px] text-foreground">Próxima: {row.next_address}</span>}
      </button>)}
    </div>
  </section>;
}

