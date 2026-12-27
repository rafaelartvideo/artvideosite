import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { initialPageSize, ADMIN_PAGE_SIZE_STORAGE_KEY, DEFAULT_ADMIN_PAGE_SIZE_OPTIONS } from "@/shared/domain/pagination-preferences";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { useEffect, useState } from "react";
import { getArtVideoOrganizationId } from "@/lib/organization-identity";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Edit2, Tag, Trash2 } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { queryKeys } from "@/infrastructure/query/query-keys";
import { REFERENCE_DATA_CACHE_TIME } from "@/infrastructure/query/query-client";
import { deleteBrand, listBrands, saveBrand, setBrandActive } from "../infrastructure/brands.repository";
import { AdminButton, AdminCard, AdminIconButton, AdminPage, AdminStickyToolbar, BtnPrimary, BtnSecondary, PageHeader, Section } from "@/shared/ui/admin/AdminLayout";
import { AdminActiveStateButton } from "@/shared/ui/admin/AdminActiveStateButton";
import { BrandAdminLogo, ImageUpload } from "@/shared/ui/admin/AdminMedia";
import { cn } from "@/shared/domain/formatters";
import { StableQuerySubtitle, ConfirmDialog, EmptyState, LoadingState, StatusBadge, Toast } from "@/shared/ui/admin/AdminFeedback";
import { FInput, FIntegerInput, FTextarea, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { generateUniqueSlug } from "@/shared/infrastructure/unique-slug.repository";

export function TabBrands({ onBack, routeResourceId, routeSubpage, onRouteChange }: { onBack: () => void; routeResourceId?: string | null; routeSubpage?: string | null; onRouteChange?: (resourceId: string | null, subpage?: string | null) => void }) {
  const { hasPermission } = useAuth();
  const canViewTable = hasPermission("brands.table.view");
  const canViewDetails = hasPermission("brands.details.view");
  const canCreate = hasPermission("brands.create");
  const canEdit = hasPermission("brands.update");
  const canDelete = hasPermission("brands.delete");
  const canToggleActive = hasPermission("brands.toggle_active");
  const queryClient = useQueryClient();
  const mediaOrganizationQuery = useQuery({
    queryKey: ["organization", "artvideo-id"],
    queryFn: getArtVideoOrganizationId,
    staleTime: Infinity,
  });
  const brandsQuery = useQuery({ queryKey: queryKeys.catalog.brands(), queryFn: listBrands, enabled: canViewTable || canViewDetails || canCreate || canEdit, staleTime: REFERENCE_DATA_CACHE_TIME, gcTime: REFERENCE_DATA_CACHE_TIME });
  const brands = brandsQuery.data ?? [];
  const loading = brandsQuery.isPending;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editItem, setEditItem] = useState<any>(null);
  const [delId, setDelId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" } | null>(null);
  const [form, setForm] = useState({ name: "", description: "", logo_media_id: "", website_url: "", is_active: true, sort_order: "0" });
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; website_url?: string; sort_order?: string }>({});
  const [saving, setSaving] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => initialPageSize(DEFAULT_ADMIN_PAGE_SIZE_OPTIONS, ADMIN_PAGE_SIZE_STORAGE_KEY, 5));

  useEffect(() => { if (brandsQuery.error) setToast({ msg: `Erro ao carregar marcas: ${systemErrorMessage(brandsQuery.error)}`, type: "error" }); }, [brandsQuery.error]);
  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: queryKeys.catalog.all }), queryClient.invalidateQueries({ queryKey: queryKeys.publicSite.brands() })]);
  const openNew = () => { if (!canCreate) return; setFieldErrors({}); setForm({ name: "", description: "", logo_media_id: "", website_url: "", is_active: true, sort_order: "0" }); setEditItem(null); setDrawerOpen(true); };
  const openEdit = (b: any) => { if (!(canViewDetails && canEdit)) return; setFieldErrors({}); setForm({ name: b.name || "", description: b.description || "", logo_media_id: b.logo_media_id || "", website_url: b.website_url || "", is_active: b.is_active ?? true, sort_order: String(b.sort_order ?? 0) }); setEditItem(b); setDrawerOpen(true); };
  const closeEditor = () => { if (saving) return; setDrawerOpen(false); onRouteChange?.(null, null); };
  const openNewPage = () => canCreate && (onRouteChange ? onRouteChange("new", null) : openNew());
  const openEditPage = (item: any) => canViewDetails && canEdit && (onRouteChange ? onRouteChange(item.id, "edit") : openEdit(item));

  useEffect(() => {
    if (!routeResourceId) { if (drawerOpen) setDrawerOpen(false); return; }
    if (routeResourceId === "new") { if (canCreate && (!drawerOpen || editItem)) openNew(); return; }
    if (!canViewDetails || !canEdit || routeSubpage !== "edit" || editItem?.id === routeResourceId) return;
    const item = brands.find((entry: any) => entry.id === routeResourceId); if (item) openEdit(item);
  }, [routeResourceId, routeSubpage, brands, drawerOpen, editItem?.id, canCreate, canViewDetails, canEdit]);

  const handleSave = async () => {
    if (!(editItem ? canEdit : canCreate)) return;
    const sortOrder = Number(form.sort_order);
    const website = form.website_url.trim();
    const nextErrors: typeof fieldErrors = {};
    if (!form.name.trim()) nextErrors.name = "Nome da marca é obrigatório.";
    if (!Number.isInteger(sortOrder) || sortOrder < 0) nextErrors.sort_order = "A ordem deve ser um número inteiro e não negativo.";
    if (website && !/^https?:\/\//i.test(website)) nextErrors.website_url = "Informe um site válido começando com http:// ou https://.";
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    setSaving(true);
    try {
      const finalSlug = editItem?.name === form.name.trim() && editItem?.slug
        ? editItem.slug
        : await generateUniqueSlug("brands", form.name, editItem?.id);
      const payload = { ...form, sort_order: sortOrder, name: form.name.trim(), slug: finalSlug, logo_media_id: form.logo_media_id || null, website_url: website || null, description: form.description.trim() || null };
      // Não notificar ou gravar quando nenhum campo mudou.
      if (editItem && Object.entries(payload).every(([key, value]) => JSON.stringify(value ?? null) === JSON.stringify(editItem[key] ?? null))) {
        setDrawerOpen(false); onRouteChange?.(null, null); setToast({ msg: "Nenhuma alteração necessária.", type: "success" });
        return;
      }
      await saveBrand(payload, editItem?.id);
      setDrawerOpen(false); onRouteChange?.(null, null); setToast({ msg: editItem ? "Marca atualizada!" : "Marca criada!", type: "success" }); void refresh();
    } catch (error) { setToast({ msg: `Erro ao salvar marca: ${systemErrorMessage(error)}`, type: "error" }); }
    finally { setSaving(false); }
  };
  const handleDelete = async (id: string) => { if (!canDelete) return; try { await deleteBrand(id); setDelId(null); setToast({ msg: "Marca excluída.", type: "success" }); void refresh(); } catch (error) { setToast({ msg: `Erro ao excluir marca: ${systemErrorMessage(error)}`, type: "error" }); } };
  const toggleActive = async (brand: any) => { if (!canToggleActive) return; const nextActive = !brand.is_active; try { await setBrandActive(brand.id, nextActive); queryClient.setQueryData(queryKeys.catalog.brands(), (current: any[] | undefined) => (current ?? []).map(item => item.id === brand.id ? { ...item, is_active: nextActive } : item)); setToast({ msg: "Status atualizado!", type: "success" }); void refresh(); } catch (error) { setToast({ msg: `Erro ao atualizar marca: ${systemErrorMessage(error)}`, type: "error" }); } };

  const totalPages = Math.max(1, Math.ceil(brands.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedBrands = [...brands].sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "pt-BR", { sensitivity: "base" }))
    .slice(0, safePage * pageSize);
  useEffect(() => { setPage(1); }, [brands.length]);
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);

  return <div className="space-y-5">
    {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
    {delId && <ConfirmDialog message="Excluir esta marca?" onConfirm={() => handleDelete(delId)} onCancel={() => setDelId(null)} />}
    {!routeResourceId && <>
      <PageHeader title="Marcas" subtitle={<StableQuerySubtitle loading={loading} text="Consultando quantidade de marcas...">{`${brands.length} marca${brands.length !== 1 ? "s" : ""}`}</StableQuerySubtitle>} />
      {canViewTable && <AdminProgressiveTable loadedCount={pagedBrands.length} totalCount={brands.length} countLabel="marcas" hasActiveFilters={false} hasMore={safePage < totalPages} loadingMore={false} onLoadMore={() => setPage(p => Math.min(p + 1, totalPages))} onRetry={() => undefined}>{loading ? <AdminWorkspaceSkeleton columns={4} rows={pageSize} variant="table" /> : brands.length === 0 ? <EmptyState icon={Tag} title="Nenhuma marca cadastrada" onAdd={canCreate ? openNewPage : undefined} addLabel="Nova marca" /> : <><div className="grid grid-cols-1 gap-3 p-3 xs:grid-cols-2 sm:grid-cols-3 md:p-5 lg:grid-cols-4">{pagedBrands.map(b => <AdminCard key={b.id} className={cn("flex min-w-0 flex-col items-center gap-3 p-3 transition-all hover:shadow-md sm:p-4", b.is_active ? "" : "bg-[#f8fafc] opacity-60")}><BrandAdminLogo mediaId={b.logo_media_id} name={b.name} /><div className="w-full min-w-0"><div className="space-y-2 text-left sm:hidden"><div className="min-w-0"><p className="text-[10px] font-bold uppercase tracking-wide text-[#8a96a8]">Marca</p><p className="truncate text-sm font-bold text-[#0d1b2e]">{b.name}</p></div><div className="min-w-0"><p className="text-[10px] font-bold uppercase tracking-wide text-[#8a96a8]">Status</p><div className="mt-1"><StatusBadge status={b.is_active ? "Ativo" : "Inativo"} /></div></div></div><div className="hidden min-w-0 text-center sm:block"><p className="truncate text-sm font-bold text-[#0d1b2e]">{b.name}</p><StatusBadge status={b.is_active ? "Ativo" : "Inativo"} /></div></div><div className="flex w-full justify-end gap-1">{canViewDetails && canEdit && <AdminIconButton ariaLabel="Editar marca" title="Editar" onClick={() => openEditPage(b)} className="h-9 w-9"><Edit2 size={14} /></AdminIconButton>}{canDelete && <AdminIconButton ariaLabel="Excluir marca" title="Excluir" variant="danger" onClick={() => setDelId(b.id)} className="h-9 w-9"><Trash2 size={14} /></AdminIconButton>}{canToggleActive && <AdminActiveStateButton active={b.is_active} entityLabel="marca" onClick={() => toggleActive(b)} className="h-9 w-9" iconSize={14} />}</div></AdminCard>)}</div></>}</AdminProgressiveTable>}
      <AdminStickyToolbar className="justify-between">
        <AdminButton variant="secondary" onClick={onBack}>Voltar</AdminButton>
        {canCreate && <AdminButton onClick={openNewPage}>Nova</AdminButton>}
      </AdminStickyToolbar>
    </>}
    {routeResourceId && !drawerOpen && <AdminCard className="p-8"><LoadingState /></AdminCard>}
    <AdminPage open={drawerOpen} onClose={closeEditor} breadcrumb="Marcas" title={editItem ? "Editar marca" : "Nova marca"} maxW="max-w-md"><div className="space-y-4 p-3 sm:p-5"><Section title="Informações"><div className="space-y-4"><FInput label="Nome da marca" value={form.name} required disabled={saving} error={fieldErrors.name} onChange={(e: any) => { setFieldErrors(current => ({ ...current, name: undefined })); setForm({ ...form, name: e.target.value }); }} placeholder="Ex: Samsung" /><FTextarea label="Descrição" value={form.description} disabled={saving} onChange={(e: any) => setForm({ ...form, description: e.target.value })} rows={2} /><FInput label="Site" type="url" placeholder="https://exemplo.com.br" value={form.website_url} disabled={saving} error={fieldErrors.website_url} onChange={(e: any) => { setFieldErrors(current => ({ ...current, website_url: undefined })); setForm({ ...form, website_url: e.target.value.trimStart() }); }} /><FToggle label="Marca ativa" checked={form.is_active} disabled={saving} onChange={v => setForm({ ...form, is_active: v })} /><FIntegerInput label="Ordem" value={form.sort_order} disabled={saving} error={fieldErrors.sort_order} onChange={(e: any) => { setFieldErrors(current => ({ ...current, sort_order: undefined })); setForm({ ...form, sort_order: e.target.value }); }} /></div></Section><Section title="Logo"><ImageUpload bucket="brand-images" organizationId={mediaOrganizationQuery.data} currentMediaId={form.logo_media_id}
  onUpload={mediaId => setForm(current => ({ ...current, logo_media_id: mediaId }))}
  canUpload={!saving && Boolean(mediaOrganizationQuery.data) && (editItem ? canEdit : canCreate)} label="Logo da marca" /></Section></div><div className="sticky bottom-0 grid grid-cols-2 gap-2 border-t border-[#0d1b2e]/8 bg-white px-3 py-3 sm:flex sm:justify-end sm:gap-3 sm:px-5 sm:py-4"><BtnSecondary onClick={closeEditor} disabled={saving} className="w-full sm:w-auto">Cancelar</BtnSecondary>{(editItem ? canEdit : canCreate) && <BtnPrimary onClick={handleSave} loading={saving} loadingText="Salvando..." className="w-full sm:w-auto">Salvar</BtnPrimary>}</div></AdminPage>
  </div>;
}
