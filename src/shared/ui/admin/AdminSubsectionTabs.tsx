import type { ElementType, ReactNode } from "react";
import { cn } from "@/shared/domain/formatters";
import { STATUS_TONE_CLASSES } from "@/shared/domain/status-tone";
import { SlidingIndicator, useSlidingIndicator } from "@/shared/ui/motion/sliding-indicator";

/** Padrão único de subseções do CRM, baseado no editor de Novo item.
 * Mantém a divisória inferior sem exibir barra de rolagem horizontal.
 */
export const ADMIN_SUBSECTION_TAB_CLASS =
  "admin-subsection-tab inline-flex h-12 min-h-12 shrink-0 items-center justify-center gap-2 border-b-[3px] bg-transparent px-1 text-sm whitespace-nowrap font-semibold motion-interactive hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30";

export const ADMIN_SUBSECTION_TAB_ACTIVE_CLASS = "border-primary text-primary";
export const ADMIN_SUBSECTION_TAB_INACTIVE_CLASS = "border-transparent text-muted-foreground";

export type AdminSubsectionItem<T extends string> = {
  id: T;
  label: string;
  Icon?: ElementType;
  count?: number;
  reserveCount?: boolean;
  countUnavailable?: boolean;
  countTone?: "pending" | "progress" | "danger";
  disabled?: boolean;
};

export function AdminSubsectionTabs<T extends string>({
  value, items, onChange, ariaLabel, trailing, centered = false, countSize = "sm",
}: {
  value: T;
  items: ReadonlyArray<AdminSubsectionItem<T>>;
  onChange: (value: T) => void;
  ariaLabel: string;
  trailing?: ReactNode;
  centered?: boolean;
  countSize?: "sm" | "md";
}) {
  const indicator = useSlidingIndicator<HTMLDivElement>(value);
  return <nav aria-label={ariaLabel} className="w-full min-w-0 border-b border-border">
    <div ref={indicator.containerRef} role="tablist" aria-label={ariaLabel}
      className={cn("relative flex min-w-0 items-center justify-start gap-5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden", centered && "sm:justify-center")}>
      <SlidingIndicator rect={indicator.rect} ready={indicator.ready} axis="x" className="rounded-full bg-[var(--admin-selected-border,var(--primary))]" />
      {items.map(item => {
        const { id, label, Icon, count, countUnavailable, countTone, disabled } = item;
        const reserveCount = item.reserveCount ?? Object.prototype.hasOwnProperty.call(item,"count");
        const selected = id === value;
        return <button key={id} type="button" role="tab" aria-selected={selected}
          aria-current={selected ? "page" : undefined} data-indicator-active={selected ? "true" : undefined} disabled={disabled}
          onClick={() => onChange(id)}
          className={cn(ADMIN_SUBSECTION_TAB_CLASS, "disabled:cursor-not-allowed disabled:opacity-50", selected ? ADMIN_SUBSECTION_TAB_ACTIVE_CLASS : ADMIN_SUBSECTION_TAB_INACTIVE_CLASS)}>
          {Icon && <Icon size={14} className="shrink-0" aria-hidden="true" />}
          <span>{label}</span>
          {(reserveCount || typeof count === "number" || countUnavailable) && <span
            aria-hidden={count===undefined&&!countUnavailable?true:undefined}
            aria-label={countUnavailable?"Contagem indisponível":undefined}
            className={cn("inline-flex shrink-0 min-w-[5ch] items-center justify-center rounded-full font-semibold tabular-nums", countSize==="md"?"px-2 py-1 text-xs":"px-1.5 py-0.5 text-[10px]", countTone ? `border ${STATUS_TONE_CLASSES[countTone].badge}` : selected ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",count===undefined&&!countUnavailable&&"invisible")}>{typeof count==="number"?count.toLocaleString("pt-BR"):"—"}</span>}
        </button>;
      })}
      {trailing}
    </div>
  </nav>;
}
