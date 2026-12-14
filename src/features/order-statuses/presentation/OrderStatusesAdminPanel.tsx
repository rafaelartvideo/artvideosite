import { OperationPreparing } from "@/shared/ui/admin/AdminFeedback";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { initialPageSize, ADMIN_PAGE_SIZE_STORAGE_KEY, DEFAULT_ADMIN_PAGE_SIZE_OPTIONS } from "@/shared/domain/pagination-preferences";
import { TopTableScrollbar } from "@/shared/ui/admin/TopTableScrollbar";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle, Edit2, Plus, Trash2 } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { AdminBackContext } from "@/features/admin-shell/application/AdminNavigationContext";
import { queryKeys } from "@/infrastructure/query/query-keys";
import { REFERENCE_DATA_CACHE_TIME } from "@/infrastructure/query/query-client";
import { deleteOrderStatus, listOrderStatuses, saveOrderStatus } from "../infrastructure/order-statuses.repository";
import { AdminButton, AdminCard, AdminIconButton, AdminPage, OperationActionFooter, BtnPrimary, BtnSecondary, OperationPageHeader } from "@/shared/ui/admin/AdminLayout";
import { ConfirmDialog, EmptyState, Toast } from "@/shared/ui/admin/AdminFeedback";
import { FInput, FIntegerInput } from "@/shared/ui/admin/AdminFormControls";

type OrderStatusesAdminPanelProps = {
  onBack: () => void;
  routeResourceId?: string | null;
  routeSubpage?: string | null;
  onRouteChange?: (resourceId: string | null, subpage?: string | null) => void;
};

export function OrderStatusesAdminPanel(props: OrderStatusesAdminPanelProps) {
  const { hasPermission } = useAuth();
  if (!hasPermission("order_statuses.view")) return null;
  return <AdminBackContext.Provider value={props.onBack}><OrderStatusesAdminPanelContent {...props} /></AdminBackContext.Provider>;
}

