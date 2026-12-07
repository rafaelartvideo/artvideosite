import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { useProgressiveItemsQuery } from "@/shared/application/useProgressivePageQuery";
import { initialPageSize, ADMIN_PAGE_SIZE_STORAGE_KEY, DEFAULT_ADMIN_PAGE_SIZE_OPTIONS } from "@/shared/domain/pagination-preferences";
import { TopTableScrollbar } from "@/shared/ui/admin/TopTableScrollbar";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { listInventorySaleSummaries } from "../infrastructure/inventory-sale-batches.repository";
import { InventorySaleWindowBadge } from "./InventorySaleWindowStatus";
import { ArrowLeftRight, Check, ChevronDown, Edit2, Eraser, List, MapPin, Package, Plus, Search, Truck } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { queryKeys } from "@/infrastructure/query/query-keys";
import {
  getInventoryItem,
  listInventoryItemSuppliers,
  listInventoryItemsPage,
  listInventoryMovementsPage,
  recordInventoryMovement,
  saveInventoryItem,
  setInventoryItemActive,
  syncInventoryItemSuppliers,
  type InventorySupplier,
} from "../infrastructure/inventory.repository";
import { AdminButton, AdminCard, AdminIconButton, AdminPage, AdminStickyToolbar, BtnPrimary, BtnSecondary, PageHeader, Section } from "@/shared/ui/admin/AdminLayout";
import { AdminActiveStateButton } from "@/shared/ui/admin/AdminActiveStateButton";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { AdminSearchPanel, AdminSearchClearButton, AdminSearchSortMenu, AdminSearchTextField } from "@/shared/ui/admin/AdminSearchPanel";
import { AdminMobileSearchSwitch } from "@/shared/ui/admin/AdminMobileSearchSwitch";
import { cn, formatCurrency, formatDateTime, formatNumber } from "@/shared/domain/formatters";
import { EmptyState, LoadingState, Toast } from "@/shared/ui/admin/AdminFeedback";
import { AdminSelect, FInput, FTextarea, FToggle, FCurrencyInput, FIntegerInput, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { PaginationBar } from "@/shared/ui/admin/AdminPagination";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/primitives/dropdown-menu";
import { InventorySuppliersEditor } from "./InventorySuppliersEditor";

type TabInventoryProps = {
  routeResourceId?: string | null;
  routeSubpage?: string | null;
  onRouteChange?: (resourceId: string | null, subpage?: string | null) => void;
};

type InventoryForm = {
  id: string;
  name: string;
  sku: string;
  description: string;
  unit: "un" | "cx";
  conversion_factor: string;
  quantity: string;
  min_quantity: string;
  initial_unit_cost: string;
  initial_supplier_entity_id: string;
  initial_reference: string;
  sale_price: string;
  storage_shelf: string;
  storage_level: string;
  storage_compartment: string;
  is_active: boolean;
};

type MovementForm = {
  type: "in" | "out" | "adjust";
  quantity: string;
  input_unit: "un" | "cx";
  supplier_entity_id: string;
  input_unit_cost: string;
  purchase_reference: string;
  reason: string;
  notes: string;
  service_order_id: string;
};

type InventoryFieldErrors = Partial<Record<keyof InventoryForm, string>>;
type MovementFieldErrors = Partial<Record<keyof MovementForm, string>>;

type MobileFilter = "name" | "sku" | "address";

const emptyInventoryForm = (): InventoryForm => ({
  id: "",
  name: "",
  sku: "",
  description: "",
  unit: "un",
  conversion_factor: "1",
  quantity: "0",
  min_quantity: "0",
  initial_unit_cost: "",
  initial_supplier_entity_id: "",
  initial_reference: "",
  sale_price: "",
  storage_shelf: "",
  storage_level: "",
  storage_compartment: "",
  is_active: true,
});

const emptyMovementForm = (): MovementForm => ({
  type: "in",
  quantity: "",
  input_unit: "un",
  supplier_entity_id: "",
  input_unit_cost: "",
  purchase_reference: "",
  reason: "",
  notes: "",
  service_order_id: "",
});

const unitLabel = (unit?: string | null) => unit === "cx" ? "cx" : "un";
const conversionFactor = (item: any) => Math.max(1, Number(item?.conversion_factor ?? 1) || 1);
const equivalentUnits = (quantity: number, item: any) => quantity * conversionFactor(item);
const storageAddress = (item: any) => [
  item?.storage_shelf ? `Estante ${item.storage_shelf}` : "",
  item?.storage_level ? `Prateleira ${item.storage_level}` : "",
  item?.storage_compartment ? `Compartimento ${item.storage_compartment}` : "",
].filter(Boolean).join(" · ");

function relatedRecord(value: any) {
  return Array.isArray(value) ? value[0] : value;
}

function lastSupplierName(item: any) {
  const supplier = relatedRecord(item?.last_supplier);
  return supplier?.name || supplier?.trade_name || supplier?.legal_name || "—";
}

function movementSupplierName(entry: any) {
  const supplier = relatedRecord(entry?.supplier);
  return supplier?.name || supplier?.trade_name || supplier?.legal_name || "—";
}

function displayBaseQuantity(value: unknown, item: any) {
  const quantity = Number(value ?? 0);
  return item?.unit === "cx" ? quantity / conversionFactor(item) : quantity;
}

function displayAverageCost(value: unknown, item: any) {
  if (value == null) return null;
  const cost = Number(value);
  return item?.unit === "cx" ? cost * conversionFactor(item) : cost;
}

function movementPresentation(value: unknown) {
  const type = String(value || "").toLowerCase();
  if (type === "in") return { label: "Entrada", sign: "+", badge: "bg-green-100 text-green-700", text: "text-green-600" };
  if (type === "out") return { label: "Saída", sign: "-", badge: "bg-red-100 text-red-700", text: "text-red-600" };
  if (type === "use") return { label: "Uso", sign: "×", badge: "bg-blue-100 text-blue-700", text: "text-blue-600" };
  if (type === "adjust") return { label: "Ajuste", sign: "~", badge: "bg-amber-100 text-amber-700", text: "text-amber-600" };
  return { label: type || "Movimentação", sign: "", badge: "bg-[#f5f7fa] text-[#5a6a82]", text: "text-[#5a6a82]" };
}

function movementOrigin(value: unknown) {
  const origin = String(value || "legacy");
  if (origin === "purchase") return "Compra";
  if (origin === "initial_balance") return "Saldo inicial";
  if (origin === "service_order") return "Ordem de serviço";
  if (origin === "return") return "Devolução";
  if (origin === "manual") return "Manual";
  return "Legado";
}

function useDebouncedValue<T>(value: T, delay = 350) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timeout = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timeout);
  }, [value, delay]);
  return debounced;
}

