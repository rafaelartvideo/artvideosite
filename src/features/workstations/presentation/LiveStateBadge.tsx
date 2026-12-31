import { AlertTriangle, Hourglass } from "lucide-react";
import { LoadingSpinner } from "@/shared/ui/admin/AdminFeedback";
import { LIVE_STATE_LABELS, type LiveVisualState } from "../domain/live-state";

const DOT: Partial<Record<LiveVisualState, string>> = {
  online: "bg-emerald-500", offline: "bg-muted-foreground/50", ended: "bg-muted-foreground/50",
  negotiating: "bg-primary animate-pulse motion-reduce:animate-none",
  starting: "bg-primary animate-pulse motion-reduce:animate-none",
  reconnecting: "bg-amber-500 animate-pulse motion-reduce:animate-none",
  streaming: "bg-red-500 animate-pulse motion-reduce:animate-none",
};

/** Indicador do estado real da conexão: cor, forma e texto (nunca só a cor). */
export function LiveStateBadge({ state, className = "", title }: { state: LiveVisualState; className?: string; title?: string }) {
  return <span role="status" title={title} className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 text-xs font-semibold text-foreground ${className}`}>
    {state === "connecting"
      ? <span aria-hidden="true" className="inline-flex gap-0.5">{[0, 1, 2].map(i => <span key={i} className="size-1 rounded-full bg-primary animate-pulse motion-reduce:animate-none" style={{ animationDelay: `${i * 200}ms` }} />)}</span>
      : state === "awaiting_consent" ? <Hourglass size={12} aria-hidden className="text-amber-600" />
      : state === "failed" ? <AlertTriangle size={12} aria-hidden className="text-red-600" />
      : state === "degraded" ? <AlertTriangle size={12} aria-hidden className="text-amber-600" />
      : state === "ending" ? <LoadingSpinner size="xs" />
      : <span aria-hidden="true" className={`size-2 rounded-full ${DOT[state]}`} />}
    {LIVE_STATE_LABELS[state]}
  </span>;
}
