import { WhatsAppValidatedMark } from "@/features/customers/presentation/WhatsAppValidatedMark";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import type { ProgressiveTableState } from "@/shared/application/useProgressivePageQuery";
import { TopTableScrollbar } from "@/shared/ui/admin/TopTableScrollbar";
import { useState } from "react";
import { ArrowDownWideNarrow, ArrowUpDown, ArrowUpNarrowWide, Check, Eraser, Search, Users } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { cn, formatCnpj, formatCpf, formatDateOnly, formatPhone, normalizeDigits } from "@/shared/domain/formatters";
import { AdminButton, AdminCard, PageHeader } from "@/shared/ui/admin/AdminLayout";
import { AdminSearchPanel, AdminSearchClearButton, AdminSearchSortMenu, AdminSearchTextField } from "@/shared/ui/admin/AdminSearchPanel";
import { AdminMobileSearchSwitch } from "@/shared/ui/admin/AdminMobileSearchSwitch";
import { StableQuerySubtitle, EmptyState } from "@/shared/ui/admin/AdminFeedback";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { INPUT } from "@/shared/ui/admin/AdminFormControls";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/primitives/dropdown-menu";
import type { CustomerSort } from "../application/useCustomersList";

type Props = {
  customers: any[];
  filtered: any[];
  pagedCustomers: any[];
  progressive: ProgressiveTableState;
  totalItems: number;
  loading: boolean;
  nameSearch: string;
  documentSearch: string;
  orderSort: CustomerSort;
  safePage: number;
  pageSize: number;
  totalPages: number;
  onNameSearchChange: (value: string) => void;
  onDocumentSearchChange: (value: string) => void;
  onOrderSortChange: (value: CustomerSort) => void;
  onClearFilters: () => void;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  onOpenDetail: (customer: any) => void;
};

const customerDocument = (customer: any) => customer.customer_type === "PJ"
  ? (customer.cnpj ? formatCnpj(customer.cnpj) : "—")
  : (customer.document ? formatCpf(customer.document) : "—");

const formatDocumentSearch = (value: string) => {
  const digits = normalizeDigits(value).slice(0, 14);
  return digits.length > 11 ? formatCnpj(digits) : formatCpf(digits);
};

