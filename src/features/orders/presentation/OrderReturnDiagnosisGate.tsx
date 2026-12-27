import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2 } from "lucide-react";
import { AdminFieldLabel } from "@/shared/ui/admin/AdminFormControls";
import { supabase } from "@/lib/supabase";
import {OrderTechnicalPairEditor} from "./OrderTechnicalCatalogField";
import {hasTechnicalContent,hasCompleteTechnicalPairs} from "@/features/equipment/domain/technical-catalog-text.mjs";
import { AdminDialog, BtnPrimary, BtnSecondary, Section } from "@/shared/ui/admin/AdminLayout";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";

type DamageKind = "same_part" | "different_part";

const DAMAGE_OPTIONS: { value: DamageKind; label: string; description: string }[] = [
  {
    value: "same_part",
    label: "Mesma peça",
    description: "Coberto pela garantia. O fluxo de aprovação do orçamento será dispensado.",
  },
  {
    value: "different_part",
    label: "Outra peça",
    description: "Novo defeito. Será necessário enviar um orçamento e aguardar aprovação antes de executar.",
  },
];

export function OrderReturnDiagnosisGate({
  order, canClassify, onClassified, footerHostId,
}: {
  order: any;
  canClassify: boolean;
  onClassified: (kind: DamageKind, diagnosis: string, solution: string) => void;
  footerHostId: string;
}) {
  const queryClient = useQueryClient();
  const [diagnosis, setDiagnosis] = useState(String(order.diagnosis || ""));
  const [solution, setSolution] = useState(String(order.solution || ""));
  const [damageKind, setDamageKind] = useState<DamageKind | "">("");
  const [footerHost, setFooterHost] = useState<HTMLElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmationOpen, setConfirmationOpen] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setDiagnosis(String(order.diagnosis || ""));
    setSolution(String(order.solution || ""));
    setDamageKind("");
    setError("");
    setConfirmationOpen(false);
  }, [order.id]);

  // Mesmo host sticky utilizado pelo fluxo de aprovação de orçamento.
  useEffect(() => {
    setFooterHost(document.getElementById(footerHostId));
    return () => setFooterHost(null);
  }, [footerHostId]);

  const canConfirm = canClassify && !busy && Boolean(damageKind)
    && hasCompleteTechnicalPairs(diagnosis,solution) && hasTechnicalContent(diagnosis) && hasTechnicalContent(solution) && diagnosis.trim().length >= 5 && solution.trim().length >= 5;

  const confirm = async () => {
    if (busy || !confirmationOpen || !canClassify) return;
    if (!damageKind || !hasCompleteTechnicalPairs(diagnosis,solution) || !hasTechnicalContent(diagnosis) || !hasTechnicalContent(solution) || diagnosis.trim().length < 5 || solution.trim().length < 5) {
      setError("Informe diagnóstico, solução proposta e se o defeito é na mesma peça ou em outra.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { data, error: updateError } = await supabase.rpc("classify_service_order_return_v2", {
        p_organization_id: order.organization_id,
        p_order_id: order.id,
        p_damage_kind: damageKind,
        p_diagnosis: diagnosis.trim(),
        p_solution: solution.trim(),
      });
      if (updateError) throw updateError;
      if (data !== (damageKind === "same_part" ? "covered" : "unrelated")) {
        throw new Error("Classificação inesperada no registro do diagnóstico.");
      }
      setConfirmationOpen(false);
      onClassified(damageKind, diagnosis.trim(), solution.trim());
      // A tela ativa busca imediatamente a OS persistida; outras consultas da
      // listagem ficam obsoletas, sem gerar um segundo refetch simultâneo.
      void queryClient.invalidateQueries({ queryKey: ["orders"], refetchType: "none" });
      notifyAdmin(damageKind === "same_part"
        ? "Garantia procedente. Atendimento liberado sem orçamento e sem cobrança."
        : "Defeito em outra peça. Prepare o orçamento para aprovação.", "success");
    } catch (cause) {
      setError(systemErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  return <>
    <Section title="Diagnóstico do retorno">
      <div className="space-y-5">
        <p className="text-sm text-muted-foreground">
          Motivo do retorno: <span className="font-semibold text-foreground">{order.return_reason || "Não informado"}</span>
        </p>
        <div className="min-w-0">
          <OrderTechnicalPairEditor order={order} diagnosis={diagnosis} solution={solution} maxLength={400} disabled={busy || !canClassify} onChange={(d,s)=>{setDiagnosis(d);setSolution(s);}}/>
        </div>
        <div className="min-w-0 space-y-2 border-t border-border pt-4">
          <AdminFieldLabel label="Qual peça apresentou o defeito?" required />
          <div className="grid min-w-0 gap-4 sm:grid-cols-2" role="group" aria-label="Qual peça apresentou o defeito?">
            {DAMAGE_OPTIONS.map(option => {
              const checked = damageKind === option.value;
              return <div key={option.value} className="flex min-w-0 items-start gap-3">
                <button type="button" role="switch" aria-checked={checked} aria-label={option.label}
                  disabled={busy || !canClassify}
                  onClick={() => { setDamageKind(current => current === option.value ? "" : option.value); setError(""); }}
                  className={`relative inline-flex h-[22px] w-10 shrink-0 items-center rounded-full border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 ${checked ? "border-primary bg-primary" : "border-border bg-muted"}`}>
                  <span aria-hidden="true" className={`absolute size-4 rounded-full bg-white shadow-sm ${checked ? "right-0.5" : "left-0.5"}`} />
                </button>
                <div className="min-w-0 break-words">
                  <span className="block text-sm font-semibold text-foreground">{option.label}</span>
                  <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">{option.description}</span>
                </div>
              </div>;
            })}
          </div>
        </div>
        {error && <p role="alert" className="text-sm font-semibold text-red-600 dark:text-red-400">{error}</p>}
      </div>
    </Section>
    {footerHost && createPortal(
      <BtnPrimary onClick={() => { setError(""); setConfirmationOpen(true); }} disabled={!canConfirm}
        aria-label="Confirmar classificação" title="Confirmar classificação" className="h-10 w-10 min-w-0 shrink-0 !px-0 md:w-auto md:!px-4">
        <CheckCircle2 size={17} /><span className="sr-only md:not-sr-only">Confirmar</span>
      </BtnPrimary>,
      footerHost,
    )}
    <AdminDialog
      open={confirmationOpen}
      onClose={() => { if (!busy) { setConfirmationOpen(false); setError(""); } }}
      title={damageKind === "same_part" ? "Confirmar garantia procedente" : "Confirmar outro defeito"}
      description="Confira a classificação antes de liberar a próxima etapa do atendimento."
      className="max-w-md"
      footer={<div className="flex w-full flex-wrap justify-end gap-2">
        <BtnSecondary disabled={busy} onClick={() => { setConfirmationOpen(false); setError(""); }}>
          Cancelar
        </BtnSecondary>
        <BtnPrimary disabled={!canConfirm} loading={busy} loadingText="Confirmando..."
          onClick={() => void confirm()}>
          <CheckCircle2 size={16} /> Confirmar
        </BtnPrimary>
      </div>}
    >
      <div className="space-y-3">
        <p className="text-sm font-semibold text-foreground">
          {damageKind === "same_part"
            ? "Deseja confirmar que o defeito é na mesma peça?"
            : "Deseja confirmar que o defeito é em outra peça?"}
        </p>
        <div className="rounded-lg border border-border bg-muted/30 p-3 text-sm leading-6 text-foreground">
          {damageKind === "same_part"
            ? "Garantia procedente: o atendimento será liberado sem cobrança e sem aprovação de um novo orçamento."
            : "Novo defeito: será necessário encaminhar um orçamento e aguardar aprovação antes da execução."}
        </div>
        {error && <p role="alert" className="text-sm font-semibold text-red-600 dark:text-red-400">{error}</p>}
      </div>
    </AdminDialog>
  </>;
}
