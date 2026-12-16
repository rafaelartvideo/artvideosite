import type { ReactNode } from "react";
import { Search } from "lucide-react";
import { cn } from "@/shared/domain/formatters";
import { INPUT } from "@/shared/ui/admin/AdminFormControls";
import { DelayedLoadingText } from "@/shared/ui/admin/AdminFeedback";
import { AdminSectionEmpty } from "@/shared/ui/admin/AdminLayout";

type AdminListSectionProps = {
  title: ReactNode;
  description?: ReactNode;
  headerless?: boolean;
  count?: number;
  countSingular?: string;
  countPlural?: string;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  searchDisabled?: boolean;
  searchAutoFocus?: boolean;
  searchAction?: ReactNode;
  loading?: boolean;
  loadingText?: ReactNode;
  error?: ReactNode;
  empty?: boolean;
  emptyText?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  className?: string;
};

export function AdminListSection({
  title,
  description,
  headerless = false,
  count,
  countSingular = "item",
  countPlural = "itens",
  searchValue,
  onSearchChange,
  searchPlaceholder = "Buscar",
  searchDisabled = false,
  searchAutoFocus = false,
  searchAction,
  loading = false,
  loadingText = "Consultando registros...",
  error,
  empty = false,
  emptyText = "Nenhum item encontrado",
  children,
  footer,
  className,
}: AdminListSectionProps) {
  const hasSearch = typeof onSearchChange === "function" && typeof searchValue === "string";
  const countLabel = count === 1 ? countSingular : countPlural;

  return <section className={cn("overflow-hidden rounded-none border border-border bg-card text-card-foreground shadow-[var(--admin-panel-shadow)]", className)}>
    {(!headerless || hasSearch) && <div className={cn(headerless ? "px-4 py-3" : "bg-[var(--admin-panel-heading)] border-b border-border px-4 py-4")}>
      {!headerless && <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-black text-foreground">{title}</p>
          {description && <p className="mt-0.5 text-[11px] text-muted-foreground">{description}</p>}
        </div>
        {typeof count === "number" && <span className="shrink-0 min-w-[12ch] text-right tabular-nums text-[10px] font-bold text-muted-foreground" aria-live="polite">{loading ? <DelayedLoadingText text="Consultando..." /> : `${count} ${countLabel}`}</span>}
      </div>}

      {hasSearch && <div className={cn("flex min-w-0 items-center gap-2", !headerless && "mt-3")}>
        <div className="relative min-w-0 flex-1">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            autoFocus={searchAutoFocus}
            disabled={searchDisabled}
            value={searchValue}
            onChange={event => onSearchChange(event.target.value)}
            placeholder={searchPlaceholder}
            className={cn(INPUT, "h-10 w-full pl-9 pr-3 text-sm")}
          />
        </div>
        {searchAction}
      </div>}
    </div>}

    {error
        ? <div className="m-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">{error}</div>
        : loading ? <div className="text-xs text-muted-foreground text-center"><DelayedLoadingText text={loadingText} /></div> : empty
          ? <AdminSectionEmpty className="min-h-40 gap-2"><Search size={20} className="text-muted-foreground/70" /><p className="text-xs font-bold">{emptyText}</p></AdminSectionEmpty>
          : <div className="min-h-40 divide-y divide-border px-4">{children}</div>}

    {footer}
  </section>;
}

export function AdminListSectionRow({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("min-w-0 py-3.5", className)}>{children}</div>;
}
