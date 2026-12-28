import { OperationPreparing } from "@/shared/ui/admin/AdminFeedback";
import { TopTableScrollbar } from "@/shared/ui/admin/TopTableScrollbar";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { findIntroducedDuplicateNameIndices } from "../domain/equipment-name-conflicts.mjs";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Edit2, Plus, Settings2, Tags, Trash2, Wrench, ClipboardList } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { queryKeys } from "@/infrastructure/query/query-keys";
import { REFERENCE_DATA_CACHE_TIME } from "@/infrastructure/query/query-client";
import type { EquipmentCatalog, EquipmentDraft, EquipmentDraftModel, EquipmentTypeRow, TechnicalField } from "../domain/equipment";
import { createEquipmentBrandForTypes, loadEquipmentBrandDirectory, loadEquipmentCatalog, loadEquipmentServiceSettings, saveEquipmentBrandGroup, saveEquipmentHierarchy, saveTechnicalField, setEquipmentBrandGroupActive, setEquipmentTypeActive } from "../infrastructure/equipment.repository";
import type { EquipmentServiceSettings } from "../infrastructure/equipment.repository";
import { createGeneralService } from "@/features/general-services/infrastructure/general-services.repository";
import { listWarrantyOptions } from "@/features/orders/application/order-warranty";
import { EquipmentServiceCreate, EquipmentServiceSelector } from "./EquipmentServiceSelector";
import { brandKey, buildEquipmentBrandChoices, EquipmentBrandCreate, EquipmentBrandSelector, EquipmentBrandsDirectory, EquipmentModelCreate, EquipmentModelsSelector } from "./EquipmentBrands";
import {EquipmentTechnicalCatalog} from "./EquipmentTechnicalCatalog";
import { EquipmentChecklistSection } from "./EquipmentChecklistSection";
import { AdminButton, AdminCard, AdminDialog, AdminIconButton, BtnPrimary, BtnSecondary, OperationPageHeader, Section } from "@/shared/ui/admin/AdminLayout";
import { AdminSubsectionTabs } from "@/shared/ui/admin/AdminSubsectionTabs";
import { AdminActiveStateButton } from "@/shared/ui/admin/AdminActiveStateButton";

