import { useMemo, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { cn } from "@/shared/domain/formatters";
import { INPUT } from "./AdminFormControls";
import { LoadingSpinner } from "./AdminFeedback";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/primitives/popover";

export type AdminFilterOption = { value: string; label: string };

export function AdminFilterMultiSelect({
  label,
  options,
  selectedValues,
  onToggle,
  placeholder,
  disabled = false,
  loading = false,
}: {
  label: string;
  options: AdminFilterOption[];
  selectedValues: string[];
  onToggle: (value: string) => void;
  placeholder: string;
  disabled?: boolean;
  loading?: boolean;
}) {
  const [search, setSearch] = useState("");
  const selectedLabel = selectedValues.length === 1
    ? options.find(option => option.value === selectedValues[0])?.label || selectedValues[0]
    : selectedValues.length > 1
      ? `${selectedValues.length} selecionados`
      : "";
  const normalizedSearch = search.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLocaleLowerCase("pt-BR");
  const filteredOptions = useMemo(() => {
    if (!normalizedSearch) return options;
    return options.filter(option =>
      `${option.label} ${option.value}`
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLocaleLowerCase("pt-BR")
        .includes(normalizedSearch),
    );
  }, [options, normalizedSearch]);

  return <div className="min-w-0">
    <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground md:mb-1">{label}</label>
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className={cn(
            INPUT,
            "flex h-[42px] w-full min-w-0 cursor-default items-center justify-between gap-2 text-left text-xs font-normal md:h-9 md:py-1.5",
            disabled && "cursor-not-allowed opacity-60",
          )}
        >
          <span className={cn("flex min-w-0 flex-1 items-center gap-2 truncate", selectedValues.length ? "text-foreground" : "text-muted-foreground/70")}>
            {loading && <LoadingSpinner size="sm" />}
            <span className="truncate">{loading ? "Carregando..." : selectedValues.length ? selectedLabel : placeholder}</span>
          </span>
          <ChevronDown size={14} className="shrink-0 text-muted-foreground opacity-70" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="bottom"
        sideOffset={4}
        collisionPadding={12}
        className="z-[120] w-[var(--radix-popover-trigger-width)] min-w-[220px] max-w-[calc(100vw-24px)] overflow-hidden rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-xl"
      >
        {!loading && options.length > 0 && <div className="relative mb-1">
          <Search size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder={`Buscar ${label.toLowerCase()}`}
            className={cn(INPUT, "h-9 py-1.5 pl-8 text-xs")}
          />
        </div>}
        <div className="max-h-64 overflow-y-auto">
          {loading ? <div className="flex items-center gap-2 px-2 py-3 text-xs text-muted-foreground"><LoadingSpinner size="sm" /><span>Carregando...</span></div> : filteredOptions.length === 0 ? <p className="px-2 py-3 text-xs text-muted-foreground">Nenhuma opção encontrada.</p> : filteredOptions.map(option => {
            const selected = selectedValues.includes(option.value);
            return <button
              key={option.value}
              type="button"
              aria-pressed={selected}
              onClick={() => onToggle(option.value)}
              className={cn(
                "relative flex w-full cursor-default items-center gap-2 rounded-sm py-1.5 pr-8 pl-2 text-left text-sm outline-none transition-colors hover:bg-primary-soft hover:text-[var(--admin-link-text,var(--primary))] focus-visible:bg-primary-soft focus-visible:text-[var(--admin-link-text,var(--primary))]",
                selected && "bg-primary-soft font-semibold text-[var(--admin-link-text,var(--primary))]",
              )}
            >
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {selected && <span className="absolute right-2 flex size-3.5 items-center justify-center"><Check size={16} /></span>}
            </button>;
          })}
        </div>
      </PopoverContent>
    </Popover>
  </div>;
}