export function PartnerCustomersList({
  customers,
  filtered,
  pagedCustomers,
  progressive,
  totalItems,
  loading,
  nameSearch,
  documentSearch,
  orderSort,
  safePage,
  pageSize,
  totalPages,
  onNameSearchChange,
  onDocumentSearchChange,
  onOrderSortChange,
  onClearFilters,
  onPageChange,
  onPageSizeChange,
  onOpenDetail,
}: Props) {
  const { hasPermission } = useAuth();
  const showName = hasPermission("customers.table.name");
  const showDocument = hasPermission("customers.table.document");
  const showWhatsapp = hasPermission("customers.table.whatsapp");
  const showEmail = hasPermission("customers.table.email");
  const showCreatedAt = hasPermission("customers.table.created_at");
  const showActions = hasPermission("customers.table.actions");
  const hasFilters = Boolean(nameSearch || documentSearch);
  const [mobileSearchField, setMobileSearchField] = useState<"name" | "document">("name");
  const sortLabel = orderSort === "asc" ? "Nome crescente" : orderSort === "desc" ? "Nome decrescente" : "Ordenação padrão";
  const SortIcon = orderSort === "asc" ? ArrowUpNarrowWide : orderSort === "desc" ? ArrowDownWideNarrow : ArrowUpDown;

  const sortMenu = <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <button
        type="button"
        aria-label={`Ordenação atual: ${sortLabel}`}
        title={sortLabel}
        className={cn(
          "inline-flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-lg border bg-white shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-[#0057e7]/40 md:h-9 md:w-9",
          orderSort ? "border-[#0057e7] bg-[#eef5ff] text-[#0057e7]" : "border-[#0d1b2e]/15 text-[#5a6a82]",
        )}
      >
        <SortIcon size={17} className="text-[#0057e7]" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="min-w-[200px]">
      {([["", "Ordenação padrão", ArrowUpDown], ["asc", "Nome crescente", ArrowUpNarrowWide], ["desc", "Nome decrescente", ArrowDownWideNarrow]] as const).map(([value, label, Icon]) => (
        <DropdownMenuItem key={value || "default"} onSelect={() => onOrderSortChange(value)} className={cn("cursor-pointer", orderSort === value && "bg-[#eef5ff] font-bold text-[#0057e7]")}>
          <Icon size={15} />
          <span>{label}</span>
          {orderSort === value && <Check size={15} className="ml-auto text-[#0057e7]" />}
        </DropdownMenuItem>
      ))}
    </DropdownMenuContent>
  </DropdownMenu>;

  return <>

    <PageHeader
      title="Clientes"
      subtitle={<StableQuerySubtitle loading={loading} text="Consultando quantidade de clientes...">{`${totalItems} cliente${totalItems !== 1 ? "s" : ""} cadastrado${totalItems !== 1 ? "s" : ""}`}</StableQuerySubtitle>}
    />

    <AdminSearchPanel title="Buscar clientes" headerActions={<>
      {hasFilters && <AdminSearchClearButton onClick={onClearFilters} />}
      <AdminSearchSortMenu value={orderSort} onChange={onOrderSortChange}
        options={[{ value: "", label: "Ordenação padrão" }, { value: "asc", label: "Nome crescente" }, { value: "desc", label: "Nome decrescente" }]} />
    </>}>
      <AdminMobileSearchSwitch
        value={mobileSearchField}
        options={[{ value: "name", label: "Nome" }, { value: "document", label: "CPF / CNPJ" }]}
        onChange={setMobileSearchField}
      >
        {mobileSearchField === "name" ? <SearchField
          label=""
          value={nameSearch}
          onChange={value => { onNameSearchChange(value); onPageChange(1); }}
          placeholder="Digite o nome do cliente"
        /> : <SearchField
          label=""
          value={documentSearch}
          onChange={value => { onDocumentSearchChange(formatDocumentSearch(value)); onPageChange(1); }}
          placeholder="Digite o CPF ou CNPJ"
          inputMode="numeric"
        />}
      </AdminMobileSearchSwitch>
      <div className="hidden grid-cols-2 gap-3 md:grid">
        <SearchField label="Nome" value={nameSearch}
          onChange={value => { onNameSearchChange(value); onPageChange(1); }}
          placeholder="Digite o nome do cliente" />
        <SearchField label="CPF / CNPJ" value={documentSearch}
          onChange={value => { onDocumentSearchChange(formatDocumentSearch(value)); onPageChange(1); }}
          placeholder="Digite o CPF ou CNPJ" inputMode="numeric" />
      </div>
    </AdminSearchPanel>

    <AdminProgressiveTable className="[&_th]:md:py-2 [&_td]:md:py-2.5" {...progressive} countLabel="clientes" hasActiveFilters={Boolean(nameSearch || documentSearch || orderSort)}>
      {loading ? <AdminWorkspaceSkeleton columns={6} rows={pageSize} /> : filtered.length === 0 ? (
        <EmptyState icon={Users} title="Nenhum cliente encontrado" message="Ajuste os filtros para localizar o cliente desejado." />
      ) : <>
        <div className="divide-y divide-[#0d1b2e]/8 md:hidden">
          {pagedCustomers.map(customer => <article
            key={customer.id}
            role="button"
            tabIndex={0}
            onClick={() => onOpenDetail(customer)}
            onKeyDown={event => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onOpenDetail(customer);
              }
            }}
            className="min-w-0 p-4 transition-colors active:bg-[#f5f7fa]"
          >
            <div className="flex min-w-0 items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                {showName && <p className="truncate text-sm font-bold text-[#0d1b2e]">{customer.full_name || "—"}</p>}
                {showDocument && <p className="mt-1 font-mono text-[11px] text-[#5a6a82]"><span className="font-bold text-[#0057e7]">{customer.customer_type === "PJ" ? "PJ" : "PF"}</span> · {customerDocument(customer)}</p>}
              </div>
              {showCreatedAt && <span className="shrink-0 text-[10px] font-medium text-[#8a96a8]">{formatDateOnly(customer.created_at, "—")}</span>}
            </div>
            <div className="mt-3 grid min-w-0 grid-cols-1 gap-2 text-xs xs:grid-cols-2">
              {showWhatsapp && <Info label="WhatsApp" value={formatPhone(customer.whatsapp) || "—"} extra={<WhatsAppValidatedMark customerRef={customer.id} whatsapp={customer.whatsapp} className="mt-0.5" />} />}
              {showEmail && <Info label="E-mail" value={customer.email || "—"} />}
            </div>
            {showActions && <div className="mt-3 flex justify-end border-t border-[#0d1b2e]/8 pt-3">
              <AdminButton variant="ghost" size="sm" onClick={() => onOpenDetail(customer)} className="px-0 py-1 hover:bg-transparent hover:underline">Ver detalhes</AdminButton>
            </div>}
          </article>)}
        </div>

        <div className="hidden overflow-x-auto md:block"><TopTableScrollbar />
          <table className="min-w-[700px]">
            <thead><tr>
              {showName && <th className="text-left">Nome</th>}
              {showDocument && <th className="text-left">Tipo / documento</th>}
              {showWhatsapp && <th className="text-left">WhatsApp</th>}
              {showEmail && <th className="text-left">E-mail</th>}
              {showCreatedAt && <th className="text-left">Cadastrado em</th>}
              {showActions && <th className="text-right">Ação</th>}
            </tr></thead>
            <tbody>{pagedCustomers.map(customer => <tr key={customer.id} onClick={() => onOpenDetail(customer)} className="cursor-default">
              {showName && <td className="font-bold text-[#0d1b2e]">{customer.full_name}</td>}
              {showDocument && <td className="font-mono text-xs text-[#5a6a82]"><span className="font-bold text-[#0057e7]">{customer.customer_type === "PJ" ? "PJ" : "PF"}</span> · {customerDocument(customer)}</td>}
              {showWhatsapp && <td className="text-xs text-[#5a6a82]">{formatPhone(customer.whatsapp) || "—"}<WhatsAppValidatedMark customerRef={customer.id} whatsapp={customer.whatsapp} /></td>}
              {showEmail && <td className="max-w-[160px] truncate text-xs text-[#5a6a82]">{customer.email || "—"}</td>}
              {showCreatedAt && <td className="text-xs text-[#5a6a82]">{formatDateOnly(customer.created_at, "—")}</td>}
              {showActions && <td onClick={event => event.stopPropagation()}><div className="flex justify-end"><AdminButton variant="ghost" size="sm" onClick={() => onOpenDetail(customer)} className="px-0 py-1 hover:bg-transparent hover:underline">Ver detalhes</AdminButton></div></td>}
            </tr>)}</tbody>
          </table>
        </div>
      </>}
      
    </AdminProgressiveTable>
  </>;
}

function SearchField({ label, value, onChange, placeholder, inputMode }: { label: string; value: string; onChange: (value: string) => void; placeholder: string; inputMode?: "numeric" }) {
  return <AdminSearchTextField label={label} value={value} onChange={onChange} placeholder={placeholder} inputMode={inputMode} />;
}

function Info({ label, value, extra }: { label: string; value: string; extra?: React.ReactNode }) {
  return <div className="min-w-0"><p className="text-[10px] font-bold uppercase tracking-wide text-[#8a96a8]">{label}</p><p className="truncate font-medium text-[#5a6a82]">{value}</p>{extra}</div>;
}
