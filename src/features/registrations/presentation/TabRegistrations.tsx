import { WhatsAppValidatedMark } from "@/features/customers/presentation/WhatsAppValidatedMark";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { useProgressiveItemsQuery } from "@/shared/application/useProgressivePageQuery";
import { registrationPageHasGlobalTotal } from "../domain/registration-page-total.mjs";
import { initialPageSize, ADMIN_PAGE_SIZE_STORAGE_KEY, DEFAULT_ADMIN_PAGE_SIZE_OPTIONS } from "@/shared/domain/pagination-preferences";
import { TopTableScrollbar } from "@/shared/ui/admin/TopTableScrollbar";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { useEffect, useRef, useState } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Edit2,
  Eraser,
  Plus,
  Search,
  Users,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { hasCustomerAddressData, normalizeSharedMapUrl, validateCustomerAddress } from "@/lib/address";
import { queryKeys } from "@/infrastructure/query/query-keys";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { AdminSearchPanel, AdminSearchClearButton, AdminSearchSortMenu, AdminSearchTextField } from "@/shared/ui/admin/AdminSearchPanel";
import { AdminMobileSearchSwitch } from "@/shared/ui/admin/AdminMobileSearchSwitch";
import { AdminButton, AdminCard, AdminIconButton, AdminPage, BtnPrimary, PageHeader } from "@/shared/ui/admin/AdminLayout";
import { AdminActiveStateButton } from "@/shared/ui/admin/AdminActiveStateButton";
import { StableQuerySubtitle, EmptyState, LoadingState, StatusBadge, Toast } from "@/shared/ui/admin/AdminFeedback";
import { AdminSelect, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { cn, formatCnpj, formatCpf, formatPhone, isValidEmail } from "@/shared/domain/formatters";
import {
  emptyEmployeeAccessForm,
  type EmployeeAccessFormState,
} from "@/features/access/presentation/UserAccessSection";
import { UserPermissionOverridesPage } from "@/features/access/presentation/UserPermissionOverridesPage";
import { getEmployeeAccess, saveEmployeeAccess, setEmployeeAccessActive, getTestEmployeeOptions } from "@/features/access/infrastructure/user-access.repository";
import { invalidAllowedIps, parseAllowedIps } from "@/features/access/domain/ip-access";
import { useRegistrationLookups } from "../application/useRegistrationLookups";
import {
  activeRegistrationRoles,
  emptyRegistrationAddress,
  emptyRegistrationForm,
  registrationAddressPayload,
  registrationAddressesFromRecord,
  registrationEntityPayload,
  registrationFormFromRecord,
  validateRegistrationFormFields,
  type RegistrationAddressForm,
  type RegistrationFieldErrors,
  type RegistrationFormState,
} from "../domain/registration-form";
import {
  getRegistration,
  getRegistrationSupplierItems,
  listRegistrationCreators,
  listRegistrationsPage,
  saveRegistration,
  setEmployeeFieldTrackingPrompt,
  setEmployeeInactivityLogoutDisabled,
  syncRegistrationAddresses,
  syncRegistrationSupplierItems,
  type Registration,
  type RegistrationListPage,
  type RegistrationRole,
  type SupplierInventoryItem,
} from "../infrastructure/registrations.repository";
import { RegistrationContactsPage } from "./RegistrationContactsPage";
import { RegistrationDetails } from "./RegistrationDetails";
import { CustomerRegistrationAvatar, CustomerRegistrationActions } from "@/features/customers/presentation/CustomerRegistrationCard";
import { CrmLeadsWorkspace } from "@/features/customers/presentation/CrmLeadsWorkspace";
import { CrmSegmentsWorkspace } from "@/features/customers/presentation/CrmSegmentsWorkspace";
import { CrmPortfolioWorkspace } from "@/features/customers/presentation/CrmPortfolioWorkspace";
import { CrmDealsWorkspace } from "@/features/customers/presentation/CrmDealsWorkspace";
import { RegistrationEditor } from "./RegistrationEditor";
import { useUnvalidatedWhatsAppGate } from "@/features/customers/application/useUnvalidatedWhatsAppGate";
import { CUSTOMER_CREATION_PROMPT, UnvalidatedWhatsAppPrompt } from "@/features/customers/presentation/UnvalidatedWhatsAppPrompt";
import { saveRegistrationPhoto, listCustomerPhotoUrls } from "../infrastructure/registration-photo.repository";
import { EmployeeAccessHoursDialog } from "./EmployeeAccessHoursDialog";
import { saveEmployeeAccessHours } from "../infrastructure/employee-access-hours.repository";
import type { EmployeeAccessHours } from "../domain/employee-access-hours";
import { RegistrationRecordsPage } from "./RegistrationRecordsPage";
import { TestEmployeeDialog } from "./TestEmployeeDialog";

type Props = {
  crmSection?: "leads"|"portfolio"|"deals"|"segments";
  onCloseCrm?:()=>void;
  routeResourceId?: string | null;
  routeSubpage?: string | null;
  onRouteChange?: (resourceId?: string | null, subpage?: string | null) => void;
  onOpenOrder?: (id: string, customerId?: string) => void;
  driverQuickCreate?: boolean;
  onDriverCreated?: (employeeId: string) => void | Promise<void>;
};

type RegistrationSort = "" | "name_asc" | "name_desc" | "newest" | "oldest";
type RegistrationEditorOrigin = "list" | "detail";

const roleLabels: Record<RegistrationRole, string> = {
  customer: "Cliente",
  employee: "Funcionário",
  supplier: "Fornecedor",
  partner: "Parceiro",
};

function accessFormFromResponse(access: any): EmployeeAccessFormState {
  return {
    enabled: access?.enabled === true,
    profile_id: access?.profile_id ? String(access.profile_id) : null,
    username: String(access?.username || ""),
    email: String(access?.email || ""),
    password: "",
    role_id: String(access?.role_id || ""),
    restrict_by_ip: access?.restrict_by_ip === true,
    allowed_ips: Array.isArray(access?.allowed_ips) ? access.allowed_ips.map(String).join("\n") : "",
  };
}

function hasAddressContent(address: RegistrationAddressForm) {
  return Boolean([
    address.zip_code,
    address.street,
    address.number,
    address.complement,
    address.neighborhood,
    address.city,
    address.state,
    address.reference,
    address.shared_map_url,
  ].some(value => String(value || "").trim()));
}

function MobileCardField({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="min-w-0">
    <div className="mb-1 text-[9px] font-black uppercase tracking-[0.12em] text-muted-foreground">{label}</div>
    <div className="min-w-0 text-xs font-semibold text-foreground">{children}</div>
  </div>;
}

function useDebouncedValue<T>(value: T, delay = 350) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timeout = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timeout);
  }, [value, delay]);
  return debounced;
}

