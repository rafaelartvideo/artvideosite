// Peças pequenas compartilhadas pelas telas de custos e remuneração.
import type { ReactNode } from "react";
import { COST_LINES } from "../domain/cost-formulas.mjs";

export const money = (value: number | string | null | undefined) =>
  value === null || value === undefined || value === "" ? "—" : Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
/** Preço unitário (combustível, custo por km): mostra as casas que existirem, sem arredondar para centavos. */
export const unitMoney = (value: number | string | null | undefined, digits = 3) =>
  value === null || value === undefined || value === "" ? "—" : Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2, maximumFractionDigits: digits });
export const decimal = (value: number | string | null | undefined, digits = 1) =>
  value === null || value === undefined || value === "" ? "—" : Number(value).toLocaleString("pt-BR", { maximumFractionDigits: digits });
export const dateTime = (value: string) => new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
export const duration = (minutes: number | null | undefined) => {
  if (minutes === null || minutes === undefined) return "—";
  const total = Math.max(0, Math.round(minutes));
  return total < 60 ? `${total} min` : `${Math.floor(total / 60)} h ${String(total % 60).padStart(2, "0")} min`;
};
/** Campo numérico opcional: vazio é "não configurado", nunca zero. */
export const optionalNumber = (value: unknown) => {
  if (value === "" || value === null || value === undefined) return null;
  const number = Number(String(value).replace(",", "."));
  return Number.isFinite(number) && number >= 0 ? number : null;
};

/** Dados de consulta em grade compacta, sem cartões. O terceiro item amplia a célula. */
export function Facts({ items, className = "grid-cols-2 sm:grid-cols-4", children }: { items: (readonly [string, ReactNode, string?] | false | null)[]; className?: string; children?: ReactNode }) {
  return <dl className={"grid gap-x-4 gap-y-2 text-sm " + className}>
    {items.map(item => item && <div key={item[0]} className={"min-w-0 " + (item[2] ?? "")}>
      <dt className="text-xs text-muted-foreground">{item[0]}</dt><dd className="break-words font-semibold">{item[1]}</dd>
    </div>)}
    {children}
  </dl>;
}

/** Título de um bloco dentro de um diálogo, no lugar de um cartão. */
export function BlockTitle({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-border pb-1">
    <h3 className="text-xs font-bold uppercase tracking-wide text-foreground">{children}</h3>
    {note && <span className="text-[11px] text-muted-foreground">{note}</span>}
  </div>;
}

export function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "positive" | "warning" }) {
  const color = tone === "positive" ? "text-emerald-600 dark:text-emerald-400" : tone === "warning" ? "text-amber-700 dark:text-amber-300" : "text-foreground";
  return <div className="min-w-0 rounded-lg border border-border p-3">
    <p className="text-xs text-muted-foreground">{label}</p>
    <strong className={"block break-words text-base " + color}>{value}</strong>
    {hint && <span className="block text-[11px] text-muted-foreground">{hint}</span>}
  </div>;
}

export function CostBreakdown({ result, showZero = false }: { result: Record<string, any>; showZero?: boolean }) {
  const lines = COST_LINES.filter(([key]: string[]) => showZero || result[key] === null || Number(result[key] ?? 0) !== 0);
  return <dl className="divide-y divide-border text-sm">
    {lines.map(([key, label]: string[]) => <div key={key} className="flex items-center justify-between gap-3 py-1">
      <dt className="text-muted-foreground">{label}</dt><dd className="font-medium tabular-nums">{money(result[key])}</dd>
    </div>)}
    <div className="flex items-center justify-between gap-3 py-1"><dt className="text-muted-foreground">Custo operacional do veículo</dt><dd className="font-medium tabular-nums">{money(result.vehicleTotal)}</dd></div>
    {result.vehicleCostPerKm != null && <div className="flex items-center justify-between gap-3 py-1"><dt className="text-muted-foreground">Custo do veículo por km (com combustível)</dt><dd className="font-medium tabular-nums">{money(result.vehicleCostPerKm)}</dd></div>}
    <div className="flex items-center justify-between gap-3 py-2"><dt className="font-semibold">Custo total da jornada</dt><dd className="text-base font-bold tabular-nums">{money(result.total)}</dd></div>
  </dl>;
}