function OrderStatusesAdminPanelContent({ routeResourceId, routeSubpage, onRouteChange }: OrderStatusesAdminPanelProps) {
  const { hasPermission } = useAuth();
  const canViewTable = hasPermission("order_statuses.table.view");
  const canCreate = hasPermission("order_statuses.create");
  const canEdit = hasPermission("order_statuses.edit");
  const canDelete = hasPermission("order_statuses.delete");
  const showStatus = hasPermission("order_statuses.table.status");
  const showColor = hasPermission("order_statuses.table.color");
  const showSortOrder = hasPermission("order_statuses.table.sort_order");
  const showActions = hasPermission("order_statuses.table.actions");
  const queryClient = useQueryClient();
  const statusesQuery = useQuery({ queryKey: queryKeys.orderStatuses.lists(), queryFn: listOrderStatuses, enabled: canViewTable || canCreate || canEdit, staleTime: REFERENCE_DATA_CACHE_TIME, gcTime: REFERENCE_DATA_CACHE_TIME });
  const items = statusesQuery.data ?? [];
  const loading = statusesQuery.isPending;
  const [formOpen, setFormOpen] = useState(false);
  const [editItem, setEditItem] = useState<any>(null);
  const [form, setForm] = useState({ name: "", color: "#1032DC", sort_order: "0" });
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; color?: string; sort_order?: string }>({});
  const [saving, setSaving] = useState(false);
  const [delId, setDelId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" } | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => initialPageSize(DEFAULT_ADMIN_PAGE_SIZE_OPTIONS, ADMIN_PAGE_SIZE_STORAGE_KEY, 5));

  useEffect(() => { if (statusesQuery.error) setToast({ msg: `Erro ao carregar status: ${systemErrorMessage(statusesQuery.error)}`, type: "error" }); }, [statusesQuery.error]);
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedItems = items.slice(0, safePage * pageSize);
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.orderStatuses.all });
  const openNew = () => { if (!canCreate) return; setEditItem(null); setFieldErrors({}); setForm({ name: "", color: "#1032DC", sort_order: String(items.length) }); setFormOpen(true); };
  const openEdit = (item: any) => { if (!canEdit) return; setEditItem(item); setFieldErrors({}); setForm({ name: item.name || "", color: item.color || "#1032DC", sort_order: String(item.sort_order ?? 0) }); setFormOpen(true); };
  const closeForm = () => { if (saving) return; setFormOpen(false); onRouteChange?.(null, null); };
  const openNewPage = () => canCreate && (onRouteChange ? onRouteChange("new", null) : openNew());
  const openEditPage = (item: any) => canEdit && (onRouteChange ? onRouteChange(item.id, "edit") : openEdit(item));

  useEffect(() => {
    if (!routeResourceId) { if (formOpen) setFormOpen(false); return; }
    if (routeResourceId === "new") { if (canCreate && (!formOpen || editItem)) openNew(); return; }
    if (routeSubpage !== "edit" || !canEdit || editItem?.id === routeResourceId) return;
    const item = items.find(entry => entry.id === routeResourceId);
    if (item) openEdit(item);
  }, [routeResourceId, routeSubpage, items, formOpen, editItem?.id, canCreate, canEdit]);

  const save = async () => {
    if (!(editItem ? canEdit : canCreate)) return;
    const sortOrder = Number(form.sort_order);
    const nextErrors: typeof fieldErrors = {};
    if (!form.name.trim()) nextErrors.name = "Informe o nome do status.";
    if (!isHexColor(form.color)) nextErrors.color = "Informe uma cor HEX válida no formato #RRGGBB.";
    if (!Number.isInteger(sortOrder) || sortOrder < 0) nextErrors.sort_order = "A ordem deve ser um número inteiro e não negativo.";
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    setSaving(true);
    try {
      await saveOrderStatus({ name: form.name.trim(), color: form.color.trim().toUpperCase(), sort_order: sortOrder }, editItem?.id);
      setFormOpen(false); onRouteChange?.(null, null); setToast({ msg: editItem ? "Status atualizado." : "Status criado.", type: "success" }); void refresh();
    } catch (error) { setToast({ msg: `Erro ao salvar status: ${systemErrorMessage(error)}`, type: "error" }); }
    finally { setSaving(false); }
  };
  const remove = async (id: string) => { if (!canDelete) return; try { await deleteOrderStatus(id); void refresh(); } catch (error) { setToast({ msg: `Não foi possível excluir: ${systemErrorMessage(error)}`, type: "error" }); } };

  return <div className="min-w-0 space-y-5">
    {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
    {delId && <ConfirmDialog message="Excluir este status? O histórico relacionado pode impedir a exclusão." onConfirm={() => remove(delId).finally(() => setDelId(null))} onCancel={() => setDelId(null)} />}
    {!routeResourceId && <><OperationPageHeader onBack={onBack} title="Status da OS" subtitle="Status principais utilizados pelas ordens de serviço" actions={canCreate ? <AdminButton onClick={openNewPage} className="text-xs"><Plus size={15} /> Novo status</AdminButton> : null} />
    {canViewTable && <AdminProgressiveTable loadedCount={pagedItems.length} totalCount={items.length} countLabel="status" hasActiveFilters={false} hasMore={safePage < totalPages} loadingMore={false} onLoadMore={() => setPage(p => Math.min(p + 1, totalPages))} onRetry={() => undefined}>{loading ? <OperationPreparing text="Preparando status da OS..." /> : items.length === 0 ? <EmptyState icon={CheckCircle} title="Nenhum status cadastrado" message="Cadastre o primeiro status da OS." onAdd={canCreate ? openNewPage : undefined} addLabel="Novo status" /> : <><div className="overflow-x-auto"><TopTableScrollbar /><table className="min-w-[560px]"><thead><tr>{showStatus && <th className="text-left">Status</th>}{showColor && <th className="text-left">Cor</th>}{showSortOrder && <th className="text-left">Ordem</th>}{showActions && <th className="text-right">Ações</th>}</tr></thead><tbody>{pagedItems.map(item => <tr key={item.id}>{showStatus && <td><div className="flex items-center gap-3"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: item.color || "#1032DC" }} /><span className="font-bold text-[#0d1b2e]">{item.name}</span></div></td>}{showColor && <td className="font-mono text-xs text-[#5a6a82]">{item.color || "#1032DC"}</td>}{showSortOrder && <td className="text-xs text-[#5a6a82]">{item.sort_order}</td>}{showActions && <td><div className="flex justify-end gap-1">{canEdit && <AdminIconButton ariaLabel="Editar status" title="Editar" onClick={() => openEditPage(item)}><Edit2 size={14} /></AdminIconButton>}{canDelete && <AdminIconButton ariaLabel="Excluir status" title="Excluir" variant="danger" onClick={() => setDelId(item.id)}><Trash2 size={14} /></AdminIconButton>}</div></td>}</tr>)}</tbody></table></div></>}</AdminProgressiveTable>}</>}
    {routeResourceId && !formOpen && <OperationPreparing text="Preparando status da OS..." />}
    <AdminPage open={formOpen} onClose={closeForm} breadcrumb="Operação > Status da OS" title={editItem ? "Editar status" : "Novo status"} subtitle="Configure o status da OS"><div className="space-y-4 p-4 sm:p-5"><FInput label="Nome" required disabled={saving} error={fieldErrors.name} value={form.name} onChange={(e: any) => { setFieldErrors(current => ({ ...current, name: undefined })); setForm({ ...form, name: e.target.value }); }} /><FInput label="Cor" type="color" disabled={saving} error={fieldErrors.color} value={form.color} onChange={(e: any) => { setFieldErrors(current => ({ ...current, color: undefined })); setForm({ ...form, color: e.target.value }); }} /><FIntegerInput label="Ordem" disabled={saving} error={fieldErrors.sort_order} value={form.sort_order} onChange={(e: any) => { setFieldErrors(current => ({ ...current, sort_order: undefined })); setForm({ ...form, sort_order: e.target.value }); }} /></div><OperationActionFooter className="justify-end"><BtnSecondary onClick={closeForm} disabled={saving}>Cancelar</BtnSecondary>{(editItem ? canEdit : canCreate) && <BtnPrimary onClick={save} loading={saving} loadingText="Salvando...">Salvar</BtnPrimary>}</OperationActionFooter></AdminPage>
  </div>;
}

function isHexColor(value: string) { return /^#[0-9A-Fa-f]{6}$/.test(value.trim()); }
