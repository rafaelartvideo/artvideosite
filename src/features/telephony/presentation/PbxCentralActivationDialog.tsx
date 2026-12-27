import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, PartyPopper } from "lucide-react";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { requestCentralAction } from "../application/pbx-central";
import { useCentralProgress } from "../application/use-central-progress";
import { centralVisualSteps, isJobActive, STEP_LABEL } from "../domain/central-status";
import { CentralStepList } from "./PbxCentralSteps";

type Phase = "requesting" | "tracking" | "refused";

/**
 * Ativação da central com o progresso REAL: cada etapa vem do provisionador da VPS.
 * Fechar a janela não interrompe o processo; ele segue em segundo plano.
 */
export function PbxCentralActivationDialog({ organizationId, organizationName, open, onClose, onFinished, onOpenAssistant }: {
  organizationId: string; organizationName: string; open: boolean; onClose: () => void;
  onFinished?: () => void; onOpenAssistant?: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("requesting");
  const [message, setMessage] = useState("");
  const [attemptKey, setAttemptKey] = useState(0);
  const idempotency = useRef("");
  const { progress, error } = useCentralProgress(organizationId, open && phase === "tracking");

  const start = useCallback(() => {
    // Uma chave por tentativa: cliques repetidos e repetição de rede reaproveitam o mesmo job.
    idempotency.current = "activate-" + crypto.randomUUID();
    setPhase("requesting"); setMessage(""); setAttemptKey(value => value + 1);
  }, []);

  useEffect(() => { if (open) start(); }, [open, organizationId, start]);

  useEffect(() => {
    if (!open || attemptKey === 0) return;
    let cancelled = false;
    void requestCentralAction(organizationId, "provision", idempotency.current).then(result => {
      if (cancelled) return;
      if (!result.ok) { setPhase("refused"); setMessage(result.message); return; }
      setPhase("tracking");
    });
    return () => { cancelled = true; };
  }, [open, organizationId, attemptKey]);

  const job = progress?.job?.kind === "provision" ? progress.job : null;
  const succeeded = progress?.status === "active" && (job === null || job.status === "succeeded");
  const failed = phase === "refused" || (job?.status === "failed") || progress?.status === "failed";
  const retrying = job?.status === "queued" && job.attempt > 0;
  const steps = job ? centralVisualSteps(progress) : [];
  const waiting = phase === "tracking" && job?.status === "queued" && job.attempt === 0;
  const finishedRef = useRef(false);
  useEffect(() => {
    if (succeeded && !finishedRef.current) { finishedRef.current = true; onFinished?.(); }
    if (!open) finishedRef.current = false;
  }, [succeeded, open, onFinished]);

  return <AdminDialog open={open} onClose={onClose} minimizable={false}
    title={succeeded ? "Central ativada" : failed ? "Não foi possível ativar a central" : "Ativando a central"}
    description={organizationName}
    className="!w-[calc(100vw-1.5rem)] !max-w-[460px]"
    footer={<div className="flex flex-wrap justify-end gap-2">
      {failed && <AdminButton variant="primary" onClick={start}>Tentar novamente</AdminButton>}
      {succeeded && onOpenAssistant && <AdminButton variant="primary" onClick={() => { onClose(); onOpenAssistant(); }}>Configurar a central <ArrowRight size={16} /></AdminButton>}
      <AdminButton variant="secondary" onClick={onClose}>{succeeded || failed ? "Fechar" : "Continuar em segundo plano"}</AdminButton>
    </div>}>
    <div className="space-y-5" role="status" aria-live="polite">
      {succeeded
        ? <div className="flex items-start gap-3 rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-3">
            <PartyPopper size={20} className="mt-0.5 shrink-0 text-emerald-600" />
            <p className="text-sm text-foreground">A central está ativa e comunicando com o CRM.
              {onOpenAssistant ? " Continue pelo assistente de configuração inicial." : " O administrador da empresa será guiado pelo assistente de configuração no primeiro acesso ao PABX."}</p>
          </div>
        : <p className="text-sm text-muted-foreground">
            {phase === "requesting" ? "Enviando o pedido de ativação…"
              : waiting ? "Pedido registrado. Aguardando a VPS iniciar o processo (poucos segundos)."
              : retrying ? `Nova tentativa agendada (${job!.attempt} de ${job!.max_attempts}). Chamadas em andamento nunca são interrompidas.`
              : failed ? "O processo foi interrompido. Nenhuma outra empresa foi afetada."
              : "Cada etapa abaixo só é marcada depois que a VPS confirma."}
          </p>}
      {steps.length > 0 && <CentralStepList steps={steps} />}
      {phase === "requesting" && <CentralStepList steps={Object.keys(STEP_LABEL).filter(key => key !== "run").map(key => ({ key, label: STEP_LABEL[key], status: "pending" as const, detail: null }))} />}
      {(failed || error) && <p role="alert" className="rounded-lg border border-red-500/20 bg-red-500/5 px-3 py-2 text-xs text-red-700 dark:text-red-400">
        {phase === "refused" ? message : progress?.error || error || "A ativação falhou."}
      </p>}
      {!succeeded && !failed && isJobActive(job) && <p className="text-xs text-muted-foreground">Você pode fechar esta janela: o processo continua e o estado fica visível na central da empresa.</p>}
    </div>
  </AdminDialog>;
}
