import { OperationPreparing } from "@/shared/ui/admin/AdminFeedback";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { initialPageSize, ADMIN_PAGE_SIZE_STORAGE_KEY, DEFAULT_ADMIN_PAGE_SIZE_OPTIONS } from "@/shared/domain/pagination-preferences";
import { TopTableScrollbar } from "@/shared/ui/admin/TopTableScrollbar";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Edit2, List, Trash2 } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { queryKeys } from "@/infrastructure/query/query-keys";
import { REFERENCE_DATA_CACHE_TIME } from "@/infrastructure/query/query-client";
import { AdminCard, AdminIconButton, AdminDialog, BtnPrimary, BtnSecondary, OperationPageHeader } from "@/shared/ui/admin/AdminLayout";
import { cn, formatDurationHours } from "@/shared/domain/formatters";
import { EmptyState, isHexColor, Toast } from "@/shared/ui/admin/AdminFeedback";
import { LinkedOrdersDeleteDialog } from "@/shared/ui/admin/LinkedOrdersDeleteDialog";
import { FHoursInput, FInput, FIntegerInput, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { generateUniqueSlug } from "@/shared/infrastructure/unique-slug.repository";
import { createOrderSituation, deleteOrderSituation, listOrderSituations, updateOrderSituation } from "../infrastructure/order-situations.repository";
import { listOrdersUsingSituation, type LinkedServiceOrder } from "@/features/orders/infrastructure/linked-orders.repository";

type OSSituationsViewProps = {
  onBack: () => void;
  routeResourceId?: string | null;
  routeSubpage?: string | null;
  onRouteChange?: (resourceId: string | null, subpage?: string | null) => void;
};

export function OSSituationsView({ onBack, routeResourceId, routeSubpage, onRouteChange }: OSSituationsViewProps) {
  const { hasPermission } = useAuth();
  const canView = hasPermission("situations.view");
  const canViewTable = hasPermission("situations.table.view");
  const canCreate = hasPermission("situations.create");
  const canEdit = hasPermission("situations.edit");
  const canDelete = hasPermission("situations.delete");
  const showSortOrder = hasPermission("situations.table.sort_order");
  const showSituation = hasPermission("situations.table.situation");
  const showSla = hasPermission("situations.table.sla");
  const showStatus = hasPermission("situations.table.status");
  const showActions = hasPermission("situations.table.actions");
  const queryClient = useQueryClient();
  const situationsQuery = useQuery({ queryKey: queryKeys.orderSituations.lists(), queryFn: listOrderSituations, enabled: canView && (canViewTable || canCreate || canEdit), staleTime: REFERENCE_DATA_CACHE_TIME, gcTime: REFERENCE_DATA_CACHE_TIME });
  const items = situationsQuery.data ?? [];
  const loading = situationsQuery.isPending;
  const [editItem, setEditItem] = useState<any>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [form, setForm] = useState({ name: "", color: "", hours: "", is_active: true, sort_order: 0 });
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; color?: string; hours?: string; sort_order?: string }>({});
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<any>(null);
  const [linkedOrders, setLinkedOrders] = useState<LinkedServiceOrder[]>([]);
  const [linkedOrdersLoading, setLinkedOrdersLoading] = useState(false);
  const [linkedOrdersError, setLinkedOrdersError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" } | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => initialPageSize(DEFAULT_ADMIN_PAGE_SIZE_OPTIONS, ADMIN_PAGE_SIZE_STORAGE_KEY, 5));

  useEffect(() => { if (situationsQuery.error) setToast({ msg: `Erro ao carregar situações: ${systemErrorMessage(situationsQuery.error)}`, type: "error" }); }, [situationsQuery.error]);
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedItems = items.slice(0, safePage * pageSize);
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.orderSituations.all });

  const openNew = () => { if (!canCreate) return; setEditItem(null); setFieldErrors({}); setForm({ name: "", color: "", hours: "", is_active: true, sort_order: items.length }); setDrawerOpen(true); };
  const openEdit = (item: any) => { if (!canEdit) return; setEditItem(item); setFieldErrors({}); setForm({ name: item.name || "", color: item.color || "", hours: item.hours == null ? "" : String(item.hours), is_active: item.is_active, sort_order: item.sort_order }); setDrawerOpen(true); };
  const closeEditor = () => { if (saving) return; setDrawerOpen(false); if (routeResourceId) onRouteChange?.(null, null); };
  const openNewPage = () => canCreate && openNew();
  const openEditPage = (item: any) => canEdit && openEdit(item);

  useEffect(() => {
    if (!routeResourceId) return;
    if (routeResourceId === "new") { if (canCreate && (!drawerOpen || editItem)) openNew(); return; }
    if (routeSubpage !== "edit" || !canEdit || editItem?.id === routeResourceId) return;
    const item = items.find(entry => entry.id === routeResourceId);
    if (item) openEdit(item);
  }, [routeResourceId, routeSubpage, items, drawerOpen, editItem?.id, canCreate, canEdit]);

  const save = async () => {
    if (!(editItem ? canEdit : canCreate)) return;
    const nextErrors: typeof fieldErrors = {};
    if (!form.name.trim()) nextErrors.name = "Informe o nome da situação.";
    if (form.color && !isHexColor(form.color)) nextErrors.color = "Informe uma cor HEX válida no formato #RRGGBB.";
    if (form.hours !== "" && (!Number.isFinite(Number(form.hours)) || Number(form.hours) < 0)) nextErrors.hours = "Informe um prazo de SLA válido.";
    if (!Number.isInteger(Number(form.sort_order)) || Number(form.sort_order) < 0) nextErrors.sort_order = "A ordem de exibição deve ser um número inteiro maior ou igual a zero.";
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    setSaving(true);
    try {
      const slug = editItem?.automation_key || (editItem?.name === form.name.trim() && editItem?.slug)
        ? editItem.slug
        : await generateUniqueSlug("os_situations", form.name, editItem?.id);
      const payload = { name: form.name.trim(), slug, color: form.color.trim().toUpperCase() || null, hours: form.hours === "" ? null : Number(form.hours), is_active: editItem?.automation_key ? true : form.is_active, sort_order: Number(form.sort_order) };
      if (editItem && Object.entries(payload).every(([key, value]) => JSON.stringify(value ?? null) === JSON.stringify(editItem[key] ?? null))) {
        setDrawerOpen(false); if (routeResourceId) onRouteChange?.(null, null); setToast({ msg: "Nenhuma alteração necessária.", type: "success" });
        return;
      }
      if (editItem) await updateOrderSituation(editItem.id, payload); else await createOrderSituation(payload);
      setDrawerOpen(false); if (routeResourceId) onRouteChange?.(null, null); setToast({ msg: editItem ? "Situação atualizada." : "Situação criada.", type: "success" }); void refresh();
    } catch (error) { setToast({ msg: `Erro ao salvar situação: ${systemErrorMessage(error, "Erro desconhecido")}`, type: "error" }); }
    finally { setSaving(false); }
  };
  const loadLinkedOrders = async (id: string) => {
    setLinkedOrdersLoading(true);
    setLinkedOrdersError(null);
    try {
      setLinkedOrders(await listOrdersUsingSituation(id));
    } catch (error) {
      setLinkedOrdersError(`Não foi possível verificar as OS vinculadas: ${systemErrorMessage(error)}`);
    } finally {
      setLinkedOrdersLoading(false);
    }
  };
  const requestDelete = (item: any) => {
    if (!canDelete || item.automation_key) return;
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
      await deleteOrderSituation(id);
      closeDelete();
      setToast({ msg: "Situação excluída.", type: "success" });
      void refresh();
    } catch (error) {
      setToast({ msg: `Não foi possível remover a situação: ${systemErrorMessage(error)}`, type: "error" });
      await loadLinkedOrders(id);
    }
  };

  if (!canView) return null;
  return <div className="min-w-0 space-y-5">
    {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
    {deleteTarget && <LinkedOrdersDeleteDialog entityLabel="situação" entityName={deleteTarget.name || ""} orders={linkedOrders} loading={linkedOrdersLoading} error={linkedOrdersError} onRefresh={() => loadLinkedOrders(deleteTarget.id)} onDelete={() => remove(deleteTarget.id)} onCancel={closeDelete} onOpenOrder={openLinkedOrder} />}
    {<><OperationPageHeader title="Situações da OS" subtitle="Etapas de progresso das ordens de serviço" onBack={onBack} actions={canCreate && <BtnPrimary onClick={openNewPage}>Novo</BtnPrimary>} />
    {canViewTable && <AdminProgressiveTable loadedCount={pagedItems.length} totalCount={items.length} countLabel="situações" hasActiveFilters={false} hasMore={safePage < totalPages} loadingMore={false} onLoadMore={() => setPage(p => Math.min(p + 1, totalPages))} onRetry={() => undefined}>{loading ? <OperationPreparing text="Preparando situações da OS..." /> : items.length === 0 ? <EmptyState icon={List} title="Nenhuma situação" message="Crie situações para acompanhar as etapas das OS." /> : <><div className="overflow-x-auto"><TopTableScrollbar /><table className="min-w-[660px]"><thead><tr>{showSortOrder && <th className="text-left">Ordem</th>}{showSituation && <th className="text-left">Situação</th>}{showSla && <th className="text-left">Prazo</th>}{showStatus && <th className="text-left">Status</th>}{showActions && <th className="text-right">Ações</th>}</tr></thead><tbody>{pagedItems.map(item => <tr key={item.id}>{showSortOrder && <td className="font-mono text-xs text-[#5a6a82]">{item.sort_order}</td>}{showSituation && <td><div className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: item.color || "#0057e7" }} /><span className="font-semibold text-[#0d1b2e]">{item.name}</span>{item.automation_key && <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">Automática</span>}</div></td>}{showSla && <td className="text-xs text-[#5a6a82]">{item.hours == null ? "Não informado" : formatDurationHours(item.hours)}</td>}{showStatus && <td><span className={cn("rounded-full px-2 py-0.5 text-[10px] font-bold", item.is_active ? "bg-green-100 text-green-700" : "bg-[#f5f7fa] text-[#5a6a82]")}>{item.is_active ? "Ativa" : "Inativa"}</span></td>}{showActions && <td><div className="flex justify-end gap-1">{canEdit && <AdminIconButton ariaLabel="Editar situação" title="Editar" onClick={() => openEditPage(item)}><Edit2 size={14} /></AdminIconButton>}{canDelete && !item.automation_key && <AdminIconButton ariaLabel="Excluir situação" title="Excluir" variant="danger" onClick={() => requestDelete(item)}><Trash2 size={14} /></AdminIconButton>}</div></td>}</tr>)}</tbody></table></div></>}</AdminProgressiveTable>}</>}
    {routeResourceId && !drawerOpen && <OperationPreparing text="Preparando situações da OS..." />}
    {drawerOpen && <AdminDialog className="max-w-lg" footer={<div className="flex justify-end gap-2"><BtnSecondary onClick={closeEditor} disabled={saving}>Cancelar</BtnSecondary>{(editItem ? canEdit : canCreate) && <BtnPrimary onClick={save} loading={saving} loadingText="Salvando...">Salvar</BtnPrimary>}</div>} open={true} onClose={closeEditor} title={editItem ? "Editar situação" : "Nova situação"}><div className="space-y-4 p-4 sm:p-5"><FInput label="Nome" disabled={saving} error={fieldErrors.name} value={form.name} required onChange={(e: any) => { setFieldErrors(current => ({ ...current, name: undefined })); setForm({ ...form, name: e.target.value }); }} /><FInput label="Cor" type="color" disabled={saving} error={fieldErrors.color} value={form.color || "#0057e7"} onChange={(e: any) => { setFieldErrors(current => ({ ...current, color: undefined })); setForm({ ...form, color: e.target.value }); }} /><FHoursInput label="Horas" disabled={saving} error={fieldErrors.hours} value={form.hours} onChange={(e: any) => { setFieldErrors(current => ({ ...current, hours: undefined })); setForm({ ...form, hours: e.target.value }); }} /><FIntegerInput label="Ordem de exibição" disabled={saving} error={fieldErrors.sort_order} value={form.sort_order} onChange={(e: any) => { setFieldErrors(current => ({ ...current, sort_order: undefined })); setForm({ ...form, sort_order: Number(e.target.value || 0) }); }} /><FToggle label="Situação ativa" disabled={saving || Boolean(editItem?.automation_key)} checked={form.is_active} onChange={is_active => setForm({ ...form, is_active })} /></div></AdminDialog>}
  </div>;
}
