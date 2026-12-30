import { useState, type ReactNode } from "react";
import { AdminButton, AdminDialog, AdminSegmentedControl } from "@/shared/ui/admin/AdminLayout";

// Assistente em etapas com altura estável, cabeçalho e rodapé fixos.
export function DirectWizardDialog({ title, description, steps, step, onStep, busy, dirty, ready, error, finalLabel, onContinue, onFinish, onClose, children }: {
  title: string; description: string; steps: string[]; step: number; onStep: (step: number) => void; busy: boolean; dirty: boolean;
  ready: boolean; error: string; finalLabel: string; onContinue: () => void | Promise<void>; onFinish: () => void | Promise<void>; onClose: () => void; children: ReactNode;
}) {
  const [leaving, setLeaving] = useState(false);
  const last = steps.length - 1;
  const close = () => {
    if (busy) return;
    if (dirty && !leaving) { setLeaving(true); return; }
    onClose();
  };
  return <AdminDialog open title={title} description={description} onClose={close} closable={!busy} minimizable={false} nestedScrollAssist className="max-w-3xl h-[min(760px,calc(100dvh-1.5rem))]"
    footer={<div className="flex w-full flex-wrap items-center justify-between gap-2">
      <AdminButton variant={leaving ? "danger" : "secondary"} disabled={busy} onClick={close}>{leaving ? "Sair sem salvar" : "Cancelar"}</AdminButton>
      <div className="flex gap-2">
        {step > 0 && <AdminButton variant="secondary" disabled={busy} onClick={() => onStep(step - 1)}>Voltar</AdminButton>}
        {step < last
          ? <AdminButton disabled={busy || !ready} loading={busy} onClick={() => { setLeaving(false); return onContinue(); }}>Continuar</AdminButton>
          : <AdminButton disabled={busy || !ready} loading={busy} onClick={() => onFinish()}>{finalLabel}</AdminButton>}
      </div>
    </div>}>
    <div className="space-y-4">
      <p className="text-sm font-semibold sm:hidden">Etapa {step + 1} de {steps.length} · {steps[step]}</p>
      <div className="hidden sm:block">
        <AdminSegmentedControl tabs ariaLabel="Etapas" value={String(step)} disabled={busy} onChange={(v: string) => { if (Number(v) < step) onStep(Number(v)); }} className={steps.length === 5 ? "grid-cols-5" : "grid-cols-4"} options={steps.map((label, i) => ({ value: String(i), label }))} />
      </div>
      {children}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  </AdminDialog>;
}
