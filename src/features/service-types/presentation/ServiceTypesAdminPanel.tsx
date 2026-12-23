import { ServiceTypeSituationFlow, type SituationFlow } from "./ServiceTypeSituationFlow";
import { useCompanySettingsQuery } from "@/features/settings/presentation/useCompanySettingsQuery";
import { automaticSituationTargets, flowEnabled, mergeAutomaticSlaLinks } from "../domain/situation-flow.mjs";
import { OperationPreparing } from "@/shared/ui/admin/AdminFeedback";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { initialPageSize, ADMIN_PAGE_SIZE_STORAGE_KEY, DEFAULT_ADMIN_PAGE_SIZE_OPTIONS } from "@/shared/domain/pagination-preferences";
import { TopTableScrollbar } from "@/shared/ui/admin/TopTableScrollbar";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Edit2, List, Lock, Plus, Settings2, Workflow, Trash2 } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { queryKeys } from "@/infrastructure/query/query-keys";
import { REFERENCE_DATA_CACHE_TIME } from "@/infrastructure/query/query-client";
import { deleteServiceType, loadServiceTypesConfiguration, saveServiceType, setServiceTypeActive, type SelectedSituation } from "../infrastructure/service-types.repository";
import { AdminButton, AdminCard, AdminIconButton, AdminDialog, BtnPrimary, BtnSecondary, OperationPageHeader } from "@/shared/ui/admin/AdminLayout";
import { AdminActiveStateButton } from "@/shared/ui/admin/AdminActiveStateButton";
import { EmptyState, StatusBadge, Toast } from "@/shared/ui/admin/AdminFeedback";
import { LinkedOrdersDeleteDialog } from "@/shared/ui/admin/LinkedOrdersDeleteDialog";
import { CatalogSearchSelect } from "@/shared/ui/admin/CatalogCombobox";
import { FInput, FIntegerInput, FTextarea, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { flagLocks, persistedFlags, setDisposal, setQuoteWorkflow, setWarrantyService } from "../domain/service-type-flags.mjs";
import { formatDurationHours, formatNumber } from "@/shared/domain/formatters";
import { SupplierQuickCreateDialog } from "@/features/registrations/presentation/SupplierQuickCreateDialog";
import { listFinanceWarrantyPartners } from "@/features/finance/infrastructure/finance-warranty-receivables.repository";
import { AdminSubsectionTabs } from "@/shared/ui/admin/AdminSubsectionTabs";
import { listOrdersUsingServiceType, type LinkedServiceOrder } from "@/features/orders/infrastructure/linked-orders.repository";

type ServiceTypesAdminPanelProps = {
  onBack: () => void;
  routeResourceId?: string | null;
  routeSubpage?: string | null;
  onRouteChange?: (resourceId: string | null, subpage?: string | null) => void;
};

/** Aviso discreto abaixo de um toggle bloqueado por exclusividade (sem modal nem toast). */
function LockedOptionHint({ children }: { children: ReactNode }) {
  return <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground"><Lock size={12} aria-hidden="true" className="shrink-0" />{children}</p>;
}

export function ServiceTypesAdminPanel(props: ServiceTypesAdminPanelProps) {
  return <ServiceTypesAdminPanelContent {...props} />;
}

function ServiceTypesAdminPanelContent({ onBack, routeResourceId, routeSubpage, onRouteChange }: ServiceTypesAdminPanelProps) {
  const { hasPermission, activeOrganizationId } = useAuth();
  const canView = hasPermission("service_types.view");
  const canViewTable = hasPermission("service_types.table.view");
  const canViewDetails = hasPermission("service_types.details.view");
  const canCreate = hasPermission("service_types.create");
  const canEdit = hasPermission("service_types.edit");
  const canDelete = hasPermission("service_types.delete");
  const canToggleActive = hasPermission("service_types.toggle_active");
  const canManageSla = hasPermission("service_types.sla.manage");
  const showType = hasPermission("service_types.table.type");
  const showDescription = hasPermission("service_types.table.description");
  const showForecast = hasPermission("service_types.table.forecast");
  const showSla = hasPermission("service_types.table.sla");
  const showStatus = hasPermission("service_types.table.status");
  const showActions = hasPermission("service_types.table.actions");
  const queryClient = useQueryClient();
  const configurationQuery = useQuery({ queryKey: queryKeys.serviceTypes.configuration(), queryFn: loadServiceTypesConfiguration, enabled: canView, staleTime: REFERENCE_DATA_CACHE_TIME, gcTime: REFERENCE_DATA_CACHE_TIME });
  const items = configurationQuery.data?.serviceTypes ?? [];
  const situations = configurationQuery.data?.situations ?? [];
  const situationLinks = configurationQuery.data?.links ?? [];
  const monitoredServiceTypeIds = useMemo(
    () => new Set(configurationQuery.data?.monitoredServiceTypeIds ?? []),
    [configurationQuery.data?.monitoredServiceTypeIds],
  );
  const loading = configurationQuery.isPending;
  const companySettings=useCompanySettingsQuery(activeOrganizationId);
  const [situationFlow,setSituationFlow]=useState<SituationFlow>({});
  const [formOpen, setFormOpen] = useState(false);
  const [editorSection, setEditorSection] = useState<"general"|"situations">("general");
  const [editItem, setEditItem] = useState<any>(null);
  const [form, setForm] = useState({ title: "", description: "", forecast_days: "", is_active: true, quote_workflow_enabled: false, is_disposal: false, generates_warranty: false, is_warranty_service: false, charge_customer: true, default_partner_id: "", enable_payment_proof_on_completion: true, enable_delivery_evidence_on_completion: false, selectedSituations: [] as SelectedSituation[] });
  const [creatingPartner, setCreatingPartner] = useState(false);
  const warrantyOnly = !form.charge_customer && !form.is_disposal;
  const partnersQuery = useQuery({queryKey:["service-types","partners",activeOrganizationId,warrantyOnly],queryFn:()=>listFinanceWarrantyPartners(activeOrganizationId!,warrantyOnly),enabled:Boolean(formOpen&&activeOrganizationId),staleTime:60000});
  const [fieldErrors, setFieldErrors] = useState<{ title?: string; forecast_days?: string; situations?: string; sla?: Record<string, string> }>({});
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<any>(null);
  const [linkedOrders, setLinkedOrders] = useState<LinkedServiceOrder[]>([]);
  const [linkedOrdersLoading, setLinkedOrdersLoading] = useState(false);
  const [linkedOrdersError, setLinkedOrdersError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" } | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => initialPageSize(DEFAULT_ADMIN_PAGE_SIZE_OPTIONS, ADMIN_PAGE_SIZE_STORAGE_KEY, 5));

  useEffect(() => { if (configurationQuery.error) setToast({ msg: `Erro ao carregar tipos: ${systemErrorMessage(configurationQuery.error)}`, type: "error" }); }, [configurationQuery.error]);
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedItems = useMemo(() => [...items].sort((a, b) => String(a.title || "").localeCompare(String(b.title || ""), "pt-BR", { sensitivity: "base" })).slice(0, safePage * pageSize), [items, safePage, pageSize]);
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);
  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: queryKeys.serviceTypes.all }),queryClient.invalidateQueries({queryKey:queryKeys.orders.all}),queryClient.invalidateQueries({queryKey:queryKeys.orderSituations.all})]);

  const openNew = () => { if (!canCreate) return; setEditItem(null); setEditorSection("general"); setSituationFlow({}); setFieldErrors({}); setForm({ title: "", description: "", forecast_days: "", is_active: true, quote_workflow_enabled: false, is_disposal: false, generates_warranty: false, is_warranty_service: false, charge_customer: true, default_partner_id: "", enable_payment_proof_on_completion: true, enable_delivery_evidence_on_completion: false, selectedSituations: [] }); setFormOpen(true); };
  const openEdit = (item: any) => {
    if (!(canViewDetails && canEdit)) return;
    setEditItem(item);
    setEditorSection("general");
    setSituationFlow(item.situation_flow||{});
    setFieldErrors({});
    const links = situationLinks.filter(link => link.service_type_id === item.id);
    setForm({ title: item.title || "", description: item.description || "", forecast_days: item.forecast_days == null ? "" : String(item.forecast_days), is_active: item.is_active !== false, quote_workflow_enabled: item.quote_workflow_enabled === true, is_disposal: item.is_disposal === true, generates_warranty: item.quote_workflow_enabled === true && item.generates_warranty === true, is_warranty_service: item.quote_workflow_enabled !== true && item.is_disposal !== true && item.is_warranty_service === true, charge_customer: item.charge_customer !== false, default_partner_id: item.default_partner_id || "", enable_payment_proof_on_completion: item.enable_payment_proof_on_completion !== false, enable_delivery_evidence_on_completion: item.enable_delivery_evidence_on_completion === true, selectedSituations: links.map(link => ({ situation_id: link.situation_id, use_default_hours: link.use_default_hours !== false, sla_hours: link.sla_hours == null ? "" : String(link.sla_hours) })) });
    setFormOpen(true);
  };
  const closeForm = () => { if (saving) return; setFormOpen(false); if (routeResourceId) onRouteChange?.(null, null); };
  const openNewPage = () => canCreate && openNew();
  const openEditPage = (item: any) => canViewDetails && canEdit && openEdit(item);

  useEffect(() => {
    if (!routeResourceId) return;
    if (routeResourceId === "new") { if (canCreate && (!formOpen || editItem)) openNew(); return; }
    if (routeSubpage !== "edit" || !(canViewDetails && canEdit) || editItem?.id === routeResourceId) return;
    const item = items.find(entry => entry.id === routeResourceId);
    if (item) openEdit(item);
  }, [routeResourceId, routeSubpage, items, formOpen, editItem?.id, canCreate, canViewDetails, canEdit, situationLinks]);

  const save = async () => {
    if (!(editItem ? canEdit : canCreate) || companySettings.isPending || companySettings.isError || creatingPartner || (Boolean(form.default_partner_id)&&partnersQuery.isFetching)) return;

    const nextErrors: typeof fieldErrors = {};
    const monitoredEdit = Boolean(editItem?.id && monitoredServiceTypeIds.has(editItem.id));
    const forecastDays = monitoredEdit
      ? (editItem.forecast_days == null ? null : Number(editItem.forecast_days))
      : (form.forecast_days === "" ? null : Number(form.forecast_days));
    if (!monitoredEdit && !form.title.trim()) nextErrors.title = "Informe o título do tipo de atendimento.";
    if (!monitoredEdit && forecastDays !== null && (!Number.isInteger(forecastDays) || forecastDays < 0)) {
      nextErrors.forecast_days = "A previsão deve ser informada em dias inteiros e não negativos.";
    }

    const flowTargets = automaticSituationTargets(situationFlow, situations, companySettings.data?.automatic_order_situations===true, form.quote_workflow_enabled, form.is_disposal);
    // Dropdown assignments and their inherited SLA are one operation. Existing
    // custom/manual links are preserved; users without SLA permission do not write them.
    const selectedSituations: SelectedSituation[] = canManageSla
      ? mergeAutomaticSlaLinks(form.selectedSituations, flowTargets).sort(
        (left, right) => situations.findIndex(item => item.id === left.situation_id) - situations.findIndex(item => item.id === right.situation_id),
      ) : form.selectedSituations;
    if (selectedSituations.length === 0 && flowTargets.length === 0) nextErrors.situations = "Selecione pelo menos uma situação para o tipo de atendimento.";

    const slaErrors: Record<string, string> = {};
    const automaticIds = new Set(flowTargets.map(s=>s.id));
    for (const selected of canManageSla ? selectedSituations : []) {
      const situation = situations.find(item => item.id === selected.situation_id);
      if (selected.use_default_hours) {
        const hours = Number(situation?.hours);
        if ((!Number.isFinite(hours) || hours <= 0) && !automaticIds.has(selected.situation_id)) slaErrors[selected.situation_id] = "Esta situação não possui horas padrão. Defina um novo prazo.";
      } else {
        const hours = Number(selected.sla_hours);
        if (!Number.isFinite(hours) || hours <= 0) slaErrors[selected.situation_id] = "Informe um prazo válido maior que zero.";
      }
    }
    if (Object.keys(slaErrors).length) nextErrors.sla = slaErrors;
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      setEditorSection(nextErrors.title || nextErrors.forecast_days ? "general" : "situations");
      return;
    }
    if (form.default_partner_id && (partnersQuery.isError || !partnersQuery.data?.some(p=>p.id===form.default_partner_id))) { setToast({msg:"Selecione um parceiro ativo compatível com o tipo de atendimento.",type:"error"}); return; }
    setSaving(true);
    try {
      const payload = monitoredEdit
        ? {
            title: editItem.title,
            description: editItem.description ?? null,
            forecast_days: editItem.forecast_days ?? null,
            is_active: editItem.is_active !== false,
            ...persistedFlags(form),
            charge_customer: form.is_disposal || form.charge_customer,
            default_partner_id: form.default_partner_id || null,
            enable_payment_proof_on_completion: !form.is_disposal && form.charge_customer && form.enable_payment_proof_on_completion,
            enable_delivery_evidence_on_completion: form.enable_delivery_evidence_on_completion,
          }
        : {
            title: form.title.trim(),
            description: form.description.trim() || null,
            forecast_days: forecastDays,
            is_active: form.is_active,
            ...persistedFlags(form),
            charge_customer: form.is_disposal || form.charge_customer,
            default_partner_id: form.default_partner_id || null,
            enable_payment_proof_on_completion: !form.is_disposal && form.charge_customer && form.enable_payment_proof_on_completion,
            enable_delivery_evidence_on_completion: form.enable_delivery_evidence_on_completion,
          };
      await saveServiceType({
        serviceTypeId: editItem?.id,
        payload: {...payload,situation_flow:{...situationFlow,enabled:flowEnabled({situation_flow:situationFlow},companySettings.data?.automatic_order_situations===true)}},
        sortOrder: items.length,
        selectedSituations,
        manageSla: canManageSla,
        currentType: editItem ?? undefined,
        currentLinks: editItem?.id ? situationLinks.filter(link => link.service_type_id === editItem.id) : undefined,
      });
      setFormOpen(false); if (routeResourceId) onRouteChange?.(null, null); setToast({ msg: editItem ? "Tipo atualizado." : "Tipo criado.", type: "success" }); void refresh();
    } catch (error) { setToast({ msg: `Erro ao salvar tipo: ${systemErrorMessage(error)}`, type: "error" }); }
    finally { setSaving(false); }
  };
  const toggle = async (item: any) => { if (!canToggleActive) return; try { await setServiceTypeActive(item.id, !item.is_active); void refresh(); } catch (error) { setToast({ msg: `Erro ao atualizar tipo: ${systemErrorMessage(error)}`, type: "error" }); } };
  const loadLinkedOrders = async (id: string) => {
    setLinkedOrdersLoading(true);
    setLinkedOrdersError(null);
    try {
      setLinkedOrders(await listOrdersUsingServiceType(id));
    } catch (error) {
      setLinkedOrdersError(`Não foi possível verificar as OS vinculadas: ${systemErrorMessage(error)}`);
    } finally {
      setLinkedOrdersLoading(false);
    }
  };
  const requestDelete = (item: any) => {
    if (!canDelete || monitoredServiceTypeIds.has(item.id)) return;
    setDeleteTarget(item);
    setLinkedOrders([]);
    void loadLinkedOrders(item.id);
  };
  const closeDelete = () => {
    setDeleteTarget(null);
    setLinkedOrders([]);
    setLinkedOrdersError(null);
  };
  const openLinkedOrder = (orderId: string) => {
    const newTab = window.open(`/admin/orders/${encodeURIComponent(orderId)}`, "_blank");
    if (newTab) newTab.opener = null;
  };
  const remove = async (id: string) => {
    if (!canDelete) return;
    try {
      await deleteServiceType(id);
      closeDelete();
      setToast({ msg: "Tipo de atendimento excluído.", type: "success" });
      void refresh();
    } catch (error) {
      setToast({ msg: `Não foi possível excluir: ${systemErrorMessage(error)}`, type: "error" });
      await loadLinkedOrders(id);
    }
  };
  const slaSummary = (item: any) => { const links = situationLinks.filter(link => link.service_type_id === item.id); const totalHours = links.reduce((total, link) => { const situation = situations.find(current => current.id === link.situation_id); const hours = Number(link.use_default_hours ? situation?.hours : link.sla_hours); return Number.isFinite(hours) && hours > 0 ? total + hours : total; }, 0); return { count: links.length, totalHours }; };

  if (!canView) return null;
  return <div className="space-y-5">
    {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
    {deleteTarget && <LinkedOrdersDeleteDialog entityLabel="tipo de atendimento" entityName={deleteTarget.title || ""} orders={linkedOrders} loading={linkedOrdersLoading} error={linkedOrdersError} onRefresh={() => loadLinkedOrders(deleteTarget.id)} onDelete={() => remove(deleteTarget.id)} onCancel={closeDelete} onOpenOrder={openLinkedOrder} />}
    {<><OperationPageHeader title="Tipos de Atendimento" subtitle="Configuração dos tipos utilizados nas ordens de serviço" onBack={onBack} actions={canCreate && <BtnPrimary onClick={openNewPage}>Novo</BtnPrimary>} />

    {canViewTable && <AdminProgressiveTable loadedCount={pagedItems.length} totalCount={items.length} countLabel="tipos" hasActiveFilters={false} hasMore={safePage < totalPages} loadingMore={false} onLoadMore={() => setPage(p => Math.min(p + 1, totalPages))} onRetry={() => undefined}>{loading ? <OperationPreparing text="Preparando tipos de atendimento..." /> : items.length === 0 ? <EmptyState icon={List} title="Nenhum tipo cadastrado" message="Crie tipos para disponibilizá-los na Nova OS." /> : <><div className="overflow-x-auto"><TopTableScrollbar /><table className="min-w-[820px]"><thead><tr>{showType && <th className="text-left">Tipo de atendimento</th>}{showDescription && <th className="text-left">Descrição</th>}{showForecast && <th className="text-left">Previsão</th>}{showSla && <th className="text-left">SLA</th>}{showStatus && <th className="text-left">Status</th>}{showActions && <th className="text-right">Ações</th>}</tr></thead><tbody>{pagedItems.map(item => { const summary = slaSummary(item); const forecast = Number(item.forecast_days); const monitored = monitoredServiceTypeIds.has(item.id); return <tr key={item.id}>{showType && <td><div className="flex flex-wrap items-center gap-2"><p className="font-bold text-[#0d1b2e]">{item.title}</p>{item.quote_workflow_enabled && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-black text-primary">Orçamento</span>}{item.quote_workflow_enabled && item.generates_warranty && <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">Com garantia</span>}{monitored && <span className="rounded-full bg-[#eef5ff] px-2 py-0.5 text-[10px] font-black text-[#0057e7]">Union</span>}</div></td>}{showDescription && <td><p className="max-w-sm break-words text-xs leading-relaxed text-[#5a6a82]">{item.description || "Sem descrição"}</p></td>}{showForecast && <td className="text-xs text-[#5a6a82]">{item.forecast_days == null ? "Não informada" : `${formatNumber(forecast, { maximumFractionDigits: 0 })} ${forecast === 1 ? "dia" : "dias"}`}</td>}{showSla && <td className="text-xs text-[#5a6a82]">{summary.count ? `${summary.count} ${summary.count === 1 ? "situação" : "situações"} · ${formatDurationHours(summary.totalHours)}` : "Não configurado"}</td>}{showStatus && <td><StatusBadge status={item.is_active ? "Ativo" : "Inativo"} /></td>}{showActions && <td><div className="flex items-center justify-end gap-1">{canViewDetails && canEdit && <AdminIconButton ariaLabel="Editar tipo" title="Editar" onClick={() => openEditPage(item)}><Edit2 size={14} /></AdminIconButton>}{canDelete && !monitored && <AdminIconButton ariaLabel="Excluir tipo" title="Excluir" variant="danger" onClick={() => requestDelete(item)}><Trash2 size={14} /></AdminIconButton>}{canToggleActive && !monitored && <AdminActiveStateButton active={item.is_active} entityLabel="tipo de atendimento" onClick={() => void toggle(item)} iconSize={14} />}</div></td>}</tr>; })}</tbody></table></div></>}</AdminProgressiveTable>}</>}
    {routeResourceId && !formOpen && <OperationPreparing text="Preparando tipos de atendimento..." />}
    <AdminDialog className="!h-[min(52rem,calc(100dvh-1.5rem))] !w-[min(72rem,calc(100vw-1.5rem))] max-w-6xl" bodyClassName="!flex !flex-col !overflow-hidden !p-0" headerActions={<><FToggle label="Ativo" checked={form.is_active} disabled={saving||Boolean(editItem?.id&&monitoredServiceTypeIds.has(editItem.id))} onChange={is_active=>setForm(current=>({...current,is_active}))}/>{editorSection==="situations"&&(form.is_disposal||(situationFlow.enabled??(companySettings.data?.automatic_order_situations===true)))&&<AdminButton variant="secondary" size="sm" disabled={saving||companySettings.isPending||companySettings.isError} onClick={()=>setSituationFlow({enabled:true,events:{}})}>Restaurar padrão</AdminButton>}</>} footer={<div className="flex justify-end gap-2"><BtnSecondary onClick={closeForm} disabled={saving}>Cancelar</BtnSecondary>{(editItem ? canEdit : canCreate) && <BtnPrimary onClick={save} loading={saving} loadingText="Salvando...">Salvar</BtnPrimary>}</div>} open={formOpen} onClose={closeForm} title={editItem ? "Editar tipo de atendimento" : "Novo tipo de atendimento"}>
      <div className="shrink-0 px-4 sm:px-5">
        <AdminSubsectionTabs value={editorSection} onChange={setEditorSection} ariaLabel="Seções do tipo de atendimento" items={[
          {id:"general",label:"Geral",Icon:Settings2},
          {id:"situations",label:"Situações",Icon:Workflow},
        ]}/>
      </div>
      <div key={editorSection} className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
        {editorSection==="general" && <>
        {editItem?.id && monitoredServiceTypeIds.has(editItem.id) && <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-800">Este tipo é monitorado pela Union World. Nome, descrição, previsão e status ficam bloqueados; situações, SLA e opções de conclusão podem ser alterados.</div>}
        <div className="grid gap-4 md:grid-cols-2"><FInput label="Título" required disabled={saving || Boolean(editItem?.id && monitoredServiceTypeIds.has(editItem.id))} error={fieldErrors.title} value={form.title} onChange={(e: any) => { setFieldErrors(current => ({ ...current, title: undefined })); setForm({ ...form, title: e.target.value }); }} /><FIntegerInput label="Previsão em dias" disabled={saving || Boolean(editItem?.id && monitoredServiceTypeIds.has(editItem.id))} error={fieldErrors.forecast_days} value={form.forecast_days} onChange={(e: any) => { setFieldErrors(current => ({ ...current, forecast_days: undefined })); setForm({ ...form, forecast_days: e.target.value }); }} /><div className="md:col-span-2"><FTextarea label="Descrição" disabled={saving || Boolean(editItem?.id && monitoredServiceTypeIds.has(editItem.id))} value={form.description} onChange={(e: any) => setForm({ ...form, description: e.target.value })} rows={3} /></div></div>
        <AdminCard className="grid gap-x-8 gap-y-4 p-4 shadow-none lg:grid-cols-2">
          <div className="min-w-0 border-b border-border pb-4"><FToggle label="Descarte de equipamento" description="Simplifica a OS para cliente, equipamento, situação e instituição de destino. Não utiliza orçamento, serviços ou financeiro."
            checked={form.is_disposal} disabled={saving}
            onChange={value => setForm(current => setDisposal(current, value))} /></div>
          {!form.is_disposal && <>
          <div className="min-w-0 border-b border-border pb-4"><FToggle label="Habilitar fluxo de orçamento" description="As OS deste tipo seguem diagnóstico, proposta e aprovação. Apenas estes tipos podem iniciar retornos R1."
            checked={form.quote_workflow_enabled} disabled={saving || flagLocks(form).quoteLocked}
            onChange={value => setForm(current => setQuoteWorkflow(current, value))} />
            {flagLocks(form).quoteLocked && <LockedOptionHint>Indisponível para atendimentos em garantia.</LockedOptionHint>}</div>
          <div className="min-w-0 border-b border-border pb-4"><FToggle label="Atendimento em garantia" description="Classifica este tipo como garantia. Com a consulta automática ativa nas configurações da OS, a nova OS pede a chave de acesso da nota fiscal de compra."
            checked={form.is_warranty_service} disabled={saving || flagLocks(form).warrantyLocked}
            onChange={value => setForm(current => setWarrantyService(current, value))} />
            {flagLocks(form).warrantyLocked && <LockedOptionHint>Indisponível quando o fluxo de orçamento está ativo.</LockedOptionHint>}</div>
          {form.quote_workflow_enabled && <div className="min-w-0 border-b border-border pb-4">
            <FToggle label="Gerar certificado de garantia"
              description="Ao concluir uma OS deste tipo, emitir um certificado de garantia. Se desativado, não haverá novo certificado nem retorno por garantia; será possível Reabrir OS com outro número."
              checked={form.generates_warranty} disabled={saving}
              onChange={value => setForm(current => ({ ...current, generates_warranty: value }))} />
          </div>}
          <div className="min-w-0 border-b border-border pb-4">
            <FToggle label="Cobrar pagamento do cliente"
              description="Desative para garantia de fabricante: cliente paga R$ 0,00, sem parcelas ou comprovante. No Financeiro, informe o valor que o parceiro deverá pagar antes de dar baixa."
              checked={form.charge_customer} disabled={saving}
              onChange={charge_customer => setForm(current => ({
                ...current, charge_customer,
                enable_payment_proof_on_completion: charge_customer && current.enable_payment_proof_on_completion,
              }))}/>
          </div>
          {form.charge_customer && <div className="min-w-0 border-b border-border pb-4"><FToggle label="Habilitar comprovante de pagamento"
            description="Exibe o campo de comprovante na conclusão das OS deste tipo. A obrigatoriedade é definida em Configurações da OS."
            checked={form.enable_payment_proof_on_completion} disabled={saving}
            onChange={value => setForm(current => ({ ...current, enable_payment_proof_on_completion: value }))} /></div>}
          <div className="min-w-0 border-b border-border pb-4"><FToggle label="Habilitar evidência de entrega"
            description="Exibe o campo de evidência de entrega na conclusão das OS deste tipo. A obrigatoriedade é definida em Configurações da OS."
            checked={form.enable_delivery_evidence_on_completion} disabled={saving}
            onChange={value => setForm(current => ({ ...current, enable_delivery_evidence_on_completion: value }))} /></div>
          </>}
          <div className="min-w-0 lg:col-span-2">
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1"><CatalogSearchSelect label="Parceiro padrão (opcional)" value={form.default_partner_id} disabled={saving||creatingPartner||partnersQuery.isFetching}
                options={[{value:"",label:"Sem parceiro padrão"},...(form.default_partner_id&&!partnersQuery.data?.some(p=>p.id===form.default_partner_id)?[{value:form.default_partner_id,label:"Parceiro vinculado (indisponível)"}]:[]),...(partnersQuery.data||[]).map(p=>({value:p.id,label:p.name}))]}
                onValueChange={default_partner_id=>setForm(current=>({...current,default_partner_id}))}/></div>
              {hasPermission("customers.create")&&activeOrganizationId&&<AdminButton variant="tertiary" type="button" ariaLabel="Cadastrar parceiro" title="Cadastrar parceiro" className="h-[42px] w-[42px] shrink-0 !p-0" disabled={saving||creatingPartner} onClick={()=>setCreatingPartner(true)}><Plus size={18}/></AdminButton>}
            </div>
            {partnersQuery.isError&&<p className="mt-1 text-xs text-destructive">Não foi possível consultar parceiros. <button type="button" className="underline" onClick={()=>void partnersQuery.refetch()}>Tentar novamente</button></p>}
            <p className="mt-1 text-xs text-muted-foreground">{form.is_disposal ? "A instituição será sugerida automaticamente na nova OS de descarte." : "Nas garantias sem cobrança do cliente, o parceiro será sugerido automaticamente em Contas a Receber."}</p>
          </div>
          {creatingPartner&&activeOrganizationId&&<SupplierQuickCreateDialog role="partner" defaultWarranty={warrantyOnly} organizationId={activeOrganizationId} onClose={()=>setCreatingPartner(false)} onCreated={partner=>{
            void partnersQuery.refetch().then(result=>{if(result.data?.some(p=>p.id===partner.id))setForm(current=>({...current,default_partner_id:partner.id}));else setToast({msg:"Parceiro criado. Verifique se está ativo e possui a modalidade necessária.",type:"error"});});
          }}/>}
        </AdminCard>
        </>}
        {editorSection==="situations" && <ServiceTypeSituationFlow key={editItem?.id||"new"} value={situationFlow} onChange={setSituationFlow} situations={situations}
          companyAutomatic={companySettings.data?.automatic_order_situations===true} quote={form.quote_workflow_enabled} disposal={form.is_disposal}
          disabled={saving||companySettings.isPending||companySettings.isError} canCreate={hasPermission("situations.create")} slaLinks={form.selectedSituations}
          slaErrors={fieldErrors.sla} situationsError={fieldErrors.situations}
          onLinkSla={canManageSla?link=>{setForm(current=>({...current,selectedSituations:current.selectedSituations.some(item=>item.situation_id===link.situation_id)
            ?current.selectedSituations.map(item=>item.situation_id===link.situation_id?link:item):[...current.selectedSituations,link]}));setFieldErrors(current=>({...current,situations:undefined}));}:undefined}
          onRemoveSla={canManageSla?id=>setForm(current=>({...current,selectedSituations:current.selectedSituations.filter(link=>link.situation_id!==id)})):undefined}
          onReload={async()=>{const result=await configurationQuery.refetch();if(result.error)throw result.error;void queryClient.invalidateQueries({queryKey:queryKeys.orderSituations.all});return result.data?.situations||[];}}/>}

      </div>
      
    </AdminDialog>
  </div>;
}