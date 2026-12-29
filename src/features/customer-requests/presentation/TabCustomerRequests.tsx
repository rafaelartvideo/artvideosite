import { RequestImagePicker, RequestSavedImages } from "./CustomerRequestImages";
import { WhatsAppValidatedMark } from "@/features/customers/presentation/WhatsAppValidatedMark";
import { TableDateTime } from "@/shared/ui/primitives/table-date-time";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { useProgressiveItemsQuery } from "@/shared/application/useProgressivePageQuery";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { TopTableScrollbar } from "@/shared/ui/admin/TopTableScrollbar";
import { getStatusBadgeClass } from "@/shared/domain/status-tone";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Check, ClipboardList, Eraser, Search, LoaderCircle, Plus } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { cn, formatCnpj, formatCpf, formatPhone } from "@/shared/domain/formatters";
import { AdminButton, AdminCard, AdminDialog, AdminRowActionsTrigger, BtnPrimary, BtnSecondary, PageHeader, Section } from "@/shared/ui/admin/AdminLayout";
import { AdminSelect, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { AdminSearchPanel, AdminSearchClearButton, AdminSearchSortMenu } from "@/shared/ui/admin/AdminSearchPanel";
import { AdminMobileSearchSwitch } from "@/shared/ui/admin/AdminMobileSearchSwitch";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/primitives/dropdown-menu";
import { ADMIN_PAGE_SIZE_STORAGE_KEY, DEFAULT_ADMIN_PAGE_SIZE, DEFAULT_ADMIN_PAGE_SIZE_OPTIONS, initialPageSize } from "@/shared/domain/pagination-preferences";
import { StableQuerySubtitle, EmptyState, InlineLoading, LoadingState, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { getCustomer } from "@/features/customers/infrastructure/customers.repository";
import { QuickCustomerModal } from "@/features/orders/presentation/QuickCustomerModal";
import {
  createCustomerRequest, findRequestCustomers, listCustomerRequests,
  requestCustomerName, updateCustomerRequestStatus,
  uploadRequestImage, type RequestImageDraft, type CustomerRequest, type RequestCustomer, type RequestKind, type RequestSort, type RequestStatus,
} from "../infrastructure/customer-requests.repository";

const statusOptions: Array<{ value: RequestStatus; label: string }> = [
  { value: "pending", label: "Pendente" },
  { value: "fulfilled", label: "Atendido" },
  { value: "cancelled", label: "Cancelado" },
];
const kindLabel = (value: RequestKind) => value === "product" ? "Produto" : "Serviço";
const statusLabel = (value: RequestStatus) => statusOptions.find(option => option.value === value)?.label || "—";
const dateLabel = (value: string) => new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

function StatusTag({ value }: { value: RequestStatus }) {
  return <span className={cn("inline-flex items-center rounded-lg border px-2.5 py-1.5 text-xs font-bold", getStatusBadgeClass(value))}>{statusLabel(value)}</span>;
}

function DetailValue({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="min-w-0"><p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{title}</p>
    <div className="break-words text-sm font-semibold text-foreground">{children || "—"}</div></div>;
}

function primaryAddressLabel(customer: any) {
  const addresses = Array.isArray(customer?.addresses) ? customer.addresses : [];
  const address = addresses.find((item: any) => item.is_default) || addresses[0];
  if (!address) return "Nenhum endereço cadastrado.";
  const street = [address.street, address.number].filter(Boolean).join(", ");
  const locality = [address.neighborhood, [address.city, address.state].filter(Boolean).join(" / ")].filter(Boolean).join(" · ");
  return [street, address.complement, locality, address.zip_code ? "CEP " + address.zip_code : "", address.reference ? "Referência: " + address.reference : ""].filter(Boolean).join(" — ") || "Nenhum endereço cadastrado.";
}

export function TabCustomerRequests() {
  const { activeOrganizationId, hasPermission, loading: authLoading } = useAuth();
  const queryClient = useQueryClient();
  const currentOrganization = useRef(activeOrganizationId);
  currentOrganization.current = activeOrganizationId;
  const canCreate = hasPermission("customer_requests.create");
  const canUpdate = hasPermission("customer_requests.update");
  const [status, setStatus] = useState<RequestStatus | "all">("all");
  const [kind, setKind] = useState<RequestKind | "all">("all");
  const [sort, setSort] = useState<RequestSort>("newest");
  const [search, setSearch] = useState("");
  const [searchBy, setSearchBy] = useState<"order" | "customer" | "kind" | "status">("order");
  const [customerFilter, setCustomerFilter] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [debouncedCustomerFilter, setDebouncedCustomerFilter] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => Math.max(30, initialPageSize(DEFAULT_ADMIN_PAGE_SIZE_OPTIONS, ADMIN_PAGE_SIZE_STORAGE_KEY, DEFAULT_ADMIN_PAGE_SIZE)));
  const [version, setVersion] = useState(0);
  // Uma só fonte de dados: o skeleton é exclusivo da primeira consulta sem cache.
  // Refetch, filtros, paginação e mutações preservam a lista até chegar a resposta.
  const listQueryKey = [
    "customer-requests", "list", activeOrganizationId, status, kind, sort,
    page, pageSize, debouncedSearch, debouncedCustomerFilter, version,
  ] as const;
  const listQuery = useProgressiveItemsQuery({pageSize,pageIndex:6,
    queryKey: listQueryKey,
    enabled: Boolean(activeOrganizationId),
    queryFn: (page) => listCustomerRequests({
      organizationId: activeOrganizationId!, status, kind, sort, page, pageSize,
      search: debouncedSearch, customerSearch: debouncedCustomerFilter,
    }),
    staleTime: 20_000,
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[2] === activeOrganizationId ? previousData : undefined,
  });
  const items = listQuery.data?.items ?? [];
  const total = listQuery.data?.total ?? 0;
  // A autenticação pode resolver a empresa após o primeiro render.
  // Evita uma tela vazia intermediária e não reativa skeleton durante refetch.
  const loading = (!activeOrganizationId && authLoading)
    || (Boolean(activeOrganizationId) && listQuery.isPending && !listQuery.data);

  const overallCountQuery = useQuery({
    queryKey: ["customer-requests", "overall-count", activeOrganizationId, version],
    enabled: Boolean(activeOrganizationId),
    queryFn: () => listCustomerRequests({
      organizationId: activeOrganizationId!, status: "all", kind: "all",
      sort: "newest", page: 1, pageSize: 1, search: "", customerSearch: "",
    }),
    staleTime: 30_000,
  });
  const overallTotal = overallCountQuery.data?.total ?? total;

  useEffect(() => {
    if (!listQuery.error) return;
    notifyAdmin(listQuery.error instanceof Error ? listQuery.error.message : "Não foi possível carregar os pedidos.", "error");
  }, [listQuery.errorUpdatedAt]);

  const [updating, setUpdating] = useState(false);
  const [open, setOpen] = useState(false);
  const [quickCustomerOpen, setQuickCustomerOpen] = useState(false);
  const [quickCustomerInitial, setQuickCustomerInitial] = useState<{ customerType: "PF" | "PJ"; document?: string; cnpj?: string } | undefined>();
  const [selectedCustomer, setSelectedCustomer] = useState<RequestCustomer | null>(null);
  const [customerSearch, setCustomerSearch] = useState("");
  const [matches, setMatches] = useState<RequestCustomer[]>([]);
  const [searchedCustomerTerm, setSearchedCustomerTerm] = useState("");
  const [searchingCustomer, setSearchingCustomer] = useState(false);
  const [kindDraft, setKindDraft] = useState<RequestKind>("product");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [images, setImages] = useState<RequestImageDraft[]>([]);
  const [savedRequestId, setSavedRequestId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CustomerRequest | null>(null);
  const [detailCustomer, setDetailCustomer] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setDebouncedSearch(search);
      setDebouncedCustomerFilter(customerFilter);
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [search, customerFilter]);

  useEffect(() => {
    if (!open || selectedCustomer || !activeOrganizationId || customerSearch.trim().length < 2 || quickCustomerOpen) {
      setSearchingCustomer(false);
      return;
    }
    let alive = true;
    setSearchingCustomer(true);
    const term = customerSearch.trim();
    const timeout = window.setTimeout(() => {
      void findRequestCustomers(activeOrganizationId, term).then(result => {
        if (alive) { setMatches(result); setSearchedCustomerTerm(term); }
      }).catch(error => {
        if (alive) { setSearchedCustomerTerm(""); notifyAdmin(error instanceof Error ? error.message : "Falha na busca de clientes.", "error"); }
      }).finally(() => { if (alive) setSearchingCustomer(false); });
    }, 300);
    return () => { alive = false; window.clearTimeout(timeout); };
  }, [activeOrganizationId, open, customerSearch, selectedCustomer, quickCustomerOpen]);

  useEffect(() => {
    if (!detail?.customer_id || !activeOrganizationId) { setDetailCustomer(null); setDetailError(""); setDetailLoading(false); return; }
    let alive = true;
    setDetailLoading(true);
    setDetailCustomer(null);
    setDetailError("");
    void getCustomer(activeOrganizationId, detail.customer_id)
      .then(result => { if (alive) setDetailCustomer(result); })
      .catch(error => { if (alive) setDetailError(error instanceof Error ? error.message : "Não foi possível carregar os dados do cliente."); })
      .finally(() => { if (alive) setDetailLoading(false); });
    return () => { alive = false; };
  }, [activeOrganizationId, detail?.id, detail?.customer_id]);

  const resetForm = () => {
    setSelectedCustomer(null);
    setCustomerSearch("");
    setMatches([]);
    setSearchedCustomerTerm("");
    setQuickCustomerInitial(undefined);
    setDescription("");
    setKindDraft("product");
    setImages([]);
    setSavedRequestId(null);
  };

  useEffect(() => { setOpen(false); setDetail(null); resetForm(); }, [activeOrganizationId]);

  const closeForm = () => {
    if (!saving && !quickCustomerOpen) { setOpen(false); resetForm(); }
  };

  const handleChangeStatus = async (request: CustomerRequest, next: RequestStatus) => {
    if (!activeOrganizationId || !canUpdate || updating || request.status === next) return;
    setUpdating(true);
    try {
      await updateCustomerRequestStatus(activeOrganizationId, request.id, next);
      setDetail(current => current?.id === request.id ? { ...current, status: next } : current);
      queryClient.setQueriesData<{ items: CustomerRequest[]; total: number }>(
        { queryKey: ["customer-requests", "list", activeOrganizationId] },
        current => current ? {
          ...current,
          items: current.items.map(item => item.id === request.id ? { ...item, status: next } : item),
        } : current,
      );
      setVersion(current => current + 1);
      notifyAdmin("Situação atualizada.", "success");
    } catch (error) {
      notifyAdmin(error instanceof Error ? error.message : "Não foi possível alterar o pedido.", "error");
    } finally { setUpdating(false); }
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeOrganizationId || !canCreate || description.trim().length < 3 || saving) {
      notifyAdmin("Descreva o pedido.", "error");
      return;
    }
    setSaving(true);
    try {
      const requestId = savedRequestId || await createCustomerRequest({ organizationId: activeOrganizationId, customerId: selectedCustomer?.id ?? null, customerName: customerSearch, kind: kindDraft, description });
      if (currentOrganization.current !== activeOrganizationId) return;
      setSavedRequestId(requestId);
      setVersion(current => current + 1);
      for (const draft of images) {
        await uploadRequestImage(activeOrganizationId, requestId, draft);
        if (currentOrganization.current !== activeOrganizationId) return;
        setImages(previous => previous.filter(item => item.id !== draft.id));
      }
      setOpen(false);
      resetForm();
      setPage(1);
      setVersion(current => current + 1);
      notifyAdmin("Pedido avulso registrado.", "success");
    } catch (error) {
      notifyAdmin(error instanceof Error ? error.message : "Não foi possível concluir o registro. Se o pedido já foi criado, reenvie somente as imagens pendentes.", "error");
    } finally { setSaving(false); }
  };

  const resetFilters = () => { setSearch(""); setCustomerFilter(""); setSearchBy("order"); setKind("all"); setStatus("all"); setSort("newest"); setPage(1); };
  const hasFilters = Boolean(search || customerFilter || kind !== "all" || status !== "all" || sort !== "newest");
  const canOfferRegister = canCreate && customerSearch.trim().length >= 2
    && searchedCustomerTerm === customerSearch.trim() && !searchingCustomer && matches.length === 0;

  const registerCustomer = () => {
    const digits = customerSearch.replace(/\D/g, "");
    setQuickCustomerInitial(digits.length === 11
      ? { customerType: "PF", document: formatCpf(digits) }
      : digits.length === 14 ? { customerType: "PJ", cnpj: formatCnpj(digits) } : undefined);
    setQuickCustomerOpen(true);
  };

  const requestActions = (item: CustomerRequest) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <AdminRowActionsTrigger label={`Ações do pedido de ${requestCustomerName(item.customer, item.customer_name)}`} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={4} className="w-52 max-w-[calc(100vw-24px)]" onClick={event => event.stopPropagation()}>
        {statusOptions.map(option => (
          <DropdownMenuItem key={option.value} disabled={updating || item.status === option.value}
            onSelect={() => void handleChangeStatus(item, option.value)}
            className="flex items-center justify-between gap-2">
            <span>Marcar como {option.label.toLowerCase()}</span>
            {item.status === option.value && <Check size={15} className="shrink-0 text-primary" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return <div className="min-w-0 space-y-5">

    <PageHeader title="Pedidos Avulsos"
      subtitle={<StableQuerySubtitle loading={overallCountQuery.isPending && !overallCountQuery.data} text="Consultando quantidade de pedidos...">{`${String(overallTotal)} pedidos realizados`}</StableQuerySubtitle>}
      actions={canCreate ? <BtnPrimary onClick={() => { resetForm(); setOpen(true); }}>Novo</BtnPrimary> : undefined} />

    <AdminSearchPanel title="Buscar pedidos" headerActions={<>
      {hasFilters && <AdminSearchClearButton onClick={resetFilters} />}
      <AdminSearchSortMenu value={sort} onChange={value => { setSort(value); setPage(1); }}
        options={[{ value: "newest", label: "Mais recentes" }, { value: "oldest", label: "Mais antigos" }]} />
    </>}>
      <AdminMobileSearchSwitch
        value={searchBy}
        onChange={setSearchBy}
        options={[
          { value: "order", label: "Pedido / Produto / Serviço" },
          { value: "customer", label: "Cliente / CPF / CNPJ" },
          { value: "kind", label: "Tipo" },
          { value: "status", label: "Situação" },
        ]}
      >
        {searchBy === "kind"
          ? <AdminSelect value={kind} onValueChange={value => { setKind(value as RequestKind | "all"); setPage(1); }}
              ariaLabel="Filtrar pedidos por tipo" className="h-[42px] w-full min-w-0 text-sm"
              options={[{ value: "all", label: "Todos os tipos" }, { value: "product", label: "Produto" }, { value: "service", label: "Serviço" }]} />
          : searchBy === "status"
            ? <AdminSelect value={status} onValueChange={value => { setStatus(value as RequestStatus | "all"); setPage(1); }}
                ariaLabel="Filtrar pedidos por situação" className="h-[42px] w-full min-w-0 text-sm"
                options={[{ value: "all", label: "Todas as situações" }, ...statusOptions]} />
            : <div className="relative min-w-0">
                <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <input type="search" className={cn(INPUT, "h-[42px] w-full min-w-0 pl-9 text-sm")}
                  aria-label={searchBy === "order" ? "Buscar pedido, produto ou serviço" : "Buscar cliente ou documento"}
                  value={searchBy === "order" ? search : customerFilter}
                  onChange={event => { if (searchBy === "order") setSearch(event.target.value); else setCustomerFilter(event.target.value); setPage(1); }}
                  placeholder={searchBy === "order" ? "Descreva o produto ou serviço" : "Nome ou documento do cliente"} />
              </div>}
      </AdminMobileSearchSwitch>
      <div className="hidden min-w-0 grid-cols-2 items-end gap-3 md:grid xl:grid-cols-4">
        <div className="min-w-0">
          <label htmlFor="customer-requests-order-search" className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Pedido</label>
          <div className="relative min-w-0">
            <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              id="customer-requests-order-search"
              type="search"
              className={cn(INPUT, "h-9 w-full min-w-0 pl-9 text-xs")}
              value={search}
              onChange={event => { setSearch(event.target.value); setPage(1); }}
              placeholder="Produto ou serviço"
            />
          </div>
        </div>
        <div className="min-w-0">
          <label htmlFor="customer-requests-customer-search" className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Cliente / CPF / CNPJ</label>
          <div className="relative min-w-0">
            <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              id="customer-requests-customer-search"
              type="search"
              className={cn(INPUT, "h-9 w-full min-w-0 pl-9 text-xs")}
              value={customerFilter}
              onChange={event => { setCustomerFilter(event.target.value); setPage(1); }}
              placeholder="Nome ou documento"
            />
          </div>
        </div>
        <div className="min-w-0">
          <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Tipo</label>
          <AdminSelect value={kind} onValueChange={value => { setKind(value as RequestKind | "all"); setPage(1); }}
            options={[{ value: "all", label: "Todos os tipos" }, { value: "product", label: "Produto" }, { value: "service", label: "Serviço" }]}
            className="h-9 min-h-0 w-full min-w-0 text-xs" ariaLabel="Tipo do pedido" />
        </div>
        <div className="min-w-0">
          <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Situação</label>
          <AdminSelect value={status} onValueChange={value => { setStatus(value as RequestStatus | "all"); setPage(1); }}
            options={[{ value: "all", label: "Todas as situações" }, ...statusOptions]}
            className="h-9 min-h-0 w-full min-w-0 text-xs" ariaLabel="Situação do pedido" />
        </div>
      </div>
    </AdminSearchPanel>

    <AdminProgressiveTable className="[&_th]:md:py-2 [&_td]:md:py-2.5" {...listQuery.progressive} countLabel="pedidos" hasActiveFilters={hasFilters}>
      {loading ? <AdminWorkspaceSkeleton columns={8} rows={pageSize} /> : listQuery.isError && !listQuery.data
        ? <div role="alert" className="space-y-3 p-4 text-sm text-destructive">
            <p>Não foi possível carregar os pedidos.</p>
            <AdminButton variant="secondary" size="sm" onClick={() => void listQuery.refetch()}>Tentar novamente</AdminButton>
          </div>
        : items.length === 0
        ? <EmptyState icon={ClipboardList} title="Nenhum pedido encontrado" message={hasFilters ? "Ajuste os filtros para encontrar um pedido." : "Registre o primeiro pedido com o botão Novo."} />
        : <>
          <div className="divide-y divide-border md:hidden">
            {items.map(item => <article key={item.id} role="button" tabIndex={0}
              onClick={() => setDetail(item)}
              onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setDetail(item); } }}
              className="min-w-0 space-y-3 p-4 transition-colors hover:bg-muted/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-foreground">{requestCustomerName(item.customer, item.customer_name)}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{kindLabel(item.request_kind)} · {dateLabel(item.created_at)}</p>
                </div><div className="flex shrink-0 items-center gap-2"><StatusTag value={item.status} />{canUpdate && <div onClick={event => event.stopPropagation()}>{requestActions(item)}</div>}</div>
              </div>
              <p className="line-clamp-2 break-words text-sm text-foreground">{item.description}</p>
              <p className="text-xs text-muted-foreground">Atendente: {item.creatorName}</p>
            </article>)}
          </div>
          <div className="hidden overflow-x-auto md:block"><TopTableScrollbar />
            <table className="min-w-[890px]">
              <thead><tr>
                <th className="text-left">Cliente</th>
                <th className="w-28 text-left">Tipo</th>
                <th className="text-left">Pedido</th>
                <th className="w-40 text-left">Registrado em</th>
                <th className="w-44 text-left">Atendente</th>
                <th className="w-32 text-left">Situação</th>
                {canUpdate && <th className="w-16 text-right">Ações</th>}
              </tr></thead>
              <tbody>{items.map(item => <tr key={item.id} tabIndex={0} role="button"
                aria-label={`Abrir pedido de ${requestCustomerName(item.customer, item.customer_name)}`}
                onClick={() => setDetail(item)}
                onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setDetail(item); } }}
                className="cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                <td><span className="font-semibold text-foreground">{requestCustomerName(item.customer, item.customer_name)}</span>
                  <p className="text-xs text-muted-foreground">{formatPhone(item.customer?.whatsapp || item.customer?.phone || "")}<WhatsAppValidatedMark customerRef={item.customer_id} whatsapp={item.customer?.whatsapp} /></p>
                </td>
                <td className="text-xs text-muted-foreground">{kindLabel(item.request_kind)}</td>
                <td className="max-w-sm"><p className="line-clamp-2 break-words text-sm text-foreground">{item.description}</p></td>
                <td className="whitespace-nowrap text-xs text-muted-foreground"><TableDateTime value={dateLabel(item.created_at)} /></td>
                <td className="text-xs text-muted-foreground">{item.creatorName}</td>
                <td><StatusTag value={item.status} /></td>
                {canUpdate && <td><div className="flex justify-end" onClick={event => event.stopPropagation()}>{requestActions(item)}</div></td>}
              </tr>)}</tbody>
            </table>
          </div>
        </>}
      
    </AdminProgressiveTable>

    <AdminDialog open={open} onClose={closeForm} title="Novo pedido" className="max-w-xl"
      footer={<div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <BtnSecondary disabled={saving} onClick={closeForm}>Cancelar</BtnSecondary>
        <BtnPrimary loading={saving} loadingText="Salvando..." disabled={!canCreate || description.trim().length < 3}
          onClick={() => { const form = document.getElementById("customer-request-form") as HTMLFormElement | null; form?.requestSubmit(); }}>Salvar</BtnPrimary>
      </div>}>
      <form id="customer-request-form" onSubmit={event => void save(event)} className="space-y-5">
        {savedRequestId && <p role="status" className="text-sm text-muted-foreground">Pedido registrado. Reenvie as imagens pendentes para concluir.</p>}
        <fieldset disabled={saving || Boolean(savedRequestId)} className="space-y-5">
        <div>
          <label className="mb-1.5 block text-xs font-bold text-foreground" htmlFor="customer-request-customer">Cliente <span className="font-normal text-muted-foreground">(opcional)</span></label>
          {selectedCustomer
            ? <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/50 p-3">
                <span className="min-w-0 truncate text-sm font-semibold">{requestCustomerName(selectedCustomer)}</span>
                <AdminButton variant="secondary" size="sm" disabled={saving} onClick={() => { setSelectedCustomer(null); setCustomerSearch(""); setMatches([]); setSearchedCustomerTerm(""); }}>Trocar</AdminButton>
              </div>
            : <div className="relative">
                <div className="flex min-w-0 items-center gap-2">
                  <div className="relative min-w-0 flex-1"><input id="customer-request-customer" autoComplete="off" aria-busy={searchingCustomer} className={cn(INPUT, "h-[42px] pr-10")}
                    placeholder="Nome, CPF, CNPJ ou telefone" maxLength={200} value={customerSearch}
                    onChange={event => { setCustomerSearch(event.target.value); setSearchedCustomerTerm(""); setMatches([]); }} />{searchingCustomer&&<span role="status" aria-label="Buscando clientes" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-primary"><LoaderCircle size={16} className="animate-spin"/></span>}</div>
                  {canCreate && <BtnPrimary className="h-[42px] w-[42px] shrink-0 justify-center !p-0" aria-label="Cadastrar cliente" title="Cadastrar cliente" onClick={registerCustomer}><Plus size={17}/></BtnPrimary>}
                </div>
                {customerSearch.trim().length >= 2 && (!searchingCustomer && searchedCustomerTerm === customerSearch.trim() && matches.length > 0) &&
                  <div className="absolute left-0 right-0 top-full z-[60] mt-1 max-h-52 overflow-y-auto rounded-lg border border-border bg-card shadow-xl">
                    {matches.map(customer => <button key={customer.id} type="button"
                          className="block w-full border-b border-border px-3 py-3 text-left text-sm hover:bg-muted last:border-0"
                          onClick={() => { setSelectedCustomer(customer); setCustomerSearch(""); setMatches([]); setSearchedCustomerTerm(""); }}>
                          <span className="block font-semibold">{requestCustomerName(customer)}</span>
                          {(customer.whatsapp || customer.phone) && <span className="text-xs text-muted-foreground">{formatPhone(customer.whatsapp || customer.phone || "")}<WhatsAppValidatedMark customerRef={customer.id} whatsapp={customer.whatsapp} /></span>}
                        </button>)}
                  </div>}
                {canOfferRegister && <p className="mt-2 text-xs text-muted-foreground">Cadastro não encontrado. Você pode salvar sem cadastrar ou usar + para criar um cadastro.</p>}
              </div>}
        </div>
        <div>
          <span className="mb-1.5 block text-xs font-bold text-foreground">Tipo do pedido <span className="font-bold text-red-600 dark:text-red-400">*</span></span>
          <div className="grid grid-cols-2 gap-2">
            {(["product", "service"] as RequestKind[]).map(value => <button key={value} type="button" aria-pressed={kindDraft === value}
              onClick={() => setKindDraft(value)}
              className={cn("h-[42px] rounded-lg border text-sm font-bold transition-colors",
                kindDraft === value ? "border-primary bg-primary-soft text-primary" : "border-border bg-card text-foreground hover:bg-muted")}>
              {kindLabel(value)}
            </button>)}
          </div>
        </div>
        <div>
          <label htmlFor="customer-request-description" className="mb-1.5 block text-xs font-bold text-foreground">Descreva o pedido <span className="font-bold text-red-600 dark:text-red-400">*</span></label>
          <textarea id="customer-request-description" maxLength={1000} rows={4} required value={description}
            onChange={event => setDescription(event.target.value)}
            placeholder={kindDraft === "product" ? "Ex.: controle remoto para TV modelo..." : "Ex.: instalação de suporte para TV de 55 polegadas..."}
            className={cn(INPUT, "h-auto min-h-28 resize-y py-3")} />
          <p className="mt-1 text-right text-xs text-muted-foreground">{description.length}/1000</p>
        </div>
        </fieldset>
        {open && <RequestImagePicker files={images} onChange={setImages} disabled={saving}/>}
      </form>
    </AdminDialog>

    {quickCustomerOpen && <QuickCustomerModal allowCustomerRequests initialValues={quickCustomerInitial}
      description="Cadastre o cliente para vinculá-lo ao pedido avulso."
      onClose={() => setQuickCustomerOpen(false)}
      onSaved={customer => {
        setSelectedCustomer({ id: customer.id, full_name: customer.full_name || null, trade_name: customer.trade_name || null,
          legal_name: customer.legal_name || null, phone: customer.phone || null, whatsapp: customer.whatsapp || null });
        setCustomerSearch("");
        setMatches([]);
        setSearchedCustomerTerm("");
        setQuickCustomerOpen(false);
      }} />}

    <AdminDialog open={Boolean(detail)} onClose={() => setDetail(null)}
      title="Detalhes do pedido" description={detail ? requestCustomerName(detail.customer, detail.customer_name) : undefined}
      className="max-w-3xl" footer={<div className="flex justify-end"><BtnSecondary onClick={() => setDetail(null)}>Fechar</BtnSecondary></div>}>
      {detail && <div className="space-y-5">
        {detailLoading && <LoadingState text="Carregando dados do cliente..." />}
        {detailError && <p role="alert" className="text-sm text-red-600">{detailError}</p>}
        <Section title="Cliente" description={detail.customer_id ? "Dados do cliente vinculado ao pedido." : "Pedido sem cadastro vinculado."}>
          {!detail.customer_id ? <DetailValue title="Nome">{requestCustomerName(null, detail.customer_name)}</DetailValue> : <>
          <div className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
            <DetailValue title="Nome">{requestCustomerName(detailCustomer || detail.customer, detail.customer_name)}</DetailValue>
            <DetailValue title={detailCustomer?.customer_type === "PJ" ? "CNPJ" : "CPF"}>
              {detailCustomer?.customer_type === "PJ" ? (detailCustomer.cnpj ? formatCnpj(detailCustomer.cnpj) : "—")
                : (detailCustomer?.document ? formatCpf(detailCustomer.document) : "—")}
            </DetailValue>
            <DetailValue title="Telefone">{detailCustomer?.phone ? formatPhone(detailCustomer.phone) : (detail.customer?.phone ? formatPhone(detail.customer.phone) : "—")}</DetailValue>
            <DetailValue title="WhatsApp">{detailCustomer?.whatsapp ? formatPhone(detailCustomer.whatsapp) : (detail.customer?.whatsapp ? formatPhone(detail.customer.whatsapp) : "—")}<WhatsAppValidatedMark customerRef={detail.customer_id} whatsapp={detailCustomer?.whatsapp || detail.customer?.whatsapp} /></DetailValue>
            <DetailValue title="E-mail">{detailCustomer?.email || "—"}</DetailValue>
          </div>
          <div className="mt-5 border-t border-border pt-4">
            <DetailValue title="Endereço">{detailLoading ? <InlineLoading text="Carregando endereço..." /> : primaryAddressLabel(detailCustomer)}</DetailValue>
          </div>
          </>}
        </Section>
        <Section title="Pedido" description="Solicitação registrada pelo atendente.">
          <div className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
            <DetailValue title="Tipo">{kindLabel(detail.request_kind)}</DetailValue>
            <DetailValue title="Registrado em">{dateLabel(detail.created_at)}</DetailValue>
            <DetailValue title="Atendente">{detail.creatorName}</DetailValue>
          </div>
          <div className="mt-5 grid grid-cols-1 items-start gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
            <div className="min-w-0 lg:col-span-2">
              <DetailValue title="Descrição"><p className="whitespace-pre-wrap font-normal">{detail.description}</p></DetailValue>
            </div>
            <div className="min-w-0">
              <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Situação</label>
              {canUpdate ? <div className="w-full">
                <AdminSelect value={detail.status} onValueChange={value => void handleChangeStatus(detail, value as RequestStatus)}
                  options={statusOptions} disabled={updating} ariaLabel="Alterar situação do pedido" />
              </div> : <StatusTag value={detail.status} />}
            </div>
          </div>
        </Section>
        {activeOrganizationId === detail.organization_id && <RequestSavedImages key={`${detail.organization_id}:${detail.id}`} organizationId={detail.organization_id} requestId={detail.id} canUpload={canUpdate}/>}
      </div>}
    </AdminDialog>
  </div>;
}