export function TabRegistrations({ routeResourceId, routeSubpage, onRouteChange, onOpenOrder, driverQuickCreate = false, onDriverCreated, crmSection, onCloseCrm }: Props) {
  const { activeOrganizationId, activeOrganization, hasPermission, hasModule, user } = useAuth();
  const platformUsersOnly = activeOrganization?.is_platform_operator === true;
  const canView = platformUsersOnly
    ? hasPermission("customers.view") && hasPermission("employees.view")
    : hasPermission("customers.view");
  const canList = canView && hasPermission("customers.menu.view");
  const canCreate = canList && hasPermission("customers.module.create") && hasPermission("customers.create")
    && (!platformUsersOnly || hasPermission("employees.create"));
  const canEdit = platformUsersOnly
    ? (hasPermission("customers.edit") || hasPermission("customers.update")) && hasPermission("employees.edit")
    : hasPermission("customers.edit") || hasPermission("customers.update");
  const canViewAccess = hasPermission("employees.view") || hasPermission("roles.view");
  const canCreateAccess = hasPermission("employees.create");
  const canEditAccess = hasPermission("employees.edit");
  const canToggleAccess = hasPermission("employees.toggle_active");
  const canViewPermissionOverrides = hasPermission("roles.view");
  const canManageContacts = hasPermission("registrations.contacts.manage");
  const canViewContacts = hasPermission("registrations.contacts.view") || canManageContacts;
  const canCreateRecords = hasPermission("registrations.records.create");
  const canViewRecords = hasPermission("registrations.records.view") || canCreateRecords;
  const queryClient = useQueryClient();
  const organizationKey = activeOrganizationId || "";
  const [testDialogOpen,setTestDialogOpen]=useState(false);
  const leadsOpen=crmSection==="leads";
  const segmentsOpen=crmSection==="segments";
  const commercialView=crmSection==="portfolio"||crmSection==="deals"?crmSection:null;
  const leadConversionRef=useRef<{id:string;name:string;phone:string;org:string;uid:string}|null>(null);
  useEffect(()=>{leadConversionRef.current=null;},[activeOrganizationId,user?.id]);
  const testOptions=useQuery({queryKey:["test-employee-options",organizationKey],queryFn:()=>getTestEmployeeOptions(organizationKey),enabled:Boolean(activeOrganizationId&&!platformUsersOnly&&!driverQuickCreate&&!routeResourceId&&canList&&canCreateAccess&&canEditAccess&&canToggleAccess&&hasPermission("roles.edit")),staleTime:0,retry:false});
  const canCreateTest=testOptions.data?.allowed===true&&testOptions.data.roles.length>0;
  useEffect(()=>{setTestDialogOpen(false);},[activeOrganizationId]);

  const [nameSearch, setNameSearch] = useState("");
  const [documentSearch, setDocumentSearch] = useState("");
  const [mobileSearchField, setMobileSearchField] = useState<"name" | "document" | "role" | "status" | "creator" | "date">("name");
  const [roleFilter, setRoleFilter] = useState<"all" | RegistrationRole>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [creatorFilter, setCreatorFilter] = useState("all");
  const [createdDate, setCreatedDate] = useState("");
  const [sortOrder, setSortOrder] = useState<RegistrationSort>("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => Math.max(30, initialPageSize(DEFAULT_ADMIN_PAGE_SIZE_OPTIONS, ADMIN_PAGE_SIZE_STORAGE_KEY, 10)));
  const debouncedNameSearch = useDebouncedValue(nameSearch);
  const debouncedDocumentSearch = useDebouncedValue(documentSearch);

  const listBaseKey = queryKeys.registrations.list(organizationKey);
  const creatorsQuery = useQuery({
    queryKey: [...listBaseKey, "creators"],
    queryFn: () => listRegistrationCreators(activeOrganizationId!),
    enabled: Boolean(activeOrganizationId && canList && !routeResourceId),
    staleTime: 5 * 60_000,
  });
  const creatorOptions = [
    { value: "all", label: "Todos os responsáveis" },
    { value: "system", label: "Sistema / site / importação" },
    ...(creatorsQuery.data || []).map(creator => ({ value: creator.id, label: creator.name })),
  ];
  const listKey = [
    ...listBaseKey,
    {
      page,
      pageSize,
      nameSearch: debouncedNameSearch,
      documentSearch: debouncedDocumentSearch,
      roleFilter,
      statusFilter,
      creatorFilter,
      createdDate,
      sortOrder,
      employeeOnly: platformUsersOnly,
    },
  ] as const;

  const registrationsQuery = useProgressiveItemsQuery({
    queryKey: listKey,
    pageSize,
    queryFn: (page) => listRegistrationsPage({
      organizationId: activeOrganizationId!,
      page,
      pageSize,
      nameSearch: debouncedNameSearch,
      documentSearch: debouncedDocumentSearch,
      role: platformUsersOnly ? "all" : roleFilter,
      status: statusFilter,
      creatorFilter,
      createdDate,
      sort: sortOrder,
      employeeOnly: platformUsersOnly,
    }),
    enabled: Boolean(activeOrganizationId && canList && !routeResourceId),
    // Reaproveita a página anterior apenas dentro da mesma empresa.
    // Evita exibir dados de outra organização durante a troca de contexto.
    placeholderData: (previous, previousQuery) => previousQuery?.queryKey[2] === activeOrganizationId ? previous : undefined,
  });
  const items = registrationsQuery.data?.items ?? [];
  const totalItems = registrationsQuery.data?.total ?? 0;
  const pageHasGlobalTotal = registrationPageHasGlobalTotal({
    nameSearch: debouncedNameSearch, documentSearch: debouncedDocumentSearch,
    role: roleFilter, status: statusFilter, creatorFilter, createdDate, employeeOnly: platformUsersOnly,
  });
  const registrationsCountQuery = useQuery({
    queryKey: [...listBaseKey, "all-registrations-count"],
    queryFn: () => listRegistrationsPage({
      organizationId: activeOrganizationId!, page: 1, pageSize: 1,
      role: "all", status: "all", employeeOnly: false,
    }),
    enabled: Boolean(activeOrganizationId && canList && !platformUsersOnly && !routeResourceId && !pageHasGlobalTotal),
    staleTime: 30_000,
  });
  const registrationsTotal = pageHasGlobalTotal ? totalItems : registrationsCountQuery.data?.total ?? totalItems;
  // Não substituir uma página já exibida por spinner durante o refresh.
  // O placeholder paginado permanece na tela até a próxima página chegar.
  const loading = Boolean(activeOrganizationId && canList && !routeResourceId)
    && registrationsQuery.isPending && !registrationsQuery.data;

  const routeRegistrationId = routeResourceId && routeResourceId !== "new" && routeSubpage !== "customer"
    ? routeResourceId
    : null;
  const detailKey = queryKeys.registrations.detail(organizationKey, routeRegistrationId || "");
  const detailQuery = useQuery({
    queryKey: detailKey,
    queryFn: async () => {
      const result = await getRegistration(activeOrganizationId!, routeRegistrationId!);
      if (result.error) throw result.error;
      if (!result.data) throw new Error("Cadastro não encontrado.");
      return result.data as unknown as Registration;
    },
    enabled: Boolean(activeOrganizationId && routeRegistrationId && canView),
  });
  const routeRegistration = detailQuery.data ?? null;
  const detailPreview = detailQuery.isPlaceholderData;
  const recordLoading = Boolean(routeRegistrationId && (detailQuery.isPending || detailPreview));
  const detailExtrasEnabled = Boolean(routeRegistration && !detailPreview && (!routeSubpage || routeSubpage === "edit"));
  const routeRoles = routeRegistration ? activeRegistrationRoles(routeRegistration) : [];
  const routeEmployeeId = routeRegistration?.legacy_employee_id || null;

  const supplierItemsQuery = useQuery({
    queryKey: queryKeys.registrations.supplierItems(organizationKey, routeRegistration?.id || ""),
    queryFn: async () => {
      const result = await getRegistrationSupplierItems(activeOrganizationId!, routeRegistration!.id);
      if (result.error) throw result.error;
      return result.data || [];
    },
    enabled: Boolean(activeOrganizationId && detailExtrasEnabled && routeRegistration && routeRoles.includes("supplier")),
  });

  const employeeAccessQuery = useQuery({
    queryKey: queryKeys.registrations.access(organizationKey, routeEmployeeId || ""),
    queryFn: async () => {
      const result = await getEmployeeAccess(activeOrganizationId!, routeEmployeeId!);
      if (result.error) throw result.error;
      return result.data?.access ?? null;
    },
    enabled: Boolean(activeOrganizationId && detailExtrasEnabled && routeEmployeeId && canViewAccess),
  });

  // Evita exibir a ficha incompleta enquanto os dados vinculados são consultados.
  const supplierDetailsPending = detailExtrasEnabled && routeRoles.includes("supplier") && supplierItemsQuery.isPending;
  const employeeAccessPending = detailExtrasEnabled && routeRoles.includes("employee")
    && Boolean(routeEmployeeId) && canViewAccess && employeeAccessQuery.isPending;
  const registrationPreparing = recordLoading || supplierDetailsPending || employeeAccessPending;
  const registrationPreparationError = !routeRegistration && detailQuery.isError
    ? systemErrorMessage(detailQuery.error, "Não foi possível carregar o cadastro.")
    : detailExtrasEnabled && routeRoles.includes("supplier") && supplierItemsQuery.isError && !supplierItemsQuery.data
      ? systemErrorMessage(supplierItemsQuery.error, "Não foi possível carregar os itens do fornecedor.")
      : detailExtrasEnabled && routeRoles.includes("employee") && Boolean(routeEmployeeId)
        && canViewAccess && employeeAccessQuery.isError && !employeeAccessQuery.data
        ? systemErrorMessage(employeeAccessQuery.error, "Não foi possível carregar o acesso do funcionário.")
        : null;

  const [saving, setSaving] = useState(false);
  const [photoFile,setPhotoFile]=useState<File|null>(null);
  const savedRegistrationId=useRef<string|null>(null);
  const [registrationFieldErrors, setRegistrationFieldErrors] = useState<RegistrationFieldErrors>({});
  const [addressValidationAttempted, setAddressValidationAttempted] = useState(false);
  const [selected, setSelected] = useState<Registration | null>(null);
  const [form, setForm] = useState<RegistrationFormState>(()=>driverQuickCreate?{...emptyRegistrationForm(),roles:["employee"],person_type:"PF",job_title:"Motorista"}:emptyRegistrationForm());
  const [addresses, setAddresses] = useState<RegistrationAddressForm[]>([emptyRegistrationAddress(true)]);
  const [supplierItems, setSupplierItems] = useState<SupplierInventoryItem[]>([]);
  const [accessForm, setAccessForm] = useState<EmployeeAccessFormState>(()=>({...emptyEmployeeAccessForm(),enabled:driverQuickCreate}));
  const motoristaRole=useQuery({queryKey:["motorista-role",organizationKey,user?.id],enabled:driverQuickCreate&&Boolean(activeOrganizationId)&&canCreateAccess,queryFn:async()=>{const {data,error}=await supabase.rpc("ensure_motorista_role",{p_org:organizationKey});if(error)throw error;if(!data)throw Error("Função Motorista indisponível.");return String(data);},staleTime:0,retry:false,refetchOnWindowFocus:false});
  useEffect(()=>{if(driverQuickCreate&&motoristaRole.data)setAccessForm(current=>current.role_id===motoristaRole.data?current:{...current,enabled:true,role_id:motoristaRole.data});},[driverQuickCreate,motoristaRole.data]);
  const [accessExisting, setAccessExisting] = useState(false);
  const [accessDirty, setAccessDirty] = useState(driverQuickCreate);
  const [hoursOpen, setHoursOpen] = useState(false);
  const [stagedAccessHours, setStagedAccessHours] = useState<EmployeeAccessHours | null>(null);
  const [togglingEmployeeId, setTogglingEmployeeId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" } | null>(null);
  const editorBaseHydratedRef = useRef<string | null>(null);
  const editorSupplierHydratedRef = useRef<string | null>(null);
  const editorAccessHydratedRef = useRef<string | null>(null);
  const editorOriginRef = useRef<RegistrationEditorOrigin | null>(null);
  const whatsAppGate = useUnvalidatedWhatsAppGate({ organizationId: activeOrganizationId, customerRef: null, phone: form.whatsapp });

  const lookups = useRegistrationLookups({
    organizationId: activeOrganizationId,
    registrationId: selected?.id,
    form,
    addresses,
    setForm,
    setAddresses,
  });

  useEffect(() => {
    if (!registrationsQuery.error) return;
    setToast({ msg: `Erro ao carregar cadastros: ${systemErrorMessage(registrationsQuery.error)}`, type: "error" });
  }, [registrationsQuery.error]);

  useEffect(() => {
    if (!detailQuery.error) return;
    setToast({ msg: `Cadastro não encontrado: ${systemErrorMessage(detailQuery.error)}`, type: "error" });
  }, [detailQuery.error]);

  useEffect(() => {
    if (!supplierItemsQuery.error) return;
    setToast({ msg: `Erro ao carregar itens do fornecedor: ${systemErrorMessage(supplierItemsQuery.error)}`, type: "error" });
  }, [supplierItemsQuery.error]);

  useEffect(() => {
    if (!employeeAccessQuery.error) return;
    setToast({ msg: `Erro ao carregar acesso do funcionário: ${systemErrorMessage(employeeAccessQuery.error)}`, type: "error" });
  }, [employeeAccessQuery.error]);

  const editorOpen = routeResourceId === "new" || Boolean(routeResourceId && routeSubpage === "edit");
  const contactsOpen = Boolean(routeResourceId && routeSubpage === "contacts");
  const recordsOpen = Boolean(routeResourceId && routeSubpage === "records");
  const permissionsOpen = Boolean(routeResourceId && routeSubpage === "permissions");
  const creating = routeResourceId === "new";

  useEffect(() => {
    if (!editorOpen) {
      whatsAppGate.dismiss();
      leadConversionRef.current=null;
      editorBaseHydratedRef.current = null;
      editorSupplierHydratedRef.current = null;
      editorAccessHydratedRef.current = null;
      editorOriginRef.current = null;
      return;
    }

    if (creating) {
      if (editorBaseHydratedRef.current === "new") return;
      setSelected(null);
      setPhotoFile(null);
      savedRegistrationId.current=null;
      const lead=leadConversionRef.current;
      setForm(driverQuickCreate ? {...emptyRegistrationForm(), person_type: "PF", roles: ["employee"], job_title:"Motorista"} : platformUsersOnly
        ? { ...emptyRegistrationForm(), person_type: "PF", roles: ["employee"] }
        : lead&&lead.org===activeOrganizationId&&lead.uid===user?.id
          ? {...emptyRegistrationForm(),name:lead.name,phone:formatPhone(lead.phone)}
          : emptyRegistrationForm());
      setAddresses([emptyRegistrationAddress(true)]);
      setAddressValidationAttempted(false);
      setSupplierItems([]);
      setAccessForm({...emptyEmployeeAccessForm(),enabled:driverQuickCreate,role_id:driverQuickCreate?motoristaRole.data||"":""});
      setAccessExisting(false);
      setAccessDirty(driverQuickCreate);
      setHoursOpen(false);
      setStagedAccessHours(null);
      editorBaseHydratedRef.current = "new";
      editorSupplierHydratedRef.current = "new";
      editorAccessHydratedRef.current = "new";
      return;
    }

    if (!routeRegistration || detailPreview || editorBaseHydratedRef.current === routeRegistration.id) return;
    const profileId = routeRegistration.employee_details?.[0]?.profile_id || routeRegistration.legacy_employee?.profile_id || null;
    setSelected(routeRegistration);
    setPhotoFile(null);
    savedRegistrationId.current=null;
    setForm(registrationFormFromRecord(routeRegistration));
    setAddresses(registrationAddressesFromRecord(routeRegistration));
    setAddressValidationAttempted(false);
    setSupplierItems([]);
    setAccessForm(emptyEmployeeAccessForm());
    setAccessExisting(Boolean(profileId));
    setAccessDirty(false);
    setHoursOpen(false);
    setStagedAccessHours(null);
    editorBaseHydratedRef.current = routeRegistration.id;
    editorSupplierHydratedRef.current = null;
    editorAccessHydratedRef.current = null;
  }, [editorOpen, creating, routeRegistration, detailPreview, platformUsersOnly, driverQuickCreate]);

  useEffect(() => {
    if (!editorOpen || creating || !routeRegistration || !routeRoles.includes("supplier")) return;
    if (!supplierItemsQuery.isSuccess || editorSupplierHydratedRef.current === routeRegistration.id) return;
    setSupplierItems(supplierItemsQuery.data || []);
    editorSupplierHydratedRef.current = routeRegistration.id;
  }, [editorOpen, creating, routeRegistration, routeRoles, supplierItemsQuery.isSuccess, supplierItemsQuery.data]);

  useEffect(() => {
    if (!editorOpen || creating || !routeRegistration || !routeRoles.includes("employee")) return;
    if (!canViewAccess || !routeEmployeeId) return;
    if (!employeeAccessQuery.isSuccess || editorAccessHydratedRef.current === routeRegistration.id) return;
    const access = employeeAccessQuery.data;
    const fallbackProfileId = routeRegistration.employee_details?.[0]?.profile_id || routeRegistration.legacy_employee?.profile_id || null;
    setAccessExisting(Boolean(access?.profile_id || fallbackProfileId));
    setAccessForm(access ? accessFormFromResponse(access) : emptyEmployeeAccessForm());
    editorAccessHydratedRef.current = routeRegistration.id;
  }, [editorOpen, creating, routeRegistration, routeRoles, routeEmployeeId, canViewAccess, employeeAccessQuery.isSuccess, employeeAccessQuery.data]);

  const editorHydrating = Boolean(editorOpen && !creating && routeRegistration && (
    selected?.id !== routeRegistration.id
    || editorBaseHydratedRef.current !== routeRegistration.id
    || (routeRoles.includes("supplier") && editorSupplierHydratedRef.current !== routeRegistration.id)
    || (routeRoles.includes("employee") && canViewAccess && routeEmployeeId
      && editorAccessHydratedRef.current !== routeRegistration.id)
  ));

  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(page, totalPages);
  const paged = items;
  const customerTable = !platformUsersOnly && roleFilter === "customer";
  const photoIds = !routeResourceId && canList && user?.id && activeOrganizationId
    ? paged.filter(item => item.organization_id === activeOrganizationId && activeRegistrationRoles(item).includes("customer")).map(item => item.id)
    : [];
  const photoBatches: string[][] = [];
  for (let index = 0; index < photoIds.length; index += 50) photoBatches.push(photoIds.slice(index,index+50));
  const photoQueries = useQueries({queries: photoBatches.map(ids => ({
    queryKey: ["registration-photo-list", activeOrganizationId, user?.id, ids],
    queryFn: () => listCustomerPhotoUrls(activeOrganizationId!, ids),
    staleTime: 15 * 60 * 1000,
    gcTime: 20 * 60 * 1000,
    refetchInterval: 30 * 60 * 1000,
    retry: false,
  }))});
  const customerPhotoUrls: Record<string,string> = Object.assign({}, ...photoQueries.map(query => query.data || {}));
  const hasActiveFilters = Boolean(
    nameSearch
    || documentSearch
    || (!platformUsersOnly && roleFilter !== "all")
    || statusFilter !== "all"
    || creatorFilter !== "all"
    || createdDate
    || sortOrder
  );
  const clearFilters = () => {
    setNameSearch("");
    setDocumentSearch("");
    setRoleFilter("all");
    setStatusFilter("all");
    setCreatorFilter("all");
    setCreatedDate("");
    setSortOrder("");
    setPage(1);
  };

  useEffect(() => {
    setPage(1);
  }, [nameSearch, documentSearch, roleFilter, statusFilter, creatorFilter, createdDate, sortOrder, pageSize, platformUsersOnly]);

  useEffect(() => {
    if (!loading && page > totalPages) setPage(totalPages);
  }, [loading, page, totalPages]);

  useEffect(() => {
    if (platformUsersOnly && roleFilter !== "all") setRoleFilter("all");
  }, [platformUsersOnly, roleFilter]);

  const toggleRole = (role: RegistrationRole) => {
    const allowed = selected ? canEdit : canCreate;
    if (!allowed) return;
    if (platformUsersOnly) return;
    const removingSupplier = role === "supplier" && form.roles.includes("supplier");
    if (removingSupplier) setSupplierItems([]);
    setForm(current => {
      const exists = current.roles.includes(role);
      return {
        ...current,
        roles: exists ? current.roles.filter(item => item !== role) : [...current.roles, role],
        person_type: role === "employee" && !exists ? "PF" : current.person_type,
      };
    });
  };

  const updateAccess = (next: EmployeeAccessFormState) => {
    setAccessDirty(true);
    setAccessForm(next);
  };

  const validateAccess = () => {
    if (driverQuickCreate && (!motoristaRole.data || accessForm.role_id!==motoristaRole.data)) return "Não foi possível preparar a função Motorista. Confira as permissões e tente novamente.";
    if (driverQuickCreate && (!form.is_active || !accessForm.enabled)) return "O motorista deve estar ativo e possuir acesso ao sistema.";
    if (!form.roles.includes("employee") || !accessDirty) return null;
    if (accessExisting && !canEditAccess) return "Você não possui permissão para editar o acesso deste funcionário.";
    if (!accessExisting && accessForm.enabled && !canCreateAccess) return "Você não possui permissão para criar acesso ao sistema.";
    if (accessExisting && accessForm.enabled !== true && !canToggleAccess) return "Você não possui permissão para desativar este acesso.";
    if (!accessForm.enabled) return null;
    if (!accessForm.email.trim() || !isValidEmail(accessForm.email)) return "Informe um e-mail de acesso válido.";
    if (!accessForm.role_id) return "Selecione a função do acesso ao sistema.";
    const allowedIps = parseAllowedIps(accessForm.allowed_ips);
    if (accessForm.restrict_by_ip && allowedIps.length === 0) return "Informe pelo menos um IP permitido para restringir o acesso.";
    const invalidIps = invalidAllowedIps(accessForm.allowed_ips);
    if (accessForm.restrict_by_ip && invalidIps.length > 0) return `IP inválido: ${invalidIps[0]}.`;
    if (allowedIps.length > 20) return "Informe no máximo 20 endereços IP permitidos.";
    if (!accessExisting && accessForm.password.length < 8) return "A senha do novo acesso deve ter pelo menos 8 caracteres.";
    if (accessExisting && accessForm.password && accessForm.password.length < 8) return "A nova senha deve ter pelo menos 8 caracteres.";
    return null;
  };

  const save = async () => {
    if (!activeOrganizationId || saving) return;
    const nextFieldErrors = validateRegistrationFormFields(form, { requireCustomerPhone: creating });
    const addressRequired = creating && form.roles.includes("customer");
    const addressCandidates = addressRequired ? addresses : creating ? addresses.filter(hasCustomerAddressData) : [];
    const missingAddress = addressRequired && addresses.length === 0;
    const invalidAddress = addressCandidates.some(address => Object.keys(validateCustomerAddress(address)).length > 0 || (addressRequired && !address.type.trim()));
    setAddressValidationAttempted(true);
    setRegistrationFieldErrors(nextFieldErrors);
    if (Object.keys(nextFieldErrors).length || missingAddress || invalidAddress) {
      if (missingAddress || invalidAddress) setToast({ msg: missingAddress ? "Adicione um endereço completo ao cliente." : "Preencha os campos obrigatórios do endereço.", type: "error" });
      return;
    }
    const accessValidation = validateAccess();
    if (accessValidation) {
      setToast({ msg: accessValidation, type: "error" });
      return;
    }

    const removingEmployeeWithAccess = Boolean(selected && activeRegistrationRoles(selected).includes("employee") && !form.roles.includes("employee") && accessExisting && accessForm.enabled);
    if (removingEmployeeWithAccess && (!canEditAccess || !canToggleAccess)) {
      setToast({ msg: "Desative o acesso ao sistema antes de remover o vínculo Funcionário.", type: "error" });
      return;
    }

    // Só ao criar o cliente (cadastro novo ou vínculo Cliente adicionado agora); edições não perguntam.
    const creatingCustomer = !savedRegistrationId.current && form.roles.includes("customer")
      && !(selected && activeRegistrationRoles(selected).includes("customer"));
    if (creatingCustomer && (await whatsAppGate.confirm()) === "cancel") return;

    setSaving(true);
    try {
      const { data, error } = await saveRegistration({
        id: selected?.id || savedRegistrationId.current || null,
        organizationId: activeOrganizationId,
        entity: registrationEntityPayload(form),
        roles: form.roles,
        employee: form.roles.includes("employee") ? { job_title: form.job_title, team_name: form.team_name, admission_date: form.admission_date } : {},
      });
      if (error || !data) throw error || new Error("Cadastro não retornado após salvar.");

      const savedId = String(data);
      savedRegistrationId.current=savedId;
      if(driverQuickCreate && !selected) {
        const partial = await getRegistration(activeOrganizationId,savedId);
        if(partial.data) setSelected(partial.data as Registration);
      }
      const addressPayloads = addresses.filter(hasAddressContent).map(address => registrationAddressPayload({
        ...address,
        shared_map_url: normalizeSharedMapUrl(address.shared_map_url),
      }));
      // As rotinas de sincronização são RPCs e podem regravar vários vínculos.
      // Compare com o cadastro já carregado antes de executá-las.
      const previousAddresses = selected
        ? registrationAddressesFromRecord(selected).filter(hasAddressContent).map(address => registrationAddressPayload({
            ...address,
            shared_map_url: normalizeSharedMapUrl(address.shared_map_url),
          }))
        : [];
      if (!selected || JSON.stringify(addressPayloads) !== JSON.stringify(previousAddresses)) {
        const addressResult = await syncRegistrationAddresses(activeOrganizationId, savedId, addressPayloads);
        if (addressResult.error) throw addressResult.error;
      }

      const savedSupplierItems = form.roles.includes("supplier") ? supplierItems : [];
      const previousSupplierIds = selected && supplierItemsQuery.isSuccess
        ? (supplierItemsQuery.data ?? []).map(item => item.id).sort()
        : selected && !activeRegistrationRoles(selected).includes("supplier") ? [] : null;
      const nextSupplierIds = savedSupplierItems.map(item => item.id).sort();
      if (!selected || previousSupplierIds === null || JSON.stringify(previousSupplierIds) !== JSON.stringify(nextSupplierIds)) {
        const supplierResult = await syncRegistrationSupplierItems(activeOrganizationId, savedId, nextSupplierIds);
        if (supplierResult.error) throw supplierResult.error;
      }
      queryClient.setQueryData(queryKeys.registrations.supplierItems(activeOrganizationId, savedId), savedSupplierItems);

      let { data: refreshedData, error: refreshedError } = await getRegistration(activeOrganizationId, savedId);
      if (refreshedError || !refreshedData) throw refreshedError || new Error("Não foi possível recarregar o cadastro salvo.");
      let refreshed = refreshedData as unknown as Registration;

      const desiredTrackingPrompt = form.roles.includes("employee") && hasModule("field_tracking") && form.field_tracking_prompt_on_login;
      const trackingPromptChanged = Boolean(refreshed.legacy_employee_id)
        && (!selected || Boolean(selected.legacy_employee?.field_tracking_prompt_on_login) !== desiredTrackingPrompt);
      if (trackingPromptChanged && refreshed.legacy_employee_id) {
        const trackingRequirement = await setEmployeeFieldTrackingPrompt(
          activeOrganizationId, refreshed.legacy_employee_id, desiredTrackingPrompt,
        );
        if (trackingRequirement.error) throw trackingRequirement.error;
      }

      const desiredInactivityException = form.roles.includes("employee") && form.disable_inactivity_logout;
      const inactivitySettingChanged = Boolean(refreshed.legacy_employee_id)
        && (selected
          ? Boolean(selected.legacy_employee?.disable_inactivity_logout) !== desiredInactivityException
          : desiredInactivityException);
      if (inactivitySettingChanged && refreshed.legacy_employee_id) {
        const inactivityResult = await setEmployeeInactivityLogoutDisabled(
          activeOrganizationId, refreshed.legacy_employee_id, desiredInactivityException,
        );
        if (inactivityResult.error) throw inactivityResult.error;
      }

      if (form.roles.includes("employee") && refreshed.legacy_employee_id && accessDirty) {
        const result = await saveEmployeeAccess({
          organizationId: activeOrganizationId,
          employeeId: refreshed.legacy_employee_id,
          enabled: accessForm.enabled,
          email: accessForm.email,
          password: accessForm.password,
          roleId: accessForm.role_id,
          restrictByIp: accessForm.restrict_by_ip,
          allowedIps: parseAllowedIps(accessForm.allowed_ips),
        });
        if (result.error) throw result.error;
        void queryClient.invalidateQueries({ queryKey: queryKeys.registrations.access(activeOrganizationId, refreshed.legacy_employee_id) });
      } else if (!form.roles.includes("employee") && refreshed.legacy_employee_id && removingEmployeeWithAccess) {
        const result = await saveEmployeeAccess({
          organizationId: activeOrganizationId,
          employeeId: refreshed.legacy_employee_id,
          enabled: false,
          email: accessForm.email,
          roleId: accessForm.role_id,
          restrictByIp: accessForm.restrict_by_ip,
          allowedIps: parseAllowedIps(accessForm.allowed_ips),
        });
        if (result.error) throw result.error;
        void queryClient.invalidateQueries({ queryKey: queryKeys.registrations.access(activeOrganizationId, refreshed.legacy_employee_id) });
      }

      if (form.roles.includes("employee") && stagedAccessHours) {
        try {
          await saveEmployeeAccessHours(activeOrganizationId, savedId, stagedAccessHours);
          setStagedAccessHours(null);
          void queryClient.invalidateQueries({
            queryKey: ["registrations", "crm-access-hours", activeOrganizationId, savedId],
          });
        } catch (scheduleError) {
          setSelected(refreshed);
          setToast({ msg: "Funcionário salvo, mas a agenda de acesso não pôde ser gravada: "
            + systemErrorMessage(scheduleError), type: "error" });
          onRouteChange?.(savedId, "edit");
          return;
        }
      }

      if (accessDirty || removingEmployeeWithAccess || trackingPromptChanged || inactivitySettingChanged) {
        const refreshedAgain = await getRegistration(activeOrganizationId, savedId);
        if (!refreshedAgain.error && refreshedAgain.data) refreshed = refreshedAgain.data as unknown as Registration;
      }

      if(photoFile&&form.roles.includes("employee")){
        await saveRegistrationPhoto(activeOrganizationId,savedId,photoFile);
        setPhotoFile(null);
        void queryClient.invalidateQueries({queryKey:["registration-photo",activeOrganizationId,savedId]});
        void queryClient.invalidateQueries({queryKey:["registration-photo-list",activeOrganizationId]});
        void queryClient.invalidateQueries({queryKey:["fleet-driver-avatars",activeOrganizationId]});
      }
      queryClient.setQueryData(queryKeys.registrations.detail(activeOrganizationId, savedId), refreshed);
      void queryClient.invalidateQueries({ queryKey: queryKeys.registrations.list(activeOrganizationId), refetchType: "none" });
      setSelected(refreshed);
      setToast({ msg: selected ? "Cadastro atualizado." : "Cadastro criado.", type: "success" });
      const conversion=leadConversionRef.current;
      if(creating&&conversion&&conversion.org===activeOrganizationId&&conversion.uid===user?.id){
        leadConversionRef.current=null;
        try {
          if(!refreshed.legacy_customer_id||!activeRegistrationRoles(refreshed).includes("customer")) throw Error("O cadastro não possui vínculo de cliente.");
          const result=await supabase.from("crm_manual_leads").update({customer_entity_id:savedId}).eq("organization_id",conversion.org).eq("id",conversion.id).is("customer_entity_id",null).select("id").single();
          if(result.error)throw result.error;
          void queryClient.invalidateQueries({queryKey:["crm-manual-leads",conversion.org]});
          void queryClient.invalidateQueries({queryKey:["crm-journey",conversion.org,savedId]});
          setToast({msg:"Cliente cadastrado e lead vinculado.",type:"success"});
        }catch(error){
          setToast({msg:"Cadastro salvo, mas o lead não foi vinculado. Retorne ao lead e selecione este cliente. "+systemErrorMessage(error),type:"error"});
        }
      }
      editorOriginRef.current = null;
      if(driverQuickCreate) {
        if(!refreshed.legacy_employee_id) throw new Error("Funcionário salvo, mas o vínculo operacional ainda não foi encontrado.");
        await onDriverCreated?.(refreshed.legacy_employee_id);
      } else onRouteChange?.(savedId, null);
    } catch (error) {
      const message = systemErrorMessage(error);
      if (/whatsapp já cadastrado/i.test(message)) {
        setRegistrationFieldErrors(current => ({ ...current, whatsapp: message }));
        setToast({ msg: message, type: "error" });
      } else if (message.toLocaleLowerCase("pt-BR").includes("cadastro já existente")) {
        setRegistrationFieldErrors(current => ({ ...current, document: message }));
        if (form.person_type === "PF") lookups.setCpfError(message);
        else lookups.setCnpjError(message);
      } else {
        setToast({ msg: `Erro ao salvar cadastro: ${message}`, type: "error" });
      }
    } finally {
      setSaving(false);
    }
  };

  const openNew = () => {
    if (!canCreate) return;
    setRegistrationFieldErrors({});
    editorBaseHydratedRef.current = null;
    editorOriginRef.current = "list";
    onRouteChange?.("new", "edit");
  };

  const toggleEmployeeUser = async (item: Registration) => {
    if (!activeOrganizationId || !canToggleAccess || !item.legacy_employee_id) return;
    const profileId = item.legacy_employee?.profile_id || item.employee_details?.[0]?.profile_id || null;
    if (!profileId) {
      setToast({ msg: "Este funcionário ainda não possui usuário de acesso ao sistema.", type: "error" });
      return;
    }
    const next = item.legacy_employee?.is_active === false;
    setTogglingEmployeeId(item.legacy_employee_id);
    try {
      const { error } = await setEmployeeAccessActive(activeOrganizationId, item.legacy_employee_id, next);
      if (error) throw error;
      const patchRegistration = (registration: Registration) => registration.id === item.id ? {
        ...registration,
        legacy_employee: registration.legacy_employee
          ? { ...registration.legacy_employee, is_active: next }
          : { id: item.legacy_employee_id!, profile_id: profileId, is_active: next, field_tracking_prompt_on_login: item.legacy_employee?.field_tracking_prompt_on_login === true },
      } : registration;
      queryClient.setQueriesData<RegistrationListPage>(
        { queryKey: queryKeys.registrations.list(activeOrganizationId) },
        current => current
          ? { ...current, items: current.items.map(patchRegistration) }
          : current,
      );
      queryClient.setQueryData<Registration>(queryKeys.registrations.detail(activeOrganizationId, item.id), current => current ? patchRegistration(current) : current);
      await queryClient.invalidateQueries({ queryKey: queryKeys.registrations.access(activeOrganizationId, item.legacy_employee_id) });
      setToast({ msg: next ? "Usuário ativado." : "Usuário inativado. O acesso ao sistema foi bloqueado.", type: "success" });
    } catch (error) {
      setToast({ msg: `Erro ao alterar usuário: ${systemErrorMessage(error)}`, type: "error" });
    } finally {
      setTogglingEmployeeId(null);
    }
  };

  const openItem = (item: Registration) => {
    onRouteChange?.(item.id, null);
  };
  const openEditItem = (item: Registration) => {
    setRegistrationFieldErrors({});
    if (!canEdit) return;
    editorOriginRef.current = "list";
    onRouteChange?.(item.id, "edit");
  };
  const closeEditor = () => {
    leadConversionRef.current=null;
    setHoursOpen(false);
    setStagedAccessHours(null);
    if (driverQuickCreate || creating || editorOriginRef.current === "list") {
      onRouteChange?.(null, null);
      return;
    }
    onRouteChange?.(selected?.id || routeRegistration?.id || null, null);
  };
  const closeDetail = () => {
    setHoursOpen(false);
    onRouteChange?.(null, null);
  };

  const registrationPreparationPage = (onClose: () => void) => <AdminPage
    open onClose={onClose} smoothMotion={false} breadcrumb={platformUsersOnly ? "Usuários" : "Cadastros"}
    title="Preparando cadastro" maxW="max-w-7xl"
  >
    <div className="flex min-h-[280px] flex-col items-center justify-center gap-4 p-5">
      {registrationPreparationError ? <>
        <p role="alert" className="text-center text-sm text-destructive">{registrationPreparationError}</p>
        <BtnPrimary onClick={() => {
          if (detailQuery.isError) void detailQuery.refetch();
          if (supplierItemsQuery.isError) void supplierItemsQuery.refetch();
          if (employeeAccessQuery.isError) void employeeAccessQuery.refetch();
        }}>Tentar novamente</BtnPrimary>
      </> : <LoadingState text="Preparando cadastro..." delayMs={0} />}
    </div>
  </AdminPage>;

  if (!canView || (!routeResourceId && !canList) || (creating && !canCreate)) return null;

  if (contactsOpen) {
    if (recordLoading || !routeRegistration) return <AdminPage open onClose={() => onRouteChange?.(routeResourceId, null)} breadcrumb="Cadastros" title="Carregando contatos"><LoadingState delayMs={0} /></AdminPage>;
    if (!activeOrganizationId || !canViewContacts) return <AdminPage open onClose={() => onRouteChange?.(routeRegistration.id, null)} breadcrumb={`Cadastros > ${routeRegistration.name}`} title="Contatos" subtitle="Você não possui permissão para visualizar os contatos deste cadastro." />;
    return <RegistrationContactsPage registration={routeRegistration} organizationId={activeOrganizationId} canManage={canManageContacts} onClose={() => onRouteChange?.(routeRegistration.id, null)} />;
  }

  if (recordsOpen) {
    if (recordLoading || !routeRegistration) return <AdminPage open onClose={() => onRouteChange?.(routeResourceId, null)} breadcrumb="Cadastros" title="Carregando registros"><LoadingState delayMs={0} /></AdminPage>;
    if (!activeOrganizationId || !canViewRecords) return <AdminPage open onClose={() => onRouteChange?.(routeRegistration.id, null)} breadcrumb={`Cadastros > ${routeRegistration.name}`} title="Registros" subtitle="Você não possui permissão para visualizar os registros deste cadastro." />;
    return <RegistrationRecordsPage registration={routeRegistration} organizationId={activeOrganizationId} canCreate={canCreateRecords} onClose={() => onRouteChange?.(routeRegistration.id, null)} />;
  }

  if (permissionsOpen) {
    if (recordLoading || !routeRegistration) return <AdminPage open onClose={() => onRouteChange?.(routeResourceId, null)} breadcrumb="Cadastros" title="Carregando acessos"><LoadingState delayMs={0} /></AdminPage>;
    const userId = routeRegistration.employee_details?.[0]?.profile_id || routeRegistration.legacy_employee?.profile_id || null;
    if (!userId || !activeOrganizationId || !canViewPermissionOverrides) {
      return <AdminPage open onClose={() => onRouteChange?.(routeRegistration.id, null)} breadcrumb={`Cadastros > ${routeRegistration.name} > Acessos e Permissões`} title="Acessos e Permissões" subtitle="Este funcionário ainda não possui um acesso ao sistema vinculado." />;
    }
    return <UserPermissionOverridesPage organizationId={activeOrganizationId} userId={userId} registrationName={routeRegistration.name} onClose={() => onRouteChange?.(routeRegistration.id, null)} />;
  }

  if (editorOpen) {
    if (!creating && (registrationPreparing || registrationPreparationError || !routeRegistration || editorHydrating)) return registrationPreparationPage(closeEditor);
    return <>
      {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
      <div ref={whatsAppGate.scopeRef} className="contents">
      <RegistrationEditor
        creating={creating}
        form={form}
        setForm={setForm}
        addresses={addresses}
        setAddresses={setAddresses}
        addressValidationAttempted={addressValidationAttempted}
        supplierItems={supplierItems}
        setSupplierItems={setSupplierItems}
        organizationId={activeOrganizationId}
        employeeId={!creating ? selected?.legacy_employee_id : null}
        canModify={creating ? canCreate : canEdit}
        accessForm={accessForm}
        onAccessChange={updateAccess}
        accessExisting={accessExisting}
        accessLoading={!creating && employeeAccessQuery.isPending}
        canModifyAccess={accessExisting ? canEditAccess : canCreateAccess}
        lookups={lookups}
        fieldErrors={registrationFieldErrors}
        onClearFieldError={(field) => setRegistrationFieldErrors(current => {
          if (!current[field]) return current;
          const next = { ...current };
          delete next[field];
          return next;
        })}
        saving={saving}
        onSave={() => void save()}
        onClose={closeEditor}
        onToggleRole={toggleRole}
        employeeOnly={platformUsersOnly || driverQuickCreate}
        driverQuickCreate={driverQuickCreate}
        driverRoleError={driverQuickCreate&&motoristaRole.isError?systemErrorMessage(motoristaRole.error):undefined}
        driverRoleLoading={driverQuickCreate&&motoristaRole.isPending}
        onRetryDriverRole={()=>void motoristaRole.refetch()}
        photoFile={photoFile}
        photoEntityId={selected?.id || savedRegistrationId.current}
        onPhotoChange={setPhotoFile}
      />
      </div>
      <UnvalidatedWhatsAppPrompt gate={whatsAppGate} {...CUSTOMER_CREATION_PROMPT} />
    </>;
  }

  if (routeRegistration && routeResourceId) {
    if (registrationPreparing || registrationPreparationError) return registrationPreparationPage(closeDetail);
    const access = employeeAccessQuery.data;
    const permissionUserId = access?.user_id || access?.profile_id || routeRegistration.employee_details?.[0]?.profile_id || routeRegistration.legacy_employee?.profile_id || null;
    const detailAccessForm = access ? accessFormFromResponse(access) : emptyEmployeeAccessForm();
    const detailAccessExisting = Boolean(access?.profile_id || permissionUserId);
    return <>
      {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
      <RegistrationDetails
        selected={routeRegistration}
        preview={detailPreview}
        supplierItems={supplierItemsQuery.data || []}
        accessForm={detailAccessForm}
        accessExisting={detailAccessExisting}
        accessLoading={employeeAccessQuery.isPending}
        permissionUserId={permissionUserId}
        canViewAccess={canViewAccess}
        canViewPermissionOverrides={canViewPermissionOverrides}
        canEdit={canEdit && routeRegistration.registration_source !== "test"}
        onClose={closeDetail}
        onEdit={() => {
          editorOriginRef.current = "detail";
          onRouteChange?.(routeRegistration.id, "edit");
        }}
        onOpenContacts={() => onRouteChange?.(routeRegistration.id, "contacts")}
        onOpenRecords={() => onRouteChange?.(routeRegistration.id, "records")}
        onOpenOrder={onOpenOrder}
        onAddressLinked={() => void queryClient.invalidateQueries({queryKey:detailKey})}
        onOpenPermissions={() => onRouteChange?.(routeRegistration.id, "permissions")}
        onOpenAccessHours={() => setHoursOpen(true)}
      />
      {hoursOpen && activeOrganizationId && routeRoles.includes("employee") && <EmployeeAccessHoursDialog
        organizationId={activeOrganizationId}
        entityId={routeRegistration.id}
        employeeName={routeRegistration.name || "Funcionário"}
        stagedHours={null}
        canEdit={canEditAccess}
        onClose={() => setHoursOpen(false)}
        onSave={async hours => {
          await saveEmployeeAccessHours(activeOrganizationId, routeRegistration.id, hours);
          void queryClient.invalidateQueries({
            queryKey: ["registrations", "crm-access-hours", activeOrganizationId, routeRegistration.id],
          });
          setToast({ msg: "Horários de acesso atualizados.", type: "success" });
        }}
      />}
    </>;
  }

  if (routeResourceId && !routeRegistration) return registrationPreparationPage(closeDetail);
  if(commercialView&&!routeResourceId&&!platformUsersOnly&&activeOrganizationId&&canList&&!driverQuickCreate){
    const props={organizationId:activeOrganizationId,onClose:()=>onCloseCrm?.(),onOpenCustomer:(id:string)=>onRouteChange?.(id,null)};
    return commercialView==="portfolio"?<CrmPortfolioWorkspace key={activeOrganizationId+":"+user?.id} {...props}/>:<CrmDealsWorkspace key={activeOrganizationId+":"+user?.id} {...props}/>;
  }
  if(segmentsOpen&&!routeResourceId&&!platformUsersOnly&&activeOrganizationId&&canList&&!driverQuickCreate)return <CrmSegmentsWorkspace key={activeOrganizationId+":"+user?.id} organizationId={activeOrganizationId} onClose={()=>onCloseCrm?.()} onOpenCustomer={id=>onRouteChange?.(id,null)}/>;
  if(leadsOpen&&!routeResourceId&&!platformUsersOnly&&activeOrganizationId&&canList&&!driverQuickCreate)return <CrmLeadsWorkspace key={activeOrganizationId+":"+user?.id} organizationId={activeOrganizationId} onClose={()=>onCloseCrm?.()} onOpenCustomer={id=>onRouteChange?.(id,null)} onCreateCustomer={canCreate&&onRouteChange?lead=>{leadConversionRef.current={...lead,org:activeOrganizationId,uid:user?.id||""};openNew();}:undefined}/>;

  return <div className="space-y-5">
    {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
    {testDialogOpen&&canCreateTest&&activeOrganizationId&&<TestEmployeeDialog key={activeOrganizationId} organizationId={activeOrganizationId} roles={testOptions.data!.roles} onClose={()=>setTestDialogOpen(false)} onCreated={()=>{setTestDialogOpen(false);setRoleFilter("employee");setStatusFilter("all");setNameSearch("");setDocumentSearch("");setPage(1);void queryClient.invalidateQueries({queryKey:listBaseKey});setToast({msg:"Funcionário de teste criado com sucesso.",type:"success"});}}/>}

    <PageHeader
      title={platformUsersOnly ? "Usuários" : "Cadastro"}
      subtitle={platformUsersOnly ? "Gerencie funcionários e acessos da Union World." : <StableQuerySubtitle loading={pageHasGlobalTotal ? loading : registrationsCountQuery.isPending && !registrationsCountQuery.data} text="Consultando quantidade de cadastros...">{`${String(registrationsTotal)} cadastros realizados`}</StableQuerySubtitle>}
      actions={<div className="flex flex-wrap items-center gap-2">{canCreateTest&&<AdminButton variant="secondary" onClick={()=>setTestDialogOpen(true)}><Plus size={16}/> Funcionário de teste</AdminButton>}{canCreate&&<BtnPrimary onClick={openNew}><Plus size={16} /> {platformUsersOnly ? "Novo usuário" : "Novo"}</BtnPrimary>}</div>}
    />
<AdminSearchPanel title={platformUsersOnly ? "Buscar usuário" : "Buscar cadastro"} headerActions={<>
      {hasActiveFilters && <AdminSearchClearButton onClick={clearFilters} />}
      <AdminSearchSortMenu value={sortOrder} onChange={setSortOrder}
        options={[{ value: "", label: "Ordenação padrão" }, { value: "name_asc", label: "Nome A–Z" }, { value: "name_desc", label: "Nome Z–A" }, { value: "newest", label: "Mais recentes" }, { value: "oldest", label: "Mais antigos" }]} />
    </>}>

        <AdminMobileSearchSwitch
          value={mobileSearchField}
          options={[
            { value: "name", label: "Nome / Razão social" },
            { value: "document", label: "CPF / CNPJ" },
            ...(!platformUsersOnly ? [{ value: "role" as const, label: "Vínculo" }] : []),
            { value: "status", label: "Status" },
            { value: "creator", label: "Cadastrado por" },
            { value: "date", label: "Data" },
          ]}
          onChange={setMobileSearchField}
        >
          {mobileSearchField === "role" && !platformUsersOnly
            ? <AdminSelect value={roleFilter} onValueChange={value => { setRoleFilter(value as "all" | RegistrationRole); setPage(1); }}
                ariaLabel="Filtrar por vínculo" className="h-[42px] w-full min-w-0 text-sm"
                options={[{ value: "all", label: "Todos os vínculos" }, { value: "customer", label: "Clientes" }, { value: "employee", label: "Funcionários" }, { value: "supplier", label: "Fornecedores" }, { value: "partner", label: "Parceiros" }]} />
            : mobileSearchField === "status"
              ? <AdminSelect value={statusFilter} onValueChange={value => { setStatusFilter(value as "all" | "active" | "inactive"); setPage(1); }}
                  ariaLabel="Filtrar por status" className="h-[42px] w-full min-w-0 text-sm"
                  options={[{ value: "all", label: "Todos os status" }, { value: "active", label: "Ativos" }, { value: "inactive", label: "Inativos" }]} />
              : mobileSearchField === "creator"
                ? <AdminSelect value={creatorFilter} onValueChange={value => { setCreatorFilter(value); setPage(1); }}
                    ariaLabel="Filtrar por responsável do cadastro" className="h-[42px] w-full min-w-0 text-sm"
                    options={creatorOptions} />
                : mobileSearchField === "date"
                  ? <input aria-label="Filtrar por data de cadastro" type="date" value={createdDate}
                      onChange={event => { setCreatedDate(event.target.value); setPage(1); }}
                      className={cn(INPUT, "h-[42px] w-full min-w-0 px-3 text-sm")} />
                  : <div className="relative min-w-0">
                      <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                      <input id="registrations-mobile-search" type="search"
                        aria-label={mobileSearchField === "name" ? "Buscar cadastro por nome ou razão social" : "Buscar cadastro por CPF ou CNPJ"}
                        value={mobileSearchField === "name" ? nameSearch : documentSearch}
                        onChange={event => {
                          if (mobileSearchField === "name") setNameSearch(event.target.value);
                          else setDocumentSearch(event.target.value);
                          setPage(1);
                        }}
                        inputMode={mobileSearchField === "document" ? "numeric" : "text"}
                        placeholder={mobileSearchField === "name" ? "Nome / Razão social" : "Digite o CPF ou CNPJ"}
                        className={cn(INPUT, "h-[42px] w-full min-w-0 pl-9 text-sm")} />
                    </div>}
        </AdminMobileSearchSwitch>
        <div className="hidden grid-cols-3 gap-3 md:grid">
          <AdminSearchTextField label="Nome" id="registrations-name" value={nameSearch} onChange={setNameSearch} placeholder="Nome / Razão social" />
          <AdminSearchTextField label="CPF/CNPJ" id="registrations-document" value={documentSearch} onChange={setDocumentSearch} placeholder="CPF ou CNPJ" inputMode="numeric" />
          {!platformUsersOnly && <div className="min-w-0">
            <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Vínculo</label>
            <AdminSelect value={roleFilter} onValueChange={value => setRoleFilter(value as "all" | RegistrationRole)} ariaLabel="Vínculo" className="h-9 min-w-0 py-1 text-xs" options={[{ value: "all", label: "Todos os vínculos" }, { value: "customer", label: "Clientes" }, { value: "employee", label: "Funcionários" }, { value: "supplier", label: "Fornecedores" }, { value: "partner", label: "Parceiros" }]} />
          </div>}
          <div className="min-w-0">
            <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Status</label>
            <AdminSelect value={statusFilter} onValueChange={value => setStatusFilter(value as "all" | "active" | "inactive")} ariaLabel="Status" className="h-9 min-w-0 py-1 text-xs" options={[{ value: "all", label: "Todos os status" }, { value: "active", label: "Ativos" }, { value: "inactive", label: "Inativos" }]} />
          </div>
          <div className="min-w-0">
            <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Cadastrado por</label>
            <AdminSelect value={creatorFilter} onValueChange={setCreatorFilter} ariaLabel="Cadastrado por" className="h-9 min-w-0 py-1 text-xs" options={creatorOptions} />
          </div>
          <div className="min-w-0">
            <label htmlFor="registrations-created-date" className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Data</label>
            <input id="registrations-created-date" aria-label="Data de cadastro" type="date" value={createdDate} onChange={event => setCreatedDate(event.target.value)} className={cn(INPUT, "h-9 w-full min-w-0 px-2 py-1 text-xs")} />
          </div>
        </div>
    </AdminSearchPanel>

    <AdminProgressiveTable className="[&_th]:md:py-2 [&_td]:md:py-2.5" {...registrationsQuery.progressive} countLabel={!platformUsersOnly&&roleFilter==="customer"?"clientes":"cadastros"} hasActiveFilters={hasActiveFilters}>{loading ? <AdminWorkspaceSkeleton columns={8} rows={pageSize} /> : items.length === 0 ? <EmptyState
      icon={Users}
      title={platformUsersOnly ? "Nenhum usuário encontrado" : "Nenhum cadastro encontrado"}
      message={platformUsersOnly ? "Crie um usuário para dar acesso à Union World." : "Crie um cadastro ou ajuste os filtros."}
      onAdd={canCreate ? openNew : undefined}
      addLabel={platformUsersOnly ? "Novo usuário" : "Novo"}
    /> : <>
      {!customerTable && <div className="divide-y divide-[#0d1b2e]/8 md:hidden">{paged.map(item => {
        const employeeAccessProfileId = item.legacy_employee?.profile_id || item.employee_details?.[0]?.profile_id || null;
        const employeeUserActive = item.legacy_employee?.is_active !== false;
        const canToggleEmployee = canToggleAccess && activeRegistrationRoles(item).includes("employee") && Boolean(item.legacy_employee_id && employeeAccessProfileId);
        const roles = activeRegistrationRoles(item);
        const document = item.document ? item.person_type === "PJ" ? formatCnpj(item.document) : formatCpf(item.document) : "—";
        return <article key={item.id} className="cursor-default p-4" onClick={() => openItem(item)}>
          <div className="flex items-start justify-between gap-3">
            <MobileCardField label="Nome / Razão social"><span className="break-words text-sm font-black">{item.name}</span>{item.registration_source === "test" && <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">Teste</span>}{item.registration_source === "site" && <span className="mt-1 inline-flex rounded-full bg-[#eaf2ff] px-2 py-0.5 text-[9px] font-black text-[#0057e7]">Origem: Site</span>}</MobileCardField>
            <div className="shrink-0 text-right"><div className="mb-1 text-[9px] font-black uppercase tracking-[0.12em] text-muted-foreground">Status</div><StatusBadge status={item.is_active ? "Ativo" : "Inativo"} /></div>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
            <MobileCardField label="Tipo">{item.person_type === "PJ" ? "Pessoa Jurídica" : "Pessoa Física"}</MobileCardField>
            <MobileCardField label="CPF/CNPJ"><span className="break-all font-mono">{document}</span></MobileCardField>
            <MobileCardField label="Telefone">{formatPhone(item.phone || item.whatsapp) || "—"}<WhatsAppValidatedMark customerRef={item.id} whatsapp={item.whatsapp} label="WhatsApp validado" /></MobileCardField>
            <MobileCardField label="Vínculos"><div className="flex flex-wrap gap-1">{roles.length ? roles.map(role => <span key={role} className="rounded-full bg-[#eaf2ff] px-2 py-1 text-[9px] font-black text-[#0057e7]">{roleLabels[role]}</span>) : <span>—</span>}</div></MobileCardField>
          </div>
          <div className="mt-4 flex items-center justify-between gap-3 border-t border-border pt-3" onClick={event => event.stopPropagation()}>
            <span className="text-[9px] font-black uppercase tracking-[0.12em] text-muted-foreground">Ações</span>
            <div className="flex items-center gap-1">{canEdit && item.registration_source !== "test" && <AdminIconButton ariaLabel="Editar cadastro" title="Editar cadastro" onClick={() => openEditItem(item)}><Edit2 size={15} /></AdminIconButton>}{canToggleEmployee && <AdminActiveStateButton active={employeeUserActive} entityLabel="usuário" disabled={togglingEmployeeId === item.legacy_employee_id} onClick={() => void toggleEmployeeUser(item)} />}</div>
          </div>
        </article>;
      })}</div>}

      <div className={customerTable?"overflow-x-auto":"hidden overflow-x-auto md:block"}><TopTableScrollbar /><table className={customerTable?"min-w-[1020px]":"min-w-[820px]"}><thead><tr><th className="text-left">Nome / Razão social</th><th className="text-left">Tipo</th><th className="text-left">Vínculos</th><th className="text-left">CPF/CNPJ</th><th className="text-left">Telefone</th><th className="text-left">Status</th><th className="text-right">Ações</th></tr></thead><tbody>{paged.map(item => {
        const employeeAccessProfileId = item.legacy_employee?.profile_id || item.employee_details?.[0]?.profile_id || null;
        const employeeUserActive = item.legacy_employee?.is_active !== false;
        const canToggleEmployee = canToggleAccess && activeRegistrationRoles(item).includes("employee") && Boolean(item.legacy_employee_id && employeeAccessProfileId);
        const isCustomer = !platformUsersOnly && activeRegistrationRoles(item).includes("customer");
        return <tr key={item.id} className="cursor-default" onClick={() => openItem(item)}><td className="font-bold text-foreground"><div className="flex items-center gap-2">{isCustomer && <CustomerRegistrationAvatar name={item.name} photoUrl={customerPhotoUrls[item.id]}/>}<div className="flex flex-wrap items-center gap-2">{item.name}{item.registration_source === "test" && <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">Teste</span>}{item.registration_source === "site" && <span className="rounded-full bg-[#eaf2ff] px-2 py-0.5 text-[10px] font-black text-[#0057e7]">Site</span>}</div></div></td><td className="text-xs text-muted-foreground">{item.person_type === "PJ" ? "Pessoa Jurídica" : "Pessoa Física"}</td><td><div className="flex flex-wrap gap-1">{activeRegistrationRoles(item).map(role => <span key={role} className="rounded-full bg-[#eaf2ff] px-2 py-1 text-[10px] font-black text-[#0057e7]">{roleLabels[role]}</span>)}</div></td><td className="font-mono text-xs text-muted-foreground">{item.document ? item.person_type === "PJ" ? formatCnpj(item.document) : formatCpf(item.document) : "—"}</td><td className="text-xs text-muted-foreground">{formatPhone(item.phone || item.whatsapp) || "—"}<WhatsAppValidatedMark customerRef={item.id} whatsapp={item.whatsapp} label="WhatsApp validado" /></td><td><StatusBadge status={item.is_active ? "Ativo" : "Inativo"} /></td><td><div className="flex justify-end items-center gap-1" onClick={event => event.stopPropagation()}>{isCustomer && <CustomerRegistrationActions item={item}/>} {canEdit && item.registration_source !== "test" && <AdminIconButton ariaLabel="Editar cadastro" title="Editar cadastro" onClick={() => openEditItem(item)}><Edit2 size={15} /></AdminIconButton>}{canToggleEmployee && <AdminActiveStateButton active={employeeUserActive} entityLabel="usuário" disabled={togglingEmployeeId === item.legacy_employee_id} onClick={() => void toggleEmployeeUser(item)} />}</div></td></tr>;
      })}</tbody></table></div>
    </>}</AdminProgressiveTable>
  </div>;
}