import type { ReactNode } from "react";
import { AlertTriangle, Info } from "lucide-react";

type Tone = "warning" | "info";

const TONES: Record<Tone, string> = {
  warning: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200",
  info: "border-border bg-muted/40 text-muted-foreground",
};

/** Aviso fixo dentro da tela (sem modal nem toast), nos temas claro e escuro. */
export function AdminInlineNotice({ tone = "info", title, children, className = "" }: { tone?: Tone; title?: string; children: ReactNode; className?: string }) {
  const Icon = tone === "warning" ? AlertTriangle : Info;
  return (
    <div role={tone === "warning" ? "alert" : "status"} className={`flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs leading-5 ${TONES[tone]} ${className}`}>
      <Icon size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
      <div className="min-w-0">{title && <p className="font-bold">{title}</p>}<div>{children}</div></div>
    </div>
  );
}
