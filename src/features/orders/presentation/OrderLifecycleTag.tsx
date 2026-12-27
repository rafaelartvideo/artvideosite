import { cn } from "@/shared/domain/formatters";

type OrderLifecycleStatus = "solved" | "completed";

/** Etiquetas de ciclo de vida distintas das situações configuráveis da OS. */
export function OrderLifecycleTag({ status, className, situation }: {
  status: OrderLifecycleStatus;
  className?: string;
  situation?: string | { name?: string | null; slug?: string | null; automation_key?: string | null } | null;
}) {
  const labels = typeof situation === "string" ? [situation] : [situation?.slug, situation?.name, situation?.automation_key];
  // Estas situações já comunicam que o reparo terminou; não repetir a tag.
  const ready = labels.some(label => ["produto pronto", "produto entregue", "aguardando entrega", "aguardando entrega capital", "aguardando entrega interior", "solved", "delivered", "delivery capital", "delivery interior"].includes(String(label || "").trim().toLowerCase().replace(/[-_]+/g, " ")));
  if (status === "solved" && ready) return null;
  return <span className={cn(
    "inline-flex max-w-full items-center justify-center whitespace-nowrap border px-2.5 py-1 text-[10px] font-extrabold uppercase leading-none tracking-[0.06em]",
    status === "completed"
      ? "rounded-md border-[#0131CD] bg-[#0131CD] text-white"
      : "rounded-full border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-600/60 dark:bg-emerald-900/20 dark:text-emerald-300",
    className,
  )}>
    {status === "completed" ? "OS concluída" : "OS solucionada"}
  </span>;
}

