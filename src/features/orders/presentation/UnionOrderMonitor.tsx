import { TableDateTime } from "@/shared/ui/primitives/table-date-time";
import { initialPageSize, ADMIN_PAGE_SIZE_STORAGE_KEY, DEFAULT_ADMIN_PAGE_SIZE_OPTIONS } from "@/shared/domain/pagination-preferences";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { TopTableScrollbar } from "@/shared/ui/admin/TopTableScrollbar";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MoreVertical, Search } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { cn } from "@/shared/domain/formatters";
import { AdminCard, PageHeader } from "@/shared/ui/admin/AdminLayout";
import { AdminSearchPanel, AdminSearchClearButton, AdminSearchSortMenu, AdminSearchTextField } from "@/shared/ui/admin/AdminSearchPanel";
import { AdminMobileSearchSwitch } from "@/shared/ui/admin/AdminMobileSearchSwitch";
import { AdminSelect, FSelect, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { EmptyState, LoadingState, StatusBadge } from "@/shared/ui/admin/AdminFeedback";
import { AdminLegendFilter, AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { useProgressiveItemsQuery } from "@/shared/application/useProgressivePageQuery";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/ui/primitives/dropdown-menu";
import {
  getUnionMonitoredOrder,
  getUnionOrderMonitorOptions,
  listUnionMonitoredOrders,
  type UnionOrderMonitorRow,
} from "../infrastructure/union-order-monitor.repository";
import { TabOrders } from "./TabOrders";

type UnionOrderMonitorProps = {
  initialOrderId?: string | null;
  routeSubpage?: string | null;
  onOrderRouteChange?: (orderId: string | null, subpage?: string | null) => void;
};

type MobileFilterKey = "order" | "organization" | "serviceType" | "situation";
type OrderSort = "" | "asc" | "desc";

const mobileFilterOptions: Array<{ value: MobileFilterKey; label: string }> = [
  { value: "order", label: "Número da OS / Externa" },
  { value: "organization", label: "Empresa" },
  { value: "serviceType", label: "Tipo de atendimento" },
  { value: "situation", label: "Situação" },
];

function formatDateTime(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(date);
}

export function UnionOrderMonitor({ initialOrderId, routeSubpage, onOrderRouteChange }: UnionOrderMonitorProps) {
  const queryClient = useQueryClient();
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(initialOrderId || null);
  const [search, setSearch] = useState("");
  const [organizationId, setOrganizationId] = useState("");
  const [serviceTypeId, setServiceTypeId] = useState("");
  const [situationId, setSituationId] = useState("");
  const [legendStatuses,setLegendStatuses]=useState<string[]>([]);
  const toggleLegendStatus=(value:string)=>{setLegendStatuses(current=>current.includes(value)?current.filter(item=>item!==value):[...current,value]);setPage(1);};
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => Math.max(30, initialPageSize(DEFAULT_ADMIN_PAGE_SIZE_OPTIONS, ADMIN_PAGE_SIZE_STORAGE_KEY, 10)));
  const [mobileFilter, setMobileFilter] = useState<MobileFilterKey>("order");
  const [orderSort, setOrderSort] = useState<OrderSort>("");

  const orderActions = (row: UnionOrderMonitorRow) => <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <button
        type="button"
        onClick={event => event.stopPropagation()}
        aria-label={`Ações rápidas da OS ${row.os_number || ""}`}
        title="Ações rápidas"
        className="inline-flex h-9 w-9 shrink-0 items-center justify-center bg-transparent text-foreground transition-opacity hover:opacity-65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
      >
        <MoreVertical size={17} />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-48" onClick={event => event.stopPropagation()}>
      <DropdownMenuItem onSelect={() => openOrder(row)} className="font-semibold">
        Abrir OS
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>;

  useEffect(() => {
    setSelectedOrderId(initialOrderId || null);
  }, [initialOrderId]);

  const optionsQuery = useQuery({
    queryKey: ["union-order-monitor", "options"],
    queryFn: getUnionOrderMonitorOptions,
  });

  const options = optionsQuery.data;
  const serviceTypeOptions = useMemo(
    () => (options?.serviceTypes ?? []).filter(item => !organizationId || item.organization_id === organizationId),
    [options?.serviceTypes, organizationId],
  );
  const situationOptions = useMemo(
    () => (options?.situations ?? []).filter(item => !organizationId || item.organization_id === organizationId),
    [options?.situations, organizationId],
  );

  const selectedMonitorStatusIds=(options?.statuses??[]).filter(status=>(!organizationId||status.organization_id===organizationId)&&legendStatuses.includes(status.name.trim().toLocaleLowerCase("pt-BR"))).map(status=>status.id).sort();
  // A seleção sem correspondência deve retornar zero, nunca liberar todos os registros.
  const monitorStatusIds=legendStatuses.length?(selectedMonitorStatusIds.length?selectedMonitorStatusIds:["00000000-0000-0000-0000-000000000000"]):[];
  const listQuery = useProgressiveItemsQuery({
    pageSize,
    queryKey: ["union-order-monitor", "list", { search, organizationId, serviceTypeId, situationId, monitorStatusIds, page, pageSize }],
    queryFn: (page) => listUnionMonitoredOrders({
      search,
      organizationId,
      serviceTypeId,
      situationId,
      statusIds:monitorStatusIds,
      page,
      pageSize,
    }),
    placeholderData: previous => previous,
  });

  const contextQuery = useQuery({
    queryKey: ["union-order-monitor", "detail-context", selectedOrderId],
    enabled: Boolean(selectedOrderId),
    queryFn: () => getUnionMonitoredOrder(selectedOrderId!),
  });

  useEffect(() => {
    const invalidate = () => {
      void queryClient.invalidateQueries({ queryKey: ["union-order-monitor"] });
    };
    const channel = supabase
      .channel("union-order-monitor-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "service_orders" }, invalidate)
      .on("postgres_changes", { event: "*", schema: "public", table: "service_order_status_history" }, invalidate)
      .on("postgres_changes", { event: "*", schema: "public", table: "service_order_used_items" }, invalidate)
      .on("postgres_changes", { event: "*", schema: "public", table: "service_order_technical_values" }, invalidate)
      .on("postgres_changes", { event: "*", schema: "public", table: "service_order_technicians" }, invalidate)
      .on("postgres_changes", { event: "*", schema: "public", table: "service_order_sellers" }, invalidate)
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [queryClient]);

  const rows = listQuery.data?.items ?? [];
  const visibleRows = useMemo(() => {
    if (!orderSort) return rows;
    return [...rows].sort((left, right) => {
      const comparison = String(left.os_number || "").localeCompare(String(right.os_number || ""), "pt-BR", {
        numeric: true,
        sensitivity: "base",
      });
      return orderSort === "asc" ? comparison : -comparison;
    });
  }, [rows, orderSort]);
  const total = listQuery.data?.total ?? 0;
  const hasActiveFilters = Boolean(search || organizationId || serviceTypeId || situationId || orderSort || legendStatuses.length);
  const monitoredOrganizationId = contextQuery.data?.order?.organization_id
    || contextQuery.data?.organization?.id
    || null;

  const clearFilters = () => {
    setSearch("");
    setOrganizationId("");
    setServiceTypeId("");
    setSituationId("");
    setOrderSort("");
    setLegendStatuses([]);
    setPage(1);
  };

  const changeOrganization = (value: string) => {
    setOrganizationId(value);
    setServiceTypeId("");
    setSituationId("");
    setPage(1);
  };

  const openOrder = (row: UnionOrderMonitorRow) => {
    setSelectedOrderId(row.id);
    onOrderRouteChange?.(row.id, null);
  };

  const closeOrder = () => {
    setSelectedOrderId(null);
    onOrderRouteChange?.(null, null);
  };

  const renderMobileFilter = () => {
    switch (mobileFilter) {
      case "order":
        return <div className="relative min-w-0 overflow-hidden rounded-lg">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#5a6a82]" />
          <input
            aria-label="Buscar por número da OS ou externa"
            value={search}
            onChange={event => {
              setSearch(event.target.value);
              setPage(1);
            }}
            placeholder="Digite o número da OS ou externa"
            className={cn(INPUT, "h-[42px] min-w-0 w-full overflow-hidden text-ellipsis whitespace-nowrap py-2 pl-9 text-sm")}
          />
        </div>;
      case "organization":
        return <AdminSelect
          value={organizationId}
          onValueChange={changeOrganization}
          options={[
            { value: "", label: "Todas as empresas" },
            ...(options?.companies ?? []).map(item => ({ value: item.id, label: item.name })),
          ]}
          className="h-[42px] text-xs"
          ariaLabel="Filtrar por empresa"
        />;
      case "serviceType":
        return <AdminSelect
          value={serviceTypeId}
          onValueChange={value => { setServiceTypeId(value); setPage(1); }}
          options={[
            { value: "", label: "Todos os tipos" },
            ...serviceTypeOptions.map(item => ({
              value: item.id,
              label: organizationId ? item.title : `${item.organization_name} · ${item.title}`,
            })),
          ]}
          className="h-[42px] text-xs"
          ariaLabel="Filtrar por tipo de atendimento"
        />;
      case "situation":
        return <AdminSelect
          value={situationId}
          onValueChange={value => { setSituationId(value); setPage(1); }}
          options={[
            { value: "", label: "Todas as situações" },
            ...situationOptions.map(item => ({
              value: item.id,
              label: organizationId ? item.name : `${item.organization_name} · ${item.name}`,
            })),
          ]}
          className="h-[42px] text-xs"
          ariaLabel="Filtrar por situação"
        />;
    }
  };

  if (selectedOrderId) {
    if (contextQuery.isPending) {
      return <div className="absolute inset-0 z-[34] flex min-h-0 items-center justify-center bg-background">
        <LoadingState text="Carregando OS..." />
      </div>;
    }

    if (contextQuery.isError || !monitoredOrganizationId) {
      return <div className="absolute inset-0 z-[34] min-h-0 overflow-y-auto bg-background p-4 sm:p-6">
        <AdminCard className="mx-auto max-w-3xl p-5">
          <p className="text-sm font-semibold text-red-600">
            {systemErrorMessage(contextQuery.error, "Não foi possível carregar a OS monitorada.")}
          </p>
          <button type="button" onClick={closeOrder} className="mt-4 text-sm font-bold text-primary hover:underline">Voltar ao monitoramento</button>
        </AdminCard>
      </div>;
    }

    return <div className="absolute inset-0 z-[34] min-h-0 overflow-hidden bg-background">
      <div className="relative h-full min-h-0 overflow-y-auto bg-background p-4 sm:p-6">
        <TabOrders
          initialOrderId={selectedOrderId}
          routeSubpage={routeSubpage}
          organizationIdOverride={monitoredOrganizationId}
          accessMode="read"
          detailOnly
          monitorView
          monitorContact={contextQuery.data?.organization || null}
          onOrderRouteChange={(orderId, subpage) => {
            setSelectedOrderId(orderId);
            onOrderRouteChange?.(orderId, subpage);
          }}
          onOrderRouteClose={closeOrder}
        />
      </div>
    </div>;
  }

  return <div className="min-w-0 space-y-5">
    <PageHeader
      title="Monitoramento de OS"
      subtitle="Acompanhamento em tempo real das ordens de serviço vinculadas aos tipos monitorados das empresas parceiras."
    />

    
    <AdminSearchPanel title="Buscar OS" headerActions={<>
      {hasActiveFilters && <AdminSearchClearButton onClick={clearFilters} />}
      <AdminSearchSortMenu value={orderSort} onChange={value => { setOrderSort(value); setPage(1); }}
        options={[{ value: "", label: "Ordenação padrão" }, { value: "asc", label: "OS crescente" }, { value: "desc", label: "OS decrescente" }]} />
    </>}>
      <AdminMobileSearchSwitch value={mobileFilter} options={mobileFilterOptions} onChange={setMobileFilter}>
        {renderMobileFilter()}
      </AdminMobileSearchSwitch>

        <div className="hidden gap-2 md:grid md:grid-cols-2 xl:grid-cols-5">
          <div className="min-w-0 xl:col-span-2">
            <AdminSearchTextField label="OS / Externa" value={search}
              onChange={value => { setSearch(value); setPage(1); }}
              placeholder="Digite o número da OS ou OS externa" />
          </div>
          <FSelect
            label="Empresa"
            value={organizationId}
            onChange={(event: any) => changeOrganization(event.target.value)}
            options={[
              { value: "", label: "Todas as empresas" },
              ...(options?.companies ?? []).map(item => ({ value: item.id, label: item.name })),
            ]}
          />
          <FSelect
            label="Tipo de atendimento"
            value={serviceTypeId}
            onChange={(event: any) => { setServiceTypeId(event.target.value); setPage(1); }}
            options={[
              { value: "", label: "Todos os tipos" },
              ...serviceTypeOptions.map(item => ({
                value: item.id,
                label: organizationId ? item.title : `${item.organization_name} · ${item.title}`,
              })),
            ]}
          />
          <FSelect
            label="Situação"
            value={situationId}
            onChange={(event: any) => { setSituationId(event.target.value); setPage(1); }}
            options={[
              { value: "", label: "Todas as situações" },
              ...situationOptions.map(item => ({
                value: item.id,
                label: organizationId ? item.name : `${item.organization_name} · ${item.name}`,
              })),
            ]}
          />
        </div>
    </AdminSearchPanel>

    {optionsQuery.isError || listQuery.isError ? (
      <AdminCard className="p-5">
        <p className="text-sm font-semibold text-red-600">
          {systemErrorMessage(optionsQuery.error || listQuery.error, "Não foi possível carregar o monitoramento de OS.")}
        </p>
      </AdminCard>
    ) : (
      <AdminProgressiveTable square className="[&_th]:md:py-2 [&_td]:md:py-2.5" {...listQuery.progressive} countLabel="OS" hasActiveFilters={hasActiveFilters} legend={
<div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-4 py-3 text-[11px] font-semibold text-muted-foreground md:py-2" aria-label="Legenda dos indicadores da ordem de serviço">
          <span className="font-bold text-foreground">Legenda:</span>
          {[{label:"Aberta",key:"aberta",color:"#16a34a"},{label:"Fechada",key:"fechada",color:"#0057e7"},{label:"Cancelada",key:"cancelada",color:"#dc2626"}].map(item=><AdminLegendFilter key={item.key} label={item.label} color={item.color} selected={legendStatuses.includes(item.key)} onToggle={()=>toggleLegendStatus(item.key)}/>)}
          <span className="inline-flex items-center border-l border-border pl-4 font-normal text-primary">OS Externa: número informado pela empresa parceira.</span>
        </div>
      }>
        {listQuery.isPending && <AdminWorkspaceSkeleton columns={8} rows={pageSize} />}
        {!listQuery.isPending && total===0&&<EmptyState icon={Search} title="Nenhuma OS monitorada" message="Não há ordens correspondentes aos filtros selecionados."/>}
        {!listQuery.isPending && total>0&&<><div className="hidden overflow-x-auto md:block"><TopTableScrollbar />
          <table className="min-w-[980px]">
            <thead><tr>
              <th className="text-left">OS</th>
              <th className="text-left">Empresa</th>
              <th className="text-left">Cliente</th>
              <th className="text-left">Tipo</th>
              <th className="text-left">Situação</th>
              <th className="text-left">Atualização</th>
              <th className="w-16 text-right">Ações</th>
            </tr></thead>
            <tbody>{visibleRows.map(row => <tr key={row.id} className="cursor-pointer" onClick={() => openOrder(row)}>
              <td><div className="flex items-center gap-2"><span aria-label={`Cor do status ${row.status_name || "Sem status"}`} className="h-8 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: row.status_color || "transparent" }} /><div><p className="font-mono text-base font-black text-primary">{row.os_number}</p>{row.external_os_number && <p className="text-[11px] font-semibold text-muted-foreground">OS Externa {row.external_os_number}</p>}</div></div></td>
              <td><p className="font-bold text-foreground">{row.organization_name}</p></td>
              <td><p className="max-w-[240px] truncate text-sm font-semibold text-foreground">{row.customer_name || "—"}</p></td>
              <td className="text-sm text-muted-foreground">{row.service_type_title}</td>
              <td>{row.situation_name ? <StatusBadge status={row.situation_name} color={row.situation_color} /> : <span className="text-xs text-muted-foreground">—</span>}</td>
              <td className="whitespace-nowrap text-xs text-muted-foreground"><TableDateTime value={formatDateTime(row.updated_at)} /></td>
              <td onClick={event => event.stopPropagation()}><div className="flex justify-end">{orderActions(row)}</div></td>
            </tr>)}</tbody>
          </table>
        </div>

        <div className="divide-y divide-border md:hidden">
          {visibleRows.map(row => <button key={row.id} type="button" onClick={() => openOrder(row)} className="w-full p-4 text-left">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-base font-black text-primary">OS {row.os_number}</p>
                {row.external_os_number && <p className="mt-0.5 text-[11px] font-semibold text-muted-foreground">OS Externa {row.external_os_number}</p>}
                <p className="mt-1 truncate text-xs font-bold text-muted-foreground">{row.organization_name}</p>
                <p className="mt-1 truncate text-sm font-semibold text-foreground">{row.customer_name || "—"}</p>
              </div>
              <div onClick={event => event.stopPropagation()}>{orderActions(row)}</div>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">{row.service_type_title}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {row.situation_name ? <StatusBadge status={row.situation_name} color={row.situation_color} /> : <span className="text-xs text-muted-foreground">—</span>}
            </div>
            <p className="mt-3 text-[11px] text-muted-foreground">Atualizada em {formatDateTime(row.updated_at)}</p>
          </button>)}
        </div>

        </>}
      </AdminProgressiveTable>
    )}
  </div>;
}
