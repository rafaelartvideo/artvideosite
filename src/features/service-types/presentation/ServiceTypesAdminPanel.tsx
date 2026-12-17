import { ServiceTypeSituationFlow, type SituationFlow } from "./ServiceTypeSituationFlow";
import { useCompanySettingsQuery } from "@/features/settings/presentation/useCompanySettingsQuery";
import { flowEnabled } from "../domain/situation-flow.mjs";
import { OperationPreparing } from "@/shared/ui/admin/AdminFeedback";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { initialPageSize, ADMIN_PAGE_SIZE_STORAGE_KEY, DEFAULT_ADMIN_PAGE_SIZE_OPTIONS } from "@/shared/domain/pagination-preferences";
import { TopTableScrollbar } from "@/shared/ui/admin/TopTableScrollbar";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Edit2, List, Plus, Trash2 } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { queryKeys } from "@/infrastructure/query/query-keys";
import { REFERENCE_DATA_CACHE_TIME } from "@/infrastructure/query/query-client";
import { deleteServiceType, loadServiceTypesConfiguration, saveServiceType, setServiceTypeActive } from "../infrastructure/service-types.repository";
import { AdminButton, AdminCard, AdminIconButton, AdminDialog, BtnPrimary, BtnSecondary, OperationPageHeader } from "@/shared/ui/admin/AdminLayout";
import { AdminActiveStateButton } from "@/shared/ui/admin/AdminActiveStateButton";
import { EmptyState, StatusBadge, Toast } from "@/shared/ui/admin/AdminFeedback";
import { LinkedOrdersDeleteDialog } from "@/shared/ui/admin/LinkedOrdersDeleteDialog";
import { FHoursInput, FInput, FIntegerInput, FSelect, FTextarea, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { formatDurationHours, formatNumber } from "@/shared/domain/formatters";
import { SupplierQuickCreateDialog } from "@/features/registrations/presentation/SupplierQuickCreateDialog";
import { listFinanceWarrantyPartners } from "@/features/finance/infrastructure/finance-warranty-receivables.repository";
import { Checkbox } from "@/shared/ui/primitives/checkbox";
import { RadioGroup, RadioGroupItem } from "@/shared/ui/primitives/radio-group";
import { listOrdersUsingServiceType, type LinkedServiceOrder } from "@/features/orders/infrastructure/linked-orders.repository";

type ServiceTypesAdminPanelProps = {
  onBack: () => void;
  routeResourceId?: string | null;
  routeSubpage?: string | null;
  onRouteChange?: (resourceId: string | null, subpage?: string | null) => void;
};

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
  const [editItem, setEditItem] = useState<any>(null);
  const [form, setForm] = useState({ title: "", description: "", forecast_days: "", is_active: true, quote_workflow_enabled: false, is_disposal: false, generates_warranty: false, charge_customer: true, default_partner_id: "", enable_payment_proof_on_completion: true, enable_delivery_evidence_on_completion: false, selectedSituations: [] as Array<{ situation_id: string; use_default_hours: boolean; sla_hours: string }> });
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

  const openNew = () => { if (!canCreate) return; setEditItem(null); setSituationFlow({}); setFieldErrors({}); setForm({ title: "", description: "", forecast_days: "", is_active: true, quote_workflow_enabled: false, is_disposal: false, generates_warranty: false, charge_customer: true, default_partner_id: "", enable_payment_proof_on_completion: true, enable_delivery_evidence_on_completion: false, selectedSituations: [] }); setFormOpen(true); };
  const openEdit = (item: any) => {
    if (!(canViewDetails && canEdit)) return;
    setEditItem(item);
    setSituationFlow(item.situation_flow||{});
    setFieldErrors({});
    const links = situationLinks.filter(link => link.service_type_id === item.id);
    setForm({ title: item.title || "", description: item.description || "", forecast_days: item.forecast_days == null ? "" : String(item.forecast_days), is_active: item.is_active !== false, quote_workflow_enabled: item.quote_workflow_enabled === true, is_disposal: item.is_disposal === true, generates_warranty: item.quote_workflow_enabled === true && item.generates_warranty === true, charge_customer: item.charge_customer !== false, default_partner_id: item.default_partner_id || "", enable_payment_proof_on_completion: item.enable_payment_proof_on_completion !== false, enable_delivery_evidence_on_completion: item.enable_delivery_evidence_on_completion === true, selectedSituations: links.map(link => ({ situation_id: link.situation_id, use_default_hours: link.use_default_hours !== false, sla_hours: link.sla_hours == null ? "" : String(link.sla_hours) })) });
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

    const selectedSituations = [...form.selectedSituations].sort(
      (left, right) => situations.findIndex(item => item.id === left.situation_id) - situations.findIndex(item => item.id === right.situation_id),
    );
    if (selectedSituations.length === 0) nextErrors.situations = "Selecione pelo menos uma situação para o tipo de atendimento.";

    const slaErrors: Record<string, string> = {};
    for (const selected of selectedSituations) {
      const situation = situations.find(item => item.id === selected.situation_id);
      if (selected.use_default_hours) {
        const hours = Number(situation?.hours);
        if (!Number.isFinite(hours) || hours <= 0) slaErrors[selected.situation_id] = "Esta situação não possui horas padrão. Defina um novo prazo.";
      } else {
        const hours = Number(selected.sla_hours);
        if (!Number.isFinite(hours) || hours <= 0) slaErrors[selected.situation_id] = "Informe um prazo válido maior que zero.";
      }
    }
    if (Object.keys(slaErrors).length) nextErrors.sla = slaErrors;
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    if (form.default_partner_id && (partnersQuery.isError || !partnersQuery.data?.some(p=>p.id===form.default_partner_id))) { setToast({msg:"Selecione um parceiro ativo compatível com o tipo de atendimento.",type:"error"}); return; }
    setSaving(true);
    try {
      const payload = monitoredEdit
        ? {
            title: editItem.title,
            description: editItem.description ?? null,
            forecast_days: editItem.forecast_days ?? null,
            is_active: editItem.is_active !== false,
            quote_workflow_enabled: !form.is_disposal && form.quote_workflow_enabled,
            is_disposal: form.is_disposal,
            generates_warranty: !form.is_disposal && form.quote_workflow_enabled && form.generates_warranty,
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
            quote_workflow_enabled: !form.is_disposal && form.quote_workflow_enabled,
            is_disposal: form.is_disposal,
            generates_warranty: !form.is_disposal && form.quote_workflow_enabled && form.generates_warranty,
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
    <AdminDialog className="max-w-3xl" headerActions={<FToggle label="Ativo" checked={form.is_active} disabled={saving||Boolean(editItem?.id&&monitoredServiceTypeIds.has(editItem.id))} onChange={is_active=>setForm(current=>({...current,is_active}))}/>} footer={<div className="flex justify-end gap-2"><BtnSecondary onClick={closeForm} disabled={saving}>Cancelar</BtnSecondary>{(editItem ? canEdit : canCreate) && <BtnPrimary onClick={save} loading={saving} loadingText="Salvando...">Salvar</BtnPrimary>}</div>} open={formOpen} onClose={closeForm} title={editItem ? "Editar tipo de atendimento" : "Novo tipo de atendimento"} description="Preencha os dados do tipo">
      <div className="space-y-5 p-5">
        {editItem?.id && monitoredServiceTypeIds.has(editItem.id) && <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-800">Este tipo é monitorado pela Union World. Nome, descrição, previsão e status ficam bloqueados; situações, SLA e opções de conclusão podem ser alterados.</div>}
        <AdminCard className="p-5 shadow-none"><div className="grid gap-4 md:grid-cols-2"><FInput label="Título" required disabled={saving || Boolean(editItem?.id && monitoredServiceTypeIds.has(editItem.id))} error={fieldErrors.title} value={form.title} onChange={(e: any) => { setFieldErrors(current => ({ ...current, title: undefined })); setForm({ ...form, title: e.target.value }); }} /><FIntegerInput label="Previsão em dias" disabled={saving || Boolean(editItem?.id && monitoredServiceTypeIds.has(editItem.id))} error={fieldErrors.forecast_days} value={form.forecast_days} onChange={(e: any) => { setFieldErrors(current => ({ ...current, forecast_days: undefined })); setForm({ ...form, forecast_days: e.target.value }); }} /><div className="md:col-span-2"><FTextarea label="Descrição" disabled={saving || Boolean(editItem?.id && monitoredServiceTypeIds.has(editItem.id))} value={form.description} onChange={(e: any) => setForm({ ...form, description: e.target.value })} rows={3} /></div></div></AdminCard>
        <AdminCard className="space-y-4 p-5 shadow-none">
          <FToggle label="Descarte de equipamento" description="Simplifica a OS para cliente, equipamento, situação e instituição de destino. Não utiliza orçamento, serviços ou financeiro."
            checked={form.is_disposal} disabled={saving}
            onChange={value => setForm(current => ({ ...current, is_disposal: value, quote_workflow_enabled: value ? false : current.quote_workflow_enabled, generates_warranty: value ? false : current.generates_warranty, enable_payment_proof_on_completion: value ? false : current.enable_payment_proof_on_completion, enable_delivery_evidence_on_completion: value ? false : current.enable_delivery_evidence_on_completion }))} />
          {!form.is_disposal && <>
          <div className="border-t border-border pt-4"><FToggle label="Habilitar fluxo de orçamento" description="As OS deste tipo seguem diagnóstico, proposta e aprovação. Apenas estes tipos podem iniciar retornos R1."
            checked={form.quote_workflow_enabled} disabled={saving}
            onChange={value => setForm(current => ({ ...current, quote_workflow_enabled: value, is_disposal: value ? false : current.is_disposal, generates_warranty: value ? current.generates_warranty : false }))} /></div>
          {form.quote_workflow_enabled && <div className="border-t border-border pt-4">
            <FToggle label="Gerar certificado de garantia"
              description="Ao concluir uma OS deste tipo, emitir um certificado de garantia. Se desativado, não haverá novo certificado nem retorno por garantia; será possível Reabrir OS com outro número."
              checked={form.generates_warranty} disabled={saving}
              onChange={value => setForm(current => ({ ...current, generates_warranty: value }))} />
          </div>}
          <div className="border-t border-border pt-4">
            <FToggle label="Cobrar pagamento do cliente"
              description="Desative para garantia de fabricante: cliente paga R$ 0,00, sem parcelas ou comprovante. No Financeiro, informe o valor que o parceiro deverá pagar antes de dar baixa."
              checked={form.charge_customer} disabled={saving}
              onChange={charge_customer => setForm(current => ({
                ...current, charge_customer,
                enable_payment_proof_on_completion: charge_customer && current.enable_payment_proof_on_completion,
              }))}/>
          </div>
          {form.charge_customer && <div className="border-t border-border pt-4"><FToggle label="Habilitar comprovante de pagamento"
            description="Exibe o campo de comprovante na conclusão das OS deste tipo. A obrigatoriedade é definida em Configurações da OS."
            checked={form.enable_payment_proof_on_completion} disabled={saving}
            onChange={value => setForm(current => ({ ...current, enable_payment_proof_on_completion: value }))} /></div>}
          <div className="border-t border-border pt-4"><FToggle label="Habilitar evidência de entrega"
            description="Exibe o campo de evidência de entrega na conclusão das OS deste tipo. A obrigatoriedade é definida em Configurações da OS."
            checked={form.enable_delivery_evidence_on_completion} disabled={saving}
            onChange={value => setForm(current => ({ ...current, enable_delivery_evidence_on_completion: value }))} /></div>
          </>}
          <div className="border-t border-border pt-4">
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1"><FSelect label="Parceiro padrão (opcional)" value={form.default_partner_id} loading={partnersQuery.isFetching} disabled={saving||creatingPartner}
                options={[{value:"",label:"Sem parceiro padrão"},...(form.default_partner_id&&!partnersQuery.data?.some(p=>p.id===form.default_partner_id)?[{value:form.default_partner_id,label:"Parceiro vinculado (indisponível)"}]:[]),...(partnersQuery.data||[]).map(p=>({value:p.id,label:p.name}))]}
                onChange={(e:any)=>setForm(current=>({...current,default_partner_id:e.target.value}))}/></div>
              {hasPermission("customers.create")&&activeOrganizationId&&<AdminButton type="button" ariaLabel="Cadastrar parceiro" title="Cadastrar parceiro" className="h-[42px] w-[42px] shrink-0 !p-0" disabled={saving||creatingPartner} onClick={()=>setCreatingPartner(true)}><Plus size={18}/></AdminButton>}
            </div>
            {partnersQuery.isError&&<p className="mt-1 text-xs text-destructive">Não foi possível consultar parceiros. <button type="button" className="underline" onClick={()=>void partnersQuery.refetch()}>Tentar novamente</button></p>}
            <p className="mt-1 text-xs text-muted-foreground">{form.is_disposal ? "A instituição será sugerida automaticamente na nova OS de descarte." : "Nas garantias sem cobrança do cliente, o parceiro será sugerido automaticamente em Contas a Receber."}</p>
          </div>
          {creatingPartner&&activeOrganizationId&&<SupplierQuickCreateDialog role="partner" defaultWarranty={warrantyOnly} organizationId={activeOrganizationId} onClose={()=>setCreatingPartner(false)} onCreated={partner=>{
            void partnersQuery.refetch().then(result=>{if(result.data?.some(p=>p.id===partner.id))setForm(current=>({...current,default_partner_id:partner.id}));else setToast({msg:"Parceiro criado. Verifique se está ativo e possui a modalidade necessária.",type:"error"});});
          }}/>}
        </AdminCard>
        <ServiceTypeSituationFlow key={editItem?.id||"new"} value={situationFlow} onChange={setSituationFlow} situations={situations} companyAutomatic={companySettings.data?.automatic_order_situations===true} quote={form.quote_workflow_enabled} disposal={form.is_disposal} disabled={saving||companySettings.isPending||companySettings.isError} canCreate={hasPermission("situations.create")} slaLinks={form.selectedSituations} onLinkSla={canManageSla?id=>setForm(current=>current.selectedSituations.some(link=>link.situation_id===id)?current:{...current,selectedSituations:[...current.selectedSituations,{situation_id:id,use_default_hours:true,sla_hours:""}]}):undefined} onReload={async()=>{const result=await configurationQuery.refetch();if(result.error)throw result.error;void queryClient.invalidateQueries({queryKey:queryKeys.orderSituations.all});return result.data?.situations||[];}}/>
        <AdminCard className={canManageSla ? "p-5 shadow-none" : "p-5 opacity-60 shadow-none"}><div className="mb-4"><p className="text-sm font-bold text-[#0d1b2e]">Situações e SLA</p><p className="mt-1 break-words text-xs leading-relaxed text-[#5a6a82]">Selecione as situações manuais permitidas e configure prazos de SLA, inclusive para situações automáticas vinculadas acima.</p>{!canManageSla && <p className="mt-1 text-xs font-semibold text-amber-700">Sem permissão para alterar o SLA.</p>}{fieldErrors.situations && <p className="mt-2 text-[11px] font-semibold text-red-600">{fieldErrors.situations}</p>}</div><div className="columns-1 gap-3 sm:columns-2">{situations.map(situation => { const selected = form.selectedSituations.find(item => item.situation_id === situation.id); const defaultHours = Number(situation.hours); const hasDefaultHours = Number.isFinite(defaultHours) && defaultHours > 0; return <AdminCard key={situation.id} className="mb-3 w-full break-inside-avoid bg-[#f8fafc] p-3 shadow-none"><label className="flex cursor-default items-center gap-2 text-sm font-semibold text-[#0d1b2e]"><Checkbox disabled={!canManageSla || saving} checked={Boolean(selected)} onCheckedChange={checked => canManageSla && !saving && setForm(current => ({ ...current, selectedSituations: checked === true ? [...current.selectedSituations, { situation_id: situation.id, use_default_hours: hasDefaultHours, sla_hours: "" }] : current.selectedSituations.filter(item => item.situation_id !== situation.id) }))} /><span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: situation.color || "#0057e7" }} /><span className="min-w-0 break-words">{situation.name}</span>{hasDefaultHours && <span className="text-xs font-normal text-[#5a6a82]">({formatDurationHours(defaultHours)})</span>}</label>{!hasDefaultHours && <p className="ml-6 mt-1 break-words text-xs text-amber-700">Esta situação não possui horas padrão</p>}{selected && <div className="ml-6 mt-3 space-y-2 text-xs text-[#0d1b2e]"><p className="font-bold">Horas:</p><RadioGroup disabled={!canManageSla || saving} value={selected.use_default_hours ? "default" : "custom"} onValueChange={value => canManageSla && !saving && setForm(current => ({ ...current, selectedSituations: current.selectedSituations.map(item => item.situation_id === situation.id ? { ...item, use_default_hours: value === "default", ...(value === "default" ? { sla_hours: "" } : {}) } : item) }))} className="gap-2"><label className="flex cursor-default items-center gap-2"><RadioGroupItem value="default" disabled={!hasDefaultHours || !canManageSla || saving} /> Manter padrão ({hasDefaultHours ? formatDurationHours(defaultHours) : "—"})</label><label className="flex cursor-default items-center gap-2"><RadioGroupItem value="custom" disabled={!canManageSla || saving} /> Definir novo prazo</label></RadioGroup>{!selected.use_default_hours && <FHoursInput label="Prazo em horas" placeholder="00:00" disabled={!canManageSla || saving} error={fieldErrors.sla?.[situation.id]} value={selected.sla_hours} onChange={(e: any) => canManageSla && !saving && setForm(current => ({ ...current, selectedSituations: current.selectedSituations.map(item => item.situation_id === situation.id ? { ...item, sla_hours: e.target.value } : item) }))} />}</div>}</AdminCard>; })}</div></AdminCard>

      </div>
      
    </AdminDialog>
  </div>;
}