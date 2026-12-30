import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { FiscalClassificationField } from "@/features/fiscal/presentation/FiscalClassificationField";
import { FiscalGtinField } from "@/features/fiscal/presentation/FiscalGtinField";
import { initialPageSize, ADMIN_PAGE_SIZE_STORAGE_KEY, DEFAULT_ADMIN_PAGE_SIZE_OPTIONS } from "@/shared/domain/pagination-preferences";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { TopTableScrollbar } from "@/shared/ui/admin/TopTableScrollbar";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { lazy, Suspense, useEffect, useRef, useState, type ChangeEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeftRight,
  Edit2,
  Camera,
  CircleHelp,
  Image as ImageIcon,
  LoaderCircle,
  List,
  Package,
  Printer,
  Plus,
  ShoppingBag,
  Search,
  Settings2,
  Star,
  Trash2,
  Truck,
  Upload,
  Warehouse,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { queryKeys } from "@/infrastructure/query/query-keys";
import { REFERENCE_DATA_CACHE_TIME } from "@/infrastructure/query/query-client";
import {
  loadProductCatalog,
  saveCompleteProduct,
  updateProductFlags,
  listRelatedProductCodes,
  searchInventoryProductRelations,
  replaceRelatedProductCodes,
  type RelatedProductCode,
} from "../infrastructure/products.repository";
import {
  AdminButton,
  AdminCard,
  AdminDialog,
  AdminIconButton,
  AdminPage,
  AdminStickyToolbar,
  BtnPrimary,
  BtnSecondary,
  PageHeader,
  Section,
} from "@/shared/ui/admin/AdminLayout";
import { AdminActiveStateButton } from "@/shared/ui/admin/AdminActiveStateButton";
import { AdminSearchPanel, AdminSearchClearButton, AdminSearchSortMenu } from "@/shared/ui/admin/AdminSearchPanel";
import { AdminMobileSearchSwitch } from "@/shared/ui/admin/AdminMobileSearchSwitch";
import { cn, formatCurrency, formatNumber } from "@/shared/domain/formatters";
import { StableQuerySubtitle, EmptyState, LoadingState, StatusBadge, Toast } from "@/shared/ui/admin/AdminFeedback";
import {
  AdminSelect,
  FCurrencyInput,
  FDecimalInput,
  FInput,
  FIntegerInput,
  FSelect,
  FTextarea,
  FToggle,
  INPUT,
} from "@/shared/ui/admin/AdminFormControls";
import { generateUniqueSlug } from "@/shared/infrastructure/unique-slug.repository";
import { ProductAdminThumb } from "@/shared/ui/admin/AdminMedia";
import { uploadMediaFile } from "@/shared/infrastructure/media.repository";
import { useMediaUrl } from "@/shared/application/useMediaUrl";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/primitives/tabs";
import { Popover, PopoverTrigger, PopoverContent } from "@/shared/ui/primitives/popover";
import {
  listInventoryItemSuppliers,
  type InventorySupplier,
} from "@/features/inventory/infrastructure/inventory.repository";
import { InventorySuppliersEditor } from "@/features/inventory/presentation/InventorySuppliersEditor";
import { DeviceCaptureBridge } from "@/features/orders/presentation/DeviceCaptureBridge";
import { validateTypedRelatedCodes } from "../domain/related-code-input";
import { ProductCompatibleModelsEditor } from "./ProductCompatibleModelsEditor";
import { CatalogSearchSelect } from "@/shared/ui/admin/CatalogCombobox";
import { InventoryCatalogSettingsDialog } from "./InventoryCatalogSettingsDialog";
import { createInventoryCatalogOption, listInventoryCatalogSettings, type InventoryCatalogOption, type InventoryCatalogSettings } from "../infrastructure/inventory-catalog-settings.repository";
import {
  getProductCompatibleModels, replaceProductCompatibleModels,
  type CompatibleDeviceModel,
} from "../infrastructure/product-compatible-models.repository";
import { DEFAULT_RELATED_CODE_TYPE, RELATED_CODE_TYPE_OPTIONS, productRelationLabel } from "../domain/product-relation-labels";
import { ProductVariationsEditor } from "./ProductVariationsEditor";
import { PRODUCT_CONDITION_OPTIONS, type ProductCondition } from "../domain/product-condition";
import { ProductIdentifiersEditor, PRODUCT_IDENTIFIER_OPTIONS, visibleProductIdentifierKinds, type ProductIdentifierKind } from "./ProductIdentifiersEditor";
import { ProductVariationMatrix, buildVariantMatrix, validVariantOptions, MAX_VARIATION_ATTRIBUTES, MAX_ADDITIONAL_VARIATIONS, type VariantOption, type VariantMatrixRow } from "./ProductVariationMatrix";
import { createProductVariationCombinations, listProductVariationOptions, replaceProductVariationOptions } from "../infrastructure/product-variations.repository";
import { InventoryProductDetailsDialog, type InventoryDetailsView } from "./InventoryProductDetailsDialog";
import { InventoryProductImageLightbox } from "./InventoryProductImageLightbox";
import { salesHomologationImage } from "@/shared/domain/catalog-homologation-image";
import { listInventorySaleSummaries } from "@/features/inventory/infrastructure/inventory-sale-batches.repository";
import { InventorySaleBatchesPanel, InventorySaleWindowBadge } from "@/features/inventory/presentation/InventorySaleWindowStatus";
import {
  findOrCreateInventoryBrand,
  findOrCreateInventoryCategory,
  loadProductGallery,
  resolveProductMediaImage,
  type ImportedProductImage,
} from "../infrastructure/product-lookup.repository";

type ProductEditorTab = "general" | "commercial" | "suppliers" | "store";

type ProductForm = {
  name: string;
  sku: string;
  barcode: string;
  product_condition: ProductCondition;
  internal_barcode: string;
  description: string;
  internal_notes: string;
  model: string;
  manufacturer_code: string;
  related_codes: RelatedProductCode[];
  gpc_code: string;
  gross_weight_grams: string;
  net_weight_grams: string;
  width_mm: string;
  height_mm: string;
  length_mm: string;
  external_platform: string;
  external_product_id: string;
  external_url: string;
  external_reference_price: string;
  external_min_price: string;
  external_max_price: string;
  external_currency: string;
  price: string;
  is_active: boolean;

  commercial_unit: "un" | "cx";
  conversion_factor: string;
  min_quantity: string;
  sale_window_days: string;
  initial_quantity: string;
  initial_unit_cost: string;
  initial_supplier_entity_id: string;
  initial_reference: string;
  storage_shelf: string;
  storage_level: string;
  storage_compartment: string;

  ncm: string;
  cest: string;
  merchandise_origin: string;
  cfop_entry: string;
  cfop_exit: string;
  csosn: string;
  cst_icms: string;
  cst_pis: string;
  cst_cofins: string;
  cst_ipi: string;
  internal_icms_rate: string;
  calculate_entry_difal: boolean;
  ipi_rate: string;
  pis_rate: string;
  cofins_rate: string;
  tax_unit: string;
  tax_barcode: string;
  fiscal_benefit_code: string;
  fiscal_notes: string;

  cover_media_id: string;

  show_in_catalog: boolean;
  short_description: string;
  compare_at_price: string;
  is_featured: boolean;
  category_id: string;
  subcategory_id: string;
  brand_id: string;
  site_characteristics: Array<{ label: string; value: string }>;
};

type ProductFieldErrors = Partial<Record<
  "name"
  | "subcategory_id"
  | "price"
  | "compare_at_price"
  | "conversion_factor"
  | "sale_window_days"
  | "min_quantity"
  | "initial_quantity"
  | "initial_unit_cost"
  | "initial_supplier_entity_id"
  | "ncm"
  | "cest"
  | "cfop_entry"
  | "cfop_exit"
  | "csosn"
  | "cst_icms"
  | "cst_pis"
  | "cst_cofins"
  | "cst_ipi"
  | "internal_icms_rate"
  | "ipi_rate"
  | "pis_rate"
  | "cofins_rate",
  string
>>;

const originOptions = [
  { value: "0", label: "0 — Nacional (exceto 3, 4, 5 e 8)" },
  { value: "1", label: "1 — Estrangeira — importação direta" },
  { value: "2", label: "2 — Estrangeira — adquirida no mercado interno" },
  { value: "3", label: "3 — Nacional — conteúdo de importação > 40%" },
  { value: "4", label: "4 — Nacional — produção conforme processos produtivos básicos" },
  { value: "5", label: "5 — Nacional — conteúdo de importação ≤ 40%" },
  { value: "6", label: "6 — Estrangeira — importação direta sem similar nacional" },
  { value: "7", label: "7 — Estrangeira — mercado interno sem similar nacional" },
  { value: "8", label: "8 — Nacional — conteúdo de importação > 70%" },
];

function emptyForm(): ProductForm {
  return {
    name: "",
    sku: "",
    barcode: "",
    product_condition: "new",
    internal_barcode: "",
    description: "",
    internal_notes: "",
    model: "",
    manufacturer_code: "",
    related_codes: [],
    gpc_code: "",
    gross_weight_grams: "",
    net_weight_grams: "",
    width_mm: "",
    height_mm: "",
    length_mm: "",
    external_platform: "",
    external_product_id: "",
    external_url: "",
    external_reference_price: "",
    external_min_price: "",
    external_max_price: "",
    external_currency: "",
    price: "",
    is_active: true,

    commercial_unit: "un",
    conversion_factor: "1",
    min_quantity: "0",
    sale_window_days: "",
    initial_quantity: "0",
    initial_unit_cost: "",
    initial_supplier_entity_id: "",
    initial_reference: "",
    storage_shelf: "",
    storage_level: "",
    storage_compartment: "",

    ncm: "",
    cest: "",
    merchandise_origin: "0",
    cfop_entry: "",
    cfop_exit: "",
    csosn: "",
    cst_icms: "",
    cst_pis: "",
    cst_cofins: "",
    cst_ipi: "",
    internal_icms_rate: "",
    calculate_entry_difal: false,
    ipi_rate: "",
    pis_rate: "",
    cofins_rate: "",
    tax_unit: "",
    tax_barcode: "",
    fiscal_benefit_code: "",
    fiscal_notes: "",

    cover_media_id: "",

    show_in_catalog: false,
    short_description: "",
    compare_at_price: "",
    is_featured: false,
    category_id: "",
    subcategory_id: "",
    brand_id: "",
    site_characteristics: [],
  };
}

function nullableNumber(value: string) {
  if (value.trim() === "") return null;
  const parsed = Number(value.replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
}

function displayStockValue(value: unknown, unit: string, factor: number) {
  const base = Number(value ?? 0);
  return unit === "cx" ? base / Math.max(1, factor) : base;
}

function displayUnitCost(value: unknown, unit: string, factor: number) {
  if (value == null) return null;
  const base = Number(value);
  return unit === "cx" ? base * Math.max(1, factor) : base;
}

/** A ajuda abre ao clicar, inclusive no celular, sem ocupar uma linha sob os inputs. */
function CommercialHelpLabel({
  label, htmlFor, description,
}: {
  label: string;
  htmlFor: string;
  description: string;
}) {
  return <div className="mb-1.5 flex min-w-0 items-center gap-1.5">
    <label htmlFor={htmlFor} className="min-w-0 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
      {label}
    </label>
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`O que significa ${label}?`}
          className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          <CircleHelp size={15} aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" sideOffset={6}
        className="z-[350] w-72 max-w-[calc(100vw-2rem)] text-xs leading-relaxed text-popover-foreground">
        {description}
      </PopoverContent>
    </Popover>
  </div>;
}

function EditorTabTrigger({
  value,
  icon: Icon,
  children,
}: {
  value: ProductEditorTab;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  children: React.ReactNode;
}) {
  return <TabsTrigger
    value={value}
    className="!h-12 !min-h-12 !flex-none shrink-0 !rounded-none !border-0 !border-b-2 !border-transparent !bg-transparent !px-1 text-sm !font-semibold !text-muted-foreground !shadow-none after:hidden transition-colors hover:!text-foreground data-[state=active]:!border-primary data-[state=active]:!text-primary data-[state=active]:!bg-transparent dark:data-[state=active]:!bg-transparent"
  >
    <Icon size={14} />
    {children}
  </TabsTrigger>;
}


function InventorySearchSelect({onChange,...props}: Omit<Parameters<typeof CatalogSearchSelect>[0],"onValueChange"> & {onChange:(event:{target:{value:string}})=>void}) {
  return <CatalogSearchSelect {...props} onValueChange={value=>onChange({target:{value}})}/>;
}

const InventoryLabelDialog=lazy(()=>import("@/features/print-center/presentation/InventoryLabelDialog").then(m=>({default:m.InventoryLabelDialog})));

export function TabProducts({
  routeResourceId,
  routeSubpage,
  onRouteChange,
}: {
  routeResourceId?: string | null;
  routeSubpage?: string | null;
  onRouteChange?: (resourceId: string | null, subpage?: string | null) => void;
}) {
  const { user, activeOrganization, activeOrganizationId, hasPermission, hasModule } = useAuth();
  const isArtvideoTenant = activeOrganization?.is_artvideo_tenant === true;

  const canViewTable = hasPermission("products.table.view") || hasPermission("inventory.table.view");
  const canViewDetails = hasPermission("products.details.view") || hasPermission("inventory.details.view");
  const canCreate = hasPermission("products.create") || hasPermission("inventory.create");
  const canEdit = hasPermission("products.update") || hasPermission("inventory.update");
  const canToggleActive = hasPermission("products.toggle_active") || hasPermission("inventory.toggle_active");
  const canViewMovements = hasPermission("inventory.movements.view");
  const canCreateMovements = hasPermission("inventory.movements.create");
  const canViewSuppliers = hasPermission("inventory.suppliers.view") || hasPermission("inventory.suppliers.manage");
  const canManageSuppliers = hasPermission("inventory.suppliers.manage");
  const canViewCategories = hasPermission("inventory.categories.view") || hasPermission("inventory.categories.manage") || hasPermission("categories.view");
  const canManageCategories = hasPermission("inventory.categories.manage") || (isArtvideoTenant && hasPermission("categories.create"));
  const canViewBrands = hasPermission("inventory.brands.view") || hasPermission("inventory.brands.manage") || hasPermission("brands.view");
  const canManageBrands = hasPermission("inventory.brands.manage") || (isArtvideoTenant && hasPermission("brands.create"));
  const canToggleFeatured = isArtvideoTenant && hasPermission("products.toggle_featured");
  const canViewCosts = hasPermission("inventory.costs.view");

  const showProduct = hasPermission("products.table.product") || hasPermission("inventory.table.name");
  const showCategory = canViewCategories;
  const showPrice = hasPermission("products.table.price") || hasPermission("inventory.table.sale_price");
  const showFeatured = isArtvideoTenant && hasPermission("products.table.featured");
  const showStatus = hasPermission("products.table.status") || hasPermission("inventory.table.status");
  const showActions = hasPermission("products.table.actions") || hasPermission("inventory.table.actions");
  const canPrintLabel=Boolean(activeOrganizationId&&hasModule("documents")&&hasPermission("documents.print"));

  const canLoadCategories = canViewCategories;
  const canLoadBrands = canViewBrands;
  const queryClient = useQueryClient();

  const catalogQuery = useQuery({
    queryKey: [...queryKeys.catalog.products(), activeOrganizationId],
    queryFn: () => loadProductCatalog(activeOrganizationId!, {
      loadCategories: canLoadCategories,
      loadBrands: canLoadBrands,
    }),
    enabled: Boolean(activeOrganizationId && (canViewTable || canViewDetails || canCreate || canEdit)),
    staleTime: REFERENCE_DATA_CACHE_TIME,
    gcTime: REFERENCE_DATA_CACHE_TIME,
  });

  const inventoryCatalogQuery = useQuery({
    queryKey: ["inventory", "catalog-settings", activeOrganizationId],
    queryFn: () => listInventoryCatalogSettings(activeOrganizationId!),
    enabled: Boolean(activeOrganizationId && (canViewTable || canViewDetails || canCreate || canEdit)),
    staleTime: REFERENCE_DATA_CACHE_TIME,
  });

  const saleSummaryQuery = useQuery({
    queryKey: [...queryKeys.inventory.all, "sale-summary", activeOrganizationId],
    queryFn: () => listInventorySaleSummaries(activeOrganizationId!),
    enabled: Boolean(activeOrganizationId && (canViewTable || canViewDetails)),
    staleTime: 30_000,
  });
  const saleSummaryByItemId = new Map((saleSummaryQuery.data || []).map(entry => [entry.inventory_item_id, entry]));
  const products = catalogQuery.data?.products ?? [];
  const categories = catalogQuery.data?.categories ?? [];
  const brands = catalogQuery.data?.brands ?? [];
  const loading = catalogQuery.isPending;

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [labelProduct,setLabelProduct]=useState<{organizationId:string;product:any}|null>(null);
  const [detailsProductId, setDetailsProductId] = useState<string | null>(null);
  const [detailsView, setDetailsView] = useState<InventoryDetailsView>("details");
  const [detailsBackAvailable, setDetailsBackAvailable] = useState(false);
  const [inventoryCatalogSettingsOpen, setInventoryCatalogSettingsOpen] = useState(false);
  const [expandedListImage, setExpandedListImage] = useState<{ mediaId?: string | null; src?: string | null; name: string } | null>(null);
  // Evita fechar e reabrir o editor entre o clique em Novo e a sincronização da rota.
  const pendingEditorRouteRef = useRef(false);
  // Cancelar pode desmontar o formulário antes de a URL abandonar /inventory/new.
  // Não reabrir o editor nem exibir o loading no intervalo dessa navegação.
  const closingEditorRouteRef = useRef(false);
  const [editItem, setEditItem] = useState<any>(null);
  const [editorTab, setEditorTab] = useState<ProductEditorTab>("general");
  const [identifierKinds, setIdentifierKinds] = useState<ProductIdentifierKind[]>(["manufacturer_code"]);
  const [mobileScanTarget, setMobileScanTarget] = useState<ProductIdentifierKind>("manufacturer_code");
  const [variantOptions, setVariantOptions] = useState<VariantOption[]>([]);
  const [variantOptionsLoaded, setVariantOptionsLoaded] = useState(true);
  const [hadSavedVariantOptions, setHadSavedVariantOptions] = useState(false);
  const variantOptionsRequestRef = useRef(0);
  const [variantRows, setVariantRows] = useState<VariantMatrixRow[]>([]);
  // Mantém candidatos mesmo quando o usuário alterna entre Geral, Comercial e Relações.
  const [variantCandidates, setVariantCandidates] = useState<VariantMatrixRow[]>([]);
  const [nameSearch, setNameSearch] = useState("");
  const [gtinSearch, setGtinSearch] = useState("");
  const relatedSearchTerm = nameSearch.trim() && gtinSearch.trim() ? "" : (nameSearch.trim() || gtinSearch.trim());
  const productRelationSearch = useQuery({
    queryKey: ["products", "search-related", activeOrganizationId, relatedSearchTerm],
    queryFn: () => searchInventoryProductRelations(activeOrganizationId!, relatedSearchTerm),
    enabled: Boolean(activeOrganizationId && (canViewTable || canViewDetails) && relatedSearchTerm.length >= 2),
    staleTime: 30_000,
  });
  const relatedSearchResults = new Map((productRelationSearch.data || []).map(row => [row.product_id, row]));
  const [categoryFilter, setCategoryFilter] = useState("");
  const [locationSearch, setLocationSearch] = useState("");
  const [inventorySort, setInventorySort] = useState<"name_asc" | "name_desc" | "newest">("name_asc");
  const [mobileSearchField, setMobileSearchField] = useState<"name" | "gtin" | "category" | "location">("name");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => Math.max(30, initialPageSize(DEFAULT_ADMIN_PAGE_SIZE_OPTIONS, ADMIN_PAGE_SIZE_STORAGE_KEY, 5)));
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" } | null>(null);
  const [form, setForm] = useState<ProductForm>(() => emptyForm());
  const [fieldErrors, setFieldErrors] = useState<ProductFieldErrors>({});
  const [relatedCodesLoaded, setRelatedCodesLoaded] = useState(true);
  const relatedCodesRequestRef = useRef(0);
  const [compatibleModels, setCompatibleModels] = useState<CompatibleDeviceModel[]>([]);
  const [compatibleModelsLoaded, setCompatibleModelsLoaded] = useState(true);
  const [compatibleModelsLoadError, setCompatibleModelsLoadError] = useState(false);
  const [compatibleModelsChanged, setCompatibleModelsChanged] = useState(false);
  const [compatibleModelsInherited, setCompatibleModelsInherited] = useState(false);
  const [compatibleModelsParentId, setCompatibleModelsParentId] = useState<string | null>(null);
  const compatibleModelsRequestRef = useRef(0);
  const [saving, setSaving] = useState(false);
  const [linkedSuppliers, setLinkedSuppliers] = useState<InventorySupplier[]>([]);
  const [galleryMedia, setGalleryMedia] = useState<ImportedProductImage[]>([]);
  const capturedProductMedia=useRef(new WeakMap<File,string>());
  const [galleryUploading, setGalleryUploading] = useState(false);
  const [galleryLoadState, setGalleryLoadState] = useState<"ready" | "loading" | "error">("ready");
  const galleryRequestRef = useRef(0);
  const [galleryActiveSlot, setGalleryActiveSlot] = useState<number | null>(null);
  const galleryFileInputRef = useRef<HTMLInputElement>(null);
  const galleryCameraInputRef = useRef<HTMLInputElement>(null);
  const { url: coverPreviewUrl } = useMediaUrl(form.cover_media_id);
  const storePhotos = [
    ...(form.cover_media_id && !galleryMedia.some(image => image.media_id === form.cover_media_id)
      ? [{media_id: form.cover_media_id, public_url: coverPreviewUrl || "", alt_text: null}] : []),
    ...galleryMedia,
  ];
  const galleryPhotoCount = new Set([form.cover_media_id, ...galleryMedia.map(image => image.media_id)].filter(Boolean)).size;
  const canEditGallery = !saving && !galleryUploading && galleryLoadState === "ready" && (editItem ? canEdit : canCreate);
  const canAddGalleryPhoto = canEditGallery && galleryPhotoCount < 4;

  const loadEditorGallery = (productId: string) => {
    const request = ++galleryRequestRef.current;
    setGalleryLoadState("loading");
    if (!activeOrganizationId) { setGalleryLoadState("error"); return; }
    void loadProductGallery(activeOrganizationId, productId)
      .then(images => {
        if (request !== galleryRequestRef.current) return;
        setGalleryMedia(images);
        setGalleryLoadState("ready");
      })
      .catch(() => {
        if (request !== galleryRequestRef.current) return;
        setGalleryLoadState("error");
      });
  };

  const handleProductMobileCode = (value: string) => {
    if (!value.trim() || saving) return;
    setIdentifierKinds(current => current.includes(mobileScanTarget) ? current : [...current, mobileScanTarget]);
    setForm(current => ({ ...current, [mobileScanTarget]: value.trim() }));
    setToast({ msg: "Código recebido pelo celular. Revise antes de salvar.", type: "success" });
  };

  const handleProductMobilePhoto = async (file: File, kind: "label" | "equipment") => {
    if (!activeOrganizationId || !canEditGallery) {
      throw new Error("O produto está ocupado ou não permite receber fotos agora.");
    }
    if (kind !== "label") {
      throw new Error("A captura móvel deste produto aceita apenas a foto da capa.");
    }
    if (galleryPhotoCount >= 4 && !form.cover_media_id) {
      throw new Error("Limite de 4 fotos do produto. Remova uma imagem antes de adicionar a capa.");
    }
    setGalleryUploading(true);
    try {
      const mediaId = await uploadMediaFile("product-images", file, activeOrganizationId);
      const image = await resolveProductMediaImage(activeOrganizationId, mediaId);
      capturedProductMedia.current.set(file,mediaId);
      setGalleryMedia(current => {
        const next = kind === "label"
          ? current.filter(entry => entry.media_id !== form.cover_media_id)
          : current;
        return next.some(entry => entry.media_id === mediaId) ? next : [...next, image];
      });
      setForm(current => ({
        ...current,
        cover_media_id: kind === "label" ? mediaId : (current.cover_media_id || mediaId),
      }));
      setToast({ msg: kind === "label" ? "Foto da capa recebida. Salve para confirmar." : "Foto adicionada à galeria. Salve para confirmar.", type: "success" });
    } catch (error) {
      setToast({ msg: "Não foi possível receber a foto do celular: " + systemErrorMessage(error), type: "error" });
      throw error;
    } finally {
      setGalleryUploading(false);
    }
  };

  const handleGalleryUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file || !activeOrganizationId || !canAddGalleryPhoto) return;
    setGalleryUploading(true);
    setGalleryActiveSlot(null);
    try {
      const mediaId = await uploadMediaFile("product-images", file, activeOrganizationId);
      const image = await resolveProductMediaImage(activeOrganizationId, mediaId);
      setGalleryMedia(current =>
        current.some(entry => entry.media_id === mediaId) ? current : [...current, image]
      );
      setForm(current => ({
        ...current,
        cover_media_id: current.cover_media_id || mediaId,
      }));
      setToast({ msg: "Foto adicionada. Salve o item para confirmar a galeria.", type: "success" });
    } catch (error) {
      setToast({ msg: "Não foi possível adicionar a foto: " + systemErrorMessage(error), type: "error" });
    } finally {
      setGalleryUploading(false);
    }
  };

  const [masterDataDialog, setMasterDataDialog] = useState<"category" | "brand" | "subcategory" | null>(null);
  const [masterDataName, setMasterDataName] = useState("");
  const [masterDataSaving, setMasterDataSaving] = useState(false);

  useEffect(() => {
    if (catalogQuery.error) {
      setToast({ msg: `Erro ao carregar estoque: ${systemErrorMessage(catalogQuery.error)}`, type: "error" });
    }
  }, [catalogQuery.error]);

  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.catalog.products() }),
    queryClient.invalidateQueries({ queryKey: ["products", "relations-detail"] }),
    queryClient.invalidateQueries({ queryKey: ["products", "related-codes-detail"] }),
    queryClient.invalidateQueries({ queryKey: ["products", "search-related"] }),
    queryClient.invalidateQueries({ queryKey: ["orders", "related-search"] }),
    queryClient.invalidateQueries({ queryKey: ["pdv", "related-products"] }),
    queryClient.invalidateQueries({ queryKey: ["orders", "related-products"] }),
    queryClient.invalidateQueries({ queryKey: queryKeys.catalog.all }),
    queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all }),
    queryClient.invalidateQueries({ queryKey: queryKeys.publicSite.products() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.publicSite.featuredProducts() }),
  ]);

  const catalogSettings = inventoryCatalogQuery.data;
  const categorySource = catalogSettings?.categories ?? categories;
  const brandSource = catalogSettings?.brands ?? brands;
  const catOptions = [
    { value: "", label: "Sem categoria" },
    ...categorySource.filter((item: any) => item.is_active !== false || item.id === form.category_id)
      .sort((a: any, b: any) => String(a.name || "").localeCompare(String(b.name || ""), "pt-BR", { sensitivity: "base" }))
      .map((item: any) => ({ value: item.id, label: item.name })),
  ];
  const brandOptions = [
    { value: "", label: "Sem marca" },
    ...brandSource.filter((item: any) => item.is_active !== false || item.id === form.brand_id)
      .sort((a: any, b: any) => String(a.name || "").localeCompare(String(b.name || ""), "pt-BR", { sensitivity: "base" }))
      .map((item: any) => ({ value: item.id, label: item.name })),
  ];
  const subcategoryOptions = [
    { value: "", label: "Sem subcategoria" },
    ...(catalogSettings?.subcategories || [])
      .filter(item => item.category_id === form.category_id && (item.is_active || item.id === form.subcategory_id))
      .map(item => ({ value: item.id, label: item.name })),
  ];

  const openNew = () => {
    if (!canCreate) return;
    setFieldErrors({});
    setForm(emptyForm());
    setIdentifierKinds(["manufacturer_code"]);
    setMobileScanTarget("manufacturer_code");
    setRelatedCodesLoaded(true);
    relatedCodesRequestRef.current += 1;
    compatibleModelsRequestRef.current += 1;
    setCompatibleModelsChanged(false);
    setCompatibleModelsLoadError(false);
    setCompatibleModels([]);
    setCompatibleModelsLoaded(true);
    setCompatibleModelsInherited(false);
    setCompatibleModelsParentId(null);
    setEditItem(null);
    setLinkedSuppliers([]);
    galleryRequestRef.current += 1;
    setGalleryMedia([]);
    setGalleryActiveSlot(null);
    setGalleryLoadState("ready");
    setEditorTab("general");
    variantOptionsRequestRef.current += 1;
    setVariantOptions([]);
    setVariantOptionsLoaded(true);
    setHadSavedVariantOptions(false);
    setVariantRows([]);
    setVariantCandidates([]);
    setDrawerOpen(true);
  };

  const openEdit = (product: any) => {
    if (!(canViewDetails && canEdit)) return;

    const inventory = product.inventory;
    const unit = inventory?.unit === "cx" ? "cx" : (product.commercial_unit === "cx" ? "cx" : "un");
    const factor = Math.max(1, Number(inventory?.conversion_factor ?? 1) || 1);

    setFieldErrors({});
    setIdentifierKinds(visibleProductIdentifierKinds(product));
    setMobileScanTarget(visibleProductIdentifierKinds(product)[0]);
    setForm({
      name: product.name || "",
      sku: product.sku || inventory?.sku || "",
      barcode: product.barcode || "",
      product_condition: PRODUCT_CONDITION_OPTIONS.some(item => item.value === product.product_condition) ? product.product_condition : "new",
      internal_barcode: product.internal_barcode || "",
      description: product.description || "",
      internal_notes: product.internal_notes || "",
      model: product.model || "",
      manufacturer_code: product.manufacturer_code || "",
      related_codes: [],
      gpc_code: product.gpc_code || "",
      gross_weight_grams: product.gross_weight_grams == null ? "" : String(product.gross_weight_grams),
      net_weight_grams: product.net_weight_grams == null ? "" : String(product.net_weight_grams),
      width_mm: product.width_mm == null ? "" : String(product.width_mm),
      height_mm: product.height_mm == null ? "" : String(product.height_mm),
      length_mm: product.length_mm == null ? "" : String(product.length_mm),
      external_platform: product.external_platform || "",
      external_product_id: product.external_product_id || "",
      external_url: product.external_url || "",
      external_reference_price: product.external_reference_price == null ? "" : String(product.external_reference_price),
      external_min_price: product.external_min_price == null ? "" : String(product.external_min_price),
      external_max_price: product.external_max_price == null ? "" : String(product.external_max_price),
      external_currency: product.external_currency || "",
      price: product.price == null ? "" : String(product.price),
      is_active: product.is_active ?? true,

      commercial_unit: unit,
      conversion_factor: String(factor),
      min_quantity: String(displayStockValue(inventory?.min_quantity, unit, factor)),
      sale_window_days: product.sale_window_days == null ? "" : String(product.sale_window_days),
      initial_quantity: "0",
      initial_unit_cost: "",
      initial_supplier_entity_id: "",
      initial_reference: "",
      storage_shelf: inventory?.storage_shelf || "",
      storage_level: inventory?.storage_level || "",
      storage_compartment: inventory?.storage_compartment || "",

      ncm: product.ncm || "",
      cest: product.cest || "",
      merchandise_origin: String(product.merchandise_origin ?? 0),
      cfop_entry: product.cfop_entry || "",
      cfop_exit: product.cfop_exit || "",
      csosn: product.csosn || "",
      cst_icms: product.cst_icms || "",
      cst_pis: product.cst_pis || "",
      cst_cofins: product.cst_cofins || "",
      cst_ipi: product.cst_ipi || "",
      internal_icms_rate: product.internal_icms_rate == null ? "" : String(product.internal_icms_rate),
      calculate_entry_difal: product.calculate_entry_difal === true,
      ipi_rate: product.ipi_rate == null ? "" : String(product.ipi_rate),
      pis_rate: product.pis_rate == null ? "" : String(product.pis_rate),
      cofins_rate: product.cofins_rate == null ? "" : String(product.cofins_rate),
      tax_unit: product.tax_unit || "",
      tax_barcode: product.tax_barcode || "",
      fiscal_benefit_code: product.fiscal_benefit_code || "",
      fiscal_notes: product.fiscal_notes || "",

      cover_media_id: product.cover_media_id || "",

      show_in_catalog: isArtvideoTenant && product.show_in_catalog === true,
      short_description: product.short_description || "",
      compare_at_price: product.compare_at_price == null ? "" : String(product.compare_at_price),
      is_featured: product.is_featured ?? false,
      category_id: product.category_id || "",
      subcategory_id: product.subcategory_id || "",
      brand_id: product.brand_id || "",
      site_characteristics: Array.isArray(product.site_characteristics)
        ? product.site_characteristics
            .map((item: any) => ({
              label: String(item?.label || ""),
              value: String(item?.value || ""),
            }))
            .filter((item: any) => item.label || item.value)
            .slice(0, 20)
        : [],
    });
    setEditItem(product);
    const codesRequest = ++relatedCodesRequestRef.current;
    setRelatedCodesLoaded(false);
    if (activeOrganizationId) {
      void listRelatedProductCodes(activeOrganizationId, product.id)
        .then(codes => {
          if (codesRequest !== relatedCodesRequestRef.current) return;
          setForm(current => ({ ...current, related_codes: codes }));
          setRelatedCodesLoaded(true);
        })
        .catch(error => {
          if (codesRequest !== relatedCodesRequestRef.current) return;
          setToast({ msg: "Não foi possível carregar os códigos relacionados: " + systemErrorMessage(error), type: "error" });
        });
    }
    const modelRequest = ++compatibleModelsRequestRef.current;
    setCompatibleModelsChanged(false);
    setCompatibleModelsLoadError(false);
    setCompatibleModels([]);
    setCompatibleModelsLoaded(false);
    setCompatibleModelsInherited(false);
    setCompatibleModelsParentId(null);
    if (activeOrganizationId) {
      void getProductCompatibleModels(activeOrganizationId, product.id)
        .then(data => {
          if (modelRequest !== compatibleModelsRequestRef.current) return;
          setCompatibleModels(data.models);
          setCompatibleModelsInherited(data.inherited);
          setCompatibleModelsParentId(data.parent_product_id);
          setCompatibleModelsLoaded(true);
        })
        .catch(() => {
          if (modelRequest !== compatibleModelsRequestRef.current) return;
          // An unavailable optional relationship must not block editing the product.
          setCompatibleModelsLoadError(true);
        });
    }
    setLinkedSuppliers([]);
    setGalleryMedia([]);
    if (canViewSuppliers && inventory?.inventory_item_id && activeOrganizationId) {
      void listInventoryItemSuppliers(String(inventory.inventory_item_id), activeOrganizationId)
        .then(setLinkedSuppliers)
        .catch(error => {
          setLinkedSuppliers([]);
          setToast({ msg: `Erro ao carregar fornecedores: ${systemErrorMessage(error)}`, type: "error" });
        });
    }
    setGalleryActiveSlot(null);
    loadEditorGallery(product.id);
    setEditorTab("general");
    const variantOptionsRequest = ++variantOptionsRequestRef.current;
    setVariantOptions([]);
    setVariantOptionsLoaded(false);
    setHadSavedVariantOptions(false);
    setVariantRows([]);
    setVariantCandidates([]);
    if (activeOrganizationId) {
      void listProductVariationOptions(activeOrganizationId, product.id)
        .then(options => {
          if (variantOptionsRequest !== variantOptionsRequestRef.current) return;
          setVariantOptions(options);
          setHadSavedVariantOptions(options.length > 0);
          setVariantOptionsLoaded(true);
        })
        .catch(error => {
          if (variantOptionsRequest !== variantOptionsRequestRef.current) return;
          setToast({ msg: "Não foi possível carregar os atributos das variações: " + systemErrorMessage(error), type: "error" });
        });
    }
    setDrawerOpen(true);
  };

  const closeEditorRoute = () => {
    closingEditorRouteRef.current = Boolean(onRouteChange);
    pendingEditorRouteRef.current = false;
    galleryRequestRef.current += 1;
    setDrawerOpen(false);
    onRouteChange?.(null, null);
  };

  const closeEditor = () => {
    if (saving || galleryUploading) return;
    closeEditorRoute();
  };

  // Os registros já estão disponíveis na listagem/cache: abra o editor antes
  // de sincronizar a URL. Esperar o efeito da rota pode deixar o loading preso
  // até um refresh, sem necessidade de consultar o banco novamente.
  const openNewPage = () => {
    if (!canCreate) return;
    closingEditorRouteRef.current = false;
    pendingEditorRouteRef.current = Boolean(onRouteChange);
    openNew();
    onRouteChange?.("new", null);
  };
  const openEditPage = (item: any) => {
    if (!canViewDetails || !canEdit) return;
    closingEditorRouteRef.current = false;
    pendingEditorRouteRef.current = Boolean(onRouteChange);
    openEdit(item);
    onRouteChange?.(item.id, "edit");
  };

  useEffect(() => {
    if (!routeResourceId) {
      // URL de listagem confirmada: libera a próxima abertura do editor.
      closingEditorRouteRef.current = false;
      // A rota ainda não refletiu o clique? Mantenha o formulário aberto sem flash.
      if (pendingEditorRouteRef.current) return;
      if (drawerOpen) setDrawerOpen(false);
      return;
    }
    // Evita o ciclo fechar -> /inventory/new ainda ativo -> reabrir -> fechar.
    if (closingEditorRouteRef.current) return;
    pendingEditorRouteRef.current = false;
    if (routeResourceId === "new") {
      if (canCreate && (!drawerOpen || editItem)) openNew();
      return;
    }
    if (!canViewDetails || !canEdit || routeSubpage !== "edit") return;
    if (drawerOpen && editItem?.id === routeResourceId) return;
    const item = products.find((entry: any) => entry.id === routeResourceId);
    if (item) openEdit(item);
  }, [routeResourceId, routeSubpage, products, drawerOpen, editItem?.id, canCreate, canViewDetails, canEdit]);

  // Links antigos de movimentação/histórico deixam de ser páginas e abrem o modal único.
  useEffect(() => {
    if (!routeResourceId || (routeSubpage !== "move" && routeSubpage !== "history") || catalogQuery.isPending) return;
    const product = products.find((entry: any) => String(entry.inventory?.inventory_item_id || "") === routeResourceId);
    if (product && (routeSubpage === "move" ? canCreateMovements : canViewMovements)) {
      setDetailsProductId(String(product.id));
      setDetailsBackAvailable(false);
      setDetailsView(routeSubpage);
    }
    onRouteChange?.(null, null);
  }, [routeResourceId, routeSubpage, catalogQuery.isPending, products, canCreateMovements, canViewMovements, onRouteChange]);

  const normalizeIdentifier = (value: unknown) => String(value ?? "").trim().toUpperCase();
  const otherProducts = products.filter((product: any) => product.id !== editItem?.id);
  const identifierConflicts: Partial<Record<ProductIdentifierKind, string>> = {};
  for (const { value: kind, label } of PRODUCT_IDENTIFIER_OPTIONS) {
    const normalized = normalizeIdentifier(form[kind]);
    if (!normalized || (editItem && normalized === normalizeIdentifier(editItem[kind]))) continue;
    const conflict = otherProducts.find((product: any) => ["barcode", "manufacturer_code", "internal_barcode"].some(key =>
      normalizeIdentifier(product[key]) === normalized));
    if (conflict) identifierConflicts[kind] = label + " já cadastrado em " + conflict.name + ".";
  }
  const newBarcode = normalizeIdentifier(form.barcode);
  const barcodeOwner = newBarcode && newBarcode !== normalizeIdentifier(editItem?.barcode)
    ? otherProducts.find((product: any) => ["barcode", "manufacturer_code", "internal_barcode"].some(key => normalizeIdentifier(product[key]) === newBarcode))
    : undefined;
  const barcodeConflict = barcodeOwner ? "GTIN já cadastrado em " + barcodeOwner.name + "." : undefined;
  // Um modelo pode pertencer a outras categorias/marcas; versões herdam o modelo principal.
  const modelChanged = !editItem || normalizeIdentifier(form.model) !== normalizeIdentifier(editItem.model)
    || (form.brand_id || "") !== (editItem.brand_id || "")
    || (form.category_id || "") !== (editItem.category_id || "")
    || form.product_condition !== (editItem.product_condition || "new");
  const matchingModel = modelChanged && normalizeIdentifier(form.model) && otherProducts.find((product: any) =>
    normalizeIdentifier(product.model) === normalizeIdentifier(form.model)
    && (product.brand_id || "") === (form.brand_id || "")
    && (product.category_id || "") === (form.category_id || "")
    && (product.product_condition || "new") === form.product_condition);
  const modelConflict = matchingModel ? "Modelo já cadastrado em " + matchingModel.name + ". Use o cadastro existente ou crie uma variação." : undefined;

  const validate = () => {
    if (modelConflict || Object.keys(identifierConflicts).length) {
      setEditorTab("general");
      setToast({ msg: modelConflict || Object.values(identifierConflicts)[0] || "Código já cadastrado.", type: "error" });
      return false;
    }
    if (barcodeConflict) {
      setEditorTab("commercial");
      setToast({ msg: barcodeConflict, type: "error" });
      return false;
    }
    const errors: ProductFieldErrors = {};
    const price = nullableNumber(form.price);
    const compareAtPrice = nullableNumber(form.compare_at_price);
    const factor = Number(form.conversion_factor);
    const minQuantity = Number(form.min_quantity || 0);
    const initialQuantity = Number(form.initial_quantity || 0);
    const initialUnitCost = nullableNumber(form.initial_unit_cost);

    if (!form.name.trim()) errors.name = "Nome do item é obrigatório.";
    if (form.subcategory_id && !(catalogSettings?.subcategories || []).some(item =>
      item.id === form.subcategory_id && item.category_id === form.category_id && item.is_active)) {
      errors.subcategory_id = "A subcategoria deve pertencer à categoria selecionada.";
    }
    if (form.sale_window_days.trim() && (!Number.isInteger(Number(form.sale_window_days)) || Number(form.sale_window_days) < 1 || Number(form.sale_window_days) > 3650)) {
      errors.sale_window_days = "Informe um prazo entre 1 e 3650 dias.";
    }
    if (price !== null && price < 0) errors.price = "Informe um preço válido e não negativo.";

    if (!Number.isInteger(factor) || factor < 1) {
      errors.conversion_factor = "Informe um fator inteiro maior ou igual a 1.";
    }
    if (!Number.isFinite(minQuantity) || minQuantity < 0) {
      errors.min_quantity = "O estoque mínimo não pode ser negativo.";
    }
    if (!editItem && (!Number.isFinite(initialQuantity) || initialQuantity < 0)) {
      errors.initial_quantity = "O saldo inicial não pode ser negativo.";
    }
    if (!editItem && initialUnitCost !== null && initialUnitCost < 0) {
      errors.initial_unit_cost = "O custo inicial não pode ser negativo.";
    }
    if (
      !editItem
      && form.initial_supplier_entity_id
      && !linkedSuppliers.some(supplier => supplier.id === form.initial_supplier_entity_id)
    ) {
      errors.initial_supplier_entity_id = "O fornecedor do saldo inicial precisa estar vinculado ao item.";
    }

    const codesValidation = validateTypedRelatedCodes(form.related_codes, form.manufacturer_code);
    if (compatibleModelsChanged && !compatibleModelsLoaded) {
      setEditorTab("general");
      setToast({ msg: "Não foi possível confirmar os modelos alterados. Reabra o item antes de salvar essas alterações.", type: "error" });
      return false;
    }
    if (!relatedCodesLoaded) {
      setEditorTab("general");
      setToast({ msg: "Os códigos relacionados ainda não foram carregados. Tente novamente antes de salvar.", type: "error" });
      return false;
    }
    if (codesValidation.error) {
      setEditorTab("general");
      setToast({ msg: codesValidation.error, type: "error" });
      return false;
    }

    if (isArtvideoTenant && form.show_in_catalog) {
      if (compareAtPrice !== null && compareAtPrice < 0) errors.compare_at_price = "Informe um preço de comparação válido.";
      if (price !== null && compareAtPrice !== null && compareAtPrice < price) {
        errors.compare_at_price = "O preço de comparação deve ser igual ou maior que o preço de venda.";
      }
    }

    setFieldErrors(errors);

    if (Object.keys(errors).length > 0) {
      if (errors.name || errors.subcategory_id) setEditorTab("general");
      else if (errors.price || errors.sale_window_days || errors.conversion_factor || errors.min_quantity || errors.initial_quantity || errors.initial_unit_cost || errors.initial_supplier_entity_id) setEditorTab("commercial");
      else if (errors.compare_at_price) setEditorTab("general");
      else setEditorTab("general");
      return false;
    }

    return true;
  };

  const handleSave = async () => {
    if (galleryUploading || !activeOrganizationId || !(editItem ? canEdit : canCreate)) return;
    if (galleryLoadState !== "ready") {
      setEditorTab("general");
      setToast({ msg: "Carregue as fotos existentes antes de salvar o produto.", type: "error" });
      return;
    }
    if (!validate()) return;
    if (!variantOptionsLoaded) {
      setEditorTab("general");
      setToast({ msg: "Os atributos das variações não foram carregados. Reabra o produto antes de salvar.", type: "error" });
      return;
    }
    if (!validVariantOptions(variantOptions)) {
      setEditorTab("general");
      setToast({ msg: "Informe até cinco atributos válidos, sem nomes repetidos, com até 200 combinações.", type: "error" });
      return;
    }
    if (variantRows.length) {
      if (!canCreate || !canEdit) {
        setEditorTab("general");
        setToast({ msg: "Para salvar variações, seu acesso precisa permitir criar e editar produtos.", type: "error" });
        return;
      }
      const expected = buildVariantMatrix(variantOptions, form.sku, form.price, variantCandidates);
      const allowedLabels = new Set(expected.map(row => row.label));
      const gtins = variantRows.map(row => normalizeIdentifier(row.barcode)).filter(Boolean);
      const parentCodes = [form.barcode, form.manufacturer_code, form.internal_barcode].map(normalizeIdentifier).filter(Boolean);
      const conflictingVariantCode = gtins.find(code => parentCodes.includes(code) || otherProducts.some((product: any) =>
        ["barcode", "manufacturer_code", "internal_barcode"].some(key => normalizeIdentifier(product[key]) === code)));
      // A lista selecionada é um subconjunto das combinações geradas, não precisa conter todas.
      const valid = canCreate && canEdit
        && expected.length >= variantCandidates.length
        && variantRows.length <= MAX_ADDITIONAL_VARIATIONS
        && variantRows.every(row => allowedLabels.has(row.label)
          && row.label.length <= 100
          && (row.price.trim() === "" || (nullableNumber(row.price) !== null && nullableNumber(row.price)! >= 0))
          && Number.isInteger(Number(row.quantity)) && Number(row.quantity) >= 0)
        && !conflictingVariantCode
        && new Set(gtins).size === gtins.length;
      if (!valid) {
        setEditorTab("general");
        setToast({ msg: "Revise as variações: atributos, códigos de barras não repetidos, preços e saldos inteiros não negativos.", type: "error" });
        return;
      }
    }
    const photoCount = new Set([form.cover_media_id, ...galleryMedia.map(image => image.media_id)].filter(Boolean)).size;
    if (photoCount > 4) {
      setEditorTab("general");
      setToast({ msg: "Limite de 4 fotos por produto, incluindo a principal. Remova as fotos excedentes.", type: "error" });
      return;
    }

    const price = nullableNumber(form.price);
    const compareAtPrice = nullableNumber(form.compare_at_price);
    const showInCatalog = isArtvideoTenant && form.show_in_catalog;

    setSaving(true);
    try {
      const finalSlug = editItem?.name === form.name.trim() && editItem?.slug
        ? editItem.slug
        : await generateUniqueSlug("products", form.name, editItem?.id);
      const payload = {
        name: form.name.trim(),
        slug: finalSlug,
        sku: editItem ? form.sku.trim() || null : null,
        barcode: form.barcode.trim() || null,
        product_condition: form.product_condition,
        internal_barcode: form.internal_barcode.trim() || null,
        description: form.description.trim() || null,
        internal_notes: form.internal_notes.trim() || null,
        model: form.model.trim() || null,
        manufacturer_code: form.manufacturer_code.trim() || null,
        gpc_code: form.gpc_code.trim() || null,
        gross_weight_grams: nullableNumber(form.gross_weight_grams),
        net_weight_grams: nullableNumber(form.net_weight_grams),
        width_mm: nullableNumber(form.width_mm),
        height_mm: nullableNumber(form.height_mm),
        length_mm: nullableNumber(form.length_mm),
        external_platform: form.external_platform.trim() || null,
        external_product_id: form.external_product_id.trim() || null,
        external_url: form.external_url.trim() || null,
        external_reference_price: nullableNumber(form.external_reference_price),
        external_min_price: nullableNumber(form.external_min_price),
        external_max_price: nullableNumber(form.external_max_price),
        external_currency: form.external_currency.trim() || null,
        price,
        is_active: form.is_active,
        commercial_unit: form.commercial_unit,
        sale_window_days: form.sale_window_days.trim() ? Number(form.sale_window_days) : null,

        ncm: form.ncm.trim() || null,
        cest: form.cest.trim() || null,
        merchandise_origin: Number(form.merchandise_origin || 0),
        cfop_entry: form.cfop_entry.trim() || null,
        cfop_exit: form.cfop_exit.trim() || null,
        csosn: form.csosn.trim() || null,
        cst_icms: form.cst_icms.trim() || null,
        cst_pis: form.cst_pis.trim() || null,
        cst_cofins: form.cst_cofins.trim() || null,
        cst_ipi: form.cst_ipi.trim() || null,
        internal_icms_rate: nullableNumber(form.internal_icms_rate),
        calculate_entry_difal: form.calculate_entry_difal,
        ipi_rate: nullableNumber(form.ipi_rate),
        pis_rate: nullableNumber(form.pis_rate),
        cofins_rate: nullableNumber(form.cofins_rate),
        tax_unit: form.tax_unit.trim() || null,
        tax_barcode: form.tax_barcode.trim() || null,
        fiscal_benefit_code: form.fiscal_benefit_code.trim() || null,
        fiscal_notes: form.fiscal_notes.trim() || null,

        cover_media_id: form.cover_media_id || null,

        show_in_catalog: showInCatalog,
        short_description: isArtvideoTenant ? (form.short_description.trim() || null) : null,
        compare_at_price: isArtvideoTenant ? compareAtPrice : null,
        is_featured: isArtvideoTenant ? form.is_featured : false,
        category_id: form.category_id || null,
        subcategory_id: form.subcategory_id || null,
        brand_id: form.brand_id || null,
        site_characteristics: isArtvideoTenant
          ? form.site_characteristics
              .map(item => ({ label: item.label.trim(), value: item.value.trim() }))
              .filter(item => item.label && item.value)
              .slice(0, 20)
          : [],
        gallery_media_ids: Array.from(new Set([form.cover_media_id, ...galleryMedia.map(image => image.media_id)].filter(Boolean))).slice(0, 4),
        updated_by: user?.id || null,
      };

      const savedProductId = await saveCompleteProduct(
        activeOrganizationId,
        editItem?.id,
        payload,
        {
          unit: form.commercial_unit,
          conversion_factor: Math.max(1, Number(form.conversion_factor || 1)),
          min_quantity: Math.max(0, Number(form.min_quantity || 0)),
          storage_shelf: form.storage_shelf.trim() || null,
          storage_level: form.storage_level.trim() || null,
          storage_compartment: form.storage_compartment.trim() || null,
          ...(canManageSuppliers ? {
            supplier_entity_ids: linkedSuppliers
              .filter(supplier => supplier.is_active !== false)
              .map(supplier => supplier.id),
            supplier_links: linkedSuppliers
              .filter(supplier => supplier.is_active !== false)
              .map(supplier => ({
                entity_id: supplier.id,
                supplier_reference: supplier.supplier_reference?.trim() || null,
              })),
          } : {}),
          initial_supplier_entity_id: !editItem && canManageSuppliers
            ? (form.initial_supplier_entity_id || null)
            : null,
          initial_reference: !editItem ? (form.initial_reference.trim() || null) : null,
        },
        editItem ? 0 : Number(form.initial_quantity || 0),
        editItem ? null : nullableNumber(form.initial_unit_cost),
      );
      // Optional relationship: do not request inventory.update or write an
      // empty settings row for a new product with no compatible models.
      // On edit, an explicitly emptied list must still be persisted.
      if (editItem ? compatibleModelsChanged : compatibleModels.length > 0 || compatibleModelsInherited) {
        try {
          await replaceProductCompatibleModels(activeOrganizationId, savedProductId,
            compatibleModels, compatibleModelsInherited);
          setCompatibleModelsChanged(false);
        } catch (compatibilityError) {
          setEditItem(current => current || { id: savedProductId, name: form.name.trim(), slug: finalSlug });
          onRouteChange?.(savedProductId, "edit");
          setEditorTab("general");
          setToast({ msg: "Produto salvo, mas não foi possível registrar os modelos compatíveis: "
            + systemErrorMessage(compatibilityError) + ". Corrija e salve novamente.", type: "error" });
          void refresh();
          return;
        }
      }
      void queryClient.invalidateQueries({ queryKey: ["products", "device-compatible-models"] });
      void queryClient.invalidateQueries({ queryKey: ["sales"] });
      void queryClient.invalidateQueries({ queryKey: ["pdv"] });
      try {
        await replaceRelatedProductCodes(activeOrganizationId, savedProductId, validateTypedRelatedCodes(form.related_codes, form.manufacturer_code).codes);
      } catch (codeError) {
        // O produto já foi gravado. Manter o ID e abrir para edição evita cadastro
        // duplicado caso o usuário tente salvar novamente os códigos relacionados.
        setEditItem(current => current || { id: savedProductId, name: form.name.trim(), slug: finalSlug });
        onRouteChange?.(savedProductId, "edit");
        setToast({
          msg: "Item salvo, mas não foi possível registrar os códigos relacionados: "
            + systemErrorMessage(codeError) + ". Revise e salve novamente.",
          type: "error",
        });
        void refresh();
        return;
      }

      if (variantOptions.length || hadSavedVariantOptions) {
        try {
          await replaceProductVariationOptions(activeOrganizationId, savedProductId, variantOptions);
          setHadSavedVariantOptions(variantOptions.length > 0);
        } catch (configurationError) {
          setEditItem(current => current || { id: savedProductId, name: form.name.trim(), slug: finalSlug });
          onRouteChange?.(savedProductId, "edit");
          setEditorTab("general");
          setToast({ msg: "Produto salvo, mas não foi possível salvar os atributos das variações: "
            + systemErrorMessage(configurationError) + ". Revise e salve novamente.", type: "error" });
          void refresh();
          return;
        }
      }

      if (variantRows.length) {
        try {
          await createProductVariationCombinations(activeOrganizationId, savedProductId,
            variantRows.map(row => ({
              label: row.label, attributes: row.attributes,
              barcode: row.barcode.trim() || null, product_condition: row.product_condition, price: nullableNumber(row.price),
              supplier_mode: canManageSuppliers && row.supplier_mode === "custom" ? "custom" : "inherit",
              supplier_links: canManageSuppliers && row.supplier_mode === "custom"
                ? (row.supplier_entities || []).map(supplier => ({
                    entity_id: supplier.id, supplier_reference: supplier.supplier_reference?.trim() || null,
                  }))
                : [],
              quantity: Number(row.quantity),
            })));
          setVariantRows([]);
          setVariantCandidates([]);
          setVariantOptions([]);
          await queryClient.invalidateQueries({ queryKey: ["products", "variation-family", activeOrganizationId] });
        } catch (variantError) {
          // O item principal já foi criado: não repetir seu cadastro ao tentar salvar de novo.
          setEditItem(current => current || { id: savedProductId, name: form.name.trim(), slug: finalSlug });
          onRouteChange?.(savedProductId, "edit");
          setEditorTab("general");
          setToast({ msg: "Produto salvo, mas não foi possível registrar as variações: " +
            systemErrorMessage(variantError) + ". Revise e salve novamente.", type: "error" });
          void refresh();
          return;
        }
      }

      closeEditorRoute();
      setToast({ msg: editItem ? "Item atualizado!" : "Item criado!", type: "success" });
      void refresh();
    } catch (error) {
      setToast({ msg: `Erro ao salvar item: ${systemErrorMessage(error)}`, type: "error" });
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (product: any) => {
    if (!activeOrganizationId || !canToggleActive) return;
    const nextActive = !product.is_active;
    try {
      await updateProductFlags(activeOrganizationId, product.id, { is_active: nextActive }, user?.id ?? null);
      queryClient.setQueryData([...queryKeys.catalog.products(), activeOrganizationId], (current: any) => current ? {
        ...current,
        products: (current.products ?? []).map((item: any) => item.id === product.id ? { ...item, is_active: nextActive } : item),
      } : current);
      setToast({ msg: "Status atualizado!", type: "success" });
      void refresh();
    } catch (error) {
      setToast({ msg: `Erro ao atualizar item: ${systemErrorMessage(error)}`, type: "error" });
    }
  };

  const toggleFeatured = async (product: any) => {
    if (!activeOrganizationId || !canToggleFeatured || product.show_in_catalog !== true) return;
    try {
      await updateProductFlags(activeOrganizationId, product.id, { is_featured: !product.is_featured }, user?.id ?? null);
      setToast({ msg: "Destaque atualizado!", type: "success" });
      void refresh();
    } catch (error) {
      setToast({ msg: `Erro ao atualizar destaque: ${systemErrorMessage(error)}`, type: "error" });
    }
  };

  const createQuickCatalogOption = async (kind: "subcategory" | "device_type" | "device_brand", name: string, categoryId?: string): Promise<InventoryCatalogOption> => {
    if (!activeOrganizationId || saving || !(editItem ? canEdit : canCreate)) throw new Error("Cadastro indisponível.");
    const allowed = kind === "device_brand" ? canManageBrands || canEdit : canManageCategories || canEdit;
    if (!allowed) throw new Error("Sem permissão para criar este cadastro.");
    const key = ["inventory", "catalog-settings", activeOrganizationId];
    // Cancel only this reference query; an older response must not overwrite the new option.
    await queryClient.cancelQueries({ queryKey: key, exact: true });
    const item = await createInventoryCatalogOption(activeOrganizationId, kind, name, categoryId);
    const field = kind === "subcategory" ? "subcategories" : kind === "device_type" ? "deviceTypes" : "deviceBrands";
    queryClient.setQueryData<InventoryCatalogSettings>(key, current => {
      if (!current) return current;
      return { ...current, [field]: [...current[field].filter(entry => entry.id !== item.id), item]
        .sort((a,b) => (a.sort_order || 0) - (b.sort_order || 0) || a.name.localeCompare(b.name,"pt-BR",{sensitivity:"base"})) };
    });
    // If the cache was not populated yet, load only the catalog settings.
    if (!queryClient.getQueryData(key)) await queryClient.fetchQuery({
      queryKey: key, queryFn: () => listInventoryCatalogSettings(activeOrganizationId),
    });
    return item;
  };

  const saveMasterData = async () => {
    if (!activeOrganizationId || !masterDataDialog || !masterDataName.trim() || masterDataSaving) return;
    setMasterDataSaving(true);
    try {
      if (masterDataDialog === "category") {
        const item = await findOrCreateInventoryCategory(activeOrganizationId, masterDataName, canManageCategories);
        if (item) setForm(current => ({ ...current, category_id: item.id, subcategory_id: current.category_id === item.id ? current.subcategory_id : "" }));
      } else if (masterDataDialog === "subcategory") {
        const parentId = form.category_id;
        if (!parentId) throw new Error("Selecione a categoria principal.");
        const item = await createQuickCatalogOption("subcategory", masterDataName, parentId);
        setForm(current => current.category_id === parentId ? { ...current, subcategory_id: item.id } : current);
        setFieldErrors(current => ({ ...current, subcategory_id: undefined }));
        setMasterDataDialog(null);
        setMasterDataName("");
        return;
      } else {
        const item = await findOrCreateInventoryBrand(activeOrganizationId, masterDataName, canManageBrands);
        if (item) setForm(current => ({ ...current, brand_id: item.id }));
      }
      setMasterDataDialog(null);
      setMasterDataName("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.catalog.products() }),
        queryClient.invalidateQueries({ queryKey: ["inventory", "catalog-settings", activeOrganizationId] }),
      ]);
    } catch (error) {
      setToast({ msg: systemErrorMessage(error, "Não foi possível criar o cadastro."), type: "error" });
    } finally {
      setMasterDataSaving(false);
    }
  };

  const activeDetailsProduct = detailsProductId
    ? products.find((item: any) => String(item.id) === detailsProductId) || null
    : null;
  const openDetails = (product: any) => {
    if (!canViewDetails) return;
    setDetailsProductId(String(product.id));
    setDetailsBackAvailable(false);
    setDetailsView("details");
  };
  const openDetailsById = (id: string) => {
    if (!canViewDetails || !products.some((product: any) => String(product.id) === id)) return;
    setDetailsProductId(id);
    setDetailsBackAvailable(false);
    setDetailsView("details");
  };
  const editFromDetails = (product: any) => {
    setDetailsProductId(null);
    openEditPage(product);
  };
  const moveFromDetails = (product: any) => {
    if (canCreateMovements && product.inventory?.inventory_item_id) {
      setDetailsBackAvailable(detailsView === "details" && detailsProductId === String(product.id));
      setDetailsProductId(String(product.id));
      setDetailsView("move");
    }
  };
  const historyFromDetails = (product: any) => {
    if (canViewMovements && product.inventory?.inventory_item_id) {
      setDetailsBackAvailable(detailsView === "details" && detailsProductId === String(product.id));
      setDetailsProductId(String(product.id));
      setDetailsView("history");
    }
  };

  const filtered = products.filter((product: any) => {
    const inventory = product.inventory || {};
    const normalizedName = nameSearch.trim().toLocaleLowerCase("pt-BR");
    const normalizedGtin = gtinSearch.trim().toLocaleLowerCase("pt-BR");
    const normalizedLocation = locationSearch.trim().toLocaleLowerCase("pt-BR");

    const relatedMatch = relatedSearchResults.has(String(product.id));
    const matchesName = !normalizedName
      || [product.name, product.sku, product.manufacturer_code]
        .some(value => String(value || "").toLocaleLowerCase("pt-BR").includes(normalizedName))
      || (relatedSearchTerm === nameSearch.trim() && normalizedName.length >= 2 && relatedMatch);
    const matchesGtin = !normalizedGtin
      || String(product.barcode || product.tax_barcode || "").toLocaleLowerCase("pt-BR").includes(normalizedGtin)
      || (relatedSearchTerm === gtinSearch.trim() && normalizedGtin.length >= 2 && relatedMatch);
    const matchesCategory = !categoryFilter || String(product.category_id || "") === categoryFilter;
    const matchesLocation = !normalizedLocation
      || [inventory.storage_shelf, inventory.storage_level, inventory.storage_compartment]
        .some(value => String(value || "").toLocaleLowerCase("pt-BR").includes(normalizedLocation));

    return matchesName && matchesGtin && matchesCategory && matchesLocation;
  });

  filtered.sort((a: any, b: any) => inventorySort === "newest"
    ? String(b.created_at || "").localeCompare(String(a.created_at || ""))
    : String(a.name || "").localeCompare(String(b.name || ""), "pt-BR", { sensitivity: "base" }) * (inventorySort === "name_desc" ? -1 : 1));
  const hasInventoryFilters = Boolean(nameSearch.trim() || gtinSearch.trim() || categoryFilter || locationSearch.trim());
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedProducts = filtered.slice(0, safePage * pageSize);

  useEffect(() => { setPage(1); }, [nameSearch, gtinSearch, categoryFilter, locationSearch, inventorySort, activeOrganizationId]);
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);

  const inventory = editItem?.inventory ?? null;
  const currentFactor = Math.max(1, Number(inventory?.conversion_factor ?? form.conversion_factor ?? 1) || 1);
  const currentQuantity = displayStockValue(inventory?.quantity, form.commercial_unit, currentFactor);
  const purchasePrice = displayUnitCost(inventory?.purchase_price, form.commercial_unit, currentFactor);
  const averageCost = displayUnitCost(inventory?.average_cost, form.commercial_unit, currentFactor);
  const previewBrand = brands.find((item: any) => item.id === form.brand_id)?.name || "Eletrônica Artvideo";
  const previewCategory = categories.find((item: any) => item.id === form.category_id)?.name || "Produto";
  const previewPrice = nullableNumber(form.price);
  const previewCompareAtPrice = nullableNumber(form.compare_at_price);
  const visibleStoreCharacteristics = form.site_characteristics
    .map(item => ({ label: item.label.trim(), value: item.value.trim() }))
    .filter(item => item.label && item.value);

  return <div className="space-y-5">
    {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}

    {!routeResourceId && <>
      <PageHeader
        title="Estoque"
        subtitle={<StableQuerySubtitle loading={loading} text="Consultando quantidade de produtos...">{`${products.length} item${products.length !== 1 ? "s" : ""} cadastrado${products.length !== 1 ? "s" : ""}`}</StableQuerySubtitle>}
        actions={<div className="flex flex-wrap items-center gap-2">
          {(canManageCategories || canManageBrands || canEdit) && <AdminButton variant="secondary"
            onClick={() => setInventoryCatalogSettingsOpen(true)} className="text-xs">
            <Settings2 size={15}/> Configurações
          </AdminButton>}
          {canCreate && <AdminButton onClick={openNewPage} className="text-xs"><Plus size={14} /> Novo item</AdminButton>}
        </div>}
      />

      {canViewTable && <><AdminSearchPanel title="Buscar no estoque" headerActions={<>
        {(hasInventoryFilters || inventorySort !== "name_asc") && <AdminSearchClearButton onClick={() => {
          setNameSearch(""); setGtinSearch(""); setCategoryFilter(""); setLocationSearch("");
          setInventorySort("name_asc"); setPage(1);
        }} />}
        <AdminSearchSortMenu value={inventorySort} onChange={setInventorySort}
          options={[{ value: "name_asc", label: "Nome A–Z" }, { value: "name_desc", label: "Nome Z–A" }, { value: "newest", label: "Mais recentes" }]} />
      </>}>
        <AdminMobileSearchSwitch
          value={mobileSearchField}
          options={[
            { value: "name", label: "Nome" },
            { value: "gtin", label: "GTIN" },
            { value: "category", label: "Categoria" },
            { value: "location", label: "Localização" },
          ]}
          onChange={setMobileSearchField}
        >
          {mobileSearchField === "name" ? <div className="relative min-w-0">
            <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-muted-foreground" />
            <FInput className="h-[42px] pl-9"
              value={nameSearch}
              onChange={(event: any) => { setNameSearch(event.target.value); setPage(1); }}
              placeholder="Nome do item" />
          </div> : mobileSearchField === "gtin" ? <div className="relative min-w-0">
            <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-muted-foreground" />
            <FInput className="h-[42px] pl-9"
              value={gtinSearch}
              onChange={(event: any) => { setGtinSearch(event.target.value); setPage(1); }}
              placeholder="EAN, UPC ou GTIN" />
          </div> : mobileSearchField === "category" ? <InventorySearchSelect
            value={categoryFilter}
            onChange={(event: any) => { setCategoryFilter(event.target.value); setPage(1); }}
            options={[
              { value: "", label: "Todas as categorias" },
              ...categories.map((item: any) => ({ value: item.id, label: item.name })),
            ]}
          /> : <div className="relative min-w-0">
            <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-muted-foreground" />
            <FInput className="h-[42px] pl-9"
              value={locationSearch}
              onChange={(event: any) => { setLocationSearch(event.target.value); setPage(1); }}
              placeholder="Estante, nível ou compartimento" />
          </div>}
        </AdminMobileSearchSwitch>
        <div className="hidden grid-cols-1 gap-2 md:grid md:grid-cols-2 xl:grid-cols-4">
          <FInput
            label="Nome"
            value={nameSearch}
            onChange={(event: any) => { setNameSearch(event.target.value); setPage(1); }}
            placeholder="Nome do item"
          />
          <FInput
            label="GTIN"
            value={gtinSearch}
            onChange={(event: any) => { setGtinSearch(event.target.value); setPage(1); }}
            placeholder="EAN, UPC ou GTIN"
          />
          <InventorySearchSelect
            label="Categoria"
            value={categoryFilter}
            onChange={(event: any) => { setCategoryFilter(event.target.value); setPage(1); }}
            options={[
              { value: "", label: "Todas as categorias" },
              ...categories.map((item: any) => ({ value: item.id, label: item.name })),
            ]}
          />
          <FInput
            label="Localização"
            value={locationSearch}
            onChange={(event: any) => { setLocationSearch(event.target.value); setPage(1); }}
            placeholder="Estante, nível ou compartimento"
          />
        </div>
      </AdminSearchPanel>

      <AdminProgressiveTable loadedCount={pagedProducts.length} totalCount={filtered.length} countLabel="produtos" hasActiveFilters={hasInventoryFilters} hasMore={safePage < totalPages} loadingMore={false} onLoadMore={() => setPage(p => Math.min(p + 1, totalPages))} onRetry={() => undefined}>
        {loading ? <AdminWorkspaceSkeleton columns={10} rows={pageSize} /> : filtered.length === 0 ? (
          <EmptyState
            icon={Package}
            title={hasInventoryFilters ? "Nenhum resultado" : "Nenhum item cadastrado"}
          />
        ) : (
          <div className="overflow-x-auto"><TopTableScrollbar />
            <table className="w-full min-w-[850px]">
              <thead>
                <tr>
                  {showProduct && <th className="w-[340px] text-left">Item</th>}
                  {showCategory && <th className="text-left">Categoria</th>}
                  {canViewBrands && <th className="text-left">Marca</th>}
                  {showPrice && <th className="text-left">Preço</th>}
                  <th className="text-left">Estoque</th>
                  <th className="text-left">Local</th>
                  {canViewCosts && <th className="text-left">Custo médio</th>}
                  {showFeatured && <th className="text-left">Destaque</th>}
                  {showStatus && <th className="text-left">Status</th>}
                  {showActions && <th className="text-right">Ações</th>}
                </tr>
              </thead>
              <tbody>
                {pagedProducts.map((product: any) => {
                  const item = product.inventory;
                  const unit = item?.unit === "cx" ? "cx" : "un";
                  const factor = Math.max(1, Number(item?.conversion_factor ?? 1) || 1);
                  const stock = displayStockValue(item?.quantity, unit, factor);
                  const minStock = displayStockValue(item?.min_quantity, unit, factor);
                  const lowStock = stock <= minStock;

                  return <tr key={product.id}
                    onClick={event => {
                      if ((event.target as HTMLElement).closest("button,a,input,select,textarea")) return;
                      openDetails(product);
                    }}
                    onKeyDown={event => {
                      if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                        event.preventDefault();
                        openDetails(product);
                      }
                    }}
                    tabIndex={canViewDetails ? 0 : undefined}
                    role={canViewDetails ? "button" : undefined}
                    aria-label={canViewDetails ? `Ver detalhes de ${product.name}` : undefined}
                    className={canViewDetails ? "cursor-pointer transition-colors hover:bg-muted/30 focus-visible:outline-2 focus-visible:outline-primary" : undefined}>
                    {showProduct && <td className="max-w-[340px]">
                      <div className="flex w-full min-w-0 max-w-[320px] items-center gap-3">
                        {(product.cover_media_id || salesHomologationImage(product.sku))
                          ? <button type="button" className="shrink-0" title="Ampliar imagem" aria-label={`Ampliar foto de ${product.name}`}
                              onClick={event => { event.stopPropagation(); setExpandedListImage({ mediaId: product.cover_media_id || null, src: product.cover_media_id ? null : salesHomologationImage(product.sku), name: product.name }); }}>
                              <ProductAdminThumb mediaId={product.cover_media_id} name={product.name} sku={product.sku} />
                            </button>
                          : <div className="shrink-0"><ProductAdminThumb mediaId={product.cover_media_id} name={product.name} sku={product.sku} /></div>}
                        <div className="min-w-0 flex-1">
                          {canViewDetails
                            ? <button type="button" onClick={() => openDetails(product)}
                                className="block w-full min-w-0 text-left !text-[13px] font-bold text-foreground hover:text-primary hover:underline"
                                title={`Ver detalhes de ${product.name}`}><span className="block overflow-hidden whitespace-nowrap" style={{maskImage:"linear-gradient(to right, black calc(100% - 20px), transparent)"}}>{product.name}</span></button>
                            : <p className="block overflow-hidden whitespace-nowrap text-[13px] font-bold text-foreground" title={product.name} style={{maskImage:"linear-gradient(to right, black calc(100% - 20px), transparent)"}}>{product.name}</p>}
                          <p className="mt-0.5 truncate text-[10px] font-semibold text-muted-foreground" title={[product.sku || item?.sku || "Sem SKU",product.barcode].filter(Boolean).join(" · ")}>
                            {product.sku || item?.sku || "Sem SKU"}{product.barcode ? ` · ${product.barcode}` : ""}
                          </p>
                          {relatedSearchResults.get(String(product.id))?.relation_type && <span
                            className="mt-1 inline-flex rounded-md border border-primary/20 bg-primary/5 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                            {productRelationLabel(relatedSearchResults.get(String(product.id))?.relation_type)}
                          </span>}
                        </div>
                      </div>
                    </td>}
                    {showCategory && <td className="text-xs text-muted-foreground">{product.product_categories?.name || "—"}</td>}
                    {canViewBrands && <td className="text-xs text-muted-foreground">{product.brands?.name || "—"}</td>}
                    {showPrice && <td className={cn("!text-xs font-bold", product.price == null ? "text-foreground" : "text-green-600 dark:text-green-400")}>{product.price == null ? "Consultar" : formatCurrency(product.price)}</td>}
                    <td>
                      <div className="text-xs font-bold text-foreground">
                        {formatNumber(stock)} {unit}
                      </div>
                      <div className={cn("text-[10px]", lowStock ? "text-red-600 dark:text-red-400" : "text-muted-foreground")}>mín. {formatNumber(minStock)} {unit}{lowStock ? " · estoque baixo" : ""}</div>
                      <div className="mt-1">
                        <InventorySaleWindowBadge
                          summary={saleSummaryByItemId.get(String(item?.inventory_item_id || ""))}
                          factor={unit === "cx" ? factor : 1}
                          unit={unit}
                        />
                      </div>
                    </td>
                    <td className="text-xs text-muted-foreground">
                      {[item?.storage_shelf, item?.storage_level, item?.storage_compartment].filter(Boolean).join(" · ") || "—"}
                    </td>
                    {canViewCosts && <td className="text-xs font-bold text-foreground">
                      {displayUnitCost(item?.average_cost, unit, factor) == null ? "—" : formatCurrency(displayUnitCost(item?.average_cost, unit, factor))}
                    </td>}
                    {showFeatured && <td>
                      {product.show_in_catalog ? (
                        canToggleFeatured
                          ? <AdminIconButton ariaLabel={product.is_featured ? "Remover produto dos destaques" : "Destacar produto"} title={product.is_featured ? "Remover destaque" : "Destacar produto"} variant="ghost" onClick={() => toggleFeatured(product)}>
                              {product.is_featured ? <Star size={15} className="fill-amber-400 text-amber-400" /> : <Star size={15} className="text-muted-foreground" />}
                            </AdminIconButton>
                          : product.is_featured ? <Star size={15} className="fill-amber-400 text-amber-400" /> : <span>—</span>
                      ) : <span className="text-xs text-muted-foreground">Fora do catálogo</span>}
                    </td>}
                    {showStatus && <td><StatusBadge status={product.is_active ? "Ativo" : "Inativo"} /></td>}
                    {showActions && <td>
                      <div className="flex items-center justify-end gap-1">
                        {canPrintLabel && <AdminIconButton ariaLabel="Imprimir etiqueta" title="Imprimir etiqueta" onClick={()=>setLabelProduct({organizationId:activeOrganizationId!,product})}><Printer size={15}/></AdminIconButton>}
                        {canViewDetails && canEdit && <AdminIconButton ariaLabel="Editar item" title="Editar cadastro" onClick={() => openEditPage(product)}><Edit2 size={15} /></AdminIconButton>}
                        {canViewMovements && item?.inventory_item_id && <AdminIconButton ariaLabel="Histórico do estoque" title="Histórico" onClick={() => historyFromDetails(product)}><List size={15} /></AdminIconButton>}
                        {canCreateMovements && item?.inventory_item_id && <AdminIconButton ariaLabel="Movimentar estoque" title="Movimentar" onClick={() => moveFromDetails(product)}><ArrowLeftRight size={15} /></AdminIconButton>}
                        {canToggleActive && <AdminActiveStateButton active={product.is_active} entityLabel="item" onClick={() => toggleActive(product)} />}
                      </div>
                    </td>}
                  </tr>;
                })}
              </tbody>
            </table>
          </div>
        )}

        </AdminProgressiveTable></>}
    </>}

    {routeResourceId && routeSubpage !== "move" && routeSubpage !== "history" && !drawerOpen && !closingEditorRouteRef.current && (
      catalogQuery.isError || (routeResourceId !== "new" && !catalogQuery.isPending && !products.some((item: any) => item.id === routeResourceId))
        ? <AdminCard className="p-8">
            <EmptyState
              icon={Package}
              title={catalogQuery.isError ? "Não foi possível carregar o item" : "Item não encontrado"}
              message={catalogQuery.isError
                ? systemErrorMessage(catalogQuery.error, "Falha ao consultar os dados do estoque.")
                : "O item não está disponível nesta empresa."}
            />
            <div className="mt-4 flex justify-center gap-2">
              <AdminButton variant="secondary" onClick={() => onRouteChange?.(null, null)}>Voltar ao estoque</AdminButton>
              {catalogQuery.isError && <AdminButton onClick={() => void catalogQuery.refetch()}>Tentar novamente</AdminButton>}
            </div>
          </AdminCard>
        : <AdminCard className="p-8"><LoadingState /></AdminCard>
    )}

    <AdminPage
      open={drawerOpen}
      onClose={closeEditor}
      breadcrumb="Estoque"
      title={editItem ? "Editar item" : "Novo item"}
      subtitle="Cadastre uma vez para estoque e vendas. Na Artvideo, você também pode publicar na loja."
      maxW="max-w-6xl"
      fullPage
      disableAnimation
    >
      <Tabs value={editorTab} onValueChange={value => setEditorTab(value as ProductEditorTab)} className="min-h-0 w-full min-w-0 max-w-full">
        <div className="w-full min-w-0 px-4 pt-4 sm:px-5 sm:pt-5">
          {/* Mobile: seção sempre visível, sem abas cortadas ou status disputando espaço. */}
          <div className="space-y-3 border-b border-border pb-3 sm:hidden">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
              <span className="text-sm font-semibold text-foreground">Cadastro do produto</span>
              <FToggle
                label={form.is_active ? "Item ativo" : "Item inativo"}
                checked={form.is_active}
                disabled={saving || !(editItem ? canEdit : canCreate)}
                onChange={value => setForm(current => ({ ...current, is_active: value }))}
              />
            </div>
            <FSelect
              label="Seção do cadastro"
              value={editorTab}
              options={[
                { value: "general", label: "Geral" },
                { value: "commercial", label: "Comercial e estoque" },
                ...(canViewSuppliers ? [{ value: "suppliers", label: "Fornecedores" }] : []),
                ...(isArtvideoTenant ? [{ value: "store", label: "Loja" }] : []),
              ]}
              onChange={(event: any) => setEditorTab(event.target.value as ProductEditorTab)}
            />
          </div>
          {/* Desktop: preserva a navegação em abas, sem mudanças no padrão existente. */}
          <div className="hidden min-w-0 items-center justify-between gap-4 border-b border-border sm:flex">
            <TabsList className="flex !h-auto !w-auto max-w-full min-w-0 flex-1 justify-start gap-5 overflow-x-auto !rounded-none !border-0 !bg-transparent !p-0 !shadow-none">
              <EditorTabTrigger value="general" icon={Package}>Geral</EditorTabTrigger>
              <EditorTabTrigger value="commercial" icon={Warehouse}>Comercial e estoque</EditorTabTrigger>
              {canViewSuppliers && <EditorTabTrigger value="suppliers" icon={Truck}>Fornecedores</EditorTabTrigger>}
              {isArtvideoTenant && <EditorTabTrigger value="store" icon={ShoppingBag}>Loja</EditorTabTrigger>}
            </TabsList>
            <div className="shrink-0">
              <FToggle
                label={form.is_active ? "Item ativo" : "Item inativo"}
                checked={form.is_active}
                disabled={saving || !(editItem ? canEdit : canCreate)}
                onChange={value => setForm(current => ({ ...current, is_active: value }))}
              />
            </div>
          </div>
        </div>

        <div className="w-full min-w-0 p-4 sm:p-5">
          <TabsContent value="general" className="mt-0 w-full min-w-0 space-y-5">
            <Section title="Identificação do item">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <ProductIdentifiersEditor
                  kinds={identifierKinds}
                  values={{
                    manufacturer_code: form.manufacturer_code,
                    internal_barcode: form.internal_barcode,
                  }}
                  errors={identifierConflicts}
                  disabled={saving}
                  onChange={(kind, value) => { setMobileScanTarget(kind); setForm(current => ({ ...current, [kind]: value })); }}
                  onSelect={setMobileScanTarget}
                  onSwitch={(from, to) => {
                    if (from === to || identifierKinds.includes(to)) return;
                    setForm(current => ({
                      ...current,
                      [to]: current[from],
                      [from]: "",
                    }));
                    setIdentifierKinds(current => current.map(kind => kind === from ? to : kind));
                    setMobileScanTarget(to);
                  }}
                  onAdd={() => {
                    const next = PRODUCT_IDENTIFIER_OPTIONS.find(option => !identifierKinds.includes(option.value));
                    if (next) { setIdentifierKinds(current => [...current, next.value]); setMobileScanTarget(next.value); }
                  }}
                  onRemove={kind => {
                    setForm(current => ({ ...current, [kind]: "" }));
                    const remaining = identifierKinds.filter(item => item !== kind);
                    setIdentifierKinds(remaining.length ? remaining : ["manufacturer_code"]);
                    setMobileScanTarget(currentTarget => currentTarget === kind ? (remaining[0] || "manufacturer_code") : currentTarget);
                  }}
                />
                <div className="min-w-0 sm:col-span-2">
                  <FInput
                    label="Nome do item"
                    value={form.name}
                    required
                    disabled={saving}
                    error={fieldErrors.name}
                    onChange={(event: any) => {
                      setFieldErrors(current => ({ ...current, name: undefined }));
                      setForm(current => ({ ...current, name: event.target.value }));
                    }}
                    placeholder="Nome completo do item"
                  />
                </div>



                <div className="grid min-w-0 grid-cols-1 gap-3 sm:col-span-2 sm:grid-cols-2 sm:gap-4">
                <div className="flex min-w-0 items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <InventorySearchSelect
                      label="Categoria"
                      value={form.category_id}
                      disabled={saving || !canLoadCategories}
                      onChange={(event: any) => { setFieldErrors(current => ({ ...current, subcategory_id: undefined })); setForm(current => ({ ...current, category_id: event.target.value, subcategory_id: "" })); }}
                      options={catOptions}
                    />
                  </div>
                  {canManageCategories && <AdminButton
                    type="button"
                    disabled={saving}
                    aria-label="Nova categoria"
                    title="Nova categoria"
                    onClick={() => {
                      setMasterDataName("");
                      setMasterDataDialog("category");
                    }}
                    className="h-[42px] w-[42px] shrink-0 !p-0"
                  ><Plus size={17} /></AdminButton>}
                </div>

                <div className="flex min-w-0 items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <InventorySearchSelect
                      label="Subcategoria"
                      value={form.subcategory_id}
                      disabled={saving || !form.category_id || inventoryCatalogQuery.isPending}
                      error={fieldErrors.subcategory_id}
                      options={subcategoryOptions}
                      onChange={(event: any) => { setFieldErrors(current => ({ ...current, subcategory_id: undefined })); setForm(current => ({ ...current, subcategory_id: event.target.value })); }}
                    />
                  </div>
                  {(canManageCategories || canEdit) && <AdminButton type="button"
                    disabled={saving || !form.category_id || inventoryCatalogQuery.isPending}
                    aria-label="Nova subcategoria"
                    title={form.category_id ? "Nova subcategoria" : "Selecione uma categoria primeiro"}
                    onClick={() => { setMasterDataName(""); setMasterDataDialog("subcategory"); }}
                    className="mt-[23px] h-[42px] w-[42px] shrink-0 !p-0"><Plus size={17}/></AdminButton>}
                </div>

                <div className="flex min-w-0 items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <InventorySearchSelect
                      label="Marca"
                      value={form.brand_id}
                      disabled={saving || !canLoadBrands}
                      onChange={(event: any) => setForm(current => ({ ...current, brand_id: event.target.value }))}
                      options={brandOptions}
                    />
                  </div>
                  {canManageBrands && <AdminButton
                    type="button"
                    disabled={saving}
                    aria-label="Nova marca"
                    title="Nova marca"
                    onClick={() => {
                      setMasterDataName("");
                      setMasterDataDialog("brand");
                    }}
                    className="h-[42px] w-[42px] shrink-0 !p-0"
                  ><Plus size={17} /></AdminButton>}
                </div>

                <FInput
                  label="Modelo"
                  value={form.model}
                  disabled={saving}
                  onChange={(event: any) => setForm(current => ({ ...current, model: event.target.value }))}
                  error={modelConflict}
                  placeholder="Modelo comercial"
                />
                <InventorySearchSelect
                  label="Condição do produto"
                  value={form.product_condition}
                  options={PRODUCT_CONDITION_OPTIONS}
                  disabled={saving}
                  onChange={(event: any) => setForm(current => ({ ...current, product_condition: event.target.value as ProductCondition }))}
                />
                </div>


                <div className="sm:col-span-2">
                  <FTextarea
                    label="Descrição"
                    value={form.description}
                    disabled={saving}
                    onChange={(event: any) => setForm(current => ({ ...current, description: event.target.value }))}
                    rows={4}
                    placeholder="Descreva o produto, suas características e demais informações relevantes."
                  />
                </div>
                <div className="min-w-0 sm:col-span-2">
                  <FTextarea
                    label="Observações internas"
                    value={form.internal_notes}
                    disabled={saving}
                    onChange={(event: any) => setForm(current => ({ ...current, internal_notes: event.target.value }))}
                    rows={3}
                    placeholder="Informações internas sobre o produto."
                  />
                </div>
              </div>
            </Section>



            <Section
              title="Fotos do produto"
              description="Até 4 fotos, incluindo a capa. As mesmas imagens são usadas no estoque e na loja."
              actions={<>
                <AdminButton
                  type="button"
                  size="sm"
                  variant="secondary"
                  aria-label="Adicionar imagem à galeria"
                  title="Adicionar imagem"
                  disabled={!canAddGalleryPhoto}
                  onClick={() => galleryFileInputRef.current?.click()}
                ><Upload size={16} /> <span>Adicionar imagem</span></AdminButton>
                <AdminButton
                  type="button"
                  size="sm"
                  variant="secondary"
                  aria-label="Tirar foto com a câmera"
                  title="Câmera"
                  disabled={!canAddGalleryPhoto}
                  onClick={() => galleryCameraInputRef.current?.click()}
                ><Camera size={16} /> <span>Câmera</span></AdminButton>
              </>}
            >
              <input
                ref={galleryFileInputRef}
                type="file"
                accept="image/*,.jpg,.jpeg,.png,.webp"
                onChange={handleGalleryUpload}
                className="hidden"
                aria-label="Selecionar foto da galeria"
                tabIndex={-1}
              />
              <input
                ref={galleryCameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleGalleryUpload}
                className="hidden"
                aria-label="Tirar foto para a galeria"
                tabIndex={-1}
              />

              {galleryLoadState === "loading" ? <LoadingState text="Carregando fotos do produto..." /> : galleryLoadState === "error" ?
                <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground" role="alert">
                  Não foi possível carregar as fotos existentes.
                  {editItem && <AdminButton variant="tertiary" size="sm" onClick={() => loadEditorGallery(editItem.id)}>Tentar novamente</AdminButton>}
                </div> : <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {storePhotos.map(image => <div key={image.media_id} className={cn(
                  "relative min-w-0 overflow-hidden rounded-xl border-2 border-dashed bg-card p-2.5",
                  form.cover_media_id === image.media_id ? "border-primary/55 bg-primary/[0.025]" : "border-border",
                )}>
                  <div className="flex aspect-square items-center justify-center overflow-hidden rounded-lg bg-muted/30">
                    {image.public_url
                      ? <img src={image.public_url} alt="Foto do produto" className="h-full w-full object-contain" />
                      : <div className="flex h-full items-center justify-center"><ImageIcon size={24} className="text-muted-foreground" /></div>}
                  </div>
                  <div className="mt-2 flex gap-1.5">
                    <button
                      type="button"
                      disabled={!canEditGallery}
                      onClick={() => {
                        if (form.cover_media_id && form.cover_media_id !== image.media_id &&
                            !galleryMedia.some(entry => entry.media_id === form.cover_media_id)) {
                          const previous = { media_id: form.cover_media_id, public_url: coverPreviewUrl || "" };
                          setGalleryMedia(current => current.some(entry => entry.media_id === previous.media_id) ? current : [previous, ...current]);
                        }
                        setForm(current => ({ ...current, cover_media_id: image.media_id }));
                      }}
                      className={cn(
                        "flex min-h-9 min-w-0 flex-1 items-center justify-center gap-1 rounded-md px-1.5 text-[10px] font-bold transition-colors disabled:opacity-50",
                        form.cover_media_id === image.media_id ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground",
                      )}
                    ><Star size={13} className="shrink-0" fill={form.cover_media_id === image.media_id ? "currentColor" : "none"} /> {form.cover_media_id === image.media_id ? "Principal" : "Definir principal"}</button>
                    <AdminIconButton
                      ariaLabel="Remover foto da galeria"
                      title="Remover foto"
                      variant="danger"
                      className="!h-9 !w-9 shrink-0"
                      disabled={!canEditGallery}
                      onClick={() => {
                        setGalleryMedia(current => current.filter(entry => entry.media_id !== image.media_id));
                        if (form.cover_media_id === image.media_id) {
                          const next = storePhotos.find(entry => entry.media_id !== image.media_id);
                          setForm(current => ({ ...current, cover_media_id: next?.media_id || "" }));
                        }
                      }}
                    ><Trash2 size={16} /></AdminIconButton>
                  </div>
                </div>)}

                {Array.from({ length: Math.max(0, 4 - storePhotos.length) }).map((_, index) =>
                  <div
                    key={`empty-gallery-${index}`}
                    className={cn(
                      "flex min-h-[180px] min-w-0 flex-col items-center justify-center rounded-xl border-2 border-dashed px-2 py-4 text-center transition-colors sm:min-h-[210px]",
                      galleryActiveSlot === index ? "border-primary/50 bg-primary/[0.03]" : "border-border bg-transparent",
                    )}
                  >
                    {galleryUploading ? (
                      <div className="flex flex-col items-center gap-2 text-muted-foreground">
                        <LoaderCircle size={24} className="animate-spin text-primary" />
                        <span className="text-xs">Enviando foto</span>
                      </div>
                    ) : galleryActiveSlot === index ? (
                      <div className="flex w-full flex-col items-center gap-2 px-1">
                        <span className="text-xs font-semibold text-foreground">Adicionar foto</span>
                        <button
                          type="button"
                          disabled={!canAddGalleryPhoto}
                          onClick={() => galleryFileInputRef.current?.click()}
                          className="flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-2 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-50"
                        ><Upload size={15} /> Imagem</button>
                        <button
                          type="button"
                          disabled={!canAddGalleryPhoto}
                          onClick={() => galleryCameraInputRef.current?.click()}
                          className="flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-2 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-50"
                        ><Camera size={15} /> Câmera</button>
                        <button type="button" onClick={() => setGalleryActiveSlot(null)} className="text-[11px] text-muted-foreground hover:text-foreground">
                          Cancelar
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={!canAddGalleryPhoto}
                        onClick={() => setGalleryActiveSlot(index)}
                        className="flex h-full w-full flex-1 flex-col items-center justify-center gap-2 rounded-lg px-2 text-muted-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-50"
                        aria-label={`Adicionar foto ao espaço ${index + storePhotos.length + 1}`}
                      >
                        <ImageIcon size={25} />
                        <span className="text-xs font-semibold">Adicionar foto</span>
                      </button>
                    )}
                  </div>
                )}
              </div>}
            </Section>

            <Section
              title={<span className="inline-flex min-w-0 items-center gap-1.5">
                Criar atributos e variações
                <Popover>
                  <PopoverTrigger asChild>
                    <button type="button" aria-label="Ajuda sobre criar atributos e variações"
                      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                      <CircleHelp size={15} aria-hidden="true" />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent align="start" side="top" sideOffset={6}
                    className="z-[350] w-80 max-w-[calc(100vw-2rem)] text-xs font-normal normal-case leading-relaxed tracking-normal text-popover-foreground">
                    Ex.: cor, voltagem, tamanho, acabamento ou modelo. Você pode informar apenas uma cor;
                    ela identifica o produto principal. Outras versões são adicionadas quando existirem.
                  </PopoverContent>
                </Popover>
              </span>}
              actions={<span className="whitespace-nowrap text-sm font-extrabold text-foreground">
                {variantOptions.length}/{MAX_VARIATION_ATTRIBUTES} atributos
              </span>}
            >
              <div className="min-w-0 space-y-5">
              <ProductVariationMatrix
                options={variantOptions} setOptions={setVariantOptions}
                parentProductId={editItem?.id || null}
                rows={variantRows} setRows={setVariantRows}
                candidates={variantCandidates} setCandidates={setVariantCandidates}
                defaultCondition={form.product_condition}
                organizationId={activeOrganizationId || ""}
                canManageSuppliers={canManageSuppliers}
                baseSku={form.sku} defaultPrice={form.price}
                disabled={saving}
              />
              {editItem && <div className="border-t border-border pt-4">
                <h4 className="mb-3 text-sm font-semibold text-foreground">Vincular versões já cadastradas</h4>
                <ProductVariationsEditor
                  organizationId={activeOrganizationId || ""}
                  productId={editItem?.id}
                  products={products}
                  canEdit={canEdit}
                  onEditProduct={id => {
                    const parent = products.find((item: any) => String(item.id) === id);
                    if (parent) openEditPage(parent);
                  }}
                />
              </div>}
              </div>
            </Section>
            <Section title={<span className="inline-flex min-w-0 items-center gap-1.5">
              Modelos de aparelhos compatíveis
              <Popover><PopoverTrigger asChild><button type="button" aria-label="Ajuda sobre modelos de aparelhos compatíveis"
                className="inline-flex h-5 w-5 items-center justify-center text-muted-foreground hover:text-primary"><CircleHelp size={15}/></button></PopoverTrigger>
                <PopoverContent align="start" side="top" className="z-[350] w-80 max-w-[calc(100vw-2rem)] text-xs font-normal normal-case leading-relaxed tracking-normal">
                  Vincule os modelos dos aparelhos atendidos por este produto. Variações podem herdar os modelos do produto principal ou ter uma lista própria.
                </PopoverContent></Popover>
            </span>}>
              <ProductCompatibleModelsEditor
                key={editItem?.id || "new"}
                models={compatibleModels}
                onChange={models => { setCompatibleModels(models); setCompatibleModelsChanged(true); }}
                inherited={compatibleModelsInherited}
                onInheritedChange={inherited => { setCompatibleModelsInherited(inherited); setCompatibleModelsChanged(true); }}
                parentProductId={compatibleModelsParentId}
                disabled={saving}
                loaded={compatibleModelsLoaded}
                loadError={compatibleModelsLoadError}
                deviceTypes={catalogSettings?.deviceTypes || []}
                deviceBrands={catalogSettings?.deviceBrands || []}
                canCreateDeviceType={canManageCategories || canEdit}
                canCreateDeviceBrand={canManageBrands || canEdit}
                onCreateCatalogOption={createQuickCatalogOption}
              />
            </Section>
            <Section title={<span className="inline-flex min-w-0 items-center gap-1.5">
              Códigos relacionados
              <Popover><PopoverTrigger asChild><button type="button" aria-label="Ajuda sobre códigos relacionados"
                className="inline-flex h-5 w-5 items-center justify-center text-muted-foreground hover:text-primary"><CircleHelp size={15}/></button></PopoverTrigger>
                <PopoverContent align="start" side="top" className="z-[350] w-80 max-w-[calc(100vw-2rem)] text-xs font-normal normal-case leading-relaxed tracking-normal">
                  O tipo selecionado define a relação com outros produtos da empresa quando houver correspondência exata de código.
                </PopoverContent></Popover>
            </span>}
              actions={<AdminButton variant="secondary" size="sm"
                      disabled={saving || !relatedCodesLoaded || form.related_codes.length >= 100}
                      onClick={() => setForm(current => ({
                        ...current,
                        related_codes: [...current.related_codes, { code: "", relation_type: DEFAULT_RELATED_CODE_TYPE }],
                      }))}>
                      <Plus size={15} /> Adicionar código
                    </AdminButton>}>
              <div className="min-w-0 space-y-3">
                  {!relatedCodesLoaded && <p className="flex min-h-20 items-center justify-center text-center text-xs text-muted-foreground">Carregando referências cadastradas...</p>}
                  {relatedCodesLoaded && form.related_codes.length === 0 &&
                    <p className="flex min-h-20 items-center justify-center text-center text-xs text-muted-foreground">Nenhum código relacionado cadastrado.</p>}
                  {form.related_codes.map((item, index) => <div key={index}
                    className="grid min-w-0 grid-cols-[minmax(0,1fr)_42px] items-end gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,245px)_42px]">
                    <div className="col-span-2 sm:col-span-1"><FInput label={`Código ${index + 1}`} value={item.code}
                      disabled={saving || !relatedCodesLoaded} placeholder="Ex.: AKB76037602"
                      onChange={(event: any) => setForm(current => ({
                        ...current,
                        related_codes: current.related_codes.map((related,i) =>
                          i === index ? { ...related, code: event.target.value } : related),
                      }))}/></div>
                    <div className="col-start-1 row-start-2 sm:col-start-2 sm:row-start-1"><InventorySearchSelect label="Tipo de relação" value={item.relation_type}
                      disabled={saving || !relatedCodesLoaded}
                      options={[...RELATED_CODE_TYPE_OPTIONS]}
                      onChange={(event: any) => setForm(current => ({
                        ...current,
                        related_codes: current.related_codes.map((related,i) =>
                          i === index
                            ? { ...related, relation_type: event.target.value as RelatedProductCode["relation_type"] }
                            : related),
                      }))}/></div>
                    <button type="button" disabled={saving || !relatedCodesLoaded}
                      title="Excluir referência" aria-label={`Excluir código relacionado ${index + 1}`}
                      className="col-start-2 row-start-2 flex h-[42px] w-[42px] items-center justify-center rounded-lg border border-red-500/25 sm:col-start-3 sm:row-start-1 text-red-600 hover:bg-red-500/10 disabled:opacity-50"
                      onClick={() => setForm(current => ({
                        ...current, related_codes: current.related_codes.filter((_,i) => i !== index),
                      }))}>
                      <Trash2 size={16}/>
                    </button>
                  </div>)}
              </div>
            </Section>
            <details className="rounded-xl border border-border bg-card p-4"><summary className="cursor-pointer text-sm font-semibold text-foreground">Características avançadas (opcional)</summary><div className="mt-4"><Section title="Características e classificação">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <FInput
                  label="Código GPC / classificação externa"
                  value={form.gpc_code}
                  disabled={saving}
                  onChange={(event: any) => setForm(current => ({ ...current, gpc_code: event.target.value }))}
                  placeholder="Quando disponível"
                />
                <FDecimalInput
                  label="Peso bruto (g)"
                  value={form.gross_weight_grams}
                  disabled={saving}
                  decimalPlaces={3}
                  onChange={(event: any) => setForm(current => ({ ...current, gross_weight_grams: event.target.value }))}
                />
                <FDecimalInput
                  label="Peso líquido (g)"
                  value={form.net_weight_grams}
                  disabled={saving}
                  decimalPlaces={3}
                  onChange={(event: any) => setForm(current => ({ ...current, net_weight_grams: event.target.value }))}
                />
                <FDecimalInput
                  label="Largura (mm)"
                  value={form.width_mm}
                  disabled={saving}
                  decimalPlaces={3}
                  onChange={(event: any) => setForm(current => ({ ...current, width_mm: event.target.value }))}
                />
                <FDecimalInput
                  label="Altura (mm)"
                  value={form.height_mm}
                  disabled={saving}
                  decimalPlaces={3}
                  onChange={(event: any) => setForm(current => ({ ...current, height_mm: event.target.value }))}
                />
                <FDecimalInput
                  label="Comprimento (mm)"
                  value={form.length_mm}
                  disabled={saving}
                  decimalPlaces={3}
                  onChange={(event: any) => setForm(current => ({ ...current, length_mm: event.target.value }))}
                />
              </div>
            </Section>

            </div></details>
          </TabsContent>

          <TabsContent value="commercial" className="mt-0 w-full min-w-0 space-y-5">
            <Section title="Comercial">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FCurrencyInput
                  label="Preço de venda"
                  value={form.price}
                  disabled={saving}
                  error={fieldErrors.price}
                  onChange={(event: any) => {
                    setFieldErrors(current => ({ ...current, price: undefined, compare_at_price: undefined }));
                    setForm(current => ({ ...current, price: event.target.value }));
                  }}
                  placeholder="0,00"
                />
                <div className="min-w-0">
                  <CommercialHelpLabel
                    label="Prazo para vender (dias)"
                    htmlFor="product-sale-window-days"
                    description="Cada entrada no estoque inicia seu próprio prazo para venda, inclusive o saldo inicial. Exemplo: 10 unidades recebidas hoje têm 30 dias; outra entrada na semana seguinte terá seus próprios 30 dias. É um prazo comercial, não a validade física do produto, e não bloqueia a venda."
                  />
                  <FIntegerInput
                    id="product-sale-window-days"
                    aria-label="Prazo para vender (dias)"
                    value={form.sale_window_days}
                    disabled={saving}
                    error={fieldErrors.sale_window_days}
                    onChange={(event: any) => {
                      setFieldErrors(current => ({ ...current, sale_window_days: undefined }));
                      setForm(current => ({ ...current, sale_window_days: event.target.value }));
                    }}
                    placeholder="Ex.: 30"
                  />
                </div>
                <div className="min-w-0">
                  <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Unidade comercial</label>
                  <AdminSelect
                    value={form.commercial_unit}
                    onValueChange={value => setForm(current => ({ ...current, commercial_unit: value === "cx" ? "cx" : "un" }))}
                    options={[
                      { value: "un", label: "Unidade (un)" },
                      { value: "cx", label: "Caixa (cx)" },
                    ]}
                    disabled={saving}
                    ariaLabel="Unidade comercial"
                  />
                </div>
                <div className="min-w-0">
                  <CommercialHelpLabel
                    label="Unidades por caixa"
                    htmlFor="product-conversion-factor"
                    description="Para unidade simples, o fator permanece 1. Para caixas, informe a quantidade de unidades existentes em cada caixa."
                  />
                  <FIntegerInput
                    id="product-conversion-factor"
                    aria-label="Unidades por caixa"
                    value={form.conversion_factor}
                    disabled={saving || form.commercial_unit !== "cx"}
                    error={fieldErrors.conversion_factor}
                    onChange={(event: any) => {
                      setFieldErrors(current => ({ ...current, conversion_factor: undefined }));
                      setForm(current => ({ ...current, conversion_factor: event.target.value || "1" }));
                    }}
                  />
                </div>
              </div>
            </Section>

            {activeOrganizationId && hasPermission("fiscal.documents.view") && hasPermission("fiscal.settings.manage") && <Section title="Classificação fiscal" description="Selecione os códigos correspondentes ao produto. A tributação continua vinculada à preparação fiscal aprovada pelo responsável.">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="min-w-0 sm:col-span-2"><FiscalGtinField key={activeOrganizationId+":gtin:"+String(editItem?.id??"new")} organizationId={activeOrganizationId} value={form.barcode} error={barcodeConflict} disabled={saving||!(editItem?canEdit:canCreate)} current={{name:form.name,ncm:form.ncm,cest:form.cest}} onChange={barcode=>setForm(current=>({...current,barcode}))} onApply={patch=>setForm(current=>({...current,...patch}))}/></div>
                <FiscalClassificationField key={activeOrganizationId+":ncm:"+String(editItem?.id??"new")} organizationId={activeOrganizationId} kind="NCM" value={form.ncm} error={fieldErrors.ncm} initialQuery={form.name} disabled={saving||!(editItem?canEdit:canCreate)} canSearch onChange={ncm=>setForm(current=>({...current,ncm}))}/>
                <FiscalClassificationField key={activeOrganizationId+":cest:"+String(editItem?.id??"new")} organizationId={activeOrganizationId} kind="CEST" value={form.cest} error={fieldErrors.cest} initialQuery={form.ncm} disabled={saving||!(editItem?canEdit:canCreate)} canSearch onChange={cest=>setForm(current=>({...current,cest}))}/>
              </div>
              <p className="mt-3 text-xs text-muted-foreground">Selecionar NCM ou CEST não altera CFOP, CST, CSOSN, alíquotas nem perfil fiscal.</p>
            </Section>}
            <Section title="Estoque">
              <div className="space-y-4">
                {editItem && <div className="flex flex-wrap gap-x-8 gap-y-3 border-b border-border pb-4">
                  <div>
                    <p className="text-xs text-muted-foreground">Saldo atual</p>
                    <p className="mt-1 text-base font-bold text-foreground">{formatNumber(currentQuantity)} {form.commercial_unit}</p>
                  </div>
                  {canViewCosts && <div>
                    <p className="text-xs text-muted-foreground">Último custo</p>
                    <p className="mt-1 text-base font-bold text-foreground">{purchasePrice == null ? "—" : formatCurrency(purchasePrice)}</p>
                  </div>}
                  {canViewCosts && <div>
                    <p className="text-xs text-muted-foreground">Custo médio</p>
                    <p className="mt-1 text-base font-bold text-foreground">{averageCost == null ? "—" : formatCurrency(averageCost)}</p>
                  </div>}
                </div>}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {!editItem && <FIntegerInput
                    label={`Saldo inicial (${form.commercial_unit})`}
                    value={form.initial_quantity}
                    disabled={saving}
                    error={fieldErrors.initial_quantity}
                    onChange={(event: any) => {
                      setFieldErrors(current => ({ ...current, initial_quantity: undefined }));
                      setForm(current => ({ ...current, initial_quantity: event.target.value }));
                    }}
                  />}
                  {!editItem && canViewCosts && <FCurrencyInput
                    label={`Custo do saldo inicial (${form.commercial_unit})`}
                    value={form.initial_unit_cost}
                    disabled={saving}
                    error={fieldErrors.initial_unit_cost}
                    onChange={(event: any) => {
                      setFieldErrors(current => ({ ...current, initial_unit_cost: undefined }));
                      setForm(current => ({ ...current, initial_unit_cost: event.target.value }));
                    }}
                    hint="Opcional. Registra o custo inicial com histórico."
                  />}
                  <FIntegerInput
                    label={`Estoque mínimo (${form.commercial_unit})`}
                    value={form.min_quantity}
                    disabled={saving}
                    error={fieldErrors.min_quantity}
                    onChange={(event: any) => {
                      setFieldErrors(current => ({ ...current, min_quantity: undefined }));
                      setForm(current => ({ ...current, min_quantity: event.target.value }));
                    }}
                  />
                </div>

                {!editItem && Number(form.initial_quantity || 0) > 0 && <div className="grid grid-cols-1 gap-4 border-t border-border pt-4 sm:grid-cols-2">
                  {canManageSuppliers && <div>
                    <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Fornecedor do saldo inicial</label>
                    <CatalogSearchSelect
                      value={form.initial_supplier_entity_id}
                      onValueChange={value => {
                        setFieldErrors(current => ({ ...current, initial_supplier_entity_id: undefined }));
                        setForm(current => ({ ...current, initial_supplier_entity_id: value }));
                      }}
                      options={[
                        { value: "", label: "Sem fornecedor informado" },
                        ...linkedSuppliers
                          .filter(supplier => supplier.is_active !== false)
                          .map(supplier => ({ value: supplier.id, label: supplier.name })),
                      ]}
                      disabled={saving}
                      ariaLabel="Fornecedor do saldo inicial"
                    />
                    {fieldErrors.initial_supplier_entity_id && <p className="mt-1 text-[10px] font-semibold text-red-600">{fieldErrors.initial_supplier_entity_id}</p>}
                    {linkedSuppliers.length === 0 && <p className="mt-1 text-[10px] leading-4 text-muted-foreground">Vincule fornecedores na aba Fornecedores para selecioná-los aqui.</p>}
                  </div>}
                  <FInput
                    label="Documento / referência do saldo inicial"
                    value={form.initial_reference}
                    disabled={saving}
                    onChange={(event: any) => setForm(current => ({ ...current, initial_reference: event.target.value }))}
                    placeholder="NF, pedido, inventário inicial..."
                  />
                </div>}

                <div className="grid grid-cols-1 gap-4 border-t border-border pt-4 sm:grid-cols-3">
                  <FInput label="Estante" value={form.storage_shelf} disabled={saving} onChange={(event: any) => setForm(current => ({ ...current, storage_shelf: event.target.value }))} placeholder="Ex.: A" />
                  <FInput label="Prateleira" value={form.storage_level} disabled={saving} onChange={(event: any) => setForm(current => ({ ...current, storage_level: event.target.value }))} placeholder="Ex.: 2" />
                  <FInput label="Compartimento" value={form.storage_compartment} disabled={saving} onChange={(event: any) => setForm(current => ({ ...current, storage_compartment: event.target.value }))} placeholder="Ex.: C3" />
                </div>

                {editItem?.inventory?.inventory_item_id && activeOrganizationId && <InventorySaleBatchesPanel
                  organizationId={activeOrganizationId}
                  itemId={String(editItem.inventory.inventory_item_id)}
                  configuredDays={form.sale_window_days ? Number(form.sale_window_days) : null}
                  factor={form.commercial_unit === "cx" ? Math.max(1, Number(form.conversion_factor || 1)) : 1}
                  unit={form.commercial_unit}
                />}
                {editItem && <p className="text-xs leading-5 text-muted-foreground">
                  O saldo atual não é alterado pela edição do cadastro. Entradas, saídas e ajustes continuam sendo registrados como movimentações de estoque para preservar o histórico.
                </p>}
              </div>
            </Section>
          </TabsContent>

          {canViewSuppliers && <TabsContent value="suppliers" className="mt-0">
            <InventorySuppliersEditor
              organizationId={activeOrganizationId}
              value={linkedSuppliers}
              onChange={setLinkedSuppliers}
              disabled={!canManageSuppliers || saving}
            />
          </TabsContent>}

          {isArtvideoTenant && <TabsContent value="store" className="mt-0 w-full min-w-0 space-y-5">
            <Section title="Publicação na loja" description="Controle a exibição do produto e os dados comerciais vistos pelo cliente.">
              <div className="space-y-4">
                <FToggle
                  label="Exibir este produto na loja"
                  description="O mesmo item será usado no estoque, nas vendas e no site. Não cria outro cadastro."
                  checked={form.show_in_catalog}
                  disabled={saving}
                  onChange={value => setForm(current => ({ ...current, show_in_catalog: value, is_featured: value ? current.is_featured : false }))}
                />
                {form.show_in_catalog && <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <FTextarea
                      label="Descrição curta para a loja"
                      value={form.short_description}
                      rows={3}
                      disabled={saving}
                      placeholder="Resumo que o cliente verá próximo ao preço e às ações de compra"
                      onChange={(event: any) => setForm(current => ({ ...current, short_description: event.target.value }))}
                    />
                  </div>
                  <FCurrencyInput
                    label="Preço anterior (opcional)"
                    value={form.compare_at_price}
                    disabled={saving}
                    error={fieldErrors.compare_at_price}
                    hint="Usado apenas para comparação; deve ser igual ou maior que o preço atual."
                    onChange={(event: any) => setForm(current => ({ ...current, compare_at_price: event.target.value }))}
                  />
                  <div className="flex items-end pb-1">
                    <FToggle
                      label="Destacar na página inicial"
                      description="Exibe o produto entre os destaques da home."
                      checked={form.is_featured}
                      disabled={saving}
                      onChange={value => setForm(current => ({ ...current, is_featured: value }))}
                    />
                  </div>
                </div>}
              </div>
            </Section>

            <Section
              title="Características do produto"
              description="Adicione informações específicas que não cabem nos campos técnicos padrão, como voltagem, cor, material ou compatibilidade."
              actions={<AdminButton
                type="button"
                variant="secondary"
                disabled={saving || form.site_characteristics.length >= 20}
                onClick={() => setForm(current => ({
                  ...current,
                  site_characteristics: [...current.site_characteristics, { label: "", value: "" }],
                }))}
              ><Plus size={14} /> Adicionar</AdminButton>}
            >
              {form.site_characteristics.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted-foreground">
                  Nenhuma característica adicional. Use o botão Adicionar para incluir uma.
                </p>
              ) : <div>
                <div className="grid grid-cols-[minmax(0,.85fr)_minmax(0,1.15fr)_42px] gap-2 pb-1 sm:gap-3">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Característica</span>
                  <span className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Valor</span>
                </div>
                {form.site_characteristics.map((item, index) => (
                  <div
                    key={index}
                    className={cn(
                      "grid grid-cols-[minmax(0,.85fr)_minmax(0,1.15fr)_42px] items-center gap-2 py-3 sm:gap-3",
                      index < form.site_characteristics.length - 1 && "border-b border-border",
                    )}
                  >
                    <FInput
                      aria-label={`Nome da característica ${index + 1}`}
                      value={item.label}
                      disabled={saving}
                      maxLength={80}
                      placeholder="Ex.: Voltagem"
                      onChange={(event: any) => setForm(current => ({
                        ...current,
                        site_characteristics: current.site_characteristics.map((entry, entryIndex) =>
                          entryIndex === index ? { ...entry, label: event.target.value } : entry),
                      }))}
                    />
                    <FInput
                      aria-label={`Valor da característica ${index + 1}`}
                      value={item.value}
                      disabled={saving}
                      maxLength={240}
                      placeholder="Ex.: 220 V"
                      onChange={(event: any) => setForm(current => ({
                        ...current,
                        site_characteristics: current.site_characteristics.map((entry, entryIndex) =>
                          entryIndex === index ? { ...entry, value: event.target.value } : entry),
                      }))}
                    />
                    <AdminIconButton
                      ariaLabel="Remover característica"
                      title="Remover característica"
                      variant="danger"
                      className="!h-[42px] !w-[42px]"
                      disabled={saving}
                      onClick={() => setForm(current => ({
                        ...current,
                        site_characteristics: current.site_characteristics.filter((_, entryIndex) => entryIndex !== index),
                      }))}
                    ><Trash2 size={17} /></AdminIconButton>
                  </div>
                ))}
                <p className="mt-2 text-[10px] text-muted-foreground">
                  {form.site_characteristics.length}/20 características adicionadas
                </p>
              </div>}
            </Section>

            <Section title="Prévia no site" description="Prévia aproximada da página pública usando os dados preenchidos acima.">
              <div className="rounded-2xl border border-border bg-muted/30 p-3 sm:p-5">
                <div className="mx-auto max-w-4xl overflow-hidden rounded-xl border border-border bg-card shadow-sm">
                  <div className="grid md:grid-cols-[minmax(0,.85fr)_minmax(0,1.15fr)]">
                    <div className="min-h-[280px] border-b border-border bg-muted/30 p-5 md:border-b-0 md:border-r">
                      <div className="flex h-full min-h-[240px] items-center justify-center overflow-hidden rounded-lg border border-border bg-card p-5">
                        {coverPreviewUrl
                          ? <img src={coverPreviewUrl} alt="" className="max-h-[230px] max-w-full object-contain" />
                          : <div className="text-center text-muted-foreground"><ImageIcon size={48} className="mx-auto mb-2" /><p className="text-xs font-semibold">Sem imagem principal</p></div>}
                      </div>
                    </div>
                    <div className="p-5 sm:p-6">
                      <p className="text-[11px] font-bold text-primary">{previewBrand}</p>
                      <p className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{previewCategory}</p>
                      <h3 className="mt-2 break-words text-xl font-extrabold leading-tight text-foreground">{form.name.trim() || "Nome do produto"}</h3>
                      {form.sku.trim() && <p className="mt-2 text-[10px] text-muted-foreground">Código: {form.sku.trim()}</p>}
                      <div className="mt-5 border-t border-border pt-4">
                        {previewCompareAtPrice !== null && previewPrice !== null && previewCompareAtPrice > previewPrice &&
                          <p className="text-xs text-muted-foreground line-through">{formatCurrency(previewCompareAtPrice)}</p>}
                        <p className="text-2xl font-extrabold text-primary">{previewPrice !== null ? formatCurrency(previewPrice) : "Preço indisponível"}</p>
                      </div>
                      <p className="mt-4 whitespace-pre-line text-[12px] leading-6 text-muted-foreground">
                        {form.short_description.trim() || "A descrição curta aparecerá aqui para apresentar rapidamente o produto ao cliente."}
                      </p>
                    </div>
                  </div>
                  {visibleStoreCharacteristics.length > 0 && <div className="border-t border-border p-5 sm:p-6">
                    <p className="mb-3 text-sm font-bold text-foreground">Características do produto</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {visibleStoreCharacteristics.slice(0, 8).map((item, index) => <div key={index} className="flex min-w-0 justify-between gap-3 rounded-lg bg-muted/40 px-3 py-2.5 text-[11px]">
                        <span className="text-muted-foreground">{item.label}</span>
                        <strong className="break-words text-right text-foreground">{item.value}</strong>
                      </div>)}
                    </div>
                  </div>}
                </div>
              </div>
            </Section>
          </TabsContent>}

        </div>
      </Tabs>

      <AdminStickyToolbar className="z-10 !justify-end md:!justify-start">
        <BtnSecondary onClick={closeEditor} disabled={saving || galleryUploading}>Cancelar</BtnSecondary>
        {(editItem ? canEdit : canCreate) && <BtnPrimary onClick={handleSave} disabled={galleryUploading || galleryLoadState !== "ready"} loading={saving} loadingText="Salvando...">Salvar</BtnPrimary>}
        {(editItem ? canEdit : canCreate) && <div className="ml-auto hidden shrink-0 md:flex">
          <DeviceCaptureBridge
            key={`product-capture-${editItem?.id || "new"}`}
            context="product"
            productPhotoCount={galleryPhotoCount}
            productHasCover={Boolean(form.cover_media_id)}
            disabled={saving || galleryUploading}
            onSerial={handleProductMobileCode}
            onPhoto={(file, kind) => handleProductMobilePhoto(file, kind)}
            onRemoveCapturedPhoto={file=>{
              if(!canEditGallery)throw Error("O produto está ocupado ou não permite remover fotos.");
              const id=capturedProductMedia.current.get(file);
              if(!id)throw Error("Foto não vinculada a esta captura.");
              setGalleryMedia(current=>current.filter(entry=>entry.media_id!==id));
              if(form.cover_media_id===id){const next=storePhotos.find(entry=>entry.media_id!==id);setForm(current=>({...current,cover_media_id:next?.media_id||""}));}
            }}
            isCapturedPhotoPresent={file=>storePhotos.some(entry=>entry.media_id===capturedProductMedia.current.get(file))}
          />
        </div>}
      </AdminStickyToolbar>
    </AdminPage>

    {inventoryCatalogSettingsOpen && activeOrganizationId && <InventoryCatalogSettingsDialog
      organizationId={activeOrganizationId}
      canManageCategories={canManageCategories}
      canManageBrands={canManageBrands}
      canEditItems={canEdit}
      canDeleteClassifications={hasPermission("inventory.categories.manage")}
      onChanged={() => { void refresh(); }}
      onClose={() => setInventoryCatalogSettingsOpen(false)}
    />}

    {labelProduct&&canPrintLabel&&labelProduct.organizationId===activeOrganizationId&&<Suspense fallback={<AdminDialog open title="Imprimir etiqueta" onClose={()=>setLabelProduct(null)}><LoadingState text="Preparando impressão..."/></AdminDialog>}><InventoryLabelDialog key={labelProduct.organizationId+":"+labelProduct.product.id} organizationId={labelProduct.organizationId} product={labelProduct.product} products={products} onClose={()=>setLabelProduct(null)}/></Suspense>}

    {activeDetailsProduct && activeOrganizationId && <InventoryProductDetailsDialog
      product={activeDetailsProduct}
      organizationId={activeOrganizationId}
      canEdit={canEdit && canViewDetails}
      canMove={canCreateMovements}
      canHistory={canViewMovements}
      canViewCosts={canViewCosts}
      canViewSuppliers={canViewSuppliers}
      saleSummary={saleSummaryByItemId.get(String(activeDetailsProduct.inventory?.inventory_item_id || ""))}
      view={detailsView}
      backToDetails={detailsBackAvailable}
      onBack={() => { setDetailsBackAvailable(false); setDetailsView("details"); }}
      onClose={() => { setDetailsProductId(null); setDetailsView("details"); }}
      onEdit={editFromDetails}
      onMove={moveFromDetails}
      onHistory={historyFromDetails}
      onOpenProduct={openDetailsById}
    />}

    {expandedListImage && <InventoryProductImageLightbox mediaId={expandedListImage.mediaId} src={expandedListImage.src}
      name={expandedListImage.name} onClose={() => setExpandedListImage(null)} />}

    <AdminDialog
      open={Boolean(masterDataDialog)}
      onClose={() => {
        if (masterDataSaving) return;
        setMasterDataDialog(null);
        setMasterDataName("");
      }}
      title={masterDataDialog === "category" ? "Nova categoria" : masterDataDialog === "subcategory" ? "Nova subcategoria" : "Nova marca"}
      description={masterDataDialog === "subcategory" ? "Categoria: " + (catOptions.find(option => option.value === form.category_id)?.label || "") : "O cadastro será vinculado à empresa atual e ficará disponível para todos os itens do Estoque."}
      className="max-w-md"
      footer={<div className="flex justify-end gap-2">
        <AdminButton variant="secondary" disabled={masterDataSaving} onClick={() => setMasterDataDialog(null)}>Cancelar</AdminButton>
        <AdminButton
          loading={masterDataSaving}
          loadingText="Criando..."
          disabled={!masterDataName.trim()}
          onClick={() => void saveMasterData()}
        >Criar</AdminButton>
      </div>}
    >
      <FInput
        label={masterDataDialog === "category" ? "Nome da categoria" : masterDataDialog === "subcategory" ? "Nome da subcategoria" : "Nome da marca"}
        value={masterDataName}
        disabled={masterDataSaving}
        onChange={(event: any) => setMasterDataName(event.target.value)}
        placeholder={masterDataDialog === "category" ? "Ex.: Controles remotos" : masterDataDialog === "subcategory" ? "Ex.: Controles para TV" : "Ex.: Samsung"}
        onKeyDown={(event: any) => { if (event.key === "Enter") { event.preventDefault(); void saveMasterData(); } }}
      />
    </AdminDialog>
  </div>;
}
