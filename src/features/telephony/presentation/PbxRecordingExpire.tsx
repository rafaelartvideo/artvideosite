import { useState } from "react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { FInput } from "@/shared/ui/admin/AdminFormControls";
import { ConfirmDialog, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";

export type ExpiryImpact = { affected: number; due: number };

/** Define prazo para gravações guardadas sem expiração: mostra o impacto antes e exige confirmação. */
export function PbxRecordingExpire({ count, apply, onApplied }: { count: number; apply: (days: number, confirm: boolean) => Promise<ExpiryImpact>; onApplied: () => void }) {
  const [days, setDays] = useState(90);
  const [impact, setImpact] = useState<ExpiryImpact | null>(null);
  const [error, setError] = useState("");
  const valid = Number.isInteger(days) && days >= 1 && days <= 36500;
  const fail = (reason: unknown) => setError(reason instanceof Error ? reason.message : "Não foi possível definir o prazo.");

  return <div className="space-y-2">
    <div className="flex flex-wrap items-end gap-3">
      <p className="min-w-0 flex-1 text-xs text-muted-foreground">{count} gravação(ões) sem data de expiração.</p>
      <div className="w-32"><FInput label="Prazo (dias)" type="number" min={1} max={36500} value={days} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setDays(Number(event.target.value))} /></div>
      <AdminButton variant="secondary" disabled={!valid} onClick={() => { setError(""); return apply(days, false).then(setImpact, fail); }}>Definir prazo</AdminButton>
    </div>
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    {impact && <ConfirmDialog title="Definir prazo das gravações" confirmLabel="Definir prazo" busyLabel="Salvando..."
      message={impact.affected + " gravação(ões) passam a expirar " + days + " dia(s) após terem sido guardadas. " + (impact.due
        ? impact.due + " já passaram desse prazo e serão excluídas em 24 horas, sem como recuperar."
        : "Nenhuma é excluída agora.")}
      onConfirm={() => apply(days, true).then(() => { setImpact(null); notifyAdmin("Prazo definido."); onApplied(); }, reason => { setImpact(null); fail(reason); })}
      onCancel={() => setImpact(null)} />}
  </div>;
}
