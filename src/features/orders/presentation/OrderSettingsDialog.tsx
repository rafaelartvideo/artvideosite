import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import { AdminDialog, AdminButton, BtnPrimary, BtnSecondary, Section } from "@/shared/ui/admin/AdminLayout";
import { CrmHelp } from "@/features/customers/presentation/CrmUi";
import { OrderAutomaticFlowSettings } from "./OrderAutomaticFlowSettings";
import { FToggle } from "@/shared/ui/admin/AdminFormControls";
import { Checkbox } from "@/shared/ui/primitives/checkbox";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { RotateCcw } from "lucide-react";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { useCompanySettingsQuery, useSaveCompanySettingsMutation } from "@/features/settings/presentation/useCompanySettingsQuery";
import { ORDER_TABLE_COLUMNS, DEFAULT_ORDER_TABLE_COLUMNS, toggleOrderTableColumn, type OrderTableColumn } from "../domain/order-table-columns.mjs";
import { OrderRulesSettings, type OrderRulesSettingsHandle } from "./OrderRulesSettings";
import { OrderOperationalMetricsSettings } from "./OrderOperationalMetricsSettings";

export function OrderSettingsDialog({
  open,
  onClose,
  organizationId,
  canEdit,
  tableColumns, columnsLoading, columnsError, onRetryColumns, onSaveColumns,
}: {
  open: boolean;
  onClose: () => void;
  organizationId: string;
  canEdit: boolean;
  tableColumns: readonly OrderTableColumn[];
  columnsLoading: boolean;
  columnsError: unknown;
  onRetryColumns: () => void;
  onSaveColumns: (value: readonly OrderTableColumn[]) => Promise<OrderTableColumn[]>;
}) {
  const { user, hasPermission } = useAuth();
  const companySettings = useCompanySettingsQuery(open ? organizationId : null);
  const saveSettings = useSaveCompanySettingsMutation();
  const rulesRef = useRef<OrderRulesSettingsHandle>(null);
  const loadedOrganizationRef = useRef<string | null>(null);
  const [requireQuoteContact,setRequireQuoteContact]=useState(false);
  const [capitalCities, setCapitalCities] = useState<string[]>([]);
  const [requireProof, setRequireProof] = useState(false);
  const [requireDeliveryEvidence, setRequireDeliveryEvidence] = useState(false);
  const [canRestore, setCanRestore] = useState(false);
  const [rulesDirty, setRulesDirty] = useState(false);
  const [rulesLoading, setRulesLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [columnDraft, setColumnDraft] = useState<readonly OrderTableColumn[]>(tableColumns);
  useEffect(() => { setColumnDraft(tableColumns); }, [tableColumns]);
  const columnsDirty = JSON.stringify(columnDraft) !== JSON.stringify(tableColumns);

  useEffect(() => {
    if (!open || !companySettings.data || loadedOrganizationRef.current === organizationId) return;
    loadedOrganizationRef.current = organizationId;
    setRequireQuoteContact(companySettings.data.require_forwarded_quote_before_contact===true);
    setCapitalCities(companySettings.data.capital_municipalities || []);
    setRequireProof(companySettings.data.require_payment_proof_on_completion === true);
    setRequireDeliveryEvidence(companySettings.data.require_delivery_evidence_on_completion === true);
  }, [open, companySettings.data, organizationId]);

  const proofDirty = Boolean(companySettings.data &&
    requireProof !== (companySettings.data.require_payment_proof_on_completion === true));
  const deliveryDirty = Boolean(companySettings.data &&
    requireDeliveryEvidence !== (companySettings.data.require_delivery_evidence_on_completion === true));
  const flowDirty = Boolean(companySettings.data && (JSON.stringify(capitalCities) !== JSON.stringify(companySettings.data.capital_municipalities || [])));
  const contactDirty=Boolean(companySettings.data&&requireQuoteContact!==(companySettings.data.require_forwarded_quote_before_contact===true));
  const settingsDirty = rulesDirty || proofDirty || deliveryDirty || flowDirty || contactDirty;
  const anyChanges = settingsDirty || columnsDirty;
  const busy = saving || saveSettings.isPending;
  const regionMissing = Boolean(companySettings.data?.automatic_order_situations) && capitalCities.length===0 && (!companySettings.data?.company_city || !companySettings.data?.company_state);

  const saveAll = async () => {
    if (!open || !canEdit || !anyChanges || (regionMissing && settingsDirty) || busy || rulesLoading || companySettings.isPending || companySettings.error || !companySettings.data || (columnsDirty && (columnsLoading || Boolean(columnsError)))) return;
    setSaving(true);
    try {
      // Somente os escopos de regras modificados serão gravados.
      if (rulesDirty) await rulesRef.current?.saveChanges();
      // Não altera os dados cadastrais, nem regrava a exigência de comprovante sem mudanças.
      if (proofDirty || deliveryDirty || flowDirty || contactDirty) {
        await saveSettings.mutateAsync({
          organizationId,
          updatedBy: user?.id || null,
          scope: "orders",
          settings: {
            ...companySettings.data,
            require_forwarded_quote_before_contact:requireQuoteContact,
            capital_municipalities: capitalCities,
            require_payment_proof_on_completion: requireProof,
            require_delivery_evidence_on_completion: requireDeliveryEvidence,
          },
        });
        const confirmed = await companySettings.refetch();
        if (confirmed.error) throw confirmed.error;
        if (!confirmed.data || (confirmed.data.require_forwarded_quote_before_contact===true)!==requireQuoteContact || JSON.stringify(confirmed.data.capital_municipalities || []) !== JSON.stringify(capitalCities) || confirmed.data.require_payment_proof_on_completion !== requireProof || confirmed.data.require_delivery_evidence_on_completion !== requireDeliveryEvidence) {
          throw new Error("Não foi possível confirmar as configurações gravadas. Verifique sua permissão e tente novamente.");
        }
      }
      if (columnsDirty) await onSaveColumns(columnDraft);
      notifyAdmin("Alterações das Ordens de Serviço salvas com sucesso.", "success");
    } catch (error) {
      notifyAdmin(systemErrorMessage(error, "Não foi possível salvar todas as alterações. Confira as configurações antes de tentar novamente."), "error");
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
    bodyClassName="p-3 sm:p-4"
    footer={<div className="flex w-full flex-wrap items-center justify-end gap-2">
      {regionMissing && settingsDirty && <p role="alert" className="w-full text-sm text-destructive">Selecione um município da região de capital ou cadastre a cidade e UF da assistência antes de salvar.</p>}
      {canEdit && <div className="mr-auto flex items-center gap-1"><BtnSecondary disabled={!canRestore || busy || rulesLoading} onClick={() => { rulesRef.current?.restoreDefaults(); }}><RotateCcw size={15}/> Restaurar padrão</BtnSecondary><CrmHelp label="Restaurar padrão">Restaura somente as regras do escopo selecionado (geral, atendimento, equipamento ou combinação). Não altera as exigências de conclusão. Clique em Salvar para aplicar.</CrmHelp></div>}
      <BtnSecondary onClick={close} disabled={busy}>Fechar</BtnSecondary>
      {canEdit && <BtnPrimary
        disabled={!anyChanges || (regionMissing && settingsDirty) || busy || rulesLoading || companySettings.isPending || Boolean(companySettings.error) || (columnsDirty && (columnsLoading || Boolean(columnsError)))}
        loading={busy}
        onClick={() => void saveAll()}
      >Salvar</BtnPrimary>}
    </div>}
  >
    <div className="space-y-5">
    <Section title="Colunas da tabela" actions={canEdit && <AdminButton variant="tertiary" size="sm" disabled={busy || columnsLoading || Boolean(columnsError)} onClick={() => setColumnDraft(DEFAULT_ORDER_TABLE_COLUMNS)}><RotateCcw size={15}/> Restaurar colunas</AdminButton>}>
      <p className="mb-3 text-xs text-muted-foreground">Escolha as colunas da lista de OS desta empresa. As permissões individuais continuam valendo.</p>
      {columnsLoading ? <p role="status" className="text-sm text-muted-foreground">Consultando colunas...</p> : columnsError ? <div role="alert" className="flex items-center gap-2 text-sm text-destructive">Não foi possível consultar as colunas. <AdminButton variant="tertiary" size="sm" onClick={onRetryColumns}>Tentar novamente</AdminButton></div> :
        <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">{ORDER_TABLE_COLUMNS.map(column => <FToggle key={column.id} label={column.label} checked={columnDraft.includes(column.id)} disabled={!canEdit || busy || (columnDraft.length === 1 && columnDraft.includes(column.id))} onChange={checked => setColumnDraft(previous => toggleOrderTableColumn(previous, column.id, checked))}/>)}</div>}
    </Section>
    <OrderAutomaticFlowSettings cities={capitalCities} companyCity={companySettings.data?.company_city || ""} companyState={companySettings.data?.company_state || ""} disabled={!canEdit || busy} onCitiesChange={value=>{setCapitalCities(value);}} />
    <Section title="Comunicação com o cliente"><div className="flex items-center gap-2"><FToggle label="Exigir orçamento antes do contato" checked={requireQuoteContact} onChange={setRequireQuoteContact} disabled={!canEdit||busy}/><CrmHelp label="Exigir orçamento antes do contato">Bloqueia mensagens e ligações pelos atalhos da OS desde a criação até o encaminhamento da versão atual. Quem possui a função Contatar cliente antes do orçamento fica dispensado desta exigência, sem receber outras permissões de WhatsApp ou PABX.</CrmHelp></div></Section>
    <Section title="Conclusão da OS">
      <div className="grid min-w-0 gap-4 md:grid-cols-2">
        <div className="flex items-center gap-2"><label className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-muted-foreground"><Checkbox checked={requireProof} disabled={!canEdit || busy || companySettings.isPending || Boolean(companySettings.error)} onCheckedChange={value=>setRequireProof(value===true)}/>Comprovante de pagamento</label><CrmHelp label="Exigir comprovante de pagamento para concluir a OS">Quando ativado, o comprovante é obrigatório nos tipos de atendimento que habilitam este anexo. Quando desativado, é opcional.</CrmHelp></div>
        <div className="flex items-center gap-2"><label className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-muted-foreground"><Checkbox checked={requireDeliveryEvidence} disabled={!canEdit || busy || companySettings.isPending || Boolean(companySettings.error)} onCheckedChange={value=>setRequireDeliveryEvidence(value===true)}/>Evidência de entrega</label><CrmHelp label="Exigir evidência de entrega para concluir a OS">Quando ativado, a evidência é obrigatória nos tipos de atendimento que habilitam este anexo. Quando desativado, é opcional.</CrmHelp></div>
      </div>
    </Section>
    {hasPermission("orders.opening_metrics.manage") && <OrderOperationalMetricsSettings organizationId={organizationId} disabled={busy} />}
    <OrderRulesSettings
      ref={rulesRef}
      organizationId={organizationId}
      canEdit={canEdit}
      disabled={busy}
      onDirtyChange={setRulesDirty}
      onLoadingChange={setRulesLoading}
      onRestoreAvailableChange={setCanRestore}
    />
    </div>
  </AdminDialog>;
}