import { EmptyState, LoadingState, StatusBadge, Toast } from "@/shared/ui/admin/AdminFeedback";
import { FCurrencyInput, FDecimalInput, FInput, FSelect, FToggle, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { AdminInlineSearch, matchesAdminSearch } from "@/shared/ui/admin/AdminInlineSearch";
import { Checkbox } from "@/shared/ui/primitives/checkbox";
import { slugify } from "@/shared/domain/formatters";

type EquipmentAdminPanelProps = {
  onBack: () => void;
  routeResourceId?: string | null;
  routeSubpage?: string | null;
  onRouteChange?: (resourceId: string | null, subpage?: string | null) => void;
};

const normalizeCatalogName = brandKey;


export function EquipmentAdminPanel({ onBack, routeResourceId, routeSubpage, onRouteChange }: EquipmentAdminPanelProps) {
  const { hasPermission, activeOrganization, activeOrganizationId } = useAuth();
  const canView = hasPermission("equipment.view");
  const canViewTable = hasPermission("equipment.table.view");
  const canViewDetails = hasPermission("equipment.details.view");
  const canCreate = hasPermission("equipment.create");
  const canEdit = hasPermission("equipment.edit");
  const canToggleActive = hasPermission("equipment.toggle_active");
  const canDelete = hasPermission("equipment.delete");
  const canCreateGeneralService = hasPermission("general_services.create");
  const canViewFields = hasPermission("equipment.technical_fields.view");
  const canManageFields = hasPermission("equipment.technical_fields.manage");
  const showEquipment = hasPermission("equipment.table.equipment");
  const showBrands = hasPermission("equipment.table.brands");
  const showModels = hasPermission("equipment.table.models");
  const showStatus = hasPermission("equipment.table.status");
  const showActions = hasPermission("equipment.table.actions");
  const showFieldName = hasPermission("equipment.technical_fields.column.name");
  const showFieldStatus = hasPermission("equipment.technical_fields.column.status");
  const showFieldActions = hasPermission("equipment.technical_fields.column.actions");
  const queryClient = useQueryClient();
  const catalogQuery = useQuery({ queryKey: queryKeys.equipment.catalog(), queryFn: loadEquipmentCatalog, enabled: canView && (canViewTable || canViewDetails || canCreate || canEdit || canViewFields || canManageFields), staleTime: REFERENCE_DATA_CACHE_TIME, gcTime: REFERENCE_DATA_CACHE_TIME });
  const brandDirectoryQuery = useQuery({
    queryKey: ["equipment", "brand-directory", activeOrganizationId, activeOrganization?.is_platform_operator === true],
    queryFn: () => loadEquipmentBrandDirectory(activeOrganization?.is_platform_operator === true, hasPermission("platform.catalog.view")),
    enabled: Boolean(activeOrganizationId && canView && (canViewTable || canCreate || canEdit)),
    staleTime: REFERENCE_DATA_CACHE_TIME,
  });
  const equipmentServicesQuery = useQuery({
    queryKey: ["equipment", "service-settings", activeOrganizationId],
    queryFn: loadEquipmentServiceSettings,
    enabled: Boolean(activeOrganizationId && canView && (canViewTable || canViewDetails || canCreate || canEdit)),
    staleTime: REFERENCE_DATA_CACHE_TIME,
  });
  const warrantyOptionsQuery = useQuery({
    queryKey: ["equipment", "warranty-options", activeOrganizationId],
    queryFn: () => listWarrantyOptions(activeOrganizationId!),
    enabled: Boolean(activeOrganizationId && canView && (canViewDetails || canCreate || canEdit)),
    staleTime: REFERENCE_DATA_CACHE_TIME,
  });
  const serviceSettings = equipmentServicesQuery.data;
  const catalog = catalogQuery.data;
  const types = catalog?.types ?? [];
  const brands = catalog?.brands ?? [];
  const models = catalog?.models ?? [];
  const technicalFields = catalog?.technicalFields ?? [];
  const brandChoices = buildEquipmentBrandChoices(brands, brandDirectoryQuery.data ?? []);
  const [drafts, setDrafts] = useState<EquipmentDraft[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [activeArea, setActiveArea] = useState<"registered" | "fields" | "brands">(routeResourceId === "brands" ? "brands" : routeResourceId === "fields" || routeResourceId === "new-field" || routeSubpage === "field" ? "fields" : "registered");
  const [fieldFormOpen, setFieldFormOpen] = useState(false);
  const [brandFormOpen, setBrandFormOpen] = useState(false);
  const [brandName, setBrandName] = useState("");
  const [brandEquipmentIds, setBrandEquipmentIds] = useState<string[]>([]);
  const [editBrandEquipmentIds, setEditBrandEquipmentIds] = useState<string[]>([]);
  const [quickBrandIndex, setQuickBrandIndex] = useState<number | null>(null);
  const [quickBrandName, setQuickBrandName] = useState("");
  const [quickBrandError, setQuickBrandError] = useState("");
  const [editorSection, setEditorSection] = useState<"general" | "checklist" | "brands">("general");
  const [brandError, setBrandError] = useState("");
  const [savingBrand, setSavingBrand] = useState(false);
  const [editingBrandName, setEditingBrandName] = useState<string | null>(null);
  const [editedBrandName, setEditedBrandName] = useState("");
  const [editBrandError, setEditBrandError] = useState("");
  const [savingBrandEdit, setSavingBrandEdit] = useState(false);
  const [busyBrand, setBusyBrand] = useState<string | null>(null);
  const [serviceDraftIndex, setServiceDraftIndex] = useState<number | null>(null);
  const [serviceForm, setServiceForm] = useState({ name: "", price: "", noPrice: false, priceAtCompletion: false, maxDiscountPercentage: "", maxDiscountAmount: "" });
  const [serviceFormErrors, setServiceFormErrors] = useState<{ name?: string; price?: string; maxDiscountPercentage?: string; maxDiscountAmount?: string }>({});
  const [savingService, setSavingService] = useState(false);
  const [editingField, setEditingField] = useState<TechnicalField | null>(null);
  const [fieldForm, setFieldForm] = useState({ label: "", is_active: true, default_required: false, is_identifier: false });
  const [quickFieldNames, setQuickFieldNames] = useState<Record<number, string>>({});
  const [quickFieldErrors, setQuickFieldErrors] = useState<Record<number, string>>({});
  const [quickFieldBusy, setQuickFieldBusy] = useState<number | null>(null);
  const loading = catalogQuery.isPending;
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" } | null>(null);
  const [hierarchyErrors, setHierarchyErrors] = useState<Record<string, string>>({});
  const [fieldErrors, setFieldErrors] = useState<{ label?: string }>({});
  const [typePage, setTypePage] = useState(1);
  const [typePageSize, setTypePageSize] = useState(5);
  const [fieldPage, setFieldPage] = useState(1);
  const [fieldPageSize, setFieldPageSize] = useState(5);
  const [areaSearch, setAreaSearch] = useState({ registered: "", fields: "", brands: "" });
  const activeSearch = areaSearch[activeArea];
  const updateAreaSearch = (value: string) => {
    setAreaSearch(current => ({ ...current, [activeArea]: value }));
    if (activeArea === "registered") setTypePage(1);
    if (activeArea === "fields") setFieldPage(1);
  };
  useEffect(() => { if (brandDirectoryQuery.error) setToast({ msg: `Erro ao carregar marcas: ${systemErrorMessage(brandDirectoryQuery.error)}`, type: "error" }); }, [brandDirectoryQuery.error]);

  useEffect(() => { if (catalogQuery.error) setToast({ msg: `Erro ao carregar equipamentos: ${systemErrorMessage(catalogQuery.error)}`, type: "error" }); }, [catalogQuery.error]);
  useEffect(() => { if (activeArea === "fields" && !canViewFields) setActiveArea("registered"); }, [activeArea, canViewFields]);
  const sortedTypes = types.filter(type => {
    const search = areaSearch.registered.trim();
    if (!search || matchesAdminSearch(type.name, search)) return true;
    return brands.some(brand => brand.equipment_type_id === type.id &&
      (matchesAdminSearch(brand.name, search) ||
        models.some(model => model.equipment_brand_id === brand.id && matchesAdminSearch(model.name, search))));
  }).sort((a, b) => a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" }));
  const typeTotalPages = Math.max(1, Math.ceil(sortedTypes.length / typePageSize));
  const safeTypePage = Math.min(typePage, typeTotalPages);
  const pagedTypes = sortedTypes.slice(0, safeTypePage * typePageSize);
  const sortedTechnicalFields = technicalFields.filter(field => matchesAdminSearch(field.label, areaSearch.fields))
    .sort((a, b) => a.label.localeCompare(b.label, "pt-BR", { sensitivity: "base" }));
  const fieldTotalPages = Math.max(1, Math.ceil(sortedTechnicalFields.length / fieldPageSize));
  const safeFieldPage = Math.min(fieldPage, fieldTotalPages);
  const pagedFields = sortedTechnicalFields.slice(0, safeFieldPage * fieldPageSize);
  useEffect(() => { if (typePage > typeTotalPages) setTypePage(typeTotalPages); }, [typePage, typeTotalPages]);
  useEffect(() => { if (fieldPage > fieldTotalPages) setFieldPage(fieldTotalPages); }, [fieldPage, fieldTotalPages]);

  // Invalidações do cache são atualizações secundárias: não devem manter o
  // botão em "Salvando" após a confirmação da gravação pelo Supabase.
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.equipment.all });
    void queryClient.invalidateQueries({ queryKey: ["equipment", "service-settings", activeOrganizationId] });
    void queryClient.invalidateQueries({ queryKey: queryKeys.checklists.all });
    void queryClient.invalidateQueries({ queryKey: queryKeys.orders.workspace() });
  };

  const makeDraft = (type?: EquipmentTypeRow): EquipmentDraft => ({
    id: type?.id,
    name: type?.name || "",
    is_active: type?.is_active ?? true,
    checklist_profile_id: type?.checklist_profile_id ?? null,
    warrantyOptions: type ? (warrantyOptionsQuery.data ?? []).filter(option => option.equipment_type_id === type.id).map(option => ({ label: option.label, warranty_days: option.warranty_days, is_default: option.is_default, price: option.price ?? null, percentage: option.percentage ?? null }))
      : [{ label: "Garantia do serviço", warranty_days: 90, is_default: true, price: null }],
    warrantyEdited: !type,
    checklistItems: (catalog?.equipmentChecklistItems ?? []).filter(item => item.equipment_type_id === type?.id).map(item => ({ ...item })),
    technicalFields: (catalog?.technicalFieldLinks ?? []).filter(link => link.equipment_type_id === type?.id).map(link => ({ technical_field_id: link.technical_field_id, required: link.required, is_identifier: Boolean(link.is_identifier), sort_order: link.sort_order })),
    // A seleção usa os vínculos carregados, sem regravá-los até o usuário editar.
    brands: brands.filter(brand => brand.equipment_type_id === type?.id).map(brand => ({ id: brand.id, name: brand.name, is_active: brand.is_active, models: models.filter(model => model.equipment_brand_id === brand.id).map(model => ({ id: model.id, name: model.name, is_active: model.is_active })) })),
  });

  const openNew = () => { if (!canCreate) return; setServiceDraftIndex(null); setDrafts([makeDraft()]); setHierarchyErrors({}); setFieldFormOpen(false); setActiveArea("registered"); setEditorSection("general"); setFormOpen(true); };
  const openEdit = (type: EquipmentTypeRow) => { if (!(canViewDetails && canEdit)) return;
    if (warrantyOptionsQuery.isPending || warrantyOptionsQuery.isError) { setToast({ msg: "Carregue as opções de garantia antes de editar o equipamento.", type: "error" }); return; } setServiceDraftIndex(null); setDrafts([makeDraft(type)]); setHierarchyErrors({}); setFieldFormOpen(false); setActiveArea("registered"); setEditorSection("general"); setFormOpen(true); };
  const updateDraft = (index: number, value: Partial<EquipmentDraft>) => setDrafts(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, ...value } : item));
  const toggleDraftBrand = (ti: number, name: string, checked: boolean) => {
    setDrafts(current => current.map((type, index) => {
      if (index !== ti) return type;
      const existing = type.brands.find(brand => brandKey(brand.name) === brandKey(name));
      if (existing) {
        if (existing.id && !canEdit) return type;
        if (!existing.id && !canCreate) return type;
        return { ...type, brands: existing.id
          ? type.brands.map(brand => brand === existing ? { ...brand, is_active: checked } : brand)
          : checked ? type.brands.map(brand => brand === existing ? { ...brand, is_active: true } : brand)
            : type.brands.filter(brand => brand !== existing) };
      }
      if (!checked || !canCreate || !name.trim()) return type;
      return { ...type, brands: [...type.brands, { name: name.trim(), is_active: true, models: [] }] };
    }));
  };
  const addModel = (ti: number, bi: number, name: string) => canCreate && setDrafts(current => current.map((type, i) => i === ti ? { ...type, brands: type.brands.map((brand, j) => j === bi ? { ...brand, models: [...brand.models, { name, is_active: true }] } : brand) } : type));
  const updateModel = (ti: number, bi: number, mi: number, value: Partial<EquipmentDraftModel>) => setDrafts(current => current.map((type, i) => i === ti ? { ...type, brands: type.brands.map((brand, j) => j === bi ? { ...brand, models: brand.models.map((model, k) => k === mi ? { ...model, ...value } : model) } : brand) } : type));
  const removeModel = (ti: number, bi: number, mi: number) => setDrafts(current => current.map((type, i) => {
    if (i !== ti) return type;
    return { ...type, brands: type.brands.map((brand, j) => {
      if (j !== bi) return brand;
      const model = brand.models[mi];
      if (!model || (model.id ? !canDelete : !canCreate)) return brand;
      return { ...brand, models: brand.models.filter((_, k) => k !== mi) };
    }) };
  }));
  const updateTechnicalField = (ti: number, fieldId: string, checked: boolean) => { if (!canManageFields) return; setDrafts(current => current.map((type, i) => { if (i !== ti) return type; const existing = type.technicalFields.find(field => field.technical_field_id === fieldId); return { ...type, technicalFields: checked ? existing ? type.technicalFields : [...type.technicalFields, { technical_field_id: fieldId, required: Boolean(technicalFields.find(field => field.id === fieldId)?.default_required), is_identifier: Boolean(technicalFields.find(field => field.id === fieldId)?.is_identifier), sort_order: type.technicalFields.length * 10 }] : type.technicalFields.filter(field => field.technical_field_id !== fieldId) }; })); };
  const addQuickField = async (ti: number) => {
    if (!canManageFields || !(drafts[ti]?.id ? canEdit : canCreate) || quickFieldBusy !== null || saving) return;
    const label = (quickFieldNames[ti] || "").trim().replace(/\s+/g, " ");
    const field_key = slugify(label).replace(/-/g, "_");
    if (!label || !field_key) { setQuickFieldErrors(current => ({ ...current, [ti]: "Informe o nome do campo." })); return; }
    const existing = technicalFields.find(field => field.field_key === field_key || normalizeCatalogName(field.label) === normalizeCatalogName(label));
    if (existing) {
      if (!existing.is_active && !drafts[ti]?.technicalFields.some(link => link.technical_field_id === existing.id)) { setQuickFieldErrors(current => ({ ...current, [ti]: "Este campo está inativo. Ative-o em Campos extras." })); return; }
      updateTechnicalField(ti, existing.id, true);
      setQuickFieldNames(current => ({ ...current, [ti]: "" }));
      setQuickFieldErrors(current => ({ ...current, [ti]: "" }));
      return;
    }
    setQuickFieldBusy(ti);
    setQuickFieldErrors(current => ({ ...current, [ti]: "" }));
    try {
      const created = await saveTechnicalField({ label, field_key, is_active: true, sort_order: technicalFields.length * 10 });
      queryClient.setQueryData<EquipmentCatalog>(queryKeys.equipment.catalog(), previous => previous ? { ...previous, technicalFields: [...previous.technicalFields.filter(field => field.id !== created.id), created as TechnicalField] } : previous);
      updateTechnicalField(ti, created.id, true);
      setQuickFieldNames(current => ({ ...current, [ti]: "" }));
      void queryClient.invalidateQueries({ queryKey: queryKeys.equipment.all });
    } catch (error) { setQuickFieldErrors(current => ({ ...current, [ti]: systemErrorMessage(error, "Não foi possível cadastrar o campo.") })); }
    finally { setQuickFieldBusy(null); }
  };
  const updateTechnicalFieldRequired = (ti: number, fieldId: string, required: boolean) => { if (!canManageFields) return; setDrafts(current => current.map((type, i) => i === ti ? { ...type, technicalFields: type.technicalFields.map(field => field.technical_field_id === fieldId ? { ...field, required } : field) } : type)); };
  const updateTechnicalFieldIdentifier = (ti:number,fieldId:string,is_identifier:boolean) => { if (!canManageFields) return; setDrafts(current=>current.map((type,i)=>i===ti?{...type,technicalFields:type.technicalFields.map(field=>field.technical_field_id===fieldId?{...field,is_identifier}:field)}:type)); };
  const openNewField = () => { if (!canManageFields) return; setEditingField(null); setFieldForm({ label: "", is_active: true, default_required: false, is_identifier: false }); setFormOpen(false); setActiveArea("fields"); setFieldFormOpen(true); };
  const openEditField = (field: TechnicalField) => { if (!canManageFields) return; setEditingField(field); setFieldForm({ label: field.label, is_active: field.is_active, default_required: Boolean(field.default_required), is_identifier: Boolean(field.is_identifier) }); setFormOpen(false); setActiveArea("fields"); setFieldFormOpen(true); };
  const closeEditor = () => { if (saving || quickFieldBusy !== null) return; setServiceDraftIndex(null); setQuickFieldNames({}); setQuickFieldErrors({}); setFormOpen(false); setFieldFormOpen(false); if (routeResourceId && routeResourceId !== "fields" && routeResourceId !== "brands") onRouteChange?.(activeArea === "fields" ? "fields" : null, null); };
  const openNewPage = () => canCreate && openNew();
  const openEditPage = (type: EquipmentTypeRow) => canViewDetails && canEdit && openEdit(type);
  const openFieldsPage = () => { if (!canViewFields) return; if (onRouteChange) onRouteChange("fields", null); else setActiveArea("fields"); };
  const openBrandsPage = () => { if (!canViewTable) return; if (onRouteChange) onRouteChange("brands", null); else setActiveArea("brands"); };
  const openRegisteredPage = () => { if (onRouteChange) onRouteChange(null, null); else setActiveArea("registered"); };
  const openNewFieldPage = () => { if (canManageFields) openNewField(); };
  const openNewBrand = () => {
    if (!canCreate) return;
    setBrandName("");
    setBrandEquipmentIds([]);
    setBrandError("");
    setBrandFormOpen(true);
  };
  const closeBrandForm = () => { if (!savingBrand) setBrandFormOpen(false); };
  const saveBrand = async () => {
    if (!canCreate || !catalog || savingBrand) return;
    const name = brandName.trim().replace(/\s+/g, " ");
    if (!name) { setBrandError("Informe o nome da marca."); return; }
    if (brandChoices.some(item => brandKey(item.name) === brandKey(name))) {
      setBrandError("Esta marca já existe. Selecione-a no cadastro do equipamento.");
      return;
    }
    if (!brandEquipmentIds.length) { setBrandError("Selecione ao menos um equipamento."); return; }
    setSavingBrand(true);
    setBrandError("");
    try {
      await createEquipmentBrandForTypes(name, brandEquipmentIds, catalog);
      setBrandFormOpen(false);
      setToast({ msg: "Marca cadastrada com sucesso.", type: "success" });
      refresh();
    } catch (error) {
      setBrandError(systemErrorMessage(error, "Não foi possível cadastrar a marca."));
    } finally {
      setSavingBrand(false);
    }
  };
  const openEditBrand = (name: string) => {
    if (!canEdit || !brands.some(brand => brandKey(brand.name) === brandKey(name))) return;
    setEditingBrandName(name);
    setEditedBrandName(name);
    setEditBrandEquipmentIds(brands.filter(brand => brandKey(brand.name) === brandKey(name)).map(brand => brand.equipment_type_id));
    setEditBrandError("");
  };
  const closeEditBrand = () => { if (!savingBrandEdit) setEditingBrandName(null); };
  const saveEditedBrand = async () => {
    if (!canEdit || !catalog || !editingBrandName || savingBrandEdit) return;
    const name = editedBrandName.trim().replace(/\s+/g, " ");
    if (!name || name.length > 120) {
      setEditBrandError("Informe um nome de marca com até 120 caracteres.");
      return;
    }
    if (brands.some(brand => brandKey(brand.name) === brandKey(name) &&
      brandKey(brand.name) !== brandKey(editingBrandName))) {
      setEditBrandError("Já existe uma marca com esse nome nesta empresa.");
      return;
    }
    const original = brands.filter(brand => brandKey(brand.name) === brandKey(editingBrandName));
    const currentLinks = original.map(brand => brand.equipment_type_id);
    if (original.every(brand => brand.name === name)
      && currentLinks.length === editBrandEquipmentIds.length
      && currentLinks.every(id => editBrandEquipmentIds.includes(id))) {
      setEditingBrandName(null);
      return;
    }
    setSavingBrandEdit(true);
    setEditBrandError("");
    try {
      await saveEquipmentBrandGroup(editingBrandName, name, editBrandEquipmentIds, catalog);
      setEditingBrandName(null);
      setToast({ msg: "Marca atualizada com sucesso.", type: "success" });
      refresh();
    } catch (error) {
      setEditBrandError(systemErrorMessage(error, "Não foi possível atualizar a marca."));
    } finally {
      setSavingBrandEdit(false);
    }
  };
  const addQuickBrand = () => {
    if (quickBrandIndex === null) return;
    const name = quickBrandName.trim().replace(/\s+/g, " ");
    if (!name || name.length > 120) { setQuickBrandError("Informe o nome da marca com até 120 caracteres."); return; }
    toggleDraftBrand(quickBrandIndex, name, true);
    setQuickBrandIndex(null);
    setQuickBrandName("");
    setQuickBrandError("");
  };
  const toggleBrandActive = async (name: string, nextActive: boolean) => {
    if (!canEdit || !canToggleActive || busyBrand) return;
    const linkedBrands = brands.filter(brand => brandKey(brand.name) === brandKey(name));
    if (!linkedBrands.length) return;
    setBusyBrand(brandKey(name));
    try {
      await setEquipmentBrandGroupActive(linkedBrands.map(brand => brand.id), nextActive);
      setToast({ msg: nextActive ? "Marca ativada com sucesso." : "Marca inativada com sucesso.", type: "success" });
      refresh();
    } catch (error) {
      setToast({ msg: `Erro ao ${nextActive ? "ativar" : "inativar"} marca: ${systemErrorMessage(error)}`, type: "error" });
    } finally {
      setBusyBrand(null);
    }
  };

  const openNewService = (draftIndex: number, name = "") => {
    if (!canCreateGeneralService || !serviceSettings?.available || !(drafts[draftIndex]?.id ? canEdit : canCreate)) return;
    setServiceDraftIndex(draftIndex);
    setServiceForm({ name, price: "", noPrice: false, priceAtCompletion: false, maxDiscountPercentage: "", maxDiscountAmount: "" });
    setServiceFormErrors({});
  };
  const closeNewService = () => { if (!savingService) setServiceDraftIndex(null); };
  const saveNewService = async () => {
    if (serviceDraftIndex === null || savingService || !canCreateGeneralService || !serviceSettings?.available) return;
    const name = serviceForm.name.trim().replace(/\s+/g, " ");
    const parsedPrice = serviceForm.priceAtCompletion ? null : serviceForm.noPrice ? 0
      : serviceForm.price === "" ? null : Number(serviceForm.price);
    const parsedPercentage = serviceForm.maxDiscountPercentage === "" ? null : Number(serviceForm.maxDiscountPercentage);
    const parsedAmount = serviceForm.maxDiscountAmount === "" ? null : Number(serviceForm.maxDiscountAmount);
    const errors: typeof serviceFormErrors = {};
    if (!name) errors.name = "Informe o nome do serviço.";
    else if (serviceSettings.services.some(service => normalizeCatalogName(service.name) === normalizeCatalogName(name))) errors.name = "Este Serviço Geral já está cadastrado. Selecione-o na lista.";
    if (!serviceForm.priceAtCompletion && !serviceForm.noPrice && parsedPrice === null) errors.price = "Informe um valor ou selecione Sem preço.";
    if (parsedPrice !== null && (!Number.isFinite(parsedPrice) || parsedPrice < 0)) errors.price = "Informe um valor válido e não negativo.";
    if (parsedPercentage !== null && (!Number.isFinite(parsedPercentage) || parsedPercentage < 0 || parsedPercentage > 100)) errors.maxDiscountPercentage = "O desconto deve estar entre 0% e 100%.";
    if (parsedAmount !== null && (!Number.isFinite(parsedAmount) || parsedAmount < 0)) errors.maxDiscountAmount = "Informe um valor válido e não negativo.";
    setServiceFormErrors(errors);
    if (Object.keys(errors).length) return;
    setSavingService(true);
    try {
      const id = await createGeneralService({
        name, price: parsedPrice, price_at_completion: serviceForm.priceAtCompletion,
        max_discount_percentage: parsedPercentage, max_discount_amount: parsedAmount,
        is_active: true, sort_order: serviceSettings.services.length,
      });
      const selectedDraftIndex = serviceDraftIndex;
      const savedLinks = serviceSettings.links;
      setDrafts(current => current.map((draft, index) => {
        if (index !== selectedDraftIndex) return draft;
        const selectedIds = draft.serviceIds ?? savedLinks.filter(link => link.equipment_type_id === draft.id).map(link => link.general_service_id);
        return { ...draft, serviceIds: [...new Set([...selectedIds, id])] };
      }));
      queryClient.setQueryData<EquipmentServiceSettings>(["equipment", "service-settings", activeOrganizationId], previous =>
        previous ? { ...previous, services: [...previous.services, { id, name, is_active: true }] } : previous);
      setServiceDraftIndex(null);
      setToast({ msg: "Serviço cadastrado e selecionado. Salve o equipamento para confirmar o vínculo.", type: "success" });
      void queryClient.invalidateQueries({ queryKey: queryKeys.generalServices.all });
      void queryClient.invalidateQueries({ queryKey: ["equipment", "service-settings", activeOrganizationId] });
    } catch (error) {
      setToast({ msg: `Erro ao cadastrar serviço: ${systemErrorMessage(error)}`, type: "error" });
    } finally {
      setSavingService(false);
    }
  };

  const openEditFieldPage = (field: TechnicalField) => { if (canManageFields) openEditField(field); };

  useEffect(() => {
    if (!routeResourceId) { setActiveArea("registered"); return; }
    if (routeResourceId === "fields") { setActiveArea("fields"); return; }
    if (routeResourceId === "brands") { setActiveArea("brands"); return; }
    if (routeResourceId === "new") { if (canCreate && !formOpen) openNew(); return; }
    if (routeResourceId === "new-field") { if (canManageFields && !fieldFormOpen) openNewField(); return; }
    if (routeSubpage === "edit") {
      const type = types.find(item => item.id === routeResourceId);
      if (type && canViewDetails && canEdit && (!formOpen || drafts[0]?.id !== type.id)) openEdit(type);
      return;
    }
    if (routeSubpage === "field") {
      const field = technicalFields.find(item => item.id === routeResourceId);
      if (field && canManageFields && (!fieldFormOpen || editingField?.id !== field.id)) openEditField(field);
    }
  }, [routeResourceId, routeSubpage, types, technicalFields, formOpen, fieldFormOpen, drafts, editingField?.id, canCreate, canViewDetails, canEdit, canManageFields]);

  const saveField = async () => {
    if (!canManageFields) return;
    const nextErrors: typeof fieldErrors = {};
    if (!fieldForm.label.trim()) nextErrors.label = "Informe o nome do campo.";
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    if (editingField
      && editingField.label === fieldForm.label.trim()
      && editingField.is_active === fieldForm.is_active
      && Boolean(editingField.default_required) === fieldForm.default_required && Boolean(editingField.is_identifier) === fieldForm.is_identifier) {
      closeEditor();
      setToast({ msg: "Nenhuma alteração necessária.", type: "success" });
      return;
    }
    setSaving(true);
    try {
      await saveTechnicalField({ id: editingField?.id, label: fieldForm.label, field_key: editingField?.field_key || slugify(fieldForm.label).replace(/-/g, "_"), is_active: fieldForm.is_active, default_required: fieldForm.default_required, is_identifier: fieldForm.is_identifier, sort_order: editingField?.sort_order ?? technicalFields.length * 10 });
      setToast({ msg: editingField ? "Campo atualizado." : "Campo cadastrado.", type: "success" });
      refresh();
      closeEditor();
    } catch (error) { setToast({ msg: `Erro ao salvar campo: ${systemErrorMessage(error)}`, type: "error" }); }
    finally { setSaving(false); }
  };

  const toggleField = async (field: TechnicalField) => {
    if (!canManageFields) return;
    try { await saveTechnicalField({ ...field, label: field.label, field_key: field.field_key, sort_order: field.sort_order, is_active: !field.is_active }); refresh(); }
    catch (error) { setToast({ msg: `Erro ao atualizar campo: ${systemErrorMessage(error)}`, type: "error" }); }
  };

  const toggleEquipmentActive = async (type: EquipmentTypeRow) => {
    if (!canToggleActive) return;
    try {
      await setEquipmentTypeActive(type.id, !type.is_active);
      setToast({ msg: type.is_active ? "Equipamento inativado com sucesso." : "Equipamento ativado com sucesso.", type: "success" });
      refresh();
    } catch (error) {
      setToast({ msg: `Erro ao ${type.is_active ? "inativar" : "ativar"} equipamento: ${systemErrorMessage(error)}`, type: "error" });
    }
  };

  const save = async () => {
    if (saving) return;
    if (warrantyOptionsQuery.isPending || warrantyOptionsQuery.isError) { setToast({ msg: "Não foi possível carregar as garantias. Tente novamente.", type: "error" }); return; }
    if (!catalog) {
      setToast({ msg: "Os equipamentos ainda não foram carregados. Tente novamente.", type: "error" });
      return;
    }
    if (!drafts.length || !drafts.every(type => type.id ? canEdit : canCreate)) {
      setToast({ msg: "Você não possui permissão para salvar este cadastro.", type: "error" });
      return;
    }
    const nextErrors: Record<string, string> = {};
    const originalBrandNames = new Map(catalog.brands.map(brand => [brand.id, brand.name]));
    const originalModelNames = new Map(catalog.models.map(model => [model.id, model.name]));
    const editingTypeIds = new Set(drafts.flatMap(type => type.id ? [type.id] : []));
    const existingEquipmentNames = new Set(catalog.types.filter(type => !editingTypeIds.has(type.id)).map(type => normalizeCatalogName(type.name)));
    const draftEquipmentNames = new Map<string, number>();

    drafts.forEach((draft, ti) => {
      const equipmentName = normalizeCatalogName(draft.name);
      if (!equipmentName) nextErrors[`type-${ti}`] = "Informe o nome do equipamento.";
      else if (existingEquipmentNames.has(equipmentName) || draftEquipmentNames.has(equipmentName)) {
        nextErrors[`type-${ti}`] = `Já existe um equipamento chamado "${draft.name.trim()}" nesta empresa.`;
        const previousIndex = draftEquipmentNames.get(equipmentName);
        if (previousIndex != null) nextErrors[`type-${previousIndex}`] = nextErrors[`type-${ti}`];
      } else {
        draftEquipmentNames.set(equipmentName, ti);
      }

      // Alguns catálogos antigos possuem, por exemplo, "Britania" e "Britânia".
      // Não impedir alterações não relacionadas; só rejeitar novas duplicidades.
      const brandConflicts = findIntroducedDuplicateNameIndices(draft.brands, originalBrandNames, normalizeCatalogName);
      draft.brands.forEach((brand, bi) => {
        const brandName = normalizeCatalogName(brand.name);
        if (!brandName) nextErrors[`brand-${ti}-${bi}`] = "Informe o nome da marca.";
        else if (brandConflicts.has(bi)) {
          nextErrors[`brand-${ti}-${bi}`] = `A marca "${brand.name.trim()}" está duplicada neste equipamento.`;
        }

        const modelConflicts = findIntroducedDuplicateNameIndices(brand.models, originalModelNames, normalizeCatalogName);
        brand.models.forEach((model, mi) => {
          const modelName = normalizeCatalogName(model.name);
          if (!modelName) nextErrors[`model-${ti}-${bi}-${mi}`] = "Informe o nome do modelo.";
          else if (modelConflicts.has(mi)) {
            nextErrors[`model-${ti}-${bi}-${mi}`] = `O modelo "${model.name.trim()}" está duplicado nesta marca.`;
          }
        });
      });

      const warrantyOptions = draft.warrantyOptions ?? [];
      const warrantyNames = new Set<string>();
      if (warrantyOptions.length > 10) nextErrors["warranty-"+ti] = "Cadastre no máximo 10 opções de garantia.";
      if (warrantyOptions.length && warrantyOptions.filter(option => option.is_default).length !== 1)
        nextErrors["warranty-"+ti] = "Selecione uma única garantia padrão.";
      for (const option of warrantyOptions) {
        const name = option.label.trim().toLocaleLowerCase("pt-BR");
        if (name.length < 2 || name.length > 100 || warrantyNames.has(name) || !Number.isInteger(Number(option.warranty_days)) || Number(option.warranty_days) < 1 || Number(option.warranty_days) > 3650)
          nextErrors["warranty-"+ti] = "Confira os nomes e os prazos (1 a 3650 dias), sem duplicações.";
        if (option.price != null && (String(option.price).trim() === "" || !Number.isFinite(Number(option.price)) || Number(option.price) <= 0 || Number(option.price) > 999999999999.99 || option.is_default || Number(option.warranty_days) <= 90))
          nextErrors["warranty-"+ti] = "Informe um valor positivo apenas para cobertura adicional acima de 90 dias. A garantia padrão deve ser sem preço.";
        if (option.percentage != null && (option.price != null || !/^\d{1,3}(\.\d{1,2})?$/.test(String(option.percentage)) || Number(option.percentage) <= 0 || Number(option.percentage) > 100 || option.is_default || Number(option.warranty_days) <= 90))
          nextErrors["warranty-"+ti] = "Informe uma porcentagem entre 0,01% e 100% apenas para cobertura adicional acima de 90 dias.";
        warrantyNames.add(name);
      }
      if (draft.checklistItems.length && !draft.checklist_profile_id) {
        nextErrors[`checklist-${ti}-profile`] = "Selecione um perfil de checklist antes de adicionar itens específicos.";
      }
      const stageCodes = new Set(catalog.checklistStages.filter(stage => stage.profile_id === draft.checklist_profile_id).map(stage => stage.code));
      draft.checklistItems.forEach((item, ci) => {
        if (!item.title.trim()) nextErrors[`checklist-${ti}-${ci}-title`] = "Informe o título do item.";
        if (!stageCodes.has(item.stage_code)) nextErrors[`checklist-${ti}-${ci}-stage`] = "Selecione uma etapa válida.";
      });
    });

    setHierarchyErrors(nextErrors);
    const validationKeys = Object.keys(nextErrors);
    if (validationKeys.length) {
      const firstErrorKey = validationKeys[0];
      const section = firstErrorKey.startsWith("type-") || firstErrorKey.startsWith("warranty-") ? "general"
        : firstErrorKey.startsWith("checklist-") ? "checklist" : "brands";
      setEditorSection(section);
      setToast({
        msg: `Não foi possível salvar: ${nextErrors[firstErrorKey]} Confira a seção ${section === "general" ? "Geral" : section === "checklist" ? "Checklist" : "Marcas e modelos"}.`,
        type: "error",
      });
      return;
    }
    setSaving(true);
    try {
      await saveEquipmentHierarchy(drafts, catalog);
      void queryClient.invalidateQueries({ queryKey: ["equipment", "warranty-options", activeOrganizationId] });
      setToast({ msg: "Equipamentos salvos com sucesso.", type: "success" });
      refresh();
      setActiveArea("registered");
      setFormOpen(false);
      if (routeResourceId) onRouteChange?.(null, null);
    } catch (error) { setToast({ msg: `Erro ao salvar estrutura: ${systemErrorMessage(error)}`, type: "error" }); }
    finally { setSaving(false); }
  };

  if (!canView) return null;
  const editorRouteActive = Boolean(routeResourceId && routeResourceId !== "fields" && routeResourceId !== "brands" && routeResourceId !== "new-field" && routeSubpage !== "field");
  return <div className="min-w-0 space-y-5">
    {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
    {<><OperationPageHeader title="Equipamentos Técnicos" subtitle="Cadastre equipamentos, vincule marcas e organize os modelos" onBack={onBack} actions={activeArea === "registered" ? canCreate && <BtnPrimary onClick={openNewPage}>Novo</BtnPrimary> : activeArea === "fields" && canManageFields ? <BtnPrimary onClick={openNewFieldPage}>Novo</BtnPrimary> : activeArea === "brands" && canCreate ? <BtnPrimary onClick={openNewBrand}>Novo</BtnPrimary> : null} />
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border">
      <div className="flex w-full min-w-0 items-center sm:w-auto sm:max-w-full sm:flex-none">
        <nav aria-label="Subseções de equipamentos técnicos" className="grid w-full min-w-0 grid-cols-3 items-end gap-1 sm:flex sm:w-auto sm:items-center sm:gap-5">
        {([
          ...(canViewTable ? [{ id: "registered" as const, label: "Cadastrados", Icon: Wrench }] : []),
          ...(canViewFields ? [{ id: "fields" as const, label: "Campos Extras", Icon: Settings2 }] : []),
          ...(canViewTable ? [{ id: "brands" as const, label: "Marcas", Icon: Tags }] : []),
        ]).map(({ id, label, Icon }) => (
          <button key={id} type="button"
            aria-current={activeArea === id ? "page" : undefined}
            onClick={() => {
              if (id === "registered") openRegisteredPage();
              else if (id === "fields") openFieldsPage();
              else openBrandsPage();
            }}
            className={`inline-flex min-h-12 min-w-0 items-center justify-center gap-1 whitespace-nowrap border-b-[3px] px-0.5 text-sm font-semibold transition-colors sm:gap-2 sm:px-1 ${activeArea === id
              ? "border-primary text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground"}`}>
            <Icon size={14} className="hidden shrink-0 sm:block" />{label}
          </button>
        ))}
        </nav>
      </div>
      <div className="flex w-full min-w-0 shrink-0 items-center justify-end pb-2 sm:ml-auto sm:w-[280px] sm:pb-0">
        <AdminInlineSearch value={activeSearch} onChange={updateAreaSearch}
          size="compact"
          iconTone="neutral"
          placeholder={activeArea === "registered" ? "Buscar equipamentos..." : activeArea === "fields" ? "Buscar campos extras..." : "Buscar marcas..."}
          ariaLabel={activeArea === "registered" ? "Buscar equipamentos, marcas e modelos" : activeArea === "fields" ? "Buscar campos extras" : "Buscar marcas e equipamentos vinculados"} />
      </div>
    </div>
    {activeArea === "registered" && canViewTable ? <AdminProgressiveTable loadedCount={pagedTypes.length} totalCount={sortedTypes.length} hasMore={pagedTypes.length < sortedTypes.length} loadingMore={false} onLoadMore={() => setTypePage(p => Math.min(p + 1, typeTotalPages))} onRetry={() => {}} countLabel="equipamentos" hasActiveFilters={Boolean(areaSearch.registered.trim())}>{loading ? <OperationPreparing text="Preparando equipamentos..." /> : types.length === 0 ? <EmptyState icon={Wrench} title="Nenhum equipamento cadastrado" message="Cadastre o primeiro equipamento com suas marcas e modelos." /> : sortedTypes.length === 0 ? <EmptyState icon={Wrench} title="Nenhum equipamento encontrado" message="Experimente outro termo de busca." /> : <><div className="overflow-x-auto"><TopTableScrollbar /><table className="min-w-[680px]"><thead><tr>{showEquipment && <th className="text-left">Equipamento</th>}{showBrands && <th className="text-left">Marcas</th>}{showModels && <th className="text-left">Modelos</th>}{showStatus && <th className="text-left">Status</th>}{showActions && <th className="text-right">Ações</th>}</tr></thead><tbody>{pagedTypes.map(type => { const typeBrands = brands.filter(brand => brand.equipment_type_id === type.id); const brandIds = new Set(typeBrands.map(brand => brand.id)); const modelCount = models.filter(model => brandIds.has(model.equipment_brand_id)).length; return <tr key={type.id}>{showEquipment && <td className="font-bold text-[#0d1b2e]"><span>{type.name}</span></td>}{showBrands && <td className="text-xs text-[#5a6a82]">{typeBrands.length}</td>}{showModels && <td className="text-xs text-[#5a6a82]">{modelCount}</td>}{showStatus && <td><StatusBadge status={type.is_active ? "Ativo" : "Inativo"} /></td>}{showActions && <td><div className="flex justify-end gap-1">{canViewDetails && canEdit && <AdminIconButton ariaLabel="Editar equipamento" title="Editar equipamento" onClick={() => openEditPage(type)}><Edit2 size={14} /></AdminIconButton>}{canToggleActive && <AdminActiveStateButton active={type.is_active} entityLabel="equipamento" onClick={() => void toggleEquipmentActive(type)} iconSize={14} />}</div></td>}</tr>; })}</tbody></table></div></>}</AdminProgressiveTable> : activeArea === "fields" && canViewFields ? <AdminProgressiveTable loadedCount={pagedFields.length} totalCount={sortedTechnicalFields.length} hasMore={pagedFields.length < sortedTechnicalFields.length} loadingMore={false} onLoadMore={() => setFieldPage(p => Math.min(p + 1, fieldTotalPages))} onRetry={() => {}} countLabel="campos" hasActiveFilters={Boolean(areaSearch.fields.trim())}>{loading ? <OperationPreparing text="Preparando campos extras..." /> : technicalFields.length === 0 ? <EmptyState icon={Wrench} title="Nenhum campo extra cadastrado" message="Cadastre o primeiro campo extra." /> : sortedTechnicalFields.length === 0 ? <EmptyState icon={Wrench} title="Nenhum campo extra encontrado" message="Experimente outro termo de busca." /> : <><div className="overflow-x-auto"><TopTableScrollbar /><table className="min-w-[680px]"><thead><tr>{showFieldName && <th className="text-left">Campo</th>}{showFieldStatus && <th className="text-left">Status</th>}{showFieldActions && <th className="text-right">Ações</th>}</tr></thead><tbody>{pagedFields.map(field => <tr key={field.id}>{showFieldName && <td className="font-bold text-[#0d1b2e]"><span>{field.label}{field.default_required&&<span className="ml-1 text-destructive" title="Obrigatório por padrão">*</span>}</span></td>}{showFieldStatus && <td><StatusBadge status={field.is_active ? "Ativo" : "Inativo"} /></td>}{showFieldActions && <td><div className="flex justify-end gap-1">{canManageFields && <><AdminIconButton ariaLabel="Editar campo" title="Editar campo" onClick={() => openEditFieldPage(field)}><Edit2 size={14} /></AdminIconButton><AdminActiveStateButton active={field.is_active} entityLabel="campo" onClick={() => void toggleField(field)} iconSize={14} /></>}</div></td>}</tr>)}</tbody></table></div></>}</AdminProgressiveTable> : activeArea === "brands" && canViewTable ? (loading ? <AdminCard><OperationPreparing text="Preparando marcas..." /></AdminCard> : <EquipmentBrandsDirectory choices={brandChoices} brands={brands} types={types} search={areaSearch.brands}
        onEditBrand={canEdit ? openEditBrand : undefined}
        onToggleBrand={canEdit && canToggleActive ? (name, nextActive) => { void toggleBrandActive(name, nextActive); } : undefined}
        busyBrand={busyBrand} />) : null}
    </>}
    {editorRouteActive && !formOpen && !fieldFormOpen && <OperationPreparing text="Preparando equipamentos..." />}
    <AdminDialog className="!h-[min(52rem,calc(100dvh-1.5rem))] !w-[min(64rem,calc(100vw-1.5rem))] max-w-5xl" bodyClassName="!flex !flex-col !overflow-hidden !p-0" footer={<div className="flex justify-end gap-2">
        <BtnSecondary onClick={closeEditor} disabled={saving || quickFieldBusy !== null}>Fechar</BtnSecondary>
        <BtnPrimary onClick={save} loading={saving} loadingText="Salvando..." disabled={saving || quickFieldBusy !== null}>Salvar</BtnPrimary>
      </div>} open={formOpen} onClose={closeEditor}
      title="Cadastro de equipamentos" description="Configure os dados e os vínculos do equipamento">
      <div className="shrink-0 px-4 sm:px-5">
        <AdminSubsectionTabs value={editorSection} onChange={setEditorSection} ariaLabel="Seções do cadastro de equipamento" items={[
          { id: "general", label: "Geral", Icon: Settings2 },
          { id: "checklist", label: "Checklist", Icon: ClipboardList },
          { id: "brands", label: "Marcas e modelos", Icon: Tags },
        ]} />
      </div>
      <div key={editorSection} className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
        {drafts.map((type, ti) => <div key={`${type.id || "new"}-${ti}`} className="space-y-5">
          {editorSection === "general" && <>
          <Section title="Equipamento">
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
              <FInput label="Nome do equipamento" required error={hierarchyErrors[`type-${ti}`]}
                value={type.name} onChange={(e: any) => {
                  setHierarchyErrors(current => ({ ...current, [`type-${ti}`]: undefined as any }));
                  updateDraft(ti, { name: e.target.value });
                }} placeholder="Ex: Televisão" />
              <div className="flex items-center gap-2">
                {type.id && <FToggle label="Equipamento ativo" disabled={!canToggleActive}
                  checked={type.is_active} onChange={is_active => updateDraft(ti, { is_active })} />}
                {drafts.length > 1 && canDelete && <button type="button"
                  onClick={() => setDrafts(current => current.filter((_, i) => i !== ti))}
                  className="cursor-default rounded-lg p-2.5 text-red-500 hover:bg-red-50"><Trash2 size={16} /></button>}
              </div>
            </div>
          </Section>

          <Section title="Opções de garantia" actions={(type.id ? canEdit : canCreate) ? <AdminButton size="sm" variant="tertiary" disabled={saving || (type.warrantyOptions?.length ?? 0) >= 10}
            onClick={() => updateDraft(ti, { warrantyOptions: [...(type.warrantyOptions ?? []), { label: "", warranty_days: 90, is_default: !(type.warrantyOptions?.length), price: null }], warrantyEdited: true })}>
            <Plus size={14} /> Adicionar prazo
          </AdminButton> : undefined}>
            <p className="mb-3 text-xs text-muted-foreground">Cadastre os prazos deste equipamento. A garantia padrão permanece sem preço; somente a cobertura adicional pode ser cobrada.</p>
            <div className="divide-y divide-border">
              {(type.warrantyOptions ?? []).map((option, wi) => <div key={wi} className="flex min-w-0 flex-wrap items-end gap-x-3 gap-y-2 py-3 first:pt-0 last:pb-0">
                <div className="min-w-[140px] flex-1"><FInput label="Nome da garantia" required value={option.label} placeholder="Ex.: Serviço executado"
                  disabled={saving} onChange={(e:any) => updateDraft(ti, { warrantyOptions: type.warrantyOptions!.map((current, index) => index === wi ? { ...current, label: e.target.value } : current), warrantyEdited: true })}/></div>
                <div className="w-20 shrink-0"><FInput label="Dias" required type="number" min="1" max="3650" step="1" value={option.warranty_days} disabled={saving}
                  onChange={(e:any) => updateDraft(ti, { warrantyOptions: type.warrantyOptions!.map((current, index) => index === wi ? { ...current, warranty_days: e.target.value as any } : current), warrantyEdited: true })}/></div>
                <label className="flex h-10 shrink-0 cursor-pointer items-center gap-2 text-xs font-semibold text-foreground">
                  <input type="radio" name={"warranty-default-"+ti} checked={option.is_default} disabled={saving}
                    onChange={() => updateDraft(ti, { warrantyOptions: type.warrantyOptions!.map((current, index) => ({ ...current, is_default: index === wi, price: index === wi ? null : current.price, percentage: index === wi ? null : current.percentage })), warrantyEdited: true })}/>
                  Padrão
                </label>
                <div className="flex h-10 shrink-0 items-center">
                  <FToggle label="Cobrar garantia" checked={option.price != null || option.percentage != null} disabled={saving || option.is_default || (Number(option.warranty_days) <= 90 && option.price == null && option.percentage == null)}
                    onChange={checked => updateDraft(ti, { warrantyOptions: type.warrantyOptions!.map((current,index)=>index===wi ? {...current,price:checked?"":null,percentage:null}:current), warrantyEdited:true })}/>
                </div>
                {(option.price != null || option.percentage != null) && <>
                  <div className="w-36 shrink-0"><FSelect label="Cobrança" value={option.percentage != null ? "percentage" : "fixed"} disabled={saving}
                    options={[{value:"fixed",label:"Valor fixo (R$)"},{value:"percentage",label:"Porcentagem (%)"}]}
                    onChange={(e:any)=>updateDraft(ti,{warrantyOptions:type.warrantyOptions!.map((current,index)=>index===wi?{...current,price:e.target.value==="fixed"?"":null,percentage:e.target.value==="percentage"?"":null}:current),warrantyEdited:true})}/></div>
                  <div className="w-28 shrink-0">{option.percentage != null
                    ? <FDecimalInput label="Porcentagem (%)" required decimalPlaces={2} value={option.percentage} disabled={saving}
                        onChange={e=>updateDraft(ti,{warrantyOptions:type.warrantyOptions!.map((current,index)=>index===wi?{...current,percentage:e.target.value}:current),warrantyEdited:true})}/>
                    : <FCurrencyInput label="Valor" required value={option.price} disabled={saving}
                        onChange={e=>updateDraft(ti,{warrantyOptions:type.warrantyOptions!.map((current,index)=>index===wi?{...current,price:e.target.value}:current),warrantyEdited:true})}/>}</div>
                </>}
                <button type="button" title="Excluir prazo" disabled={saving} onClick={() => {
                    const remaining = type.warrantyOptions!.filter((_,index)=>index!==wi);
                    if (option.is_default && remaining.length) { const free = remaining.findIndex(item => item.price == null && item.percentage == null); const first = free < 0 ? 0 : free; remaining[first] = { ...remaining[first], is_default: true, price: null, percentage: null }; }
                    updateDraft(ti, { warrantyOptions: remaining, warrantyEdited: true });
                  }}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 dark:border-red-500/40 dark:bg-red-500/10"><Trash2 size={15}/></button>
              </div>)}
              {!type.warrantyOptions?.length && <p className="text-xs text-muted-foreground">Nenhum prazo configurado. Ao concluir uma OS, será sugerido o prazo de 90 dias.</p>}
              {hierarchyErrors["warranty-"+ti] && <p className="text-xs font-semibold text-red-600">{hierarchyErrors["warranty-"+ti]}</p>}
            </div>
          </Section>

          <Section title="Serviços vinculados"
            className="[&_.admin-card-header]:flex-wrap [&_.admin-card-header]:gap-3 [&_.admin-card-header>div:last-child]:!max-w-full"
            actions={canCreateGeneralService && (type.id ? canEdit : canCreate)
              ? <EquipmentServiceCreate onCreate={name => openNewService(ti, name)}
                  disabled={saving || equipmentServicesQuery.isPending || !serviceSettings?.available} /> : undefined}>
            <EquipmentServiceSelector
              services={serviceSettings?.services ?? []}
              selectedIds={type.serviceIds ?? (serviceSettings?.links.filter(link => link.equipment_type_id === type.id).map(link => link.general_service_id) ?? [])}
              loading={equipmentServicesQuery.isPending}
              error={equipmentServicesQuery.error ? systemErrorMessage(equipmentServicesQuery.error, "Não foi possível carregar os vínculos de serviços.") : null}
              disabled={saving || !(type.id ? canEdit : canCreate) || !serviceSettings || !serviceSettings.available}
              available={Boolean(serviceSettings?.available)}
              onRetry={() => { void queryClient.invalidateQueries({ queryKey: ["equipment", "service-settings", activeOrganizationId] }); }}
              onChange={serviceIds => updateDraft(ti, { serviceIds })}
            />
          </Section>

          {canViewFields && <Section title="Campos extras" className="[&_.admin-card-header]:flex-wrap [&_.admin-card-header]:gap-3 [&_.admin-card-header>div:last-child]:!max-w-full"
            actions={canManageFields && (type.id ? canEdit : canCreate) ? <div className="flex min-w-0 items-center gap-2">
              <input className={`${INPUT} h-9 w-full sm:w-48`} aria-label="Nome do campo extra" placeholder="Nome do campo extra" value={quickFieldNames[ti] || ""} disabled={saving || quickFieldBusy !== null}
                onChange={event => { setQuickFieldNames(current => ({ ...current, [ti]: event.target.value })); setQuickFieldErrors(current => ({ ...current, [ti]: "" })); }}
                onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void addQuickField(ti); } }}/>
              <AdminButton size="sm" variant="tertiary" className="shrink-0" disabled={saving || quickFieldBusy !== null || !(quickFieldNames[ti] || "").trim()} loading={quickFieldBusy === ti} onClick={() => void addQuickField(ti)}><Plus size={14}/> Adicionar</AdminButton>
            </div> : undefined}>
            {quickFieldErrors[ti] && <p role="alert" className="mb-2 text-xs text-destructive">{quickFieldErrors[ti]}</p>}
            <div className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
              {technicalFields
                .filter(field => field.is_active || type.technicalFields.some(link => link.technical_field_id === field.id))
                .sort((a, b) => Number(type.technicalFields.some(link => link.technical_field_id === b.id))
                  - Number(type.technicalFields.some(link => link.technical_field_id === a.id))
                  || a.label.localeCompare(b.label, "pt-BR", { sensitivity: "base" }))
                .map(field => {
                  const link = type.technicalFields.find(item => item.technical_field_id === field.id);
                  return <div key={field.id} className="py-2">
                    <div className="flex min-w-0 items-start gap-3 text-left">
                      <Checkbox disabled={!canManageFields} checked={Boolean(link)}
                        onCheckedChange={checked => updateTechnicalField(ti, field.id, checked === true)} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-bold text-foreground">{field.label}</span>
                        {link && <label className="mt-2 flex cursor-default items-center gap-2 text-[11px] text-muted-foreground">
                          <Checkbox disabled={!canManageFields} checked={link.required}
                            onCheckedChange={checked => updateTechnicalFieldRequired(ti, field.id, checked === true)} />
                          Obrigatório
                        </label>}
                        {link && <div className="mt-2"><FToggle label="Identificador único" checked={Boolean(link.is_identifier)} disabled={!canManageFields} onChange={checked=>updateTechnicalFieldIdentifier(ti,field.id,checked)}/></div>}
                      </span>
                    </div>
                  </div>;
                })}
            </div>
          </Section>}
          {type.id && canViewFields && <EquipmentTechnicalCatalog key={type.id} scope={{organizationId:activeOrganizationId,equipmentTypeId:type.id}} canManage={canManageFields&&canEdit}/>}

          </>}

          {editorSection === "checklist" && catalog && <Section title="Checklist">
            <EquipmentChecklistSection draft={type} catalog={catalog}
              onChange={patch => updateDraft(ti, patch)}
              errorFor={(field, ci) => field === "profile"
                ? hierarchyErrors[`checklist-${ti}-profile`]
                : hierarchyErrors[`checklist-${ti}-${ci}-${field}`]}
              clearError={(field, ci) => {
                const key = field === "profile"
                  ? `checklist-${ti}-profile`
                  : `checklist-${ti}-${ci}-${field}`;
                setHierarchyErrors(current => {
                  if (!current[key]) return current;
                  const next = { ...current };
                  delete next[key];
                  return next;
                });
              }} />
          </Section>}

          {editorSection === "brands" && <>
          <Section title="Marcas" className="[&_.admin-card-header]:flex-wrap [&_.admin-card-header]:gap-3 [&_.admin-card-header>div:last-child]:!max-w-full"
            actions={canCreate ? <EquipmentBrandCreate disabled={saving}
              onCreate={() => { setQuickBrandIndex(ti); setQuickBrandName(""); setQuickBrandError(""); }} /> : undefined}>
            <EquipmentBrandSelector
              draft={type} choices={brandChoices} canEdit={canEdit} canCreate={canCreate}
              onToggleBrand={(name, checked) => toggleDraftBrand(ti, name, checked)}
            />
          </Section>

          <Section title="Modelos" className="[&_.admin-card-header]:flex-wrap [&_.admin-card-header]:gap-3 [&_.admin-card-header>div:last-child]:!max-w-full"
            actions={canCreate ? <EquipmentModelCreate disabled={saving} brands={type.brands}
              onCreate={(bi, name) => addModel(ti, bi, name)} /> : undefined}>
            <EquipmentModelsSelector
              draft={type} canEdit={canEdit} canCreate={canCreate} canDelete={canDelete}
              onUpdateModel={(bi, mi, patch) => updateModel(ti, bi, mi, patch)}
              onRemoveModel={(bi, mi) => removeModel(ti, bi, mi)}
              errorFor={(bi, mi) => hierarchyErrors[mi == null ? `brand-${ti}-${bi}` : `model-${ti}-${bi}-${mi}`]}
              clearError={(bi, mi) => {
                const key = mi == null ? `brand-${ti}-${bi}` : `model-${ti}-${bi}-${mi}`;
                setHierarchyErrors(current => ({ ...current, [key]: undefined as any }));
              }}
            />
          </Section>
          </>}
        </div>)}
      </div>
      
    </AdminDialog>
    <AdminDialog
      open={serviceDraftIndex !== null && formOpen && canCreateGeneralService}
      onClose={closeNewService}
      title="Novo Serviço Geral"
      className="max-w-lg"
      minimizable={!savingService}
      footer={<div className="flex justify-end gap-2">
        <BtnSecondary onClick={closeNewService} disabled={savingService}>Cancelar</BtnSecondary>
        <BtnPrimary onClick={() => void saveNewService()} loading={savingService} loadingText="Salvando...">Cadastrar e vincular</BtnPrimary>
      </div>}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <FInput label="Nome do serviço" required disabled={savingService} value={serviceForm.name}
            error={serviceFormErrors.name}
            onChange={(event: any) => { setServiceForm(current => ({ ...current, name: event.target.value })); setServiceFormErrors(current => ({ ...current, name: undefined })); }} />
        </div>
        <div className="grid gap-3 sm:col-span-2 sm:grid-cols-2">
          <FToggle label="Sem preço" disabled={savingService} checked={serviceForm.noPrice}
            onChange={value => { setServiceForm(current => ({
              ...current, noPrice: value, priceAtCompletion: value ? false : current.priceAtCompletion,
              price: value ? "" : current.price,
            })); setServiceFormErrors(current => ({ ...current, price: undefined })); }} />
          <FToggle label="Definir valor na conclusão da OS" disabled={savingService} checked={serviceForm.priceAtCompletion}
            onChange={value => { setServiceForm(current => ({
              ...current, priceAtCompletion: value, noPrice: value ? false : current.noPrice,
              price: value ? "" : current.price,
            })); setServiceFormErrors(current => ({ ...current, price: undefined })); }} />
        </div>
        <FCurrencyInput label="Valor" disabled={savingService || serviceForm.priceAtCompletion || serviceForm.noPrice}
          value={serviceForm.priceAtCompletion || serviceForm.noPrice ? "" : serviceForm.price}
          error={serviceFormErrors.price} onChange={(event: any) => { setServiceForm(current => ({ ...current, price: event.target.value })); setServiceFormErrors(current => ({ ...current, price: undefined })); }} />
        <FDecimalInput label="Desconto máximo (%)" disabled={savingService} decimalPlaces={2} value={serviceForm.maxDiscountPercentage}
          error={serviceFormErrors.maxDiscountPercentage} onChange={(event: any) => { setServiceForm(current => ({ ...current, maxDiscountPercentage: event.target.value })); setServiceFormErrors(current => ({ ...current, maxDiscountPercentage: undefined })); }} />
        <FCurrencyInput label="Desconto máximo (R$)" disabled={savingService} value={serviceForm.maxDiscountAmount}
          error={serviceFormErrors.maxDiscountAmount} onChange={(event: any) => { setServiceForm(current => ({ ...current, maxDiscountAmount: event.target.value })); setServiceFormErrors(current => ({ ...current, maxDiscountAmount: undefined })); }} />
      </div>
    </AdminDialog>
    <AdminDialog
      open={editingBrandName !== null && canEdit}
      onClose={closeEditBrand}
      title="Editar marca"
      className="max-w-lg"
      minimizable={!savingBrandEdit}
      footer={<div className="flex justify-end gap-2">
        <BtnSecondary onClick={closeEditBrand} disabled={savingBrandEdit}>Cancelar</BtnSecondary>
        <BtnPrimary onClick={() => void saveEditedBrand()} loading={savingBrandEdit} loadingText="Salvando...">Salvar</BtnPrimary>
      </div>}
    >
      <div className="space-y-3">
        <FInput label="Nome da marca" required value={editedBrandName} maxLength={120}
          disabled={savingBrandEdit} error={editBrandError}
          onChange={(event: any) => { setEditedBrandName(event.target.value); setEditBrandError(""); }} />
        <div>
          <p className="mb-2 text-xs font-bold text-foreground">Equipamentos</p>
          <div className="grid max-h-64 grid-cols-1 gap-x-4 overflow-y-auto sm:grid-cols-2">
            {types.filter(type => type.is_active || editBrandEquipmentIds.includes(type.id))
              .sort((a, b) => Number(editBrandEquipmentIds.includes(b.id)) - Number(editBrandEquipmentIds.includes(a.id))
                || a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" }))
              .map(type => <label key={type.id} className="flex cursor-pointer items-center gap-3 py-3 text-xs text-foreground">
                <Checkbox checked={editBrandEquipmentIds.includes(type.id)} disabled={savingBrandEdit || !type.is_active}
                  onCheckedChange={checked => { setEditBrandEquipmentIds(current => checked === true
                    ? [...new Set([...current, type.id])] : current.filter(id => id !== type.id)); setEditBrandError(""); }} />
                <span className="min-w-0 flex-1 font-semibold">{type.name}</span>
              </label>)}
          </div>
        </div>
      </div>
    </AdminDialog>
    <AdminDialog open={quickBrandIndex !== null && formOpen && canCreate}
      onClose={() => setQuickBrandIndex(null)} title="Adicionar marca" className="max-w-md"
      footer={<div className="flex justify-end gap-2">
        <BtnSecondary onClick={() => setQuickBrandIndex(null)}>Cancelar</BtnSecondary>
        <BtnPrimary onClick={addQuickBrand}>Adicionar</BtnPrimary>
      </div>}>
      <FInput label="Nome da marca" required value={quickBrandName} maxLength={120}
        error={quickBrandError} placeholder="Nome da marca"
        onChange={(event: any) => { setQuickBrandName(event.target.value); setQuickBrandError(""); }} />
    </AdminDialog>
    <AdminDialog
      open={brandFormOpen && canCreate}
      onClose={closeBrandForm}
      title="Nova marca"
      className="max-w-lg"
      minimizable={!savingBrand}
      footer={<div className="flex justify-end gap-2">
        <BtnSecondary onClick={closeBrandForm} disabled={savingBrand}>Cancelar</BtnSecondary>
        <BtnPrimary onClick={() => void saveBrand()} loading={savingBrand} loadingText="Salvando...">Salvar</BtnPrimary>
      </div>}
    >
      <div className="space-y-4">
        <FInput label="Nome da marca" required value={brandName} maxLength={120}
          onChange={(event: any) => { setBrandName(event.target.value); setBrandError(""); }}
          placeholder="Nome da marca" />
        <div>
          <p className="mb-2 text-xs font-bold text-foreground">Equipamentos</p>
          <div className="grid max-h-64 grid-cols-1 gap-x-4 overflow-y-auto sm:grid-cols-2">
            {types.filter(type => type.is_active).sort((a, b) =>
              Number(brandEquipmentIds.includes(b.id)) - Number(brandEquipmentIds.includes(a.id))
              || a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" })
            ).map(type => (
              <label key={type.id} className="flex cursor-pointer items-center gap-3 py-3 text-xs text-foreground">
                <Checkbox checked={brandEquipmentIds.includes(type.id)} disabled={savingBrand}
                  onCheckedChange={checked => {
                    setBrandEquipmentIds(current => checked === true
                      ? [...new Set([...current, type.id])]
                      : current.filter(id => id !== type.id));
                    setBrandError("");
                  }} />
                <span className="min-w-0 flex-1 font-semibold">{type.name}</span>
              </label>
            ))}
            {types.every(type => !type.is_active) && <p className="py-3 text-xs text-muted-foreground">Cadastre um equipamento antes de adicionar marcas.</p>}
          </div>
        </div>
        {brandError && <p role="alert" className="text-xs text-red-600">{brandError}</p>}
      </div>
    </AdminDialog>
    <AdminDialog
      open={fieldFormOpen && canManageFields}
      onClose={() => { if (!saving) closeEditor(); }}
      title={editingField ? "Editar campo extra" : "Novo campo extra"}
      description="Defina o campo extra e sua obrigatoriedade padrão."
      className="max-w-lg"
      minimizable={!saving}
      footer={<div className="flex justify-end gap-2">
        <BtnSecondary onClick={closeEditor} disabled={saving}>Cancelar</BtnSecondary>
        <BtnPrimary onClick={() => void saveField()} disabled={saving}>{saving ? "Salvando..." : "Salvar"}</BtnPrimary>
      </div>}
    >
      <div className="space-y-4">
        <FInput label="Nome" required error={fieldErrors.label}
          value={fieldForm.label} onChange={(e: any) => {
            setFieldErrors(current => ({ ...current, label: undefined }));
            setFieldForm(current => ({ ...current, label: e.target.value }));
          }} />
        <FToggle label="Obrigatório" description="Novos vínculos com equipamentos já virão marcados como obrigatórios. Os vínculos existentes podem ser ajustados individualmente." checked={fieldForm.default_required}
          onChange={default_required => setFieldForm(current => ({ ...current, default_required }))} />
        <FToggle label="Identificador único" checked={fieldForm.is_identifier} onChange={is_identifier=>setFieldForm(current=>({...current,is_identifier}))}/>
        <FToggle label="Ativo" checked={fieldForm.is_active}
          onChange={is_active => setFieldForm(current => ({ ...current, is_active }))} />
      </div>
    </AdminDialog>
  </div>;
}