export function TabInventory({ routeResourceId, routeSubpage, onRouteChange }: TabInventoryProps) {
  const { activeOrganizationId, hasPermission } = useAuth();
  const canView = hasPermission("inventory.view");
  const canViewTable = hasPermission("inventory.table.view");
  const canViewDetails = hasPermission("inventory.details.view");
  const canCreate = hasPermission("inventory.create");
  const canEdit = hasPermission("inventory.update");
  const canToggleActive = hasPermission("inventory.toggle_active");
  const canViewMovements = hasPermission("inventory.movements.view");
  const canCreateMovements = hasPermission("inventory.movements.create");
  const canViewSuppliers = hasPermission("inventory.suppliers.view") || hasPermission("inventory.suppliers.manage");
  const canManageSuppliers = hasPermission("inventory.suppliers.manage");
  const canViewCosts = hasPermission("inventory.costs.view");
  const showName = hasPermission("inventory.table.name");
  const showSku = hasPermission("inventory.table.sku");
  const showUnit = hasPermission("inventory.table.unit");
  const showQuantity = hasPermission("inventory.table.quantity");
  const showMinQuantity = hasPermission("inventory.table.min_quantity");
  const showPurchasePrice = canViewCosts && hasPermission("inventory.table.purchase_price");
  const showSalePrice = hasPermission("inventory.table.sale_price");
  const showStatus = hasPermission("inventory.table.status");
  const showActions = hasPermission("inventory.table.actions");
  const queryClient = useQueryClient();

  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" } | null>(null);
  const [recordOpen, setRecordOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [form, setForm] = useState<InventoryForm>(emptyInventoryForm);
  const [fieldErrors, setFieldErrors] = useState<InventoryFieldErrors>({});
  const [history, setHistory] = useState<any[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPageSize, setHistoryPageSize] = useState(10);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [selectedItem, setSelectedItem] = useState<any>(null);
  const [linkedSuppliers, setLinkedSuppliers] = useState<InventorySupplier[]>([]);
  const [movementForm, setMovementForm] = useState<MovementForm>(emptyMovementForm);
  const [movementErrors, setMovementErrors] = useState<MovementFieldErrors>({});
  const [nameSearch, setNameSearch] = useState("");
  const [skuSearch, setSkuSearch] = useState("");
  const [addressSearch, setAddressSearch] = useState("");
  const [inventorySort, setInventorySort] = useState<"asc" | "desc">("asc");
  const [mobileFilter, setMobileFilter] = useState<MobileFilter>("name");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => Math.max(30, initialPageSize(DEFAULT_ADMIN_PAGE_SIZE_OPTIONS, ADMIN_PAGE_SIZE_STORAGE_KEY, 5)));
  const debouncedNameSearch = useDebouncedValue(nameSearch);
  const debouncedSkuSearch = useDebouncedValue(skuSearch);
  const debouncedAddressSearch = useDebouncedValue(addressSearch);

  const itemsQuery = useProgressiveItemsQuery({
    pageSize,
    queryKey: [
      ...queryKeys.inventory.lists(),
      activeOrganizationId,
      canViewCosts ? "costs" : "safe",
      {
        page,
        pageSize,
        nameSearch: debouncedNameSearch,
        skuSearch: debouncedSkuSearch,
        addressSearch: debouncedAddressSearch,
        sort: inventorySort,
      },
    ] as const,
    queryFn: (page) => listInventoryItemsPage({
      organizationId: activeOrganizationId,
      includeCosts: canViewCosts,
      page,
      pageSize,
      nameSearch: debouncedNameSearch,
      skuSearch: debouncedSkuSearch,
      addressSearch: debouncedAddressSearch,
      sort: inventorySort,
    }),
    enabled: Boolean(activeOrganizationId && canView && (canViewTable || canViewDetails || canCreate || canEdit || canViewMovements || canCreateMovements)),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[2] === activeOrganizationId && previousQuery?.queryKey[3] === (canViewCosts ? "costs" : "safe")
        ? previous : undefined,
  });
  const saleSummaryQuery = useQuery({
    queryKey: [...queryKeys.inventory.all, "sale-summary", activeOrganizationId],
    queryFn: () => listInventorySaleSummaries(activeOrganizationId!),
    enabled: Boolean(activeOrganizationId && canViewTable),
    staleTime: 30_000,
  });
  const saleSummaryByItemId = new Map((saleSummaryQuery.data || []).map(entry => [entry.inventory_item_id, entry]));
  const items = itemsQuery.data?.items ?? [];
  const totalItems = itemsQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedItems = items;
  const hasFilters = Boolean(nameSearch || skuSearch || addressSearch || inventorySort !== "asc");

  useEffect(() => {
    if (itemsQuery.error) setToast({ msg: `Erro ao carregar estoque: ${systemErrorMessage(itemsQuery.error)}`, type: "error" });
  }, [itemsQuery.error]);

  useEffect(() => {
    setPage(1);
  }, [nameSearch, skuSearch, addressSearch, inventorySort, pageSize]);

  useEffect(() => {
    if (!itemsQuery.isFetching && page > totalPages) setPage(totalPages);
  }, [itemsQuery.isFetching, page, totalPages]);

  const refreshInventory = () => queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all });
  const clearFilters = () => { setNameSearch(""); setSkuSearch(""); setAddressSearch(""); setInventorySort("asc"); setPage(1); };

  const loadSuppliers = async (itemId: string) => {
    if (!canViewSuppliers) {
      setLinkedSuppliers([]);
      return [];
    }
    try {
      const suppliers = await listInventoryItemSuppliers(itemId, activeOrganizationId);
      setLinkedSuppliers(suppliers);
      return suppliers;
    } catch (error) {
      setLinkedSuppliers([]);
      setToast({ msg: `Erro ao carregar fornecedores do item: ${systemErrorMessage(error)}`, type: "error" });
      return [];
    }
  };

  const openNew = () => {
    if (!canCreate) return;
    setSelectedItem(null);
    setForm(emptyInventoryForm());
    setFieldErrors({});
    setLinkedSuppliers([]);
    setHistoryOpen(false);
    setRecordOpen(true);
  };

  const openEdit = async (item: any) => {
    if (!(canViewDetails && canEdit)) return;
    setSelectedItem(item);
    setFieldErrors({});
    setForm({
      id: item.id,
      name: item.name || "",
      sku: item.sku || "",
      description: item.description || "",
      unit: item.unit === "cx" ? "cx" : "un",
      conversion_factor: String(conversionFactor(item)),
      quantity: String(Number(item.quantity ?? 0)),
      min_quantity: String(Number(item.min_quantity ?? 0)),
      initial_unit_cost: "",
      initial_supplier_entity_id: "",
      initial_reference: "",
      sale_price: item.sale_price == null ? "" : String(item.sale_price),
      storage_shelf: item.storage_shelf || "",
      storage_level: item.storage_level || "",
      storage_compartment: item.storage_compartment || "",
      is_active: item.is_active !== false,
    });
    setHistoryOpen(false);
    setRecordOpen(true);
    await loadSuppliers(item.id);
  };

  const openHistory = (item: any) => {
    if (!canViewMovements) return;
    setSelectedItem(item);
    setRecordOpen(false);
    setHistoryPage(1);
    setHistoryOpen(true);
  };

  const openMovement = async (item: any) => {
    if (!canCreateMovements) return;
    setSelectedItem(item);
    setMovementForm({ ...emptyMovementForm(), input_unit: item.unit === "cx" ? "cx" : "un" });
    setMovementErrors({});
    setHistoryOpen(false);
    setRecordOpen(false);
    await loadSuppliers(item.id);
  };

  const closePage = () => {
    setRecordOpen(false);
    setHistoryOpen(false);
    setHistory([]);
    setHistoryTotal(0);
    setHistoryPage(1);
    setSelectedItem(null);
    setLinkedSuppliers([]);
    setFieldErrors({});
    setMovementErrors({});
    onRouteChange?.(null, null);
  };

  const openNewPage = () => canCreate && (onRouteChange ? onRouteChange("new", null) : openNew());
  const openEditPage = (item: any) => canViewDetails && canEdit && (onRouteChange ? onRouteChange(item.id, "edit") : void openEdit(item));
  const openHistoryPage = (item: any) => canViewMovements && (onRouteChange ? onRouteChange(item.id, "history") : openHistory(item));
  const openMovementPage = (item: any) => canCreateMovements && (onRouteChange ? onRouteChange(item.id, "move") : void openMovement(item));

  useEffect(() => {
    if (!historyOpen || !selectedItem?.id || !canViewMovements) return;

    let cancelled = false;
    setHistoryLoading(true);

    void listInventoryMovementsPage(
      selectedItem.id,
      activeOrganizationId,
      canViewCosts,
      historyPage,
      historyPageSize,
    )
      .then(result => {
        if (cancelled) return;
        setHistory(result.items);
        setHistoryTotal(result.total);
        const totalPages = Math.max(1, Math.ceil(result.total / historyPageSize));
        if (historyPage > totalPages) setHistoryPage(totalPages);
      })
      .catch(error => {
        if (cancelled) return;
        setToast({ msg: `Erro ao carregar histórico: ${systemErrorMessage(error)}`, type: "error" });
        setHistory([]);
        setHistoryTotal(0);
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    historyOpen,
    selectedItem?.id,
    activeOrganizationId,
    canViewCosts,
    canViewMovements,
    historyPage,
    historyPageSize,
  ]);

  useEffect(() => {
    if (!routeResourceId) {
      if (recordOpen || historyOpen || selectedItem) {
        setRecordOpen(false);
        setHistoryOpen(false);
        setSelectedItem(null);
        setLinkedSuppliers([]);
      }
      return;
    }
    if (routeResourceId === "new") {
      if (canCreate && !recordOpen) openNew();
      return;
    }
    const item = items.find((entry: any) => entry.id === routeResourceId)
      || (selectedItem?.id === routeResourceId ? selectedItem : null);

    if (!item) {
      void getInventoryItem(routeResourceId, activeOrganizationId, canViewCosts)
        .then(loadedItem => {
          if (!loadedItem) return;
          if (routeSubpage === "edit" && canViewDetails && canEdit) void openEdit(loadedItem);
          if (routeSubpage === "history" && canViewMovements) openHistory(loadedItem);
          if (routeSubpage === "move" && canCreateMovements) void openMovement(loadedItem);
        })
        .catch(error => setToast({ msg: `Erro ao carregar item: ${systemErrorMessage(error)}`, type: "error" }));
      return;
    }

    if (routeSubpage === "edit" && canViewDetails && canEdit && (!recordOpen || selectedItem?.id !== item.id)) void openEdit(item);
    if (routeSubpage === "history" && canViewMovements && (!historyOpen || selectedItem?.id !== item.id)) openHistory(item);
    if (routeSubpage === "move" && canCreateMovements && (recordOpen || historyOpen || selectedItem?.id !== item.id)) void openMovement(item);
  }, [routeResourceId, routeSubpage, items, recordOpen, historyOpen, selectedItem?.id, canCreate, canViewDetails, canEdit, canViewMovements, canCreateMovements]);

  const saveItem = async () => {
    const canSave = selectedItem ? canEdit : canCreate;
    if (!canSave) return;

    const factor = Number(form.conversion_factor);
    const initialQuantity = Number(form.quantity || 0);
    const minQuantity = Number(form.min_quantity || 0);
    const salePrice = form.sale_price.trim() === "" ? null : Number(form.sale_price);
    const initialUnitCost = form.initial_unit_cost.trim() === "" ? null : Number(form.initial_unit_cost);
    const nextErrors: InventoryFieldErrors = {};

    if (!form.name.trim()) nextErrors.name = "Informe o nome do item do estoque.";
    if (!Number.isInteger(factor) || factor < 1) nextErrors.conversion_factor = "Informe quantas unidades inteiras existem em cada caixa.";
    if (!selectedItem && (!Number.isInteger(initialQuantity) || initialQuantity < 0)) nextErrors.quantity = "Informe um saldo inicial inteiro e não negativo.";
    if (!Number.isInteger(minQuantity) || minQuantity < 0) nextErrors.min_quantity = "Informe uma quantidade mínima inteira e não negativa.";
    if (salePrice !== null && (!Number.isFinite(salePrice) || salePrice < 0)) nextErrors.sale_price = "Informe um valor de venda válido e não negativo.";
    if (!selectedItem && initialUnitCost !== null && (!Number.isFinite(initialUnitCost) || initialUnitCost < 0)) nextErrors.initial_unit_cost = "Informe um custo inicial válido e não negativo.";
    if (!selectedItem && form.initial_supplier_entity_id && !linkedSuppliers.some(supplier => supplier.id === form.initial_supplier_entity_id)) {
      nextErrors.initial_supplier_entity_id = "O fornecedor do saldo inicial precisa estar vinculado ao item.";
    }

    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    const commonPayload = {
      name: form.name.trim(),
      sku: form.sku.trim() || null,
      description: form.description.trim() || null,
      sale_price: salePrice,
      is_active: form.is_active,
      min_quantity: minQuantity,
      storage_shelf: form.storage_shelf.trim() || null,
      storage_level: form.storage_level.trim() || null,
      storage_compartment: form.storage_compartment.trim() || null,
      unit: form.unit,
      conversion_factor: factor,
    };

    try {
      if (selectedItem) {
        await saveInventoryItem(commonPayload, selectedItem.id, activeOrganizationId);
        if (canManageSuppliers) await syncInventoryItemSuppliers(selectedItem.id, linkedSuppliers.map(supplier => supplier.id), activeOrganizationId);
      } else {
        await saveInventoryItem({
          ...commonPayload,
          supplier_entity_ids: canManageSuppliers ? linkedSuppliers.filter(supplier => supplier.is_active !== false).map(supplier => supplier.id) : [],
          initial_quantity: initialQuantity,
          initial_supplier_entity_id: form.initial_supplier_entity_id || null,
          initial_unit_cost: initialUnitCost,
          initial_reference: form.initial_reference.trim() || null,
        }, undefined, activeOrganizationId);
      }
      setToast({ msg: selectedItem ? "Item atualizado." : "Item cadastrado com histórico de saldo inicial.", type: "success" });
      closePage();
      await refreshInventory();
    } catch (error) {
      setToast({ msg: `Erro ao salvar item: ${systemErrorMessage(error)}`, type: "error" });
    }
  };

  const toggleActive = async (item: any) => {
    if (!canToggleActive) return;
    if (item?.product_id) {
      setToast({ msg: "Itens vinculados a Produtos devem ser ativados ou inativados pelo cadastro do produto.", type: "error" });
      return;
    }
    const next = item.is_active === false;
    try {
      await setInventoryItemActive(item.id, next, activeOrganizationId);
      setToast({ msg: next ? "Item ativado." : "Item inativado.", type: "success" });
      await refreshInventory();
    } catch (error) {
      setToast({ msg: `Erro ao alterar status: ${systemErrorMessage(error)}`, type: "error" });
    }
  };

  const saveMovement = async () => {
    if (!selectedItem || !canCreateMovements) return;
    const quantity = Number(movementForm.quantity || 0);
    const movementType = movementForm.type === "in" ? "IN" : movementForm.type === "out" ? "OUT" : "ADJUST";
    const nextErrors: MovementFieldErrors = {};

    if (!Number.isInteger(quantity) || quantity < 0 || (movementType !== "ADJUST" && quantity <= 0)) {
      nextErrors.quantity = movementType === "ADJUST"
        ? "Informe o novo saldo inteiro e não negativo."
        : "Informe uma quantidade inteira maior que zero.";
    }
    if (movementType === "IN") {
      const cost = movementForm.input_unit_cost.trim() === "" ? NaN : Number(movementForm.input_unit_cost);
      if (!Number.isFinite(cost) || cost < 0) nextErrors.input_unit_cost = "Informe o valor pago por unidade/caixa nesta entrada.";
    }
    if (movementType === "ADJUST" && !movementForm.reason.trim()) {
      nextErrors.reason = "Informe a justificativa do ajuste de estoque.";
    }

    setMovementErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    try {
      const currentItem = await getInventoryItem(selectedItem.id, activeOrganizationId, canViewCosts);
      if (!currentItem) throw new Error("O item do estoque não foi encontrado.");
      if (currentItem.is_active === false) throw new Error("O item está inativo e não pode receber movimentações.");
      const inputUnit = movementType === "ADJUST" ? (currentItem.unit === "cx" ? "cx" : "un") : movementForm.input_unit;
      await recordInventoryMovement({
        inventory_item_id: selectedItem.id,
        movement_type: movementType,
        input_quantity: quantity,
        input_unit: inputUnit,
        supplier_entity_id: movementType === "IN" ? (movementForm.supplier_entity_id || null) : null,
        input_unit_cost: movementType === "IN" ? Number(movementForm.input_unit_cost) : null,
        purchase_reference: movementType === "IN" ? movementForm.purchase_reference : null,
        reason: movementForm.reason.trim() || (movementType === "IN" ? "Entrada de compra" : movementType === "OUT" ? "Saída manual" : null),
        service_order_id: movementForm.service_order_id.trim() || null,
        movement_origin: movementType === "IN" ? "purchase" : "manual",
        notes: movementForm.notes.trim() || null,
      }, activeOrganizationId);
      setToast({ msg: "Movimentação registrada com sucesso.", type: "success" });
      setMovementForm(emptyMovementForm());
      closePage();
      await refreshInventory();
    } catch (error) {
      setToast({ msg: `Erro na movimentação: ${systemErrorMessage(error)}`, type: "error" });
    }
  };

  if (!canView) return null;

  const routePageReady = recordOpen || historyOpen || (selectedItem && routeSubpage === "move");
  const movementQuantity = Number(movementForm.quantity || 0);
  const movementInputUnit = movementForm.type === "adjust" ? (selectedItem?.unit === "cx" ? "cx" : "un") : movementForm.input_unit;
  const movementBaseQuantity = movementInputUnit === "cx" ? movementQuantity * conversionFactor(selectedItem) : movementQuantity;
  const mobileValue = mobileFilter === "name" ? nameSearch : mobileFilter === "sku" ? skuSearch : addressSearch;
  const setMobileValue = (value: string) => mobileFilter === "name" ? setNameSearch(value) : mobileFilter === "sku" ? setSkuSearch(value) : setAddressSearch(value);
  const activeLinkedSuppliers = linkedSuppliers.filter(supplier => supplier.is_active !== false);
  const linkedToProduct = Boolean(selectedItem?.product_id);

  return <div className="min-w-0 space-y-5 md:space-y-3 [&>header]:md:pb-3">
    {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}

    {!routeResourceId && (itemsQuery.isPending && canViewTable ? <AdminWorkspaceSkeleton pageHeader searchFields={4} columns={8} rows={pageSize} /> : <>
      <PageHeader title="Estoque" subtitle="Controle de itens, fornecedores, custos e movimentações do almoxarifado" actions={canCreate ? <AdminButton onClick={openNewPage} className="text-xs"><Plus size={14} /> Novo item</AdminButton> : null} />

      {canViewTable && <><AdminSearchPanel title="Buscar estoque" headerActions={<>
        {hasFilters && <AdminSearchClearButton onClick={clearFilters} />}
        <AdminSearchSortMenu value={inventorySort} onChange={setInventorySort}
          options={[{ value: "asc", label: "Nome A–Z" }, { value: "desc", label: "Nome Z–A" }]} />
      </>}>
        <AdminMobileSearchSwitch
          value={mobileFilter}
          options={[{ value: "name", label: "Nome" }, { value: "sku", label: "SKU" }, { value: "address", label: "Endereço" }]}
          onChange={setMobileFilter}
        >
          <div className="relative"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5a6a82]" /><input value={mobileValue} onChange={event => setMobileValue(event.target.value)} placeholder={mobileFilter === "name" ? "Digite o nome da peça" : mobileFilter === "sku" ? "Digite o SKU" : "Estante, prateleira ou compartimento"} className={cn(INPUT, "h-[42px] w-full pl-9 text-sm")} /></div>
        </AdminMobileSearchSwitch>
        <div className="hidden grid-cols-1 gap-2 md:grid md:grid-cols-3">
          <SearchField label="Nome" value={nameSearch} onChange={setNameSearch} placeholder="Digite o nome da peça" />
          <SearchField label="SKU" value={skuSearch} onChange={setSkuSearch} placeholder="Digite o SKU" />
          <SearchField label="Endereço" value={addressSearch} onChange={setAddressSearch} placeholder="Estante, prateleira ou compartimento" />
        </div>
      </AdminSearchPanel>

      <AdminProgressiveTable className="[&_th]:md:py-2 [&_td]:md:py-2.5" {...itemsQuery.progressive} countLabel="itens" hasActiveFilters={hasFilters}>{items.length === 0 ? <EmptyState icon={Package} title={totalItems === 0 && !hasFilters ? "Nenhum item em estoque" : "Nenhum item encontrado"} message={totalItems === 0 && !hasFilters ? "Cadastre um item para começar a controlar o inventário." : "Ajuste os filtros para encontrar a peça."} /> : <>
        <div className="divide-y divide-[#0d1b2e]/8 md:hidden">{pagedItems.map((item: any) => {
          const quantity = Number(item.quantity ?? 0);
          const minQuantity = Number(item.min_quantity ?? 0);
          const lowStock = quantity <= minQuantity;
          return <article key={item.id} className="min-w-0 space-y-3 p-4">
            <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="break-words text-sm font-black text-[#0d1b2e]">{item.name}</p><p className="mt-1 font-mono text-[10px] font-semibold text-[#5a6a82]">SKU {item.sku || "—"}</p><div className="mt-1"><InventorySaleWindowBadge summary={saleSummaryByItemId.get(String(item.id))} unit={item.unit === "cx" ? "cx" : "un"} factor={item.unit === "cx" ? conversionFactor(item) : 1}/></div></div>{showStatus && <span className={cn("rounded-full px-2 py-1 text-[10px] font-bold", item.is_active !== false ? "bg-green-100 text-green-700" : "bg-[#f5f7fa] text-[#5a6a82]")}>{item.is_active !== false ? "Ativo" : "Inativo"}</span>}</div>
            {storageAddress(item) && <div className="flex items-start gap-2 rounded-lg bg-[#f5f7fa] px-3 py-2 text-xs font-semibold text-[#34445b]"><MapPin size={14} className="mt-0.5 shrink-0 text-[#0057e7]" /><span>{storageAddress(item)}</span></div>}
            {showQuantity && <div className={cn("rounded-xl border px-3 py-2.5", quantity === 0 ? "border-red-200 bg-red-50" : lowStock ? "border-amber-200 bg-amber-50" : "border-emerald-200 bg-emerald-50")}><p className="text-[9px] font-bold uppercase text-[#5a6a82]">Quantidade atual</p><p className={cn("text-xl font-black", quantity === 0 ? "text-red-700" : lowStock ? "text-amber-700" : "text-emerald-700")}>{formatNumber(quantity)} <span className="text-[11px]">{showUnit ? unitLabel(item.unit) : ""}</span></p>{item.unit === "cx" && <p className="text-[10px] font-semibold text-[#5a6a82]">{formatNumber(equivalentUnits(quantity, item))} un no total</p>}</div>}
            <div className="grid grid-cols-2 gap-3 text-xs">{showMinQuantity && <Info label="Mínimo" value={`${formatNumber(minQuantity)}${showUnit ? ` ${unitLabel(item.unit)}` : ""}`} />}{showUnit && <Info label="Unidade" value={`${unitLabel(item.unit)}${conversionFactor(item) > 1 ? ` · ${formatNumber(conversionFactor(item))} un/cx` : ""}`} />}{showPurchasePrice && <Info label="Última compra" value={formatCurrency(item.purchase_price)} />}{canViewCosts && <Info label="Custo médio" value={formatCurrency(item.average_cost)} />}{canViewCosts && <Info label="Valor em estoque" value={formatCurrency(item.stock_value)} />}{showSalePrice && <Info label="Venda" value={formatCurrency(item.sale_price)} />}</div>
            {showActions && <div className="border-t border-[#0d1b2e]/8 pt-3"><div className="grid grid-cols-2 gap-2">{canViewDetails && canEdit && <AdminButton variant="secondary" size="sm" onClick={() => openEditPage(item)} className="h-10"><Edit2 size={15} /> Editar</AdminButton>}{canCreateMovements && <AdminButton size="sm" onClick={() => openMovementPage(item)} className="h-10"><ArrowLeftRight size={15} /> Movimentar</AdminButton>}</div><div className="mt-2 flex justify-end gap-1.5">{canViewMovements && <AdminIconButton ariaLabel="Histórico" onClick={() => openHistoryPage(item)} className="h-10 w-10"><List size={16} /></AdminIconButton>}{canToggleActive && !item.product_id && <AdminActiveStateButton active={item.is_active !== false} entityLabel="item" onClick={() => void toggleActive(item)} className="h-10 w-10" iconSize={16} />}</div></div>}
          </article>;
        })}</div>

        <div className="hidden overflow-x-auto md:block"><TopTableScrollbar /><table className="min-w-[1120px]"><thead><tr>{showName && <th className="text-left">Nome</th>}{showSku && <th className="text-left">SKU</th>}<th className="text-left">Endereço</th>{showUnit && <th className="text-left">Unidade</th>}{showQuantity && <th className="text-left">Quantidade</th>}{showMinQuantity && <th className="text-left">Mínimo</th>}{showPurchasePrice && <th className="text-left">Última compra</th>}{canViewCosts && <th className="text-left">Custo médio</th>}{canViewCosts && <th className="text-left">Valor estoque</th>}{showSalePrice && <th className="text-left">Venda</th>}{showStatus && <th className="text-left">Status</th>}{showActions && <th className="text-right">Ações</th>}</tr></thead><tbody>{pagedItems.map((item: any) => {
          const quantity = Number(item.quantity ?? 0);
          const minQuantity = Number(item.min_quantity ?? 0);
          return <tr key={item.id}>{showName && <td><div className="font-semibold text-[#0d1b2e]">{item.name}</div><div className="mt-1"><InventorySaleWindowBadge summary={saleSummaryByItemId.get(String(item.id))} unit={item.unit === "cx" ? "cx" : "un"} factor={item.unit === "cx" ? conversionFactor(item) : 1}/></div>{item.description && <div className="max-w-sm text-[11px] text-[#5a6a82]">{item.description}</div>}</td>}{showSku && <td className="font-mono text-xs text-[#5a6a82]">{item.sku || "—"}</td>}<td className="max-w-[220px] text-xs text-[#5a6a82]">{storageAddress(item) || "—"}</td>{showUnit && <td className="text-xs text-[#5a6a82]">{unitLabel(item.unit)}{conversionFactor(item) > 1 && <div className="text-[10px]">{formatNumber(conversionFactor(item))} un/cx</div>}</td>}{showQuantity && <td className={cn("font-bold", quantity === 0 ? "text-red-700" : quantity <= minQuantity ? "text-amber-700" : "text-[#0d1b2e]")}>{formatNumber(quantity)}{item.unit === "cx" && <div className="text-[10px] font-normal text-[#5a6a82]">{formatNumber(equivalentUnits(quantity, item))} un</div>}</td>}{showMinQuantity && <td className="text-xs text-[#5a6a82]">{formatNumber(minQuantity)}</td>}{showPurchasePrice && <td className="text-xs text-[#5a6a82]">{formatCurrency(item.purchase_price)}</td>}{canViewCosts && <td className="text-xs text-[#5a6a82]">{formatCurrency(item.average_cost)}</td>}{canViewCosts && <td className="text-xs font-semibold text-[#0d1b2e]">{formatCurrency(item.stock_value)}</td>}{showSalePrice && <td className="text-xs text-[#5a6a82]">{formatCurrency(item.sale_price)}</td>}{showStatus && <td><span className={cn("rounded-full px-2 py-0.5 text-[10px] font-bold", item.is_active !== false ? "bg-green-100 text-green-700" : "bg-[#f5f7fa] text-[#5a6a82]")}>{item.is_active !== false ? "Ativo" : "Inativo"}</span></td>}{showActions && <td><div className="flex justify-end gap-1">{canViewDetails && canEdit && <AdminIconButton ariaLabel="Editar" onClick={() => openEditPage(item)}><Edit2 size={14} /></AdminIconButton>}{canViewMovements && <AdminIconButton ariaLabel="Histórico" onClick={() => openHistoryPage(item)}><List size={14} /></AdminIconButton>}{canCreateMovements && <AdminIconButton ariaLabel="Movimentar" onClick={() => openMovementPage(item)}><ArrowLeftRight size={14} /></AdminIconButton>}{canToggleActive && !item.product_id && <AdminActiveStateButton active={item.is_active !== false} entityLabel="item" onClick={() => void toggleActive(item)} iconSize={14} />}</div></td>}</tr>;
        })}</tbody></table></div>
        
      </>}</AdminProgressiveTable></>}
    </>)}

    {routeResourceId && !routePageReady && <AdminCard className="p-8"><LoadingState /></AdminCard>}

    {recordOpen && <AdminPage open onClose={closePage} breadcrumb="Estoque" title={selectedItem ? "Editar item" : "Novo item"} subtitle={selectedItem ? "Atualize o cadastro, fornecedores e localização da peça." : "Cadastre o item e registre o saldo inicial com rastreabilidade."} maxW="max-w-4xl">
      <div className="space-y-5 p-4 sm:p-5">
        {selectedItem && canViewCosts && <Section title="Custos e última compra"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Metric label="Último preço" value={formatCurrency(selectedItem.purchase_price)} /><Metric label="Custo médio" value={formatCurrency(selectedItem.average_cost)} /><Metric label="Valor em estoque" value={formatCurrency(selectedItem.stock_value)} /><Metric label="Último fornecedor" value={lastSupplierName(selectedItem)} /></div>{selectedItem.last_purchase_at && <p className="mt-3 text-xs text-[#5a6a82]">Última compra registrada em {formatDateTime(selectedItem.last_purchase_at)}.</p>}</Section>}

        {linkedToProduct && <AdminCard className="border-primary/15 bg-primary-soft p-4 shadow-none"><p className="text-sm font-black text-[#0d1b2e]">Item vinculado ao módulo Produtos</p><p className="mt-1 text-xs leading-5 text-[#5a6a82]">Nome, SKU, descrição, preço de venda, unidade e status são controlados pelo cadastro do produto. Aqui permanecem localização, estoque, fornecedores, custos e movimentações.</p></AdminCard>}

        <Section title="Dados da peça"><div className="grid gap-4 sm:grid-cols-2"><FInput label="Nome" required disabled={linkedToProduct} error={fieldErrors.name} value={form.name} onChange={(event: any) => { setFieldErrors(current => ({ ...current, name: undefined })); setForm({ ...form, name: event.target.value }); }} /><FInput label="SKU" disabled={linkedToProduct} value={form.sku} onChange={(event: any) => setForm({ ...form, sku: event.target.value })} /><div className="sm:col-span-2"><FTextarea label="Descrição" disabled={linkedToProduct} value={form.description} onChange={(event: any) => setForm({ ...form, description: event.target.value })} rows={3} /></div><FCurrencyInput label="Valor de venda" disabled={linkedToProduct} error={fieldErrors.sale_price} value={form.sale_price} onChange={(event: any) => { setFieldErrors(current => ({ ...current, sale_price: undefined })); setForm({ ...form, sale_price: event.target.value }); }} /><div className="flex items-end"><FToggle label="Item ativo" disabled={linkedToProduct} checked={form.is_active} onChange={value => setForm({ ...form, is_active: value })} /></div></div></Section>

        <Section title="Controle de estoque"><div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div><label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-[#5a6a82]">Unidade padrão</label><AdminSelect value={form.unit} onValueChange={unit => setForm(current => ({ ...current, unit: unit === "cx" ? "cx" : "un" }))} options={[{ value: "un", label: "Unidade (un)" }, { value: "cx", label: "Caixa (cx)" }]} disabled={linkedToProduct} ariaLabel="Unidade padrão do item" /></div>
            <div><FIntegerInput label="Unidades por caixa" required disabled={linkedToProduct} error={fieldErrors.conversion_factor} value={form.conversion_factor} onChange={(event: any) => { setFieldErrors(current => ({ ...current, conversion_factor: undefined })); setForm({ ...form, conversion_factor: event.target.value }); }} /><p className="mt-1 text-[10px] leading-4 text-[#5a6a82]">Usado também quando uma compra ou saída for registrada em caixa.</p></div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">{!selectedItem && <FIntegerInput label={`Saldo inicial (${form.unit})`} error={fieldErrors.quantity} value={form.quantity} onChange={(event: any) => { setFieldErrors(current => ({ ...current, quantity: undefined })); setForm({ ...form, quantity: event.target.value }); }} />}<FIntegerInput label={`Quantidade mínima (${form.unit})`} error={fieldErrors.min_quantity} value={form.min_quantity} onChange={(event: any) => { setFieldErrors(current => ({ ...current, min_quantity: undefined })); setForm({ ...form, min_quantity: event.target.value }); }} /></div>
          {!selectedItem && form.unit === "cx" && Number(form.conversion_factor) > 0 && <AdminCard className="bg-[#f8fafc] p-3 shadow-none"><p className="text-xs font-semibold text-[#5a6a82]">{formatNumber(Number(form.quantity || 0))} cx = {formatNumber(Number(form.quantity || 0) * Number(form.conversion_factor || 0))} un</p></AdminCard>}
          {!selectedItem && Number(form.quantity || 0) > 0 && <div className="grid gap-4 border-t border-[#0d1b2e]/8 pt-4 sm:grid-cols-2">{canViewCosts && <FCurrencyInput label={`Custo do saldo inicial (${form.unit})`} error={fieldErrors.initial_unit_cost} value={form.initial_unit_cost} onChange={(event: any) => { setFieldErrors(current => ({ ...current, initial_unit_cost: undefined })); setForm({ ...form, initial_unit_cost: event.target.value }); }} />}{canViewSuppliers && <div><label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-[#5a6a82]">Fornecedor do saldo inicial</label><AdminSelect value={form.initial_supplier_entity_id} onValueChange={value => { setFieldErrors(current => ({ ...current, initial_supplier_entity_id: undefined })); setForm({ ...form, initial_supplier_entity_id: value }); }} options={[{ value: "", label: "Sem fornecedor informado" }, ...linkedSuppliers.filter(supplier => supplier.is_active !== false).map(supplier => ({ value: supplier.id, label: supplier.name }))]} ariaLabel="Fornecedor do saldo inicial" />{fieldErrors.initial_supplier_entity_id && <p className="mt-1 break-words text-[10px] font-semibold leading-relaxed text-red-600">{fieldErrors.initial_supplier_entity_id}</p>}</div>}<div className="sm:col-span-2"><FInput label="Documento / referência do saldo inicial" value={form.initial_reference} onChange={(event: any) => setForm({ ...form, initial_reference: event.target.value })} placeholder="NF, pedido, inventário inicial..." /></div></div>}
        </div></Section>

        {canViewSuppliers && <InventorySuppliersEditor organizationId={activeOrganizationId} value={linkedSuppliers} onChange={setLinkedSuppliers} disabled={!canManageSuppliers} />}

        <Section title="Endereço da peça"><div className="grid gap-4 sm:grid-cols-3"><FInput label="Estante" value={form.storage_shelf} onChange={(event: any) => setForm({ ...form, storage_shelf: event.target.value })} placeholder="Ex.: A, 1, A1" /><FInput label="Prateleira" value={form.storage_level} onChange={(event: any) => setForm({ ...form, storage_level: event.target.value })} placeholder="Ex.: 1, B, 2B" /><FInput label="Compartimento" value={form.storage_compartment} onChange={(event: any) => setForm({ ...form, storage_compartment: event.target.value })} placeholder="Ex.: A, 12, C3" /></div></Section>
      </div>
      <AdminStickyToolbar className="justify-end"><BtnSecondary onClick={closePage}>Cancelar</BtnSecondary><BtnPrimary onClick={() => void saveItem()}>{selectedItem ? "Salvar" : "Cadastrar"}</BtnPrimary></AdminStickyToolbar>
    </AdminPage>}

    {selectedItem && !recordOpen && !historyOpen && canCreateMovements && routeSubpage === "move" && <AdminPage open onClose={closePage} breadcrumb="Estoque" title={`Movimentação — ${selectedItem.name}`} subtitle="Registre compras, saídas e ajustes com histórico completo" maxW="max-w-2xl">
      <div className="space-y-5 p-4 sm:p-5">
        <div className="grid gap-3 sm:grid-cols-2"><AdminCard className="bg-[#f8fafc] p-4 shadow-none"><p className="text-[10px] font-bold uppercase text-[#5a6a82]">Quantidade atual</p><p className="mt-1 text-lg font-black">{formatNumber(Number(selectedItem.quantity ?? 0))} {unitLabel(selectedItem.unit)}</p></AdminCard><AdminCard className="bg-[#f8fafc] p-4 shadow-none"><p className="text-[10px] font-bold uppercase text-[#5a6a82]">Endereço</p><p className="mt-1 text-sm font-bold">{storageAddress(selectedItem) || "Não informado"}</p></AdminCard></div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-[#5a6a82]">Tipo de movimentação</label><AdminSelect value={movementForm.type} onValueChange={type => { setMovementErrors({}); setMovementForm({ ...emptyMovementForm(), type: type === "out" ? "out" : type === "adjust" ? "adjust" : "in", input_unit: selectedItem.unit === "cx" ? "cx" : "un" }); }} options={[{ value: "in", label: "Entrada / Compra" }, { value: "out", label: "Saída" }, { value: "adjust", label: "Ajuste de saldo" }]} ariaLabel="Tipo de movimentação" /></div>
          {movementForm.type !== "adjust" && <div><label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-[#5a6a82]">Unidade da movimentação</label><AdminSelect value={movementForm.input_unit} onValueChange={value => setMovementForm({ ...movementForm, input_unit: value === "cx" ? "cx" : "un" })} options={[{ value: "un", label: "Unidade (un)" }, { value: "cx", label: `Caixa (cx) · ${formatNumber(conversionFactor(selectedItem))} un/cx` }]} ariaLabel="Unidade da movimentação" /></div>}
        </div>
        <FIntegerInput label={movementForm.type === "adjust" ? `Novo saldo (${unitLabel(selectedItem.unit)})` : `Quantidade (${movementInputUnit})`} error={movementErrors.quantity} value={movementForm.quantity} onChange={(event: any) => { setMovementErrors(current => ({ ...current, quantity: undefined })); setMovementForm({ ...movementForm, quantity: event.target.value }); }} />
        {movementInputUnit === "cx" && movementQuantity >= 0 && movementForm.quantity !== "" && <AdminCard className="border-blue-100 bg-blue-50 p-3 shadow-none"><p className="text-sm font-black text-blue-800">{formatNumber(movementQuantity)} cx × {formatNumber(conversionFactor(selectedItem))} = {formatNumber(movementBaseQuantity)} un</p></AdminCard>}

        {movementForm.type === "in" && <Section title="Compra"><div className="grid gap-4 sm:grid-cols-2"><div><label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-[#5a6a82]">Fornecedor</label><AdminSelect value={movementForm.supplier_entity_id} onValueChange={value => setMovementForm({ ...movementForm, supplier_entity_id: value })} options={[{ value: "", label: "Nenhum" }, ...activeLinkedSuppliers.map(supplier => ({ value: supplier.id, label: supplier.name }))]} ariaLabel="Fornecedor da entrada" /></div><FCurrencyInput label={`Valor pago por ${movementForm.input_unit} *`} error={movementErrors.input_unit_cost} value={movementForm.input_unit_cost} onChange={(event: any) => { setMovementErrors(current => ({ ...current, input_unit_cost: undefined })); setMovementForm({ ...movementForm, input_unit_cost: event.target.value }); }} /><div className="sm:col-span-2"><FInput label="Documento / referência" value={movementForm.purchase_reference} onChange={(event: any) => setMovementForm({ ...movementForm, purchase_reference: event.target.value })} placeholder="NF, pedido, cupom, referência..." /></div>{movementQuantity > 0 && movementForm.input_unit_cost !== "" && <AdminCard className="sm:col-span-2 bg-[#f8fafc] p-3 shadow-none"><p className="text-xs text-[#5a6a82]">Total desta entrada</p><p className="mt-1 text-base font-black text-[#0d1b2e]">{formatCurrency(movementQuantity * Number(movementForm.input_unit_cost || 0))}</p></AdminCard>}</div></Section>}

        <FInput label={movementForm.type === "adjust" ? "Justificativa *" : "Motivo"} error={movementErrors.reason} value={movementForm.reason} onChange={(event: any) => { setMovementErrors(current => ({ ...current, reason: undefined })); setMovementForm({ ...movementForm, reason: event.target.value }); }} placeholder={movementForm.type === "adjust" ? "Explique por que o saldo foi ajustado" : "Opcional"} />
        <FTextarea label="Observações" value={movementForm.notes} onChange={(event: any) => setMovementForm({ ...movementForm, notes: event.target.value })} rows={3} />
        <FInput label="OS relacionada (opcional)" value={movementForm.service_order_id} onChange={(event: any) => setMovementForm({ ...movementForm, service_order_id: event.target.value })} />
      </div>
      <AdminStickyToolbar className="justify-end"><BtnSecondary onClick={closePage}>Cancelar</BtnSecondary><BtnPrimary onClick={() => void saveMovement()}>Registrar</BtnPrimary></AdminStickyToolbar>
    </AdminPage>}

    {historyOpen && selectedItem && canViewMovements && <AdminPage open onClose={closePage} breadcrumb="Estoque" title={`Histórico — ${selectedItem.name}`} subtitle="Movimentações auditáveis do item" maxW="max-w-3xl"><div className="p-4 sm:p-5">{historyLoading && history.length === 0 ? <LoadingState text="Carregando histórico..." /> : history.length === 0 ? <p className="text-sm text-[#5a6a82]">Nenhuma movimentação registrada.</p> : <div className="space-y-3">{history.map((entry: any) => {
      const presentation = movementPresentation(entry.movement_type);
      const displayUnit = entry.display_unit || unitLabel(selectedItem.unit);
      const before = entry.previous_quantity == null ? null : displayBaseQuantity(entry.previous_quantity, selectedItem);
      const after = entry.resulting_quantity == null ? null : displayBaseQuantity(entry.resulting_quantity, selectedItem);
      const averageBefore = displayAverageCost(entry.average_cost_before, selectedItem);
      const averageAfter = displayAverageCost(entry.average_cost_after, selectedItem);
      return <AdminCard key={entry.id} className="bg-[#f8fafc] p-4 shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-2"><span className={cn("rounded-full px-2.5 py-1 text-[10px] font-black uppercase", presentation.badge)}>{presentation.label}</span><span className="rounded-full bg-white px-2.5 py-1 text-[10px] font-bold text-[#5a6a82]">{movementOrigin(entry.movement_origin)}</span></div><span className={cn("text-sm font-black", presentation.text)}>{presentation.sign}{formatNumber(Number(entry.quantity || 0))} {displayUnit}</span></div>
        <div className="mt-3 grid gap-2 text-[11px] text-[#5a6a82] sm:grid-cols-2 lg:grid-cols-3"><HistoryValue label="Data" value={formatDateTime(entry.created_at)} /><HistoryValue label="Usuário" value={entry.created_by_profile?.full_name || "—"} /><HistoryValue label="OS" value={entry.service_order?.os_number || "—"} />{before !== null && <HistoryValue label="Saldo anterior" value={`${formatNumber(before)} ${unitLabel(selectedItem.unit)}`} />}{after !== null && <HistoryValue label="Saldo posterior" value={`${formatNumber(after)} ${unitLabel(selectedItem.unit)}`} />}{displayUnit === "cx" && Number(entry.conversion_factor_snapshot || 0) > 0 && <HistoryValue label="Conversão" value={`${formatNumber(Number(entry.conversion_factor_snapshot))} un/cx`} />}{entry.supplier_entity_id && <HistoryValue label="Fornecedor" value={movementSupplierName(entry)} />}{entry.purchase_reference && <HistoryValue label="Referência" value={entry.purchase_reference} />}{canViewCosts && entry.input_unit_cost != null && <HistoryValue label={`Valor por ${displayUnit}`} value={formatCurrency(entry.input_unit_cost)} />}{canViewCosts && entry.total_cost != null && <HistoryValue label="Total da compra" value={formatCurrency(entry.total_cost)} />}{canViewCosts && averageBefore !== null && <HistoryValue label="Custo médio anterior" value={formatCurrency(averageBefore)} />}{canViewCosts && averageAfter !== null && <HistoryValue label="Custo médio posterior" value={formatCurrency(averageAfter)} />}</div>
        {(entry.reason || entry.notes) && <div className="mt-3 border-t border-[#0d1b2e]/8 pt-3 text-sm text-[#0d1b2e]">{entry.reason && <p><strong>Motivo:</strong> {entry.reason}</p>}{entry.notes && <p className="mt-1"><strong>Observações:</strong> {entry.notes}</p>}</div>}
      </AdminCard>;
    })}<PaginationBar
      page={historyPage}
      pageSize={historyPageSize}
      totalItems={historyTotal}
      onPageChange={setHistoryPage}
      onPageSizeChange={value => {
        setHistoryPageSize(value);
        setHistoryPage(1);
      }}
      defaultPageSize={10}
      pageSizeOptions={[10, 20, 50, 100]}
    /></div>}</div></AdminPage>}
  </div>;
}

function SearchField({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (value: string) => void; placeholder: string }) {
  return <AdminSearchTextField label={label} value={value} onChange={onChange} placeholder={placeholder} />;
}

function Info({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0"><p className="text-[9px] font-bold uppercase text-[#8a96a8]">{label}</p><p className="truncate font-semibold text-[#34445b]">{value}</p></div>;
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-[#0d1b2e]/8 bg-[#f8fafc] p-3"><p className="text-[10px] font-bold uppercase tracking-wider text-[#8a98aa]">{label}</p><p className="mt-1 break-words text-sm font-black text-[#0d1b2e]">{value}</p></div>;
}

function HistoryValue({ label, value }: { label: string; value: string }) {
  return <div><strong className="text-[#34445b]">{label}:</strong> {value}</div>;
}

