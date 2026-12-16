import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import { AdminDialog, AdminSegmentedControl, BtnPrimary, BtnSecondary, Section } from "@/shared/ui/admin/AdminLayout";
import { CrmHelp } from "@/features/customers/presentation/CrmUi";
import { OrderAutomaticFlowSettings } from "./OrderAutomaticFlowSettings";
import { RotateCcw } from "lucide-react";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { useCompanySettingsQuery, useSaveCompanySettingsMutation } from "@/features/settings/presentation/useCompanySettingsQuery";
import { OrderRulesSettings, type OrderRulesSettingsHandle } from "./OrderRulesSettings";

export function OrderSettingsDialog({
  open,
  onClose,
  organizationId,
  canEdit,
}: {
  open: boolean;
  onClose: () => void;
  organizationId: string;
  canEdit: boolean;
}) {
  const { user } = useAuth();
  const companySettings = useCompanySettingsQuery(open ? organizationId : null);
  const saveSettings = useSaveCompanySettingsMutation();
  const rulesRef = useRef<OrderRulesSettingsHandle>(null);
  const loadedOrganizationRef = useRef<string | null>(null);
  const [automatic, setAutomatic] = useState(false);
  const [capitalCities, setCapitalCities] = useState<string[]>([]);
  const [requireProof, setRequireProof] = useState(false);
  const [requireDeliveryEvidence, setRequireDeliveryEvidence] = useState(false);
  const [canRestore, setCanRestore] = useState(false);
  const [rulesDirty, setRulesDirty] = useState(false);
  const [rulesLoading, setRulesLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);

  useEffect(() => {
    if (!open || !companySettings.data || loadedOrganizationRef.current === organizationId) return;
    loadedOrganizationRef.current = organizationId;
    setAutomatic(companySettings.data.automatic_order_situations === true);
    setCapitalCities(companySettings.data.capital_municipalities || []);
    setRequireProof(companySettings.data.require_payment_proof_on_completion === true);
    setRequireDeliveryEvidence(companySettings.data.require_delivery_evidence_on_completion === true);
  }, [open, companySettings.data, organizationId]);

  const proofDirty = Boolean(companySettings.data &&
    requireProof !== (companySettings.data.require_payment_proof_on_completion === true));
  const deliveryDirty = Boolean(companySettings.data &&
    requireDeliveryEvidence !== (companySettings.data.require_delivery_evidence_on_completion === true));
  const flowDirty = Boolean(companySettings.data && (automatic !== (companySettings.data.automatic_order_situations === true) || JSON.stringify(capitalCities) !== JSON.stringify(companySettings.data.capital_municipalities || [])));
  const anyChanges = rulesDirty || proofDirty || deliveryDirty || flowDirty;
  const busy = saving || saveSettings.isPending;
  const regionMissing = automatic && capitalCities.length===0 && (!companySettings.data?.company_city || !companySettings.data?.company_state);

  const saveAll = async () => {
    if (!open || !canEdit || !anyChanges || regionMissing || busy || rulesLoading || companySettings.isPending || companySettings.error || !companySettings.data) return;
    setSaving(true);
    setFeedback(null);
    try {
      // Somente os escopos de regras modificados serão gravados.
      if (rulesDirty) await rulesRef.current?.saveChanges();
      // Não altera os dados cadastrais, nem regrava a exigência de comprovante sem mudanças.
      if (proofDirty || deliveryDirty || flowDirty) {
        await saveSettings.mutateAsync({
          organizationId,
          updatedBy: user?.id || null,
          scope: "orders",
          settings: {
            ...companySettings.data,
            automatic_order_situations: automatic,
            capital_municipalities: capitalCities,
            require_payment_proof_on_completion: requireProof,
            require_delivery_evidence_on_completion: requireDeliveryEvidence,
          },
        });
        const confirmed = await companySettings.refetch();
        if (confirmed.error) throw confirmed.error;
        if (!confirmed.data || (confirmed.data.automatic_order_situations === true) !== automatic || JSON.stringify(confirmed.data.capital_municipalities || []) !== JSON.stringify(capitalCities) || confirmed.data.require_payment_proof_on_completion !== requireProof || confirmed.data.require_delivery_evidence_on_completion !== requireDeliveryEvidence) {
          throw new Error("Não foi possível confirmar as configurações gravadas. Verifique sua permissão e tente novamente.");
        }
      }
      setFeedback({ type: "success", message: "Alterações das Ordens de Serviço salvas com sucesso." });
    } catch (error) {
      setFeedback({ type: "error", message: systemErrorMessage(error, "Não foi possível salvar todas as alterações. Confira as configurações antes de tentar novamente.") });
    } finally {
      setSaving(false);
    }
  };

  const close = () => { if (!busy) onClose(); };

  return <AdminDialog
    open={open}
    preparing={open && (companySettings.isPending || rulesLoading)}
    preparingText="Preparando configurações da OS..."
    preparingError={companySettings.isError ? systemErrorMessage(companySettings.error, "Não foi possível carregar as configurações da OS.") : null}
    onRetryPreparing={() => { void companySettings.refetch(); }}
    onClose={close}
    title="Configurações das Ordens de Serviço"
    titleAccessory={<CrmHelp label="Configurações das Ordens de Serviço">Defina as exigências de conclusão e as regras de campos, fotos e estoque desta empresa. As alterações só são aplicadas ao salvar.</CrmHelp>}
    className="w-[calc(100vw-1.5rem)] max-w-5xl"
    bodyClassName="space-y-3 p-3 sm:p-4"
    footer={<div className="flex w-full flex-wrap items-center justify-end gap-2">
      {regionMissing && <p role="alert" className="w-full text-sm text-destructive">Selecione um município da região de capital ou cadastre a cidade e UF da assistência antes de salvar.</p>}
      {feedback && <p role={feedback.type === "error" ? "alert" : "status"} className={feedback.type === "error" ? "w-full text-sm text-destructive" : "w-full text-sm text-emerald-600 dark:text-emerald-400"}>{feedback.message}</p>}
      {canEdit && <div className="mr-auto flex items-center gap-1"><BtnSecondary disabled={!canRestore || busy || rulesLoading} onClick={() => { rulesRef.current?.restoreDefaults(); setFeedback(null); }}><RotateCcw size={15}/> Restaurar padrão</BtnSecondary><CrmHelp label="Restaurar padrão">Restaura somente as regras do escopo selecionado (geral, atendimento, equipamento ou combinação). Não altera as exigências de conclusão. Clique em Salvar para aplicar.</CrmHelp></div>}
      <BtnSecondary onClick={close} disabled={busy}>Fechar</BtnSecondary>
      {canEdit && <BtnPrimary
        disabled={!anyChanges || regionMissing || busy || rulesLoading || companySettings.isPending || Boolean(companySettings.error)}
        loading={busy}
        onClick={() => void saveAll()}
      >Salvar</BtnPrimary>}
    </div>}
  >
    <OrderAutomaticFlowSettings automatic={automatic} cities={capitalCities} companyCity={companySettings.data?.company_city || ""} companyState={companySettings.data?.company_state || ""} disabled={!canEdit || busy} onAutomaticChange={value=>{setAutomatic(value);setFeedback(null);}} onCitiesChange={value=>{setCapitalCities(value);setFeedback(null);}} />
    <Section title="Conclusão da OS">
      <div className="grid min-w-0 gap-4 md:grid-cols-2">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1"><h4 className="text-sm font-semibold text-foreground">Comprovante de pagamento</h4><CrmHelp label="Exigir comprovante de pagamento para concluir a OS">Quando ativado, o comprovante é obrigatório nos tipos de atendimento que habilitam este anexo. Quando desativado, é opcional.</CrmHelp></div>
          <AdminSegmentedControl value={requireProof ? "on" : "off"} options={[{value:"off",label:"Desativado"},{value:"on",label:"Ativado"}]}
            onChange={value=>{setRequireProof(value==="on");setFeedback(null);}} disabled={!canEdit || busy || companySettings.isPending || Boolean(companySettings.error)} className="grid-cols-2"/>
        </div>
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1"><h4 className="text-sm font-semibold text-foreground">Evidência de entrega</h4><CrmHelp label="Exigir evidência de entrega para concluir a OS">Quando ativado, a evidência é obrigatória nos tipos de atendimento que habilitam este anexo. Quando desativado, é opcional.</CrmHelp></div>
          <AdminSegmentedControl value={requireDeliveryEvidence ? "on" : "off"} options={[{value:"off",label:"Desativado"},{value:"on",label:"Ativado"}]}
            onChange={value=>{setRequireDeliveryEvidence(value==="on");setFeedback(null);}} disabled={!canEdit || busy || companySettings.isPending || Boolean(companySettings.error)} className="grid-cols-2"/>
        </div>
      </div>
    </Section>
    <OrderRulesSettings
      ref={rulesRef}
      organizationId={organizationId}
      canEdit={canEdit}
      disabled={busy}
      onDirtyChange={setRulesDirty}
      onLoadingChange={setRulesLoading}
      onRestoreAvailableChange={setCanRestore}
    />
  </AdminDialog>;
}
