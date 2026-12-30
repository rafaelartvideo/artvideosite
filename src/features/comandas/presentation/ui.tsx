import { useEffect, type ReactNode } from "react";
import { Beer, CupSoda, IceCreamCone, LayoutGrid, Package, Sandwich, type LucideIcon } from "lucide-react";
import "./comandas.css";

export function useComandasSkin() {
  useEffect(() => {
    document.documentElement.dataset.app = "comandas";
    return () => { delete document.documentElement.dataset.app; };
  }, []);
}

/** Cores dos blocos: claras e chapadas, para achar a função ou o grupo pelo olhar. */
export const TONES = {
  orange: "bg-orange-200 text-orange-950 dark:bg-orange-950 dark:text-orange-100",
  cyan: "bg-cyan-200 text-cyan-950 dark:bg-cyan-950 dark:text-cyan-100",
  emerald: "bg-emerald-200 text-emerald-950 dark:bg-emerald-950 dark:text-emerald-100",
  violet: "bg-violet-200 text-violet-950 dark:bg-violet-950 dark:text-violet-100",
  amber: "bg-amber-200 text-amber-950 dark:bg-amber-950 dark:text-amber-100",
  rose: "bg-rose-200 text-rose-950 dark:bg-rose-950 dark:text-rose-100",
  slate: "bg-slate-200 text-slate-900 dark:bg-slate-800 dark:text-slate-100",
} as const;

export const CATEGORIES = [
  { value: "drink", label: "Bebidas", icon: CupSoda, tone: TONES.cyan },
  { value: "beer", label: "Cervejas", icon: Beer, tone: TONES.amber },
  { value: "dessert", label: "Sobremesas", icon: IceCreamCone, tone: TONES.rose },
  { value: "snack", label: "Lanches", icon: Sandwich, tone: TONES.violet },
  { value: "other", label: "Outros", icon: Package, tone: TONES.slate },
] as const;
export const ALL_CATEGORIES = { value: "all", label: "Todos", icon: LayoutGrid, tone: TONES.orange } as const;
export const categoryOf = (value: string) => CATEGORIES.find((item) => item.value === value) || CATEGORIES[CATEGORIES.length - 1];

/** Blocos grandes e coloridos de grupo de produto. */
export function CategoryTiles<T extends string>({ value, options, onChange, label, counts, className = "grid-cols-2" }: {
  value: T | null; options: readonly { value: T; label: string; icon: LucideIcon; tone: string }[]; onChange: (value: T) => void;
  label: string; counts?: Record<string, number>; className?: string;
}) {
  return <div role="group" aria-label={label} className={"grid gap-2 " + className}>
    {options.map((option) => <button key={option.value} type="button" aria-pressed={value === option.value} onClick={() => onChange(option.value)}
      className={"motion-press flex min-h-16 min-w-0 flex-col items-center justify-center gap-0.5 rounded-2xl border-2 p-2 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 "
        + option.tone + (value === option.value ? " border-foreground" : " border-transparent")}>
      <option.icon size={22} aria-hidden="true" />
      <span className="max-w-full break-words text-xs font-black leading-tight">{option.label}</span>
      {counts && <span className="text-[11px] opacity-75">{counts[option.value] || 0} {counts[option.value] === 1 ? "item" : "itens"}</span>}
    </button>)}
  </div>;
}

/** Subseções em botões com ícone, como num aplicativo de celular. */
export function IconTabs<T extends string>({ value, options, onChange, label, disabled }: {
  value: T; options: readonly { value: T; label: string; icon: LucideIcon }[]; onChange: (value: T) => void; label: string; disabled?: boolean;
}) {
  return <div role="group" aria-label={label} className="grid gap-2" style={{ gridTemplateColumns: "repeat(" + options.length + ", minmax(0, 1fr))" }}>
    {options.map((option) => <button key={option.value} type="button" disabled={disabled} aria-pressed={value === option.value} onClick={() => onChange(option.value)}
      className={"motion-press flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 rounded-2xl border px-1 py-2 text-center text-xs font-bold leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:opacity-60 "
        + (value === option.value ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:border-primary hover:text-foreground")}>
      <option.icon size={22} aria-hidden="true" />
      <span className="max-w-full break-words">{option.label}</span>
    </button>)}
  </div>;
}

export function Stat({ label, value }: { label: string; value: ReactNode }) {
  return <div className="min-w-0 rounded-2xl border border-border bg-card p-2 sm:p-3">
    <dt className="truncate text-xs font-semibold text-muted-foreground">{label}</dt>
    <dd className="break-words text-[15px] font-black tabular-nums sm:text-xl">{value}</dd>
  </div>;
}

export function Empty({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
    <Icon size={32} aria-hidden="true" />
    <p>{children}</p>
  </div>;
}
