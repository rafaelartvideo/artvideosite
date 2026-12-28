// Peças pequenas compartilhadas pelas telas de custos e remuneração.
import { COST_LINES } from "../domain/cost-formulas.mjs";

export const money = (value: number | string | null | undefined) =>
  value === null || value === undefined || value === "" ? "—" : Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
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

export const PERIOD_OPTIONS = [
  { value: "7", label: "7 dias" }, { value: "30", label: "30 dias" }, { value: "90", label: "90 dias" }, { value: "365", label: "12 meses" },
];
export function periodRange(days: number, asOf: string) {
  return { from: new Date(Date.parse(asOf) - days * 86400000).toISOString(), to: new Date(Date.parse(asOf) + 60000).toISOString() };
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
    {lines.map(([key, label]: string[]) => <div key={key} className="flex items-center justify-between gap-3 py-1.5">
      <dt className="text-muted-foreground">{label}</dt><dd className="font-medium tabular-nums">{money(result[key])}</dd>
    </div>)}
    <div className="flex items-center justify-between gap-3 py-1.5"><dt className="text-muted-foreground">Custo operacional do veículo</dt><dd className="font-medium tabular-nums">{money(result.vehicleTotal)}</dd></div>
    <div className="flex items-center justify-between gap-3 py-2"><dt className="font-semibold">Custo total da jornada</dt><dd className="text-base font-bold tabular-nums">{money(result.total)}</dd></div>
  </dl>;
}
