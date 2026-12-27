import { Check, Circle, CircleAlert, LoaderCircle } from "lucide-react";
import { STATUS_TONE_CLASSES } from "@/shared/domain/status-tone";
import { CENTRAL_STATUS_LABEL, CENTRAL_STATUS_TONE, type CentralStatus, type StepStatus } from "../domain/central-status";

export function CentralStatusBadge({ status }: { status: CentralStatus }) {
  const tone = STATUS_TONE_CLASSES[CENTRAL_STATUS_TONE[status]];
  return <span className={"inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-semibold " + tone.badge}>
    <span aria-hidden="true" className={"h-1.5 w-1.5 rounded-full " + tone.dot} />{CENTRAL_STATUS_LABEL[status]}
  </span>;
}

function StepIcon({ status }: { status: StepStatus }) {
  if (status === "done" || status === "skipped") return <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"><Check size={14} strokeWidth={3} /></span>;
  if (status === "running") return <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/10 text-primary"><LoaderCircle size={14} className="animate-spin motion-reduce:animate-none" /></span>;
  if (status === "failed") return <span className="flex h-6 w-6 items-center justify-center rounded-full bg-red-500/15 text-red-600 dark:text-red-400"><CircleAlert size={14} /></span>;
  return <span className="flex h-6 w-6 items-center justify-center rounded-full bg-muted text-muted-foreground"><Circle size={10} /></span>;
}

/** Lista de etapas reais: cada estado vem do servidor, nada é marcado como concluído por tempo. */
export function CentralStepList({ steps, showDetail = false }: { steps: { key: string; label: string; status: StepStatus; detail: string | null }[]; showDetail?: boolean }) {
  return <ol className="space-y-3" aria-label="Etapas da ativação">
    {steps.map(step => <li key={step.key} data-step-status={step.status} className="flex items-start gap-3">
      <StepIcon status={step.status} />
      <div className="min-w-0">
        <p className={"text-sm " + (step.status === "pending" ? "text-muted-foreground" : "font-medium text-foreground")}>{step.label}</p>
        {step.detail && (showDetail || step.status === "running" || step.status === "failed") && <p className="mt-0.5 break-words text-xs text-muted-foreground">{step.detail}</p>}
      </div>
    </li>)}
  </ol>;
}
